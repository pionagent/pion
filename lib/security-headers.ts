// Response headers for every page, API route and static file. Used by next.config.ts (all routes) and by
// proxy.ts (the redirects and 401 answers the access gate makes itself).

// Relative import: next.config.ts loads this file, and the @/ alias is not available there.
import { isPublicSite } from "./public-site";

export const SECURITY_HEADERS: ReadonlyArray<{ key: string; value: string }> = [
  { key: "X-Content-Type-Options", value: "nosniff" },
  { key: "Referrer-Policy", value: "no-referrer" },
  { key: "X-Frame-Options", value: "DENY" },
  // A private Pion asks search engines not to index or follow anything (robots.txt also disallows all). A public
  // one (PION_PUBLIC, read when the site is built) may be indexed.
  ...(isPublicSite() ? [] : [{ key: "X-Robots-Tag", value: "noindex, nofollow" }]),
];
