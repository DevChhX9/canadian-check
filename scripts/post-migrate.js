/**
 * Runs AFTER `drizzle-kit push`. Adds what Drizzle's schema DSL can't express:
 * the pg_trgm extension, the trigram GIN indexes behind fuzzy search, and the
 * partial expression index that backs the "winning claim per product" CTE.
 */
import { neon } from '@neondatabase/serverless';
import { tierRankCaseSql, CLAIM_FLOOR } from '../lib/origin.js';

const sql = neon(process.env.DATABASE_URL_UNPOOLED || process.env.DATABASE_URL);

await sql`CREATE EXTENSION IF NOT EXISTS pg_trgm`;

// Fuzzy product/brand name search. Without these, every search is a seq scan.
await sql`CREATE INDEX IF NOT EXISTS products_name_trgm_idx ON products USING gin (name gin_trgm_ops)`;
await sql`CREATE INDEX IF NOT EXISTS brands_name_trgm_idx ON brands USING gin (name gin_trgm_ops)`;

// Default browse ordering (no search term).
await sql`CREATE INDEX IF NOT EXISTS products_updated_idx ON products (updated_at DESC)`;

/**
 * Matches the DISTINCT ON in /api/products exactly: same expression, same sort
 * direction, same partial predicate. Built from tierRankCaseSql so it stays in
 * lockstep with TIER_RANK — if the ranking changes, re-running this rebuilds
 * the index to match.
 */
const rank = tierRankCaseSql('tier');
// neon()'s default export is a tagged template only; .query() takes a plain
// string, which is what an interpolated DDL statement needs.
await sql.query('DROP INDEX IF EXISTS origins_best_idx');
await sql.query(`
  CREATE INDEX origins_best_idx
  ON origins (gtin, (${rank}) DESC, confidence DESC)
  WHERE confidence >= ${CLAIM_FLOOR}
`);

console.log('pg_trgm, trigram GIN, browse and best-claim indexes ready.');
