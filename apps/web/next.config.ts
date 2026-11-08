import type { NextConfig } from 'next';
import { initOpenNextCloudflareForDev } from '@opennextjs/cloudflare';

const nextConfig: NextConfig = {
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

// Enables Cloudflare bindings during `next dev` (OpenNext local integration).
initOpenNextCloudflareForDev();
