/**
 * Open Food Facts -> Neon ingest, VIA THE SEARCH API.
 *
 * SUPERSEDED by scripts/ingest-off-bulk.js for full loads. This path cannot
 * reach the whole dataset: the v2 API blocks deep pagination (401/503 past
 * roughly page 10) and the newer search service caps at Elasticsearch's
 * 10,000-result window. Kept because it is useful for small targeted top-ups
 * and for testing the classifier against live records.
 *
 * Why OFF first: open licence (ODbL), no ToS risk, and it already carries the
 * origin fields the whole app depends on. Retailer scrapers come later and only
 * ever fill price/stock, never origin.
 *
 * Polite by construction: OFF caps search at ~10 req/min. We sleep between
 * pages and send a real User-Agent. Do not lower REQUEST_DELAY_MS — getting the
 * project IP-banned from OFF costs you the entire dataset.
 *
 *   npm run ingest              # resume from checkpoint
 *   npm run ingest -- --reset   # start over
 *   npm run ingest -- --pages 5 # smoke test
 */
import { neon } from '@neondatabase/serverless';
import { drizzle } from 'drizzle-orm/neon-http';
import { sql } from 'drizzle-orm';
import fs from 'node:fs';
import * as schema from '../db/schema.js';
import { claimsFromOFF, ownershipFromGtin } from '../lib/origin.js';

/** Must match the floor in resolveVerdict(). */
const CLAIM_FLOOR = 0.3;

const { products, brands, origins } = schema;

const CONTACT = process.env.OFF_CONTACT || 'wellfifa22@gmail.com';
const USER_AGENT = `CanadianCheck/0.1 (${CONTACT})`;
const PAGE_SIZE = 100;
const REQUEST_DELAY_MS = 6500;   // ~9 req/min, under OFF's 10/min search cap
const STATE_FILE = new URL('../.ingest-state.json', import.meta.url);

const FIELDS = [
  'code', 'product_name', 'brands', 'categories', 'quantity', 'image_url',
  'origins', 'origin', 'labels_tags', 'manufacturing_places', 'countries_tags',
].join(',');

const args = process.argv.slice(2);
const maxPages = Number(args[args.indexOf('--pages') + 1]) || Infinity;
const reset = args.includes('--reset');

const dbUrl = process.env.DATABASE_URL_UNPOOLED || process.env.DATABASE_URL;
if (!dbUrl) throw new Error('DATABASE_URL missing — create .env.local from .env.example');
const db = drizzle(neon(dbUrl), { schema });

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

function loadState() {
  if (reset) return { page: 1, seen: 0 };
  try { return JSON.parse(fs.readFileSync(STATE_FILE, 'utf8')); }
  catch { return { page: 1, seen: 0 }; }
}
const saveState = (s) => fs.writeFileSync(STATE_FILE, JSON.stringify(s, null, 2));

const slugify = (s) => String(s).toLowerCase().trim()
  .replace(/[^\p{L}\p{N}]+/gu, '-').replace(/^-|-$/g, '').slice(0, 80);

/** Normalise to GTIN-14 so 8/12/13-digit barcodes all match the same product. */
const toGtin14 = (code) => String(code).replace(/\D/g, '').padStart(14, '0');

async function fetchPage(page) {
  const url = `https://world.openfoodfacts.org/api/v2/search`
    + `?countries_tags_en=Canada&fields=${FIELDS}`
    + `&page_size=${PAGE_SIZE}&page=${page}`;

  const MAX_ATTEMPTS = 6;
  for (let attempt = 1; attempt <= MAX_ATTEMPTS; attempt++) {
    const res = await fetch(url, { headers: { 'User-Agent': USER_AGENT, Accept: 'application/json' } });
    if (res.ok) return res.json();

    // 429 = we were too fast, back off hard. 5xx = OFF is having a bad day,
    // which it regularly does; exponential backoff rather than a linear ramp,
    // because a struggling upstream needs real breathing room.
    let wait;
    if (res.status === 429) wait = 60_000 * attempt;
    else if (res.status >= 500) wait = Math.min(2 ** attempt * 5_000, 120_000);
    else wait = 5_000 * attempt;

    console.warn(`  page ${page} -> HTTP ${res.status}, retry ${attempt}/${MAX_ATTEMPTS} in ${wait / 1000}s`);
    await sleep(wait);
  }
  // Resume state is already saved, so re-running picks up from this page.
  throw new Error(`page ${page} failed after ${MAX_ATTEMPTS} attempts — OFF may be down. Re-run to resume.`);
}

