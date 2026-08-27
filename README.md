# Canadian Check

**Live: https://canadian-check.vercel.app**

Find out whether a product sold in Canada is *actually* Canadian, and at which
of the four CFIA tiers.

117,468 products from Open Food Facts and Open Beauty Facts, 8,206 with real
origin evidence, cross-referenced against what Shoppers Drug Mart and Food
Basics actually stock.

## Why four tiers, not a checkmark

| Tier | Legal meaning |
|---|---|
| **Product of Canada** | ≥98% Canadian ingredients, processing and labour |
| **Made in Canada** | Last substantial transformation in Canada, ≥51% Canadian production cost |
| **Made in Canada (imported ingredients)** | Same, but CFIA requires the qualifier |
| **Prepared in Canada** | Packaged or assembled here only |

Ownership is a **separate axis**. A Canadian-owned brand can sell imported goods.

> **The barcode trap:** GTIN prefixes `754`/`755` mean the company registered with
> GS1 Canada, *not* that the product was made in Canada. `lib/origin.js` keeps
> this strictly on the ownership axis. Do not "simplify" that.

## Stack

- Next.js 16 (App Router, JS). Vercel
- Neon serverless Postgres + Drizzle ORM
- Open Food Facts (ODbL) as the origin dataset

## Setup

1. Create a Neon project at <https://neon.com>, pick region **AWS US East 2 (Ohio)**. Neon has no Canadian region, and Ohio is the lowest-latency option for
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

   > **Re-run `db:index` after every `db:push`.** Drizzle reconciles the
   > database to its schema file, and the pg_trgm / partial expression indexes
   > are not expressible there - so push silently DROPs them. Queries keep
   > working, just via sequential scans.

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

   Skin care, body and hygiene products live in a **separate database**, Open
   Beauty Facts, with an identical export schema. Household goods are in Open
   Products Facts:

```bash
node --env-file=.env.local scripts/ingest-off-bulk.js --source beauty
```

```bash
node --env-file=.env.local scripts/ingest-off-bulk.js --source household
```

   Each product stores which database it came from in `products.kind`, which
   is what the category tabs filter on.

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

- **Do not** cron-ping to stay warm, 24/7 at 0.25 CU needs ~182 CU-hours and
  you'd be cut off around day 16.
- Cap the compute ceiling in the Neon dashboard. Autoscale to 2 CU burns quota
  **8× faster**, and a bulk ingest will happily do that.
- `listings` is the table that eats storage. Run the retention job weekly:

```bash
npm run prune
```

## Tests

```bash
npm test
```

Covers `lib/origin.js`, which is the part that can be wrong without anyone
noticing: a verdict that is quietly too generous looks exactly like a correct
one. Several cases are regressions for bugs that actually shipped and are
marked as such, including the GS1 prefix being ownership rather than origin,
"Prepared in Canada" not counting as Canadian, and inferred claims clearing the
confidence floor.

## Deployment

Vercel, zero config. The one required setting is the database URL.

1. Push to GitHub, then import the repo at vercel.com/new
2. Add an environment variable named `DATABASE_URL`, set to the Neon **pooled**
   connection string, the one whose host contains `-pooler`
3. Deploy

`DATABASE_URL_UNPOOLED` is only used by the ingest and index scripts, which run
locally, so it does not need to exist in Vercel.

The Neon Vercel integration will wire both variables automatically if you would
rather not paste them.

> Neon's free plan sleeps the compute after 5 minutes idle, so the first request
> after a quiet period pays a cold start of roughly half a second. Every request
> after that is warm.

## Coverage reality

Of 117,468 Canadian food products, **only ~7% carry any origin evidence** -
`origins` is populated on 4.7% of rows and `manufacturing_places` on 6.1%.
Just 56 products in the entire Canadian dataset qualify as Product of Canada.

This is not a loading bug; the columns were verified directly against the
export. It means the user submission flow is the only realistic path to
coverage, and the search UI defaults to "Canadian only" so the landing view
shows the ~4,177 verified products rather than a wall of "Unverified".

## Data sources, in order of preference

1. **Open Food Facts**, open licence, has origin fields. Zero legal risk. *(wired)*
2. **GS1 Canada prefixes**, ownership signal only. *(wired)*
3. **CFIA licence/recall registries**, confirms Canadian facilities. *(todo)*
4. **Retailer storefront APIs**, price and stock only, never origin. *(todo)*

> Retailer terms of service prohibit scraping, and Loblaws/Walmart/Costco run
> bot detection. Scrapers are a pluggable source for price/availability only, > the origin dataset never depends on them, so a blocked scraper degrades the
> app instead of breaking it.

## Layout

```
app/
  page.js                    search UI
  api/products/route.js      GET ?q=&tier=&canadian=1
  api/lookup/[gtin]/route.js GET barcode lookup, mobile hot path
components/                  ProductCard (+ paired .css)
db/schema.js                 brands, products, origins, listings, submissions
lib/origin.js                CFIA tier classification, the core logic
scripts/
  ingest-off.js              resumable, rate-limited OFF ingest
  post-migrate.js            pg_trgm extension + GIN indexes
  prune-listings.js          90-day retention
```

## Next

- Expo mobile app consuming `/api/lookup/[gtin]` via `expo-camera`
- User label-photo submissions (`submissions` table exists, no UI yet)
- Loblaws price scraper
