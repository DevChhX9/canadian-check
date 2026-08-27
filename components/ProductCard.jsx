import Link from 'next/link';
import './ProductCard.css';

/** Tier to visual weight. Four states, deliberately not a green/red binary. */
const TIER_CLASS = {
  product_of_canada: 'tier--best',
  made_in_canada: 'tier--good',
  made_in_canada_imported: 'tier--mixed',
  prepared_in_canada: 'tier--weak',
  foreign: 'tier--no',
  unknown: 'tier--unknown',
};

/**
 * Stand-in for products with no photo. Inline SVG rather than an image file so
 * it inherits theme colours and never costs a request. Marked aria-hidden
 * because the adjacent text already says the product is unverified; announcing
 * "question mark" would add noise for screen reader users.
 */
function NoPhoto() {
  return (
    <span className="card__placeholder" aria-hidden="true">
      <svg viewBox="0 0 48 48" role="presentation" focusable="false">
        <path
          d="M17.5 18.2c0-3.9 3-6.7 7.1-6.7 4 0 6.9 2.5 6.9 6 0 2.9-1.5 4.6-4.2 6.2-2.2 1.3-3 2.3-3 4.1v1.4"
          fill="none"
          stroke="currentColor"
          strokeWidth="3.4"
          strokeLinecap="round"
        />
        <circle cx="24.3" cy="35.6" r="2.5" fill="currentColor" />
      </svg>
    </span>
  );
}

export default function ProductCard({ product }) {
  const {
    gtin, name, brand, imageUrl, quantity, tier, tierLabel,
    confidence, evidence, evidenceUrl, source, explainer, confidenceReason,
  } = product;

  const pct = Math.round((confidence || 0) * 100);
  const hasDetail = Boolean(evidence || confidenceReason?.why);

  return (
    <article className="card">
      <div className="card__media">
        {imageUrl
          ? <img src={imageUrl} alt="" loading="lazy" decoding="async" width="96" height="96" />
          : <NoPhoto />}
      </div>

      <div className="card__body">
        <h2 className="card__title">
          <Link href={`/p/${gtin}`}>{name}</Link>
        </h2>
        {brand && <p className="card__brand">{brand}</p>}
        {quantity && <p className="card__meta">{quantity}</p>}

        <p className="verdict">
          <span className={`tier ${TIER_CLASS[tier]}`}>{tierLabel}</span>
          {/* Confidence is always shown. An unsourced verdict is a lie.
              It sits outside the badge so a long tier label wrapping to two
              lines cannot strand the percentage on a line of its own. */}
          {pct > 0 && <span className="verdict__conf">{pct}% confident</span>}
        </p>

        {hasDetail && (
          <details className="ev">
            <summary className="ev__summary">
              <span className="ev__summaryText">
                {pct > 0 ? `Why ${pct}%?` : 'Why unverified?'}
              </span>
            </summary>

            <div className="ev__panel">
              {explainer && <p className="ev__tier">{explainer}</p>}

              {confidenceReason && (
                <>
                  <p className="ev__basis">
                    <span
                      className={`ev__dot ev__dot--${confidenceReason.strength}`}
                      aria-hidden="true"
                    />
                    {confidenceReason.basis}
                  </p>
                  <p>{confidenceReason.why}</p>
                  {/* The part users actually came for: why not higher. */}
                  {confidenceReason.limit && (
                    <p className="ev__limit">{confidenceReason.limit}</p>
                  )}
                </>
              )}

              {evidence && (
                <p className="ev__raw">
                  <span className="ev__rawLabel">Recorded value</span>
                  {evidence}
                </p>
              )}

              {evidenceUrl && (
                <a className="ev__link" href={evidenceUrl} target="_blank" rel="noreferrer noopener">
                  Check the source
                  <span className="visually-hidden"> for {name}, opens in a new tab</span>
                </a>
              )}
            </div>
          </details>
        )}
      </div>
    </article>
  );
}
