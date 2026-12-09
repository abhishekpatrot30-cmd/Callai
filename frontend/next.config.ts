import path from "path";
import type { NextConfig } from "next";

const isProd = process.env.NODE_ENV === "production";
const useHsts =
  isProd || process.env.USE_HTTPS === "true" || process.env.ENABLE_HSTS === "true";

const cspDirectives = [
  "default-src 'self'",
  `script-src 'self' 'unsafe-inline'${isProd ? "" : " 'unsafe-eval'"}`,
  "style-src 'self' 'unsafe-inline'",
  "img-src 'self' data: blob: https:",
  "font-src 'self' data:",
  "media-src 'self' blob: data: https:",
  `connect-src 'self' https: wss:${isProd ? "" : " http://127.0.0.1:8000 http://localhost:8000 ws://localhost:3000 ws://127.0.0.1:3000"}`,
  "object-src 'none'",
  "base-uri 'self'",
  "form-action 'self'",
  "frame-ancestors 'none'",
].join("; ");

const securityHeaders = [
  { key: "Permissions-Policy", value: "microphone=(self), camera=(), geolocation=(), payment=(), usb=()" },
  { key: "X-Content-Type-Options", value: "nosniff" },
  { key: "X-Frame-Options", value: "DENY" },
  { key: "Referrer-Policy", value: "strict-origin-when-cross-origin" },
  { key: "X-DNS-Prefetch-Control", value: "off" },
  { key: "Cross-Origin-Opener-Policy", value: "same-origin" },
  { key: "Content-Security-Policy", value: cspDirectives },
  ...(useHsts
    ? [
      {
        key: "Strict-Transport-Security",
        value: "max-age=63072000; includeSubDomains; preload",
      },
    ]
    : []),
];

const nextConfig: NextConfig = {
  reactStrictMode: false,
  poweredByHeader: false,
  devIndicators: false,
  outputFileTracingRoot: path.join(__dirname),
  experimental: {
    optimizePackageImports: ["lucide-react", "framer-motion", "recharts"],
  },
  onDemandEntries: {
    maxInactiveAge: 60 * 60 * 1000,
    pagesBufferLength: 100,
  },
  async headers() {
    return [
      {
        source: "/:path*",
        headers: securityHeaders,
      },
    ];
  },
  async rewrites() {
    const candidates = [
      process.env.BACKEND_URL,
      process.env.BACKEND_PUBLIC_URL,
      process.env.NEXT_PUBLIC_BACKEND_URL,
      process.env.RENDER_BACKEND_URL,
      process.env.API_URL,
      process.env.NEXT_PUBLIC_API_URL,
    ];
    let rawBackend = "";
    for (const c of candidates) {
      const cleaned = (c || "").trim();
      if (cleaned && !cleaned.startsWith("/")) {
        rawBackend = cleaned.replace(/\/+$/, "").replace(/\/api(\/v1)?\/?$/i, "").replace(/\/+$/, "");
        break;
      }
    }
    if (!rawBackend) {
      return [];
    }
    const hostOnly = rawBackend.split(":")[0] || "";
    const isInternal = !hostOnly.includes(".") || hostOnly === "localhost" || rawBackend.endsWith(".internal");
    const backendUrl =
      rawBackend.startsWith("http://") || rawBackend.startsWith("https://")
        ? rawBackend
        : `${isInternal ? "http" : "https"}://${rawBackend}`;
    return [
      {
        source: "/api/v1/:path*",
        destination: `${backendUrl}/api/v1/:path*`,
      },
      {
        source: "/health",
        destination: `${backendUrl}/health`,
      },
    ];
  },
};

export default nextConfig;
