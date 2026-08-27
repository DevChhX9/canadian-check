/**
 * Retailer assortment from published sitemaps.
 *
 * WHAT THIS DOES NOT DO: it does not scrape product pages. Loblaw properties
 * sit behind Akamai and return 403 to non-browser clients, and defeating that
 * is not something this project does. It turns out not to matter, because the
 * sitemaps carry the barcode in the URL:
 *
 *   /cocoa-butter-swivel/p/BB_010181000058?variantCode=010181000058
 *
 * So assortment (which barcodes a retailer actually sells) comes from files the
 * retailer publishes for crawlers, explicitly permitted by robots.txt, at a
 * cost of six HTTP requests. Prices still require rendering a page and are out
 * of scope here.
 *
 * Scope discipline: this writes to `listings` ONLY. Retailer data never touches
 * `origins`, so a retailer blocking us degrades availability data and leaves
 * the origin dataset untouched.
 *
 *   node --env-file=.env.local scripts/scrape-retailer.js
 *   node --env-file=.env.local scripts/scrape-retailer.js --retailer foodbasics
 *   node --env-file=.env.local scripts/scrape-retailer.js --create-missing
 */
import { neon } from '@neondatabase/serverless';
import { drizzle } from 'drizzle-orm/neon-http';
import { sql, inArray } from 'drizzle-orm';
import * as schema from '../db/schema.js';

const { products, listings } = schema;

const RETAILERS = {
  shoppers: {
    name: 'shoppers',
    sitemap: 'https://www.shoppersdrugmart.ca/sitemap.xml',
    productFile: /Product-en-CAD/i,
    // /simply-ageless-foundation/p/HQ85?variantCode=008100003501
    gtinFrom: /variantCode=(\d{8,14})/,
  },
  foodbasics: {
    name: 'foodbasics',
    sitemap: 'https://www.foodbasics.ca/sitemap.xml',
    productFile: /sitemap-ecomm/i,
    // /aisles/baby/food-formula/cereal/oat-baby-cereal/p/065000138207
    gtinFrom: /\/p\/(\d{8,14})/,
  },
};

/*
 * Checked and NOT usable, recorded so nobody repeats the search:
 *
 *   loblaws.ca    one sitemap, 1552 urls, all category pages, no products.
 *   nofrills.ca   identical to loblaws; same platform.
 *   metro.ca      sitemap-ecomm-*.xml is a valid but empty <urlset>.
 *   walmart.ca    publishes category sitemaps only.
 *   pharmaprix.ca points at the Shoppers product sitemaps, so no new products.
 *
 * The Loblaw grocery banners run a different platform from Shoppers and expose
 * no product URLs to crawlers. Their assortment would need product pages
 * rendered, which sit behind Akamai, so it is a different decision entirely.
 */

const UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 '
  + '(KHTML, like Gecko) Chrome/126.0 Safari/537.36';

const BATCH = 500;
const REQUEST_DELAY_MS = 2000;  // these are static files, but stay unhurried

const args = process.argv.slice(2);
const key = args.includes('--retailer') ? args[args.indexOf('--retailer') + 1] : 'shoppers';
const createMissing = args.includes('--create-missing');
const RETAILER = RETAILERS[key];
if (!RETAILER) {
  console.error(`Unknown --retailer "${key}". Options: ${Object.keys(RETAILERS).join(', ')}`);
  process.exit(1);
}

const db = drizzle(neon(process.env.DATABASE_URL_UNPOOLED || process.env.DATABASE_URL), { schema });
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

async function get(url) {
  const res = await fetch(url, { headers: { 'User-Agent': UA, Accept: 'application/xml,text/xml,*/*' } });
  if (!res.ok) throw new Error(`${url} returned HTTP ${res.status}`);
  return res.text();
}

const locsOf = (xml) => [...xml.matchAll(/<loc>([^<]+)<\/loc>/g)].map((m) => m[1]);

