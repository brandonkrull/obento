import type { NextConfig } from "next";

// The family's mail app. Built into a small standalone server (Dockerfile) that runs with a read-only root
// filesystem, so nothing here may write at run time: no image optimisation, no ISR cache.
const nextConfig: NextConfig = {
  output: "standalone",
  reactStrictMode: true,
  poweredByHeader: false,
  images: { unoptimized: true },
  // Attachments travel in the Send form: 18 MB of files, which mail-send's 25 MB limit fits after encoding.
  experimental: { serverActions: { bodySizeLimit: "19mb" } },
  // Mail pages are never framed by another site, and never guessed as another type.
  async headers() {
    return [
      {
        source: "/:path*",
        headers: [
          { key: "X-Frame-Options", value: "DENY" },
          { key: "X-Content-Type-Options", value: "nosniff" },
          { key: "Referrer-Policy", value: "no-referrer" },
        ],
      },
    ];
  },
  // Keep the standalone trace inside this folder (the repo around it is not a Node project).
  outputFileTracingRoot: import.meta.dirname,
  turbopack: { root: import.meta.dirname },
};

export default nextConfig;
