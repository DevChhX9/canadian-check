# Canadian Check

Find out whether a product sold in Canada is *actually* Canadian — and at which
of the four CFIA tiers.

## Why four tiers, not a checkmark

| Tier | Legal meaning |
|---|---|
| **Product of Canada** | ≥98% Canadian ingredients, processing and labour |
| **Made in Canada** | Last substantial transformation in Canada, ≥51% Canadian production cost |
| **Made in Canada (imported ingredients)** | Same, but CFIA requires the qualifier |
| **Prepared in Canada** | Packaged or assembled here only |

Ownership is a **separate axis**. A Canadian-owned brand can sell imported goods.

> **The barcode trap:** GTIN prefixes `754`/`755` mean the company registered with
> GS1 Canada — *not* that the product was made in Canada. `lib/origin.js` keeps
> this strictly on the ownership axis. Do not "simplify" that.

## Stack

- Next.js 16 (App Router, JS) — Vercel
- Neon serverless Postgres + Drizzle ORM
- Open Food Facts (ODbL) as the origin dataset

## Setup

1. Create a Neon project at <https://neon.com> — pick region **AWS US East 2 (Ohio)**
   — Neon has no Canadian region, and Ohio is the lowest-latency option for
   southern Ontario. The region cannot be changed later without a dump/restore.
2. Copy both connection strings into `.env.local`:

```bash
cp .env.example .env.local
```

   `DATABASE_URL` must be the **pooled** one (host contains `-pooler`).
   `DATABASE_URL_UNPOOLED` is the direct one, used only by ingest scripts.

3. Create the tables and indexes:

```bash
npm run db:push
```

```bash
npm run db:index
```

4. Load data. Streams OFF's 1.19 GB gzipped export, filters to Canada in
   flight, and never writes the archive to disk:

```bash
npm run ingest
```

   Try a slice first if you want to see it work:

```bash
node --env-file=.env.local scripts/ingest-off-bulk.js --limit 5000
```

   Upserts are idempotent, so an interrupted run resumes by re-running.

   > The older `npm run ingest:search` hits the search API instead. It cannot
   > load the full dataset - OFF blocks deep pagination past roughly page 10,
   > and its newer search service caps at a 10,000-result window - so it is
   > only useful for small targeted top-ups.

5. Run it:

```bash
npm run dev
```

## Neon free-tier budget

100 CU-hours/month, 0.5 GB storage, compute sleeps after 5 min idle.

- **Do not** cron-ping to stay warm — 24/7 at 0.25 CU needs ~182 CU-hours and
  you'd be cut off around day 16.
- Cap the compute ceiling in the Neon dashboard. Autoscale to 2 CU burns quota
  **8× faster**, and a bulk ingest will happily do that.
- `listings` is the table that eats storage. Run the retention job weekly:

```bash
npm run prune
```

## Data sources, in order of preference

1. **Open Food Facts** — open licence, has origin fields. Zero legal risk. *(wired)*
2. **GS1 Canada prefixes** — ownership signal only. *(wired)*
3. **CFIA licence/recall registries** — confirms Canadian facilities. *(todo)*
4. **Retailer storefront APIs** — price and stock only, never origin. *(todo)*

> Retailer terms of service prohibit scraping, and Loblaws/Walmart/Costco run
> bot detection. Scrapers are a pluggable source for price/availability only —
> the origin dataset never depends on them, so a blocked scraper degrades the
> app instead of breaking it.

## Layout

```
app/
  page.js                    search UI
  api/products/route.js      GET ?q=&tier=&canadian=1
  api/lookup/[gtin]/route.js GET barcode lookup — mobile hot path
components/                  ProductCard (+ paired .css)
db/schema.js                 brands, products, origins, listings, submissions
lib/origin.js                CFIA tier classification — the core logic
scripts/
  ingest-off.js              resumable, rate-limited OFF ingest
  post-migrate.js            pg_trgm extension + GIN indexes
  prune-listings.js          90-day retention
```

## Next

- Expo mobile app consuming `/api/lookup/[gtin]` via `expo-camera`
- User label-photo submissions (`submissions` table exists, no UI yet)
- Loblaws price scraper
