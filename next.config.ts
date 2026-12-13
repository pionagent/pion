import type { NextConfig } from "next";
import { SECURITY_HEADERS } from "./lib/security-headers";
import { SECTION_REDIRECTS } from "./lib/site";

const nextConfig: NextConfig = {
  cacheComponents: true,
  partialPrefetching: true,
  poweredByHeader: false,
  // The cache code builds paths from process.cwd() at run time, so the file tracer would otherwise copy the
  // local .cache/ folder (cached chain data, forward-test records, survey files) into every API route's bundle
  // when building on this computer. Hosted builds never need it: they use the temp folder (lib/tools/json-store.ts).
  outputFileTracingExcludes: {
    "/*": ["./.cache/**/*", "./.env*", "./scripts/**/*", "./docs/**/*"],
    "next-server": ["./.cache/**/*", "./.env*", "./scripts/**/*", "./docs/**/*"],
  },
  // About, Docs, FAQ, Privacy and Terms are sections of the home page now; their old routes point there.
  async redirects() {
    return SECTION_REDIRECTS.map((r) => ({ ...r, permanent: true }));
  },
  async headers() {
    return [{ source: "/:path*", headers: [...SECURITY_HEADERS] }];
  },
};

export default nextConfig;
