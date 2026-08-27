import dotenv from 'dotenv';

// `neon checkout` writes to .env.local, not .env — load it explicitly.
dotenv.config({ path: '.env.local' });

/** @type {import('drizzle-kit').Config} */
export default {
  schema: './db/schema.js',
  out: './drizzle',
  dialect: 'postgresql',
  dbCredentials: {
    // Migrations MUST use the direct (non-pooled) connection. PgBouncer in
    // transaction mode breaks DDL that relies on session state, and Neon's docs
    // call this out explicitly. The pooled URL is for the app only.
    url: process.env.DATABASE_URL_UNPOOLED || process.env.DATABASE_URL,
  },
  verbose: true,
  strict: true,
};
