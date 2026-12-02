import type { NextConfig } from 'next';

const config: NextConfig = {
  output: 'export',
  outputFileTracingRoot: process.cwd(),
  poweredByHeader: false,
  reactStrictMode: true,
  images: { unoptimized: true },
};

export default config;
