// Public or private site. With PION_PUBLIC=1 (or "true") anyone can use Pion without signing in, search engines
// may index the pages, and the Sign out button is hidden. Without it the password gate in lib/auth/gate.ts
// applies. The robots rules and response headers are fixed when the site is built, so redeploy after changing it.

export function isPublicSite(env: Record<string, string | undefined> | { PION_PUBLIC?: string } = process.env): boolean {
  const value = (env as { PION_PUBLIC?: string }).PION_PUBLIC;
  const v = (value ?? "").trim().toLowerCase();
  return v === "1" || v === "true";
}
