import { NextResponse } from 'next/server';
import { sql } from 'drizzle-orm';
import { db } from '@/db';
import { resolveVerdict, TIER_LABEL, isCanadian } from '@/lib/origin';

// Never prerender — results depend on the query string.
export const dynamic = 'force-dynamic';

const Q_RE = /^[\p{L}\p{N}\s'’&.,-]{1,100}$/u;
const TIERS = new Set(['product_of_canada', 'made_in_canada', 'made_in_canada_imported', 'prepared_in_canada', 'foreign', 'unknown']);

export async function GET(request) {
  const params = request.nextUrl.searchParams;
  const q = (params.get('q') || '').trim();
  const tier = params.get('tier');
  const canadianOnly = params.get('canadian') === '1';
  const limit = Math.min(Number(params.get('limit')) || 24, 50);

  if (q && !Q_RE.test(q)) {
    return NextResponse.json({ error: 'Invalid query' }, { status: 400 });
  }
  if (tier && !TIERS.has(tier)) {
    return NextResponse.json({ error: 'Invalid tier' }, { status: 400 });
  }

  // Trigram similarity when searching, most-recent when browsing.
  // Aggregating origins as JSON avoids an N+1 round-trip per product — which
  // matters a lot on neon-http, where every query is its own HTTP request.
  const rows = await db.execute(sql`
    SELECT p.gtin, p.name, p.image_url, p.quantity, p.category,
           b.name AS brand, b.ownership,
           COALESCE(
             json_agg(json_build_object(
               'tier', o.tier, 'confidence', o.confidence,
               'source', o.source, 'evidence', o.evidence, 'evidenceUrl', o.evidence_url
             )) FILTER (WHERE o.id IS NOT NULL), '[]'
           ) AS claims
    FROM products p
    LEFT JOIN brands b ON b.id = p.brand_id
    LEFT JOIN origins o ON o.gtin = p.gtin
    WHERE ${q ? sql`(p.name % ${q} OR p.name ILIKE ${'%' + q + '%'})` : sql`TRUE`}
    GROUP BY p.gtin, p.name, p.image_url, p.quantity, p.category, b.name, b.ownership
    ORDER BY ${q ? sql`similarity(p.name, ${q}) DESC` : sql`p.updated_at DESC`}
    LIMIT ${limit}
  `);

  let results = (rows.rows ?? rows).map((r) => {
    const verdict = resolveVerdict(r.claims);
    return {
      gtin: r.gtin,
      name: r.name,
      brand: r.brand,
      imageUrl: r.image_url,
      quantity: r.quantity,
      category: r.category,
      ownership: r.ownership || 'unknown',
      tier: verdict.tier,
      tierLabel: TIER_LABEL[verdict.tier],
      confidence: Number(verdict.confidence.toFixed(2)),
      canadian: isCanadian(verdict.tier),
      claims: r.claims,
    };
  });

  // Filter after resolution — the verdict isn't a stored column.
  if (tier) results = results.filter((r) => r.tier === tier);
  if (canadianOnly) results = results.filter((r) => r.canadian);

  return NextResponse.json({ count: results.length, results });
}
