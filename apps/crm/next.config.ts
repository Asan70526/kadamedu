import type { NextConfig } from 'next';
import { initOpenNextCloudflareForDev } from '@opennextjs/cloudflare';

const apiOrigin = (process.env.API_INTERNAL_URL || 'https://api.kadamedu.site')
  .replace(/\/+$/, '')
  .replace(/\/api\/v1$/i, '');

const nextConfig: NextConfig = {
  poweredByHeader: false,
  reactStrictMode: true,
  transpilePackages: ['@kadamedu/shared'],
  // Hide Next.js DevTools badge (N) in local dev
  devIndicators: false,
  async rewrites() {
    return [
      {
        source: '/api/v1/:path*',
        destination: `${apiOrigin}/api/v1/:path*`,
      },
    ];
  },
};

export default nextConfig;

// Enables Cloudflare bindings during `next dev` (OpenNext local integration).
initOpenNextCloudflareForDev();
