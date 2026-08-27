import {
  pgTable, text, integer, timestamp, real, boolean,
  index, uniqueIndex, serial, jsonb,
} from 'drizzle-orm/pg-core';

/**
 * ORIGIN TIERS, mirror CFIA labelling rules exactly.
 * Do not collapse these into a boolean. "Is it Canadian?" has four legally
 * distinct answers and users will (correctly) call out any app that fakes it.
 */
export const ORIGIN_TIERS = /** @type {const} */ ([
  'product_of_canada',      // >=98% Canadian ingredients + labour
  'made_in_canada',         // last substantial transformation in CA, >=51% Cdn cost
  'made_in_canada_imported',// same, but qualifier "from imported ingredients"
  'prepared_in_canada',     // packaged/assembled only
  'foreign',                // confirmed made elsewhere
  'unknown',                // no evidence yet, the honest default
]);

export const OWNERSHIP = /** @type {const} */ ([
  'canadian',            // Cdn-owned and Cdn-HQ
  'canadian_subsidiary', // operates in CA, foreign parent
  'foreign',
  'unknown',
]);

export const brands = pgTable('brands', {
  id: serial('id').primaryKey(),
  name: text('name').notNull(),
  slug: text('slug').notNull(),
  parentCompany: text('parent_company'),
  ownership: text('ownership').notNull().default('unknown'),
  hqCountry: text('hq_country'),
  notes: text('notes'),
}, (t) => [
  uniqueIndex('brands_slug_idx').on(t.slug),
]);

/**
 * Which Open*Facts database a product came from. They are separate databases
 * with identical schemas: food is Open Food Facts, beauty is Open Beauty Facts
 * (skin care, body, hygiene), household is Open Products Facts.
 */
export const PRODUCT_KINDS = /** @type {const} */ ([
  'food', 'beauty', 'household',
  // Discovered from a retailer sitemap, which says nothing about what the
  // product is. Honest placeholder until an enrichment pass classifies it.
  'unknown',
]);

export const products = pgTable('products', {
  // GTIN-14, left-padded. Storing as text keeps leading zeros, never use bigint here.
  gtin: text('gtin').primaryKey(),
  name: text('name').notNull(),
  brandId: integer('brand_id').references(() => brands.id),
  brandRaw: text('brand_raw'),
  category: text('category'),
  quantity: text('quantity'),
  imageUrl: text('image_url'),
  // Defaults to 'food' so the 117k rows already ingested stay correct.
  kind: text('kind').notNull().default('food'),
  updatedAt: timestamp('updated_at', { withTimezone: true }).defaultNow(),
}, (t) => [
  index('products_brand_idx').on(t.brandId),
  index('products_category_idx').on(t.category),
  index('products_kind_idx').on(t.kind),
]);

/**
 * Evidence table, not a verdict table. One row per claim per source, so the UI
 * can show *why* something is flagged Canadian. Trust is the product.
 */
export const origins = pgTable('origins', {
  id: serial('id').primaryKey(),
  gtin: text('gtin').notNull().references(() => products.gtin, { onDelete: 'cascade' }),
  tier: text('tier').notNull().default('unknown'),
  // 0..1, how much we trust this single claim. Aggregated at read time.
  confidence: real('confidence').notNull().default(0.5),
  source: text('source').notNull(),        // 'openfoodfacts' | 'gs1' | 'user' | 'label_text'
  evidence: text('evidence'),              // raw string that justified the tier
  evidenceUrl: text('evidence_url'),
  verifiedAt: timestamp('verified_at', { withTimezone: true }).defaultNow(),
}, (t) => [
  index('origins_gtin_idx').on(t.gtin),
  uniqueIndex('origins_gtin_source_idx').on(t.gtin, t.source),
]);

/**
 * Retailer price/stock. Deliberately isolated from `origins` so a dead scraper
 * never corrupts the origin dataset.
 * PRUNE THIS TABLE, 90d retention. It is what will blow the 0.5GB Neon cap.
 */
export const listings = pgTable('listings', {
  id: serial('id').primaryKey(),
  gtin: text('gtin').notNull().references(() => products.gtin, { onDelete: 'cascade' }),
  retailer: text('retailer').notNull(),   // 'loblaws' | 'walmart' | 'nofrills' | ...
  storeId: text('store_id'),
  priceCents: integer('price_cents'),
  inStock: boolean('in_stock'),
  url: text('url'),
  scrapedAt: timestamp('scraped_at', { withTimezone: true }).defaultNow(),
}, (t) => [
  index('listings_gtin_idx').on(t.gtin),
  index('listings_scraped_idx').on(t.scrapedAt),
  // One row per product per retailer per store, so re-running an assortment
  // pass updates in place instead of piling up duplicates.
  uniqueIndex('listings_gtin_retailer_idx').on(t.gtin, t.retailer, t.storeId),
]);

/** User-submitted label photos. Moderation queue, never trusted directly. */
export const submissions = pgTable('submissions', {
  id: serial('id').primaryKey(),
  gtin: text('gtin').notNull(),
  claimedTier: text('claimed_tier'),
  imageUrl: text('image_url'),
  status: text('status').notNull().default('pending'), // pending|approved|rejected
  meta: jsonb('meta'),
  createdAt: timestamp('created_at', { withTimezone: true }).defaultNow(),
}, (t) => [
  index('submissions_status_idx').on(t.status),
]);
