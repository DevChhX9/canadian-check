/**
 * Open Food Facts BULK ingest -> Neon.
 *
 * Replaces the paginated search ingest, which cannot reach the full dataset:
 * the v2 API blocks deep pagination (401/503 past ~page 10) and the newer
 * search service caps at Elasticsearch's 10,000-result window. OFF's own docs
 * point bulk consumers at the exports instead.
 *
 * Streams the 1.19 GB gzipped TSV, filters to Canada in flight, and never
 * writes the archive to disk. Memory stays flat regardless of dataset size.
 *
 *   node --env-file=.env.local scripts/ingest-off-bulk.js
 *   node --env-file=.env.local scripts/ingest-off-bulk.js --limit 5000
 *
 * Upserts are idempotent, so an interrupted run is resumed by re-running.
 */
import { neon } from '@neondatabase/serverless';
import { drizzle } from 'drizzle-orm/neon-http';
import { sql } from 'drizzle-orm';
import { createGunzip } from 'node:zlib';
import { Readable } from 'node:stream';
import { pipeline } from 'node:stream/promises';
import readline from 'node:readline';
import * as schema from '../db/schema.js';
import { claimsFromOFF, ownershipFromGtin, CLAIM_FLOOR } from '../lib/origin.js';

const { products, brands, origins } = schema;

/**
 * The Open*Facts family: separate databases, identical export schema.
 * `kind` is stored on each product so the UI can offer them as tabs.
 */
const SOURCES = {
  food: {
    kind: 'food',
    url: 'https://static.openfoodfacts.org/data/en.openfoodfacts.org.products.csv.gz',
    site: 'https://world.openfoodfacts.org',
  },
  beauty: {
    kind: 'beauty',
    url: 'https://static.openbeautyfacts.org/data/en.openbeautyfacts.org.products.csv.gz',
    site: 'https://world.openbeautyfacts.org',
  },
  household: {
    kind: 'household',
    url: 'https://static.openproductsfacts.org/data/en.openproductsfacts.org.products.csv.gz',
    site: 'https://world.openproductsfacts.org',
  },
};
const CONTACT = process.env.OFF_CONTACT || 'wellfifa22@gmail.com';
const USER_AGENT = `CanadianCheck/0.1 (${CONTACT})`;

// Rows per multi-value INSERT. neon-http costs one HTTP round-trip per query,
// so single-row inserts would need ~125k round-trips. Batching is the
// difference between minutes and many hours.
const BATCH = 500;

const args = process.argv.slice(2);
const maxRows = Number(args[args.indexOf('--limit') + 1]) || Infinity;
const sourceKey = args.includes('--source') ? args[args.indexOf('--source') + 1] : 'food';
const SOURCE = SOURCES[sourceKey];
if (!SOURCE) {
  console.error(`Unknown --source "${sourceKey}". Options: ${Object.keys(SOURCES).join(', ')}`);
  process.exit(1);
}

const db = drizzle(neon(process.env.DATABASE_URL_UNPOOLED || process.env.DATABASE_URL), { schema });

const slugify = (s) => String(s).toLowerCase().trim()
  .replace(/[^\p{L}\p{N}]+/gu, '-').replace(/^-|-$/g, '').slice(0, 80);
const toGtin14 = (code) => String(code).replace(/\D/g, '').padStart(14, '0');

/** OFF's export is tab-separated with no quoting; splitting on \t is correct. */
const FIELDS = [
  'code', 'product_name', 'brands', 'categories_en', 'countries_en',
  'origins', 'origins_en', 'manufacturing_places', 'labels_tags',
  'quantity', 'image_url',
];

const brandCache = new Map();

/** Upsert brands in bulk, returning slug -> id for the batch. */
async function upsertBrands(names) {
  const fresh = [...new Set(names)].filter((n) => n && !brandCache.has(slugify(n)));
  if (!fresh.length) return;

  const values = fresh
    .map((name) => ({ name: name.slice(0, 200), slug: slugify(name) }))
    .filter((b) => b.slug);
  if (!values.length) return;

  // Deduplicate within the batch — Postgres rejects an ON CONFLICT that hits
  // the same target row twice in one statement.
  const seen = new Map();
  for (const v of values) seen.set(v.slug, v);

  const rows = await db.insert(brands).values([...seen.values()])
    .onConflictDoUpdate({ target: brands.slug, set: { name: sql`excluded.name` } })
    .returning({ id: brands.id, slug: brands.slug });

  for (const r of rows) brandCache.set(r.slug, r.id);
}

