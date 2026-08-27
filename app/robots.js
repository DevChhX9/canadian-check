const BASE = process.env.NEXT_PUBLIC_SITE_URL || 'https://canadian-check.vercel.app';

export default function robots() {
  return {
    rules: [{
      userAgent: '*',
      allow: '/',
      // Nothing useful to a crawler, and it would burn Neon compute hours.
      disallow: ['/api/'],
    }],
    sitemap: `${BASE}/sitemap.xml`,
  };
}
