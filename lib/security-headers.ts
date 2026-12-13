// Response headers for every page, API route and static file. Used by next.config.ts (all routes) and by
// proxy.ts (the redirects and 401 answers the access gate makes itself).

export const SECURITY_HEADERS: ReadonlyArray<{ key: string; value: string }> = [
  { key: "X-Content-Type-Options", value: "nosniff" },
  { key: "Referrer-Policy", value: "no-referrer" },
  { key: "X-Frame-Options", value: "DENY" },
  // Pion is private: ask search engines not to index or follow anything (robots.txt also disallows all).
  { key: "X-Robots-Tag", value: "noindex, nofollow" },
];
