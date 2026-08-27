import './ProductCard.css';

/** Tier -> visual weight. Deliberately 4 states, not a green/red binary. */
const TIER_CLASS = {
  product_of_canada: 'tier--best',
  made_in_canada: 'tier--good',
  made_in_canada_imported: 'tier--mixed',
  prepared_in_canada: 'tier--weak',
  foreign: 'tier--no',
  unknown: 'tier--unknown',
};

export default function ProductCard({ product }) {
  const {
    name, brand, imageUrl, quantity, tier, tierLabel,
    confidence, evidence, evidenceUrl, source, explainer, confidenceReason,
  } = product;

  const hasDetail = Boolean(evidence || confidenceReason?.why);

  return (
    <article className="card">
      <div className="card__media">
        {imageUrl
          ? <img src={imageUrl} alt="" loading="lazy" decoding="async" width="104" height="104" />
          : <div className="card__placeholder" aria-hidden="true">No image</div>}
      </div>

      <div className="card__body">
        <h3 className="card__title">{name}</h3>
        {brand && <p className="card__brand">{brand}</p>}
        {quantity && <p className="card__meta">{quantity}</p>}

        <p className={`tier ${TIER_CLASS[tier]}`}>
          <span className="tier__label">{tierLabel}</span>
          {/* Confidence is shown, never hidden. An unsourced verdict is a lie. */}
          {confidence > 0 && (
            <span className="tier__conf">{Math.round(confidence * 100)}% confidence</span>
          )}
        </p>

        {hasDetail && (
          <details className="card__evidence">
            <summary>
              Why {confidence > 0 ? `${Math.round(confidence * 100)}%` : 'unverified'}?
            </summary>

            {explainer && <p className="ev__tier">{explainer}</p>}

            {confidenceReason && (
              <div className="ev__block">
                <p className="ev__basis">
                  <span className={`ev__dot ev__dot--${confidenceReason.strength}`} aria-hidden="true" />
                  {confidenceReason.basis}
                </p>
                <p>{confidenceReason.why}</p>
                {/* The part users actually want: why not higher. */}
                {confidenceReason.limit && (
                  <p className="ev__limit">{confidenceReason.limit}</p>
                )}
              </div>
            )}

            {evidence && (
              <p className="ev__raw">
                <span className="ev__rawLabel">Recorded value</span>
                {evidence}
              </p>
            )}

            {evidenceUrl && (
              <a href={evidenceUrl} target="_blank" rel="noreferrer noopener">
                Check the source on {source === 'openfoodfacts' ? 'Open Food Facts' : source} →
              </a>
            )}
          </details>
        )}
      </div>
    </article>
  );
}
