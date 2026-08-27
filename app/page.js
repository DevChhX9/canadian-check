'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import ProductCard from '@/components/ProductCard';
import HowItWorks from '@/components/HowItWorks';
import './page.css';

/**
 * Category axis. Maps to products.kind, which records the Open*Facts database
 * a product came from.
 */
const KINDS = [
  { key: '', label: 'Everything', short: 'All' },
  { key: 'food', label: 'Food and drink', short: 'Food' },
  { key: 'beauty', label: 'Skin and body care', short: 'Skin' },
];

/** Origin axis, kept separate from category so the two never read as one list. */
const FILTERS = [
  { key: 'canadian', label: 'Canadian' },
  { key: '', label: 'Everything' },
  { key: 'product_of_canada', label: 'Product of Canada' },
  { key: 'made_in_canada', label: 'Made in Canada' },
  { key: 'prepared_in_canada', label: 'Prepared here' },
  { key: 'unknown', label: 'Unverified' },
];

const PAGE_SIZE = 24;

/** Remembered per browser, so the hint is shown once and never nags. */
const ORIGIN_TIP_KEY = 'cc:origin-tip-seen';

export default function Home() {
  const [q, setQ] = useState('');
  /*
   * Defaults to Canadian. 93% of the dataset carries no origin evidence, so an
   * unfiltered landing view is a wall of "Unverified" cards that reads as a
   * broken app rather than an honest one.
   */
  const [filter, setFilter] = useState('canadian');
  const [kind, setKind] = useState('');
  const [showFilters, setShowFilters] = useState(false);
  // Starts false on server and client alike, then the stored value is read
  // after mount, so the markup matches and hydration stays clean.
  const [showOriginTip, setShowOriginTip] = useState(false);

  const [results, setResults] = useState([]);
  const [total, setTotal] = useState(0);
  const [hasMore, setHasMore] = useState(false);
  const [status, setStatus] = useState('loading');

  // Stops a slow early request from overwriting a newer one's results.
  const requestId = useRef(0);

  useEffect(() => {
    // Private browsing and blocked site data both throw on access.
    try { setShowOriginTip(localStorage.getItem(ORIGIN_TIP_KEY) !== '1'); } catch {}
  }, []);

  const dismissOriginTip = () => {
    setShowOriginTip(false);
    try { localStorage.setItem(ORIGIN_TIP_KEY, '1'); } catch {}
  };

  /* Opening the filters proves the hint landed, so retire it either way. */
  const toggleFilters = () => {
    setShowFilters((v) => !v);
    if (showOriginTip) dismissOriginTip();
  };

  const load = useCallback(async (offset, signal) => {
    const id = ++requestId.current;
    setStatus(offset === 0 ? 'loading' : 'loading-more');

    const params = new URLSearchParams({ limit: String(PAGE_SIZE), offset: String(offset) });
    if (q) params.set('q', q);
    if (kind) params.set('kind', kind);
    if (filter === 'canadian') params.set('canadian', '1');
    else if (filter) params.set('tier', filter);

    try {
      const res = await fetch(`/api/products?${params}`, { signal });
      const data = await res.json();
      if (id !== requestId.current) return;
      setResults((prev) => (offset === 0 ? data.results : [...prev, ...data.results]));
      setTotal(data.total || 0);
      setHasMore(Boolean(data.hasMore));
      setStatus('done');
    } catch (e) {
      if (e.name !== 'AbortError') setStatus('error');
    }
  }, [q, filter, kind]);

  useEffect(() => {
    const controller = new AbortController();
    // Debounced: Neon's free tier meters compute hours, so an avoided query is
    // budget saved.
    const t = setTimeout(() => load(0, controller.signal), 300);
    return () => { clearTimeout(t); controller.abort(); };
  }, [load]);

  const activeFilter = FILTERS.find((f) => f.key === filter);
  const countLabel = total.toLocaleString('en-CA');

  return (
    <>
      <a className="skip-link" href="#results">Skip to results</a>

      <header className="hero">
        <div className="shell">
          <h1 className="hero__title">Is it actually Canadian?</h1>
          <p className="hero__sub">
            Groceries and personal care sold in Canada, sorted by what the label
            can actually prove.
          </p>
          <HowItWorks />
        </div>
      </header>

      <div className="bar">
        <div className="shell">
          <nav className="tabs" aria-label="Product category">
            {KINDS.map((k) => (
              <button
                key={k.key || 'all'}
                type="button"
                className={`tab ${kind === k.key ? 'is-on' : ''}`}
                aria-current={kind === k.key ? 'page' : undefined}
                onClick={() => setKind(k.key)}
              >
                <span className="tab__long">{k.label}</span>
                <span className="tab__short" aria-hidden="true">{k.short}</span>
              </button>
            ))}
          </nav>

          <div className="find">
            <label className="find__search" htmlFor="product-search">
              <span className="visually-hidden">Search products by name</span>
              <input
                id="product-search"
                type="search"
                value={q}
                onChange={(e) => setQ(e.target.value)}
                placeholder="Search maple syrup, shampoo, oats"
                autoComplete="off"
                enterKeyHint="search"
              />
            </label>

            {/*
              Filters collapse behind one control. Six chips plus three tabs on
              a phone is clutter; this keeps one row visible and the rest a tap
              away, with the active choice always named on the button.
            */}
            <button
              type="button"
              className="find__toggle"
              aria-expanded={showFilters}
              aria-controls="origin-filters"
              onClick={toggleFilters}
            >
              <span className="find__toggleLabel">Origin</span>
              <span className="find__toggleValue">{activeFilter?.label ?? 'Everything'}</span>
            </button>
          </div>

          {showOriginTip && !showFilters && (
            <p className="tip">
              <span className="tip__text">
                Tap <strong>Origin</strong> to filter by how Canadian a product
                actually is, from Product of Canada down to unverified.
              </span>
              <button type="button" className="tip__close" onClick={dismissOriginTip}>
                <span aria-hidden="true">&times;</span>
                <span className="visually-hidden">Dismiss this tip</span>
              </button>
            </p>
          )}

          <div id="origin-filters" className="chips" hidden={!showFilters}>
            <fieldset className="chips__set">
              <legend className="visually-hidden">Filter by origin</legend>
              {FILTERS.map((f) => (
                <button
                  key={f.key || 'all'}
                  type="button"
                  className={`chip ${filter === f.key ? 'is-on' : ''}`}
                  aria-pressed={filter === f.key}
                  onClick={() => setFilter(f.key)}
                >
                  {f.label}
                </button>
              ))}
            </fieldset>
          </div>
        </div>
      </div>

      <main className="shell" id="results">
        {/* Announced to screen readers without shifting the layout. */}
        <p className="status" role="status" aria-live="polite">
          {status === 'loading' && 'Searching'}
          {status === 'error' && 'Something went wrong. Please try again.'}
          {(status === 'done' || status === 'loading-more') && total > 0
            && `Showing ${results.length} of ${countLabel}`}
          {status === 'done' && total === 0 && 'No matching products'}
        </p>

        {status === 'done' && total === 0 ? (
          <div className="empty">
            <p className="empty__title">Nothing matched that.</p>
            <p>Try a shorter search, or widen the origin filter to Everything.</p>
          </div>
        ) : (
          <ul className="grid">
            {results.map((p) => (
              <li key={p.gtin}>
                <ProductCard product={p} />
              </li>
            ))}
          </ul>
        )}

        {hasMore && (
          <button
            type="button"
            className="more"
            onClick={() => load(results.length)}
            disabled={status === 'loading-more'}
          >
            {status === 'loading-more' ? 'Loading' : `Show ${PAGE_SIZE} more`}
          </button>
        )}
      </main>

      <footer className="foot">
        <div className="shell">
          <p>
            Origin data from{' '}
            <a href="https://world.openfoodfacts.org" target="_blank" rel="noreferrer noopener">
              Open Food Facts
            </a>{' '}
            and{' '}
            <a href="https://world.openbeautyfacts.org" target="_blank" rel="noreferrer noopener">
              Open Beauty Facts
            </a>. Tiers follow CFIA labelling rules. Most products carry no
            origin evidence at all, and those are shown as unverified rather
            than guessed at.
          </p>
        </div>
      </footer>
    </>
  );
}
