/**
 * Retention job. `listings` is the only table that grows without bound and
 * Neon's free tier caps at 0.5 GB. Run weekly (GitHub Action / cron).
 */
import { neon } from '@neondatabase/serverless';
import { drizzle } from 'drizzle-orm/neon-http';
import { sql } from 'drizzle-orm';
import * as schema from '../db/schema.js';

const RETENTION_DAYS = Number(process.env.LISTING_RETENTION_DAYS || 90);
const db = drizzle(neon(process.env.DATABASE_URL_UNPOOLED || process.env.DATABASE_URL), { schema });

const res = await db.execute(
  sql`DELETE FROM listings WHERE scraped_at < now() - (${RETENTION_DAYS} || ' days')::interval`
);
console.log(`Pruned listings older than ${RETENTION_DAYS}d.`, res.rowCount ?? '');
