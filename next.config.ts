import type { NextConfig } from "next";

const nextConfig: NextConfig = {
  /* config options here */
  cacheComponents: true,
  // Every trip URL is served by the same static page; the trip app reads the id in the browser.
  // This keeps trip pages fully static, so the installed app can open them offline.
  async rewrites() {
    return [{ source: "/t/:id", destination: "/trip" }];
  },
  partialPrefetching: true,
  turbopack: {
    rules: {
      "*.css": {
        loaders: ["@tailwindcss/turbopack"],
        as: "*.css",
      },
    },
  },
};

export default nextConfig;
