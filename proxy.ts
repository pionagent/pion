import { NextResponse, type NextRequest } from "next/server";
import { decideAccess, GATE_TEXT, gateMode } from "@/lib/auth/gate";
import { SESSION_COOKIE, verifySession } from "@/lib/auth/session";
import { SECURITY_HEADERS } from "@/lib/security-headers";
import { LANG_COOKIE, langFromCookie, langRewritePath } from "@/lib/i18n/config";

// The access gate (Next.js 16 renamed middleware.ts to proxy.ts; it works the same way).
// Runs before every page and API route. Rules live in lib/auth/gate.ts; tokens in lib/auth/session.ts.
// The environment is read on each request, so a missing password in production always fails closed.

function withSecurityHeaders(res: NextResponse): NextResponse {
  for (const h of SECURITY_HEADERS) res.headers.set(h.key, h.value);
  return res;
}

export async function proxy(request: NextRequest) {
  const mode = gateMode(process.env);
  const { pathname, search } = request.nextUrl;
  const token = request.cookies.get(SESSION_COOKIE)?.value;
  const valid = mode.kind === "on" && token ? await verifySession(mode, token, Date.now()) : false;
  const decision = decideAccess(pathname, mode, valid, request.method);

  if (decision.action === "allow") {
    // Pages are served from app/[lang]/: the language comes from the cookie the settings menu sets, and the
    // address in the browser stays the same (lib/i18n/config.ts). API routes and files pass through.
    const target = langRewritePath(pathname, langFromCookie(request.cookies.get(LANG_COOKIE)?.value));
    if (target === null) return withSecurityHeaders(NextResponse.next());
    const url = request.nextUrl.clone();
    url.pathname = target;
    return withSecurityHeaders(NextResponse.rewrite(url));
  }

  if (decision.action === "home") {
    const res = NextResponse.redirect(new URL("/", request.url), 307);
    res.headers.set("Cache-Control", "no-store");
    return withSecurityHeaders(res);
  }

  if (decision.action === "unauthorized") {
    const res = NextResponse.json({ ok: false, error: GATE_TEXT.unauthorized }, { status: 401 });
    res.headers.set("Cache-Control", "no-store");
    return withSecurityHeaders(res);
  }

  const login = new URL("/login", request.url);
  login.search = "";
  if (decision.error) login.searchParams.set("error", decision.error);
  if (pathname !== "/") login.searchParams.set("next", `${pathname}${search}`);
  const res = NextResponse.redirect(login, 307);
  res.headers.set("Cache-Control", "no-store");
  return withSecurityHeaders(res);
}

export const config = {
  // Everything except build assets, the two public image files and the share cards (public/og); lib/auth/gate.ts decides the rest.
  matcher: ["/((?!_next/static|_next/image|favicon.ico|icon.svg|pion-logo.svg|og/).*)"],
};
