'use client';

import { useEffect, useState } from 'react';
import './HowItWorks.css';

const STORAGE_KEY = 'cc:intro-dismissed';

/** Sample badges, so the tiers are shown rather than only described. */
const TIERS = [
  {
    cls: 'tier--best',
    label: 'Product of Canada',
    text: 'Almost everything about it is Canadian: at least 98% of ingredients, processing and labour.',
  },
  {
    cls: 'tier--good',
    label: 'Made in Canada',
    text: 'Made here, but the ingredients may come from elsewhere.',
  },
  {
    cls: 'tier--weak',
    label: 'Prepared in Canada',
    text: 'Only packaged or assembled here. This one does not count as Canadian in the filters.',
  },
  {
    cls: 'tier--unknown',
    label: 'Unverified',
    text: 'Nobody has recorded where it was made. Not a claim that it is foreign.',
  },
];

export default function HowItWorks() {
  // Starts closed on both server and client, so the markup matches and there
  // is no hydration mismatch. The stored preference is read after mount.
  const [open, setOpen] = useState(false);
  const [ready, setReady] = useState(false);

  useEffect(() => {
    let dismissed = false;
    // Private browsing and blocked site data both throw here.
    try { dismissed = localStorage.getItem(STORAGE_KEY) === '1'; } catch {}
    setOpen(!dismissed);
    setReady(true);
  }, []);

  const dismiss = () => {
    setOpen(false);
    try { localStorage.setItem(STORAGE_KEY, '1'); } catch {}
  };

  return (
    <>
      <button
        type="button"
        className="howBtn"
        aria-expanded={open}
        aria-controls="how-it-works"
        onClick={() => (open ? dismiss() : setOpen(true))}
      >
        {open ? 'Hide guide' : 'How this works'}
      </button>

      {/* Kept mounted so aria-controls always resolves to a real element. */}
      <section
        id="how-it-works"
        className="how"
        hidden={!ready || !open}
        aria-label="How this works"
      >
        <div className="how__intro">
          <h2 className="how__title">Not every Canadian label means the same thing</h2>
          <p className="how__lede">
            Canadian food labelling has four separate claims, and they are not
            interchangeable. Every product here is sorted by which one it can
            actually back up.
          </p>
        </div>

        <ul className="how__tiers">
          {TIERS.map((t) => (
            <li key={t.label} className="how__tier">
              <span className={`tier ${t.cls}`}>{t.label}</span>
              <p>{t.text}</p>
            </li>
          ))}
        </ul>

        <div className="how__tips">
          <p className="how__tip">
            <strong>The percentage</strong> is how much the evidence can be
            trusted, not how Canadian something is. A regulated phrase printed
            on the label scores far higher than a guess from a database field.
          </p>
          <p className="how__tip">
            <strong>Open “Why?”</strong> on any product to see what the claim is
            based on, why it is not scored higher, and a link to the source.
          </p>
          <p className="how__tip">
            <strong>Most products have no origin data at all.</strong> Roughly
            nine in ten are unverified, which is why the search starts filtered
            to Canadian. Widen it with the Origin button.
          </p>
        </div>

        <button type="button" className="how__done" onClick={dismiss}>
          Got it
        </button>
      </section>
    </>
  );
}
