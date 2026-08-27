import path from 'node:path';
import { fileURLToPath } from 'node:url';

/** @type {import('next').NextConfig} */
const nextConfig = {
  /*
   * Pin the workspace root: C:\Users\Dev holds an unrelated package-lock.json
   * that Turbopack would otherwise treat as this project's root.
   *
   * Use fileURLToPath, never url.pathname.slice(1). Slicing the leading slash
   * fixes Windows drive paths but turns a POSIX path into a relative one, which
   * resolved to /vercel/path0/vercel/path0 and failed every Vercel build while
   * working perfectly on the Windows machine it was written on.
   */
  turbopack: { root: path.dirname(fileURLToPath(import.meta.url)) },
  images: {
    // Open Food Facts serves all product imagery from these hosts.
    remotePatterns: [
      { protocol: 'https', hostname: 'images.openfoodfacts.org' },
      { protocol: 'https', hostname: 'static.openfoodfacts.org' },
    ],
  },
};

export default nextConfig;
