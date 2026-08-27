import { sql } from 'drizzle-orm';
import { db } from '@/db';
import { CLAIM_FLOOR } from '@/lib/origin';

const BASE = process.env.NEXT_PUBLIC_SITE_URL || 'https://canadian-check.vercel.app';

export const revalidate = 86400;

export default async function sitemap() {
  /*
   * Only products that actually have origin evidence.
   *
   * Roughly 109k of the 117k products resolve to "unverified". Submitting a
   * page for each would be over a hundred thousand near-identical pages saying
   * we do not know, which is textbook thin content and more likely to damage
   * the site's standing than help it. The ~8k pages that answer the question
   * are the ones worth indexing.
   */
  let rows = [];
  try {
    const res = await db.execute(sql`
      SELECT DISTINCT p.gtin, p.updated_at
      FROM products p
      JOIN origins o ON o.gtin = p.gtin
      WHERE o.confidence >= ${CLAIM_FLOOR}
      ORDER BY p.updated_at DESC
      LIMIT 45000
    `);
    rows = res.rows ?? res;
  } catch {
    // A sitemap that fails the build is worse than a sitemap with one entry.
    rows = [];
  }

  return [
    { url: BASE, lastModified: new Date(), changeFrequency: 'daily', priority: 1 },
    ...rows.map((r) => ({
      url: `${BASE}/p/${r.gtin}`,
      lastModified: r.updated_at ? new Date(r.updated_at) : new Date(),
      changeFrequency: 'monthly',
      priority: 0.6,
    })),
  ];
}
