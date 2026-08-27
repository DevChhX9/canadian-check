import './globals.css';

export const metadata = {
  title: 'Canadian Check: is it actually made in Canada?',
  description:
    'Search groceries and personal care products sold in Canada by real CFIA origin tiers: Product of Canada, Made in Canada, or only packaged here.',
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
