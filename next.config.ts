import type { NextConfig } from "next";

const nextConfig: NextConfig = {
  reactStrictMode: true,
  poweredByHeader: false,
  serverExternalPackages: ["@vercel/sandbox"],
  outputFileTracingIncludes: {
    "/api/admin/poc/run": ["./worker/poc_render.py", "./worker/fixtures/poc_script.json"],
    "/api/jobs": ["./worker/poc_render.py"],
    "/api/jobs/[id]/resume": ["./worker/poc_render.py"],
  },
  env: {
    NEXT_PUBLIC_APP_COMMIT_SHA:
      process.env.VERCEL_GIT_COMMIT_SHA ??
      process.env.GITHUB_SHA ??
      "local-dev",
  },
  async headers() {
    return [
      {
        source: "/(.*)",
        headers: [
          { key: "X-Content-Type-Options", value: "nosniff" },
          { key: "X-Frame-Options", value: "DENY" },
          { key: "Referrer-Policy", value: "strict-origin-when-cross-origin" },
        ],
      },
    ];
  },
};

export default nextConfig;
