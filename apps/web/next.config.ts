import type { NextConfig } from 'next';

const nextConfig: NextConfig = {
  output: 'standalone',
  poweredByHeader: false,
  reactStrictMode: true,
  // Hide Next.js DevTools badge (N) in local dev
  devIndicators: false,
  typescript: { ignoreBuildErrors: false },
  transpilePackages: ['@kadamedu/shared'],
  images: {
    remotePatterns: [
      { protocol: 'http', hostname: 'localhost' },
      { protocol: 'https', hostname: '**' },
    ],
  },
};

export default nextConfig;
