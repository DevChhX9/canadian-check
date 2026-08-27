'use client';

import { useEffect, useState } from 'react';
import ProductCard from '@/components/ProductCard';
import './page.css';

const FILTERS = [
  { key: '', label: 'All products' },
  { key: 'canadian', label: 'Canadian only' },
  { key: 'product_of_canada', label: 'Product of Canada' },
  { key: 'made_in_canada', label: 'Made in Canada' },
  { key: 'prepared_in_canada', label: 'Prepared in Canada' },
];

export default function Home() {
  const [q, setQ] = useState('');
  const [filter, setFilter] = useState('');
  const [results, setResults] = useState([]);
  const [status, setStatus] = useState('idle');

  useEffect(() => {
    const controller = new AbortController();
    // Debounce: Neon free tier meters compute hours, so every avoided query is
    // literally budget saved. 300ms is the sweet spot for type-ahead.
    const t = setTimeout(async () => {
      setStatus('loading');
      const params = new URLSearchParams();
      if (q) params.set('q', q);
      if (filter === 'canadian') params.set('canadian', '1');
      else if (filter) params.set('tier', filter);

      try {
        const res = await fetch(`/api/products?${params}`, { signal: controller.signal });
        const data = await res.json();
        setResults(data.results || []);
        setStatus('done');
      } catch (e) {
        if (e.name !== 'AbortError') setStatus('error');
      }
    }, 300);

    return () => { clearTimeout(t); controller.abort(); };
  }, [q, filter]);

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
        {status === 'done' && `${results.length} result${results.length === 1 ? '' : 's'}`}
      </p>

      <section className="grid">
        {results.map((p) => <ProductCard key={p.gtin} product={p} />)}
      </section>

      {status === 'done' && !results.length && (
        <p className="empty">
          Nothing yet. Run <code>npm run ingest</code> to load the Open Food Facts
          Canada dataset, or try a broader search.
        </p>
      )}
    </main>
  );
}
