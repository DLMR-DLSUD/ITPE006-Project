import type { NextConfig } from "next";

const ALLOWED_ORIGIN = process.env.CORS_ORIGIN ?? "";

const securityHeaders = [
  { key: "X-Content-Type-Options", value: "nosniff" },
  { key: "Referrer-Policy", value: "strict-origin-when-cross-origin" },
  { key: "Permissions-Policy", value: "camera=(), microphone=(self), geolocation=()" },
];

const nextConfig: NextConfig = {
  cacheComponents: true,
  partialPrefetching: true,
  // parsers for uploaded KB documents run in Node, not bundled
  serverExternalPackages: ["mammoth", "unpdf"],
  turbopack: {
    rules: {
      "*.css": {
        loaders: ["@tailwindcss/turbopack"],
        as: "*.css",
      },
    },
  },
  async headers() {
    return [
      // every page except the embeddable widget refuses to be framed
      { source: "/((?!widget).*)", headers: [...securityHeaders, { key: "X-Frame-Options", value: "SAMEORIGIN" }] },
      {
        source: "/widget",
        headers: [...securityHeaders, { key: "Content-Security-Policy", value: `frame-ancestors ${process.env.WIDGET_ALLOWED_ORIGINS ?? "*"}` }],
      },
      ...(ALLOWED_ORIGIN
        ? [
            {
              source: "/api/:path*",
              headers: [
                { key: "Access-Control-Allow-Origin", value: ALLOWED_ORIGIN },
                { key: "Access-Control-Allow-Credentials", value: "true" },
                { key: "Access-Control-Allow-Methods", value: "GET,POST,PATCH,DELETE,OPTIONS" },
                { key: "Access-Control-Allow-Headers", value: "Content-Type" },
              ],
            },
          ]
        : []),
    ];
  },
};

export default nextConfig;
