import type { NextConfig } from 'next';

// The admin console is private: never framed, indexed or referenced from other sites.
const adminHeaders = [
  { key: 'X-Frame-Options', value: 'DENY' },
  { key: 'Content-Security-Policy', value: "frame-ancestors 'none'" },
  { key: 'Referrer-Policy', value: 'no-referrer' },
  { key: 'X-Content-Type-Options', value: 'nosniff' },
  { key: 'X-Robots-Tag', value: 'noindex, nofollow' },
];

const nextConfig: NextConfig = {
  devIndicators: false,
  poweredByHeader: false,
  turbopack: { root: process.cwd() },
  // The server applies missing PostgreSQL migrations on first use, so the SQL files ship with every function.
  outputFileTracingIncludes: { '/*': ['./migrations/*.sql'] },
  headers() {
    return [
      { source: '/admin', headers: adminHeaders },
      { source: '/admin/:path*', headers: adminHeaders },
      { source: '/api/admin/:path*', headers: adminHeaders },
    ];
  },
};

export default nextConfig;
