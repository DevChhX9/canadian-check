import path from 'node:path';

/** @type {import('next').NextConfig} */
const nextConfig = {
  // Pin the workspace root: C:\Users\Dev holds an unrelated package-lock.json,
  // which Turbopack would otherwise treat as this project's root.
  turbopack: { root: path.dirname(new URL(import.meta.url).pathname.slice(1)) },
  images: {
    // Open Food Facts serves all product imagery from these hosts.
    remotePatterns: [
      { protocol: 'https', hostname: 'images.openfoodfacts.org' },
      { protocol: 'https', hostname: 'static.openfoodfacts.org' },
    ],
  },
};

export default nextConfig;
