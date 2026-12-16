import type { NextConfig } from "next";

// The home screen of the family's computer. Built into a small standalone server (Dockerfile) that runs with a
// read-only root filesystem, so nothing here may write at run time: no image optimisation, no ISR cache.
const nextConfig: NextConfig = {
  output: "standalone",
  reactStrictMode: true,
  poweredByHeader: false,
  images: { unoptimized: true },
  // Keep the standalone trace inside this folder (the repo around it is not a Node project).
  outputFileTracingRoot: import.meta.dirname,
  turbopack: { root: import.meta.dirname },
};

export default nextConfig;
