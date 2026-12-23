/** @type {import('next').NextConfig} */

// Security headers for every page (protection against clickjacking, sniffing, foreign scripts).
// connect-src: only our own server and the Supabase database (region Frankfurt).
const CSP = [
  "default-src 'self'",
  // 'wasm-unsafe-eval': nur WebAssembly erlauben (Barcode-Leser ZXing-C++, Datei von der eigenen Seite /zxing/), kein eval()
  "script-src 'self' 'unsafe-inline' 'wasm-unsafe-eval'",
  "style-src 'self' 'unsafe-inline'",
  "img-src 'self' data: blob: https://*.supabase.co", // gescannte Lieferscheine (signierte Links aus dem privaten Speicher)
  "font-src 'self' data:",
  "connect-src 'self' https://*.supabase.co wss://*.supabase.co",
  "frame-src 'self' blob: data: https://*.supabase.co",
  "worker-src 'self'",
  "manifest-src 'self'",
  "object-src 'none'",
  "base-uri 'self'",
  "form-action 'self'",
  "frame-ancestors 'none'",
].join("; ");

const securityHeaders = [
  { key: "Content-Security-Policy", value: CSP },
  { key: "X-Frame-Options", value: "DENY" },
  { key: "X-Content-Type-Options", value: "nosniff" },
  { key: "Referrer-Policy", value: "strict-origin-when-cross-origin" },
  // geolocation=(self): Standort nur für die eigene Seite – nötig für „Mein Standort hier“ (Touren) und Stempeln mit Standort
  { key: "Permissions-Policy", value: "camera=(self), microphone=(), geolocation=(self), payment=()" },
  { key: "Strict-Transport-Security", value: "max-age=63072000; includeSubDomains" },
];

const nextConfig = {
  reactStrictMode: true,
  // 21.12.2026: Kennung dieser Version (Vercel: Commit). Die App vergleicht sie mit /api/version → Band „Neue Version“.
  env: { NEXT_PUBLIC_BUILD_ID: process.env.VERCEL_GIT_COMMIT_SHA || "" },
  poweredByHeader: false,
  // barcode-detector/zxing-wasm (Scanner): Node-Teile im Browser-Bundle ignorieren
  webpack(config, { isServer }) {
    if (!isServer) config.resolve.fallback = { ...(config.resolve.fallback || {}), fs: false, module: false, worker_threads: false };
    return config;
  },
  async headers() {
    return [{ source: "/:path*", headers: securityHeaders }];
  },
};

module.exports = nextConfig;