async function flush(batch) {
  if (!batch.length) return 0;

  await upsertBrands(batch.map((b) => b.brandName));

  const productRows = batch.map((b) => ({
    gtin: b.gtin,
    name: b.name,
    brandId: brandCache.get(slugify(b.brandName || '')) ?? null,
    brandRaw: b.brandName || null,
    category: b.category,
    quantity: b.quantity,
    imageUrl: b.imageUrl,
    kind: SOURCE.kind,
    updatedAt: new Date(),
  }));

  // Same de-dup rule as brands: one row per GTIN per statement.
  const byGtin = new Map();
  for (const r of productRows) byGtin.set(r.gtin, r);

  await db.insert(products).values([...byGtin.values()])
    .onConflictDoUpdate({
      target: products.gtin,
      set: {
        name: sql`excluded.name`,
        brandId: sql`excluded.brand_id`,
        imageUrl: sql`excluded.image_url`,
        kind: sql`excluded.kind`,
        updatedAt: new Date(),
      },
    });

  const originRows = [];
  for (const b of batch) {
    if (!byGtin.has(b.gtin) || !b.claim) continue;
    originRows.push({
      gtin: b.gtin,
      tier: b.claim.tier,
      confidence: b.claim.confidence,
      source: 'openfoodfacts',  // one claim row per product per upstream source
      evidence: String(b.claim.evidence).slice(0, 500),
      evidenceUrl: `${SOURCE.site}/product/${b.rawCode}`,
      verifiedAt: new Date(),
    });
  }

  if (originRows.length) {
    const byKey = new Map();
    for (const r of originRows) byKey.set(r.gtin, r);
    await db.insert(origins).values([...byKey.values()])
      .onConflictDoUpdate({
        target: [origins.gtin, origins.source],
        set: {
          tier: sql`excluded.tier`,
          confidence: sql`excluded.confidence`,
          evidence: sql`excluded.evidence`,
          verifiedAt: new Date(),
        },
      });
  }

  return byGtin.size;
}

async function main() {
  console.log(`Source: ${sourceKey} (${SOURCE.kind})`);
  console.log(`Streaming ${SOURCE.url}`);
  console.log('Filtering to Canada in flight — the archive is never written to disk.\n');

  const res = await fetch(SOURCE.url, { headers: { 'User-Agent': USER_AGENT } });
  if (!res.ok) throw new Error(`Download failed: HTTP ${res.status}`);

  const gunzip = createGunzip();
  pipeline(Readable.fromWeb(res.body), gunzip).catch((e) => {
    console.error('Stream failed:', e.message);
    process.exit(1);
  });

  const rl = readline.createInterface({ input: gunzip, crlfDelay: Infinity });

  let header = null;
  let idx = {};
  let scanned = 0;
  let matched = 0;
  let written = 0;
  let batch = [];
  const started = Date.now();

  for await (const line of rl) {
    if (!header) {
      header = line.split('\t');
      for (const f of FIELDS) idx[f] = header.indexOf(f);
      const missing = FIELDS.filter((f) => idx[f] === -1);
      if (missing.length) throw new Error(`Export is missing columns: ${missing.join(', ')}`);
      continue;
    }

    scanned++;
    const cells = line.split('\t');
    const get = (f) => (idx[f] >= 0 ? (cells[idx[f]] || '').trim() : '');

    // Canada filter. countries_en is a comma-separated English country list.
    if (!/(^|,)\s*Canada\s*(,|$)/i.test(get('countries_en'))) continue;

    const rawCode = get('code');
    const name = get('product_name');
    if (!rawCode || !name) continue;

    matched++;
    const off = {
      origins: get('origins'),
      origin_en: get('origins_en'),
      manufacturing_places: get('manufacturing_places'),
      labels_tags: get('labels_tags').split(',').filter(Boolean),
    };
    const claims = claimsFromOFF(off).filter((c) => c.confidence >= CLAIM_FLOOR);
    const claim = claims.length
      ? claims.reduce((a, b) => (b.confidence > a.confidence ? b : a))
      : null;

    batch.push({
      gtin: toGtin14(rawCode),
      rawCode,
      name: name.slice(0, 300),
      brandName: get('brands').split(',')[0].trim(),
      category: get('categories_en').split(',')[0].trim() || null,
      quantity: get('quantity') || null,
      imageUrl: get('image_url') || null,
      claim,
    });

    if (batch.length >= BATCH) {
      written += await flush(batch);
      batch = [];
      const mins = ((Date.now() - started) / 60000).toFixed(1);
      console.log(`  scanned ${scanned.toLocaleString()} | Canada ${matched.toLocaleString()} | written ${written.toLocaleString()} | ${mins}m`);
    }

    if (matched >= maxRows) break;
  }

  written += await flush(batch);
  rl.close();

  console.log(`\nDone. Scanned ${scanned.toLocaleString()} rows, ${matched.toLocaleString()} Canadian, ${written.toLocaleString()} written.`);
}

main().catch((e) => {
  console.error('Ingest failed:', e.message);
  process.exit(1);
});
