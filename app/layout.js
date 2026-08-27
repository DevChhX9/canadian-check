import './globals.css';

const BASE = process.env.NEXT_PUBLIC_SITE_URL || 'https://canadian-check.vercel.app';

export const metadata = {
  // Required for canonical and Open Graph URLs to resolve absolutely.
  metadataBase: new URL(BASE),
  title: 'Canadian Check: is it actually made in Canada?',
  description:
    'Search groceries and personal care products sold in Canada by real CFIA origin tiers: Product of Canada, Made in Canada, or only packaged here.',
  alternates: { canonical: '/' },
  // Google Search Console. Kept alongside the file in public/, since the two
  // verification methods are independent and either one can be revoked.
  verification: { google: 'udwMQQVarhX1Jan4jeIhiZ1p4RYUeSEe_YscyWXDjJg' },
  openGraph: {
    title: 'Canadian Check: is it actually made in Canada?',
    description:
      'Four CFIA origin tiers, with the evidence and confidence behind every verdict.',
    url: BASE,
    siteName: 'Canadian Check',
    locale: 'en_CA',
    type: 'website',
  },
};

/**
 * Explicit viewport. maximumScale and userScalable are deliberately left at
 * their defaults so pinch zoom keeps working, which WCAG 1.4.4 requires.
 */
export const viewport = {
  width: 'device-width',
  initialScale: 1,
  themeColor: [
    { media: '(prefers-color-scheme: light)', color: '#ffffff' },
    { media: '(prefers-color-scheme: dark)', color: '#0d0f12' },
  ],
};

export default function RootLayout({ children }) {
  return (
    <html lang="en-CA">
      <body>{children}</body>
    </html>
  );
}
