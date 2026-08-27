import { NextResponse } from 'next/server';
import { sql } from 'drizzle-orm';
import { db } from '@/db';
import { PRODUCT_KINDS } from '@/db/schema';
import {
  TIER_LABEL, TIER_RANK, CLAIM_FLOOR, CANADIAN_TIERS,
  tierRankCaseSql, isCanadian, explainConfidence, TIER_EXPLAINER,
} from '@/lib/origin';

// Never prerender — results depend on the query string.
export const dynamic = 'force-dynamic';

const Q_RE = /^[\p{L}\p{N}\s'’&.,-]{1,100}$/u;
const TIERS = new Set(Object.keys(TIER_RANK));
const MAX_LIMIT = 48;
const KINDS = new Set(PRODUCT_KINDS);

export async function GET(request) {
  const params = request.nextUrl.searchParams;
  const q = (params.get('q') || '').trim();
  const tier = params.get('tier');
  const canadianOnly = params.get('canadian') === '1';
  const kind = params.get('kind');
  const limit = Math.min(Math.max(Number(params.get('limit')) || 24, 1), MAX_LIMIT);
  const offset = Math.max(Number(params.get('offset')) || 0, 0);

  if (q && !Q_RE.test(q)) {
    return NextResponse.json({ error: 'Invalid query' }, { status: 400 });
  }
  if (tier && !TIERS.has(tier)) {
    return NextResponse.json({ error: 'Invalid tier' }, { status: 400 });
  }
  if (kind && !KINDS.has(kind)) {
    return NextResponse.json({ error: 'Invalid kind' }, { status: 400 });
  }

  // Winning claim per product, chosen in the database. DISTINCT ON keeps one
  // row per GTIN ordered by tier rank then confidence — the same precedence
  // resolveVerdict() applies in JS, driven by the same TIER_RANK constant.
  const rank = sql.raw(tierRankCaseSql('o.tier'));

  // Tier filtering MUST happen before LIMIT. Filtering in JS afterwards meant
  // "Canadian only" returned whatever fraction of an arbitrary 24 rows
  // qualified — sometimes none, while thousands of matches existed.
  // Build the IN list one placeholder at a time. Passing a JS array to Drizzle
  // expands it as a row constructor -- `= ANY(($2, $3, $4))` -- which is not
  // valid SQL. sql.join keeps each value a separate bound parameter.
  const canadianList = sql.join(CANADIAN_TIERS.map((t) => sql`${t}`), sql`, `);

  const tierFilter = tier
    ? sql`AND COALESCE(best.tier, 'unknown') = ${tier}`
    : canadianOnly
      ? sql`AND COALESCE(best.tier, 'unknown') IN (${canadianList})`
      : sql``;

  // Which Open*Facts database the product came from: food, beauty (skin care,
  // body, hygiene) or household.
  const kindFilter = kind ? sql`AND p.kind = ${kind}` : sql``;

  const rows = await db.execute(sql`
    WITH best AS (
      SELECT DISTINCT ON (o.gtin)
             o.gtin, o.tier, o.confidence, o.source, o.evidence, o.evidence_url
      FROM origins o
      WHERE o.confidence >= ${CLAIM_FLOOR}
      ORDER BY o.gtin, ${rank} DESC, o.confidence DESC
    )
    SELECT p.gtin, p.name, p.image_url, p.quantity, p.category, p.kind,
           b.name AS brand, b.ownership,
           COALESCE(best.tier, 'unknown') AS tier,
           COALESCE(best.confidence, 0) AS confidence,
           best.evidence, best.evidence_url, best.source,
           -- Total matching rows, so the UI can page without a second query.
           count(*) OVER() AS total
    FROM products p
    LEFT JOIN brands b ON b.id = p.brand_id
    LEFT JOIN best ON best.gtin = p.gtin
    WHERE ${q ? sql`(p.name % ${q} OR p.name ILIKE ${'%' + q + '%'})` : sql`TRUE`}
    ${kindFilter}
    ${tierFilter}
    ORDER BY ${q ? sql`similarity(p.name, ${q}) DESC` : sql`p.updated_at DESC`}, p.gtin
    LIMIT ${limit} OFFSET ${offset}
  `);

  const list = rows.rows ?? rows;
  const total = list.length ? Number(list[0].total) : 0;

  const results = list.map((r) => ({
    gtin: r.gtin,
    name: r.name,
    brand: r.brand,
    imageUrl: r.image_url,
    quantity: r.quantity,
    category: r.category,
    kind: r.kind,
    ownership: r.ownership || 'unknown',
    tier: r.tier,
    tierLabel: TIER_LABEL[r.tier],
    confidence: Number(Number(r.confidence).toFixed(2)),
    canadian: isCanadian(r.tier),
    evidence: r.evidence,
    evidenceUrl: r.evidence_url,
    source: r.source,
    explainer: TIER_EXPLAINER[r.tier],
    // Why this score and not a higher one — so the user never has to guess
    // what "55% confidence" is measuring.
    confidenceReason: explainConfidence({
      tier: r.tier,
      confidence: Number(r.confidence),
      evidence: r.evidence,
      source: r.source,
    }),
  }));

  return NextResponse.json({
    total,
    offset,
    limit,
    hasMore: offset + results.length < total,
    results,
  });
}