/** Turn a URL slug into something readable, for stub rows only. */
function nameFromSlug(url) {
  const slug = (url.match(/^https?:\/\/[^/]+\/([^/]+)\/p\//) || [])[1] || '';
  const words = decodeURIComponent(slug).replace(/-/g, ' ').trim();
  if (!words) return null;
  return words.replace(/\b\w/g, (c) => c.toUpperCase()).slice(0, 300);
}

async function flush(rows, stats) {
  if (!rows.length) return;

  // One row per GTIN per statement; Postgres rejects an ON CONFLICT that hits
  // the same target twice.
  const byGtin = new Map();
  for (const r of rows) byGtin.set(r.gtin, r);
  const batch = [...byGtin.values()];
  const gtins = batch.map((r) => r.gtin);

  // inArray, not `= ANY(${array})`: Drizzle expands a JS array into a row
  // constructor `($1, $2, ...)`, which is not valid SQL for ANY.
  const known = await db.select({ gtin: products.gtin })
    .from(products)
    .where(inArray(products.gtin, gtins));
  const knownSet = new Set(known.map((r) => r.gtin));

  if (createMissing) {
    const stubs = batch
      .filter((r) => !knownSet.has(r.gtin) && r.name)
      .map((r) => ({
        gtin: r.gtin,
        name: r.name,
        // 'unknown' is honest: the sitemap says nothing about what this is.
        // A later enrichment pass can classify these properly.
        kind: 'unknown',
        updatedAt: new Date(),
      }));

    if (stubs.length) {
      await db.insert(products).values(stubs).onConflictDoNothing({ target: products.gtin });
      stats.created += stubs.length;
      for (const s of stubs) knownSet.add(s.gtin);
    }
  } else {
    stats.skipped += batch.length - knownSet.size;
  }

  const rowsToWrite = batch
    .filter((r) => knownSet.has(r.gtin))
    .map((r) => ({
      gtin: r.gtin,
      retailer: RETAILER.name,
      storeId: 'national',   // no store granularity yet; NULL would break the unique index
      url: r.url,
      inStock: null,         // assortment, not availability. Prices need a rendered page.
      priceCents: null,
      scrapedAt: new Date(),
    }));

  if (!rowsToWrite.length) return;

  await db.insert(listings).values(rowsToWrite)
    .onConflictDoUpdate({
      target: [listings.gtin, listings.retailer, listings.storeId],
      set: { url: sql`excluded.url`, scrapedAt: new Date() },
    });

  stats.written += rowsToWrite.length;
}

async function main() {
  console.log(`Retailer: ${RETAILER.name}`);
  console.log('Reading published sitemaps only. No product pages are fetched.\n');

  const index = await get(RETAILER.sitemap);
  const files = locsOf(index).filter((u) => RETAILER.productFile.test(u));
  if (!files.length) throw new Error('No product sitemaps found in the index');
  console.log(`${files.length} product sitemap(s) found`);

  const stats = { seen: 0, written: 0, created: 0, skipped: 0 };
  const seenGtins = new Set();

  for (const [i, file] of files.entries()) {
    await sleep(REQUEST_DELAY_MS);
    const xml = await get(file);
    const urls = locsOf(xml);

    let batch = [];
    for (const url of urls) {
      const m = url.match(RETAILER.gtinFrom);
      if (!m) continue;
      const gtin = m[1].padStart(14, '0');
      if (seenGtins.has(gtin)) continue;   // same product listed under several slugs
      seenGtins.add(gtin);
      stats.seen++;
      batch.push({ gtin, url, name: nameFromSlug(url) });

      if (batch.length >= BATCH) { await flush(batch, stats); batch = []; }
    }
    await flush(batch, stats);

    console.log(`  sitemap ${i + 1}/${files.length}: ${stats.seen.toLocaleString()} barcodes seen, `
      + `${stats.written.toLocaleString()} listings written`);
  }

  console.log(`\nDone. ${stats.seen.toLocaleString()} unique barcodes, `
    + `${stats.written.toLocaleString()} listings written.`);
  if (createMissing) {
    console.log(`${stats.created.toLocaleString()} stub products created (kind='unknown').`);
  } else if (stats.skipped) {
    console.log(`${stats.skipped.toLocaleString()} barcodes skipped: not in products. `
      + 'Re-run with --create-missing to add them as stubs.');
  }
}

main().catch((e) => { console.error('Scrape failed:', e.message); process.exit(1); });
