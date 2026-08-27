import Link from 'next/link';
import { notFound } from 'next/navigation';
import { sql } from 'drizzle-orm';
import { db } from '@/db';
import {
  resolveVerdict, TIER_LABEL, TIER_EXPLAINER, isCanadian, explainConfidence,
} from '@/lib/origin';
import './product.css';

/*
 * Server rendered on purpose. The search page loads results client side, so a
 * crawler sees an empty grid and there is nothing to index. These pages are the
 * only content worth ranking: one page per product, answering the exact
 * question someone types into a search engine.
 */
export const revalidate = 86400;   // origin data changes rarely; cache for a day

const TIER_CLASS = {
  product_of_canada: 'tier--best',
  made_in_canada: 'tier--good',
  made_in_canada_imported: 'tier--mixed',
  prepared_in_canada: 'tier--weak',
  foreign: 'tier--no',
  unknown: 'tier--unknown',
};

async function getProduct(gtin) {
  if (!/^\d{8,14}$/.test(gtin || '')) return null;
  const padded = gtin.padStart(14, '0');

  const rows = await db.execute(sql`
    SELECT p.gtin, p.name, p.image_url, p.quantity, p.category, p.kind,
           b.name AS brand, b.ownership,
           COALESCE(
             json_agg(json_build_object(
               'tier', o.tier, 'confidence', o.confidence,
               'source', o.source, 'evidence', o.evidence, 'evidenceUrl', o.evidence_url
             )) FILTER (WHERE o.id IS NOT NULL), '[]'
           ) AS claims,
           COALESCE(
             json_agg(DISTINCT l.retailer) FILTER (WHERE l.retailer IS NOT NULL), '[]'
           ) AS retailers
    FROM products p
    LEFT JOIN brands b ON b.id = p.brand_id
    LEFT JOIN origins o ON o.gtin = p.gtin
    LEFT JOIN listings l ON l.gtin = p.gtin
    WHERE p.gtin = ${padded}
    GROUP BY p.gtin, p.name, p.image_url, p.quantity, p.category, p.kind,
             b.name, b.ownership
  `);

  const r = (rows.rows ?? rows)[0];
  if (!r) return null;

  const verdict = resolveVerdict(r.claims);
  return {
    ...r,
    verdict,
    reason: explainConfidence(verdict),
  };
}

export async function generateMetadata({ params }) {
  const { gtin } = await params;
  const p = await getProduct(gtin);
  if (!p) return { title: 'Product not found' };

  const label = TIER_LABEL[p.verdict.tier];
  const brand = p.brand ? ` by ${p.brand}` : '';

  return {
    // Written as the question someone actually searches.
    title: `Is ${p.name} made in Canada? ${label}`,
    description: `${p.name}${brand}: ${TIER_EXPLAINER[p.verdict.tier]} `
      + `Based on ${p.verdict.evidence ? 'recorded label and origin data' : 'no origin evidence'}.`,
    alternates: { canonical: `/p/${p.gtin}` },
    openGraph: {
      title: `Is ${p.name} made in Canada?`,
      description: TIER_EXPLAINER[p.verdict.tier],
      images: p.image_url ? [p.image_url] : undefined,
      type: 'article',
    },
  };
}

const RETAILER_LABEL = { shoppers: 'Shoppers Drug Mart', foodbasics: 'Food Basics' };

export default async function ProductPage({ params }) {
  const { gtin } = await params;
  const p = await getProduct(gtin);
  if (!p) notFound();

  const tier = p.verdict.tier;
  const pct = Math.round((p.verdict.confidence || 0) * 100);
  const claim = p.claims?.find((c) => c.evidence);

  return (
    <main className="shell prod">
      <Link className="prod__back" href="/">Back to search</Link>

      <article>
        <header className="prod__head">
          {p.image_url
            ? <img className="prod__img" src={p.image_url} alt="" width="160" height="160" />
            : <span className="prod__img prod__img--none" aria-hidden="true">?</span>}

          <div>
            {/* Phrased as the question, since that is what the page answers. */}
            <h1 className="prod__title">Is {p.name} made in Canada?</h1>
            {p.brand && <p className="prod__brand">{p.brand}</p>}
            {p.quantity && <p className="prod__meta">{p.quantity}</p>}
          </div>
        </header>

        <p className={`tier prod__verdict ${TIER_CLASS[tier]}`}>
          {TIER_LABEL[tier]}
          {pct > 0 && <span className="prod__pct">{pct}% confident</span>}
        </p>

        <p className="prod__explainer">{TIER_EXPLAINER[tier]}</p>

        <section className="prod__section">
          <h2>Why {pct > 0 ? `${pct}%` : 'unverified'}?</h2>
          <p className="prod__basis">{p.reason.basis}</p>
          <p>{p.reason.why}</p>
          {p.reason.limit && <p className="prod__limit">{p.reason.limit}</p>}

          {claim?.evidence && (
            <p className="prod__raw">
              <span className="prod__rawLabel">Recorded value</span>
              {claim.evidence}
            </p>
          )}
          {claim?.evidenceUrl && (
            <a href={claim.evidenceUrl} target="_blank" rel="noreferrer noopener">
              Check the source
            </a>
          )}
        </section>

        {p.retailers?.length > 0 && (
          <section className="prod__section">
            <h2>Where it is sold</h2>
            <p>
              Listed by{' '}
              {p.retailers.map((r) => RETAILER_LABEL[r] ?? r).join(' and ')}.
            </p>
          </section>
        )}

        <section className="prod__section">
          <h2>Barcode</h2>
          <p className="prod__gtin">{p.gtin}</p>
        </section>
      </article>
    </main>
  );
}
