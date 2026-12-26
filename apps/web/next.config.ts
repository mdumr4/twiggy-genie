import type { NextConfig } from 'next';

const API_ORIGIN = (
  process.env.NEXT_PUBLIC_API_URL ?? 'http://localhost:4000'
).replace(/\/+$/, '');

const nextConfig: NextConfig = {
  reactStrictMode: true,
  async rewrites() {
    return [
      { source: '/mcp', destination: `${API_ORIGIN}/mcp` },
      { source: '/mcp/:path*', destination: `${API_ORIGIN}/mcp/:path*` },
      { source: '/api/:path*', destination: `${API_ORIGIN}/api/:path*` },
      { source: '/health', destination: `${API_ORIGIN}/health` },
      { source: '/metrics', destination: `${API_ORIGIN}/metrics` },
    ];
  },
};

export default nextConfig;
