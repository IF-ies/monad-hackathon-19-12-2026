import type { NextConfig } from "next";

// Conservative security headers. No CSP on purpose: PeerJS (wss), map tiles, several Monad RPCs,
// Nominatim and Next's inline scripts would all need allow-listing, and a wrong CSP breaks the demo.
const securityHeaders = [
  { key: "X-Content-Type-Options", value: "nosniff" },
  { key: "Referrer-Policy", value: "strict-origin-when-cross-origin" },
  { key: "X-Frame-Options", value: "DENY" },
  { key: "Content-Security-Policy", value: "frame-ancestors 'none'" },
  { key: "Permissions-Policy", value: "camera=(self), microphone=(self), geolocation=(self), payment=(), usb=(), serial=(), bluetooth=()" },
];

const nextConfig: NextConfig = {
  poweredByHeader: false,
  // Dev-only: lets the LAN/WSL address load the dev server (HMR). Ignored in production.
  allowedDevOrigins: ["127.0.0.1", "172.31.192.1"],
  async headers() {
    return [{ source: "/:path*", headers: securityHeaders }];
  },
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
