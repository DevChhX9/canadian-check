'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import ProductCard from '@/components/ProductCard';
import './page.css';

const FILTERS = [
  { key: '', label: 'All products' },
  { key: 'canadian', label: 'Canadian only' },
  { key: 'product_of_canada', label: 'Product of Canada' },
  { key: 'made_in_canada', label: 'Made in Canada' },
  { key: 'prepared_in_canada', label: 'Prepared in Canada' },
  { key: 'unknown', label: 'Unverified' },
];

const PAGE_SIZE = 24;

export default function Home() {
  const [q, setQ] = useState('');
  const [filter, setFilter] = useState('');
  const [results, setResults] = useState([]);
  const [total, setTotal] = useState(0);
  const [hasMore, setHasMore] = useState(false);
  const [status, setStatus] = useState('idle');

  // Guards against a slow first request overwriting a newer one's results.
  const requestId = useRef(0);

  const load = useCallback(async (offset, signal) => {
    const id = ++requestId.current;
    setStatus(offset === 0 ? 'loading' : 'loading-more');

    const params = new URLSearchParams({ limit: String(PAGE_SIZE), offset: String(offset) });
    if (q) params.set('q', q);
    if (filter === 'canadian') params.set('canadian', '1');
    else if (filter) params.set('tier', filter);

    try {
      const res = await fetch(`/api/products?${params}`, { signal });
      const data = await res.json();
      if (id !== requestId.current) return; // a newer request already won
      setResults((prev) => (offset === 0 ? data.results : [...prev, ...data.results]));
      setTotal(data.total || 0);
      setHasMore(Boolean(data.hasMore));
      setStatus('done');
    } catch (e) {
      if (e.name !== 'AbortError') setStatus('error');
    }
  }, [q, filter]);

  useEffect(() => {
    const controller = new AbortController();
    // Debounce: Neon's free tier meters compute hours, so every avoided query
    // is budget saved. 300ms is the sweet spot for type-ahead.
    const t = setTimeout(() => load(0, controller.signal), 300);
    return () => { clearTimeout(t); controller.abort(); };
  }, [load]);

  return (
    <main className="page">
      <header className="hero">
        <h1 className="hero__title">Is it actually Canadian?</h1>
        <p className="hero__sub">
          Search groceries, health and household products sold in Canada — and see
          the difference between <strong>Product of Canada</strong>, <strong>Made in
          Canada</strong>, and merely <strong>packaged here</strong>.
        </p>
      </header>

      <section className="controls">
        <label className="search" htmlFor="product-search">
          <span className="visually-hidden">Search products</span>
          <input
            id="product-search"
            type="search"
            value={q}
            onChange={(e) => setQ(e.target.value)}
            placeholder="Try “maple syrup”, “ketchup”, “oats”…"
            autoComplete="off"
          />
        </label>

        <div className="chips" role="group" aria-label="Filter by origin">
          {FILTERS.map((f) => (
            <button
              key={f.key || 'all'}
              type="button"
              className={`chip ${filter === f.key ? 'chip--on' : ''}`}
              aria-pressed={filter === f.key}
              onClick={() => setFilter(f.key)}
            >
              {f.label}
            </button>
          ))}
        </div>
      </section>

      {/* Screen readers get result counts announced without a visual jump. */}
      <p className="status" role="status" aria-live="polite">
        {status === 'loading' && 'Searching…'}
        {status === 'error' && 'Something went wrong. Try again.'}
        {(status === 'done' || status === 'loading-more') && total > 0
          && `Showing ${results.length} of ${total.toLocaleString('en-CA')}`}
      </p>

      <section className="grid">
        {results.map((p) => <ProductCard key={p.gtin} product={p} />)}
      </section>

      {hasMore && (
        <button
          type="button"
          className="more"
          onClick={() => load(results.length)}
          disabled={status === 'loading-more'}
        >
          {status === 'loading-more' ? 'Loading…' : `Load ${PAGE_SIZE} more`}
        </button>
      )}

      {status === 'done' && !results.length && (
        <p className="empty">
          No matches. Try a broader search, or run <code>npm run ingest</code> to
          load more of the Open Food Facts Canada dataset.
        </p>
      )}
    </main>
  );
}
