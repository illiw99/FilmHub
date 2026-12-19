import type { NextConfig } from "next";
const nextConfig: NextConfig = {
  poweredByHeader: false,
  output: process.env.FILMHUB_STANDALONE === "1" ? "standalone" : undefined,
};
export default nextConfig;