const brandCache = new Map();
async function upsertBrand(name) {
  if (!name) return null;
  const first = String(name).split(',')[0].trim();
  if (!first) return null;
  const slug = slugify(first);
  if (!slug) return null;
  if (brandCache.has(slug)) return brandCache.get(slug);

  const [row] = await db.insert(brands)
    .values({ name: first, slug })
    .onConflictDoUpdate({ target: brands.slug, set: { name: first } })
    .returning({ id: brands.id });

  brandCache.set(slug, row.id);
  return row.id;
}

async function ingestPage(items) {
  let written = 0;

  for (const it of items) {
    if (!it.code || !it.product_name) continue;
    const gtin = toGtin14(it.code);
    const brandId = await upsertBrand(it.brands);

    await db.insert(products).values({
      gtin,
      name: String(it.product_name).slice(0, 300),
      brandId,
      brandRaw: it.brands || null,
      category: (it.categories || '').split(',')[0]?.trim() || null,
      quantity: it.quantity || null,
      imageUrl: it.image_url || null,
      updatedAt: new Date(),
    }).onConflictDoUpdate({
      target: products.gtin,
      set: { name: String(it.product_name).slice(0, 300), brandId, updatedAt: new Date() },
    });

    // Collapse OFF's several fields into ONE best claim for source
    // 'openfoodfacts', so re-running ingest never duplicates rows.
    // Only persist claims that can actually influence a verdict. Anything below
    // resolveVerdict's floor is a dead row: it never wins, and storage is capped
    // at 0.5 GB on the free plan.
    const claims = claimsFromOFF(it).filter((c) => c.confidence >= CLAIM_FLOOR);
    if (claims.length) {
      const best = claims.reduce((a, b) => (b.confidence > a.confidence ? b : a));
      await db.insert(origins).values({
        gtin,
        tier: best.tier,
        confidence: best.confidence,
        source: 'openfoodfacts',
        evidence: String(best.evidence).slice(0, 500),
        evidenceUrl: `https://world.openfoodfacts.org/product/${it.code}`,
        verifiedAt: new Date(),
      }).onConflictDoUpdate({
        target: [origins.gtin, origins.source],
        // Evidence MUST be refreshed too. It is the text shown in the "Why?"
        // panel, so leaving it stale means the UI justifies a new verdict with
        // the old verdict's reasoning.
        set: {
          tier: best.tier,
          confidence: best.confidence,
          evidence: String(best.evidence).slice(0, 500),
          verifiedAt: new Date(),
        },
      });
    }

    // Ownership hint only — deliberately NOT written to the origins table.
    const own = ownershipFromGtin(gtin);
    if (own.ownership === 'canadian' && brandId) {
      await db.update(brands)
        .set({ ownership: 'canadian', notes: own.evidence })
        .where(sql`${brands.id} = ${brandId} AND ${brands.ownership} = 'unknown'`);
    }

    written++;
  }
  return written;
}

async function main() {
  const state = loadState();
  console.log(`OFF ingest starting at page ${state.page} (${state.seen} products so far)`);
  let pagesDone = 0;

  while (pagesDone < maxPages) {
    const data = await fetchPage(state.page);
    const items = data.products || [];
    if (!items.length) { console.log('No more products. Done.'); break; }

    const n = await ingestPage(items);
    state.seen += n;
    state.page += 1;
    pagesDone += 1;
    saveState(state);

    const total = data.count ? ` / ~${data.count}` : '';
    console.log(`page ${state.page - 1}: +${n} products (${state.seen}${total})`);

    await sleep(REQUEST_DELAY_MS);
  }
  console.log(`Finished. ${state.seen} products ingested. Resume token saved.`);
}

main().catch((e) => { console.error(e); process.exit(1); });
