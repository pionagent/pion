import type { NextRequest } from "next/server";
import { NextResponse } from "next/server";
import { SESSION_COOKIE } from "@/lib/auth/session";

// POST /api/logout
// Clears the session cookie and goes to /login. POST only, so a link preview or prefetch cannot sign anyone out.

export async function POST(request: NextRequest) {
  const res = NextResponse.redirect(new URL("/login?signedOut=1", request.url), 303);
  res.headers.set("Cache-Control", "no-store");
  res.cookies.set(SESSION_COOKIE, "", { httpOnly: true, secure: true, sameSite: "lax", path: "/", maxAge: 0 });
  return res;
}
