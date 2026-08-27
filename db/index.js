import { neon } from '@neondatabase/serverless';
import { drizzle } from 'drizzle-orm/neon-http';
import * as schema from './schema';

let _db = null;

function getDb() {
  if (_db) return _db;
  const url = process.env.DATABASE_URL;
  if (!url) {
    throw new Error('DATABASE_URL missing. Copy .env.example -> .env.local and paste your Neon POOLED connection string.');
  }
  // neon-http: one HTTP round-trip per query, no long-lived socket. This is what
  // keeps Vercel serverless from exhausting Postgres connections — the URL must
  // be the *-pooler* one from the Neon dashboard.
  _db = drizzle(neon(url), { schema });
  return _db;
}

/**
 * Lazy proxy. Building must not require a live database: `next build` evaluates
 * route modules to collect config, and a top-level throw there fails the whole
 * build on any machine without .env.local (CI, a fresh clone, Vercel preview).
 */
export const db = new Proxy({}, {
  get: (_t, prop) => {
    const target = getDb();
    const value = target[prop];
    return typeof value === 'function' ? value.bind(target) : value;
  },
});

export * from './schema';
