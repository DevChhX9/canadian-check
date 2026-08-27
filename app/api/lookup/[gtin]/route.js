import { NextResponse } from 'next/server';
import { sql } from 'drizzle-orm';
import { db } from '@/db';
import {
  resolveVerdict, ownershipFromGtin, TIER_LABEL, TIER_EXPLAINER,
  isCanadian, explainConfidence,
} from '@/lib/origin';

export const dynamic = 'force-dynamic';

/** Barcode scan endpoint. This is the mobile app's hot path. */
export async function GET(_request, { params }) {
  const { gtin: raw } = await params;

  if (!/^\d{8,14}$/.test(raw || '')) {
    return NextResponse.json({ error: 'Barcode must be 8-14 digits' }, { status: 400 });
  }
  const gtin = raw.padStart(14, '0');

  const rows = await db.execute(sql`
    SELECT p.gtin, p.name, p.image_url, p.quantity, p.category,
           b.name AS brand, b.ownership, b.parent_company, b.hq_country,
           COALESCE(
             json_agg(json_build_object(
               'tier', o.tier, 'confidence', o.confidence,
               'source', o.source, 'evidence', o.evidence, 'evidenceUrl', o.evidence_url
             )) FILTER (WHERE o.id IS NOT NULL), '[]'
           ) AS claims
    FROM products p
    LEFT JOIN brands b ON b.id = p.brand_id
    LEFT JOIN origins o ON o.gtin = p.gtin
    WHERE p.gtin = ${gtin}
    GROUP BY p.gtin, p.name, p.image_url, p.quantity, p.category,
             b.name, b.ownership, b.parent_company, b.hq_country
  `);

  const r = (rows.rows ?? rows)[0];
  const gs1 = ownershipFromGtin(gtin);

  if (!r) {
    // Unknown product still returns 200 with a useful shell so the scanner can
    // offer "help us out — photograph the label" instead of showing an error.
    return NextResponse.json({
      found: false,
      gtin,
      tier: 'unknown',
      tierLabel: TIER_LABEL.unknown,
      explainer: TIER_EXPLAINER.unknown,
      confidenceReason: explainConfidence({}),
      gs1Hint: gs1.evidence ?? null,
      canSubmit: true,
    });
  }

  const verdict = resolveVerdict(r.claims);
  return NextResponse.json({
    found: true,
    gtin: r.gtin,
    name: r.name,
    brand: r.brand,
    imageUrl: r.image_url,
    quantity: r.quantity,
    category: r.category,
    tier: verdict.tier,
    tierLabel: TIER_LABEL[verdict.tier],
    explainer: TIER_EXPLAINER[verdict.tier],
    confidence: Number(verdict.confidence.toFixed(2)),
    confidenceReason: explainConfidence(verdict),
    canadian: isCanadian(verdict.tier),
    ownership: {
      status: r.ownership || 'unknown',
      parentCompany: r.parent_company,
      hqCountry: r.hq_country,
      // Surfaced separately so the UI never presents it as proof of origin.
      gs1Hint: gs1.evidence ?? null,
    },
    claims: r.claims,
  });
}
