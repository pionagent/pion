import type { NextRequest } from "next/server";
import { NextResponse } from "next/server";
import { gateMode, safeNextPath } from "@/lib/auth/gate";
import { passwordMatches, SESSION_COOKIE, SESSION_TTL_SECONDS, signSession } from "@/lib/auth/session";
import { clientIp, loginThrottle } from "@/lib/auth/throttle";

// POST /api/login (form fields: password, next)
// Checks the shared password and sets the session cookie. Answers with a 303 redirect either way, so the plain
// HTML form on /login works without JavaScript: to `next` on success, back to /login with an error code otherwise.
// Failed attempts are throttled per IP (lib/auth/throttle.ts). The password is never logged or echoed.

function redirect(request: NextRequest, path: string): NextResponse {
  const res = NextResponse.redirect(new URL(path, request.url), 303);
  res.headers.set("Cache-Control", "no-store");
  return res;
}

function backToLogin(request: NextRequest, error: "wrong" | "blocked" | "config", next: string): NextResponse {
  const params = new URLSearchParams({ error });
  if (next !== "/") params.set("next", next);
  return redirect(request, `/login?${params}`);
}

export async function POST(request: NextRequest) {
  const form = await request.formData().catch(() => null);
  const next = safeNextPath(form?.get("next"));
  const mode = gateMode(process.env);

  if (mode.kind === "open" || mode.kind === "public") return redirect(request, next);
  if (mode.kind === "closed") return backToLogin(request, "config", next);

  const ip = clientIp(request.headers);
  const now = Date.now();
  if (loginThrottle.blockedFor(ip, now) > 0) return backToLogin(request, "blocked", next);

  if (!(await passwordMatches(form?.get("password"), mode.password))) {
    const blockedNow = loginThrottle.fail(ip, now);
    return backToLogin(request, blockedNow ? "blocked" : "wrong", next);
  }

  loginThrottle.succeed(ip);
  const res = redirect(request, next);
  res.cookies.set(SESSION_COOKIE, await signSession(mode, now), {
    httpOnly: true,
    secure: true,
    sameSite: "lax",
    path: "/",
    maxAge: SESSION_TTL_SECONDS,
  });
  return res;
}
