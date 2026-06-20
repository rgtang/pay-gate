import type { NextConfig } from 'next';

const nextConfig: NextConfig = {
  // Silence the "punycode" deprecation warning from viem's transitive deps
  webpack(config) {
    config.resolve.fallback = { ...config.resolve.fallback, punycode: false };
    return config;
  },
};

export default nextConfig;
