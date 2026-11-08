import type { NextConfig } from 'next';

const apiOrigin = (process.env.API_INTERNAL_URL || 'http://localhost:4000').replace(/\/+$/, '');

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
