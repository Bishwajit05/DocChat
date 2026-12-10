import type { NextConfig } from "next";

// The browser only talks to this origin; /api/* is proxied to the Express API.
// Keeps the session cookie first-party and avoids CORS entirely.
// Note: rewrites are resolved at build time, so set API_INTERNAL_URL before `next build`.
const apiUrl = process.env.API_INTERNAL_URL ?? "http://localhost:4000";

const nextConfig: NextConfig = {
  cacheComponents: true,
  partialPrefetching: true,
  output: "standalone",
  turbopack: {
    rules: {
      "*.css": {
        loaders: ["@tailwindcss/turbopack"],
        as: "*.css",
      },
    },
  },
  async rewrites() {
    return [{ source: "/api/:path*", destination: `${apiUrl}/api/:path*` }];
  },
};

export default nextConfig;
