/**
 * Runs AFTER `drizzle-kit push`. Adds what Drizzle's schema DSL can't express:
 * the pg_trgm extension and the trigram GIN index that makes fuzzy product
 * search fast. Without this, name search does a seq scan over every row.
 */
import { neon } from '@neondatabase/serverless';
const sql = neon(process.env.DATABASE_URL_UNPOOLED || process.env.DATABASE_URL);

await sql`CREATE EXTENSION IF NOT EXISTS pg_trgm`;
await sql`CREATE INDEX IF NOT EXISTS products_name_trgm_idx ON products USING gin (name gin_trgm_ops)`;
await sql`CREATE INDEX IF NOT EXISTS brands_name_trgm_idx ON brands USING gin (name gin_trgm_ops)`;
console.log('pg_trgm + GIN indexes ready.');
