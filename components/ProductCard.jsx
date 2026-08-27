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
    confidence, evidence, evidenceUrl, source,
  } = product;

  return (
    <article className="card">
      <div className="card__media">
        {imageUrl
          ? <img src={imageUrl} alt="" loading="lazy" decoding="async" width="96" height="96" />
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
            <span className="tier__conf" title="How confident we are in this origin claim">
              {Math.round(confidence * 100)}% confidence
            </span>
          )}
        </p>

        {evidence && (
          <details className="card__evidence">
            <summary>Why?</summary>
            <p>{evidence}</p>
            {evidenceUrl && (
              <a href={evidenceUrl} target="_blank" rel="noreferrer noopener">
                Source: {source}
              </a>
            )}
          </details>
        )}
      </div>
    </article>
  );
}
