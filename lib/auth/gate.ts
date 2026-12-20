import type { SessionKeys } from "@/lib/auth/session";
import { isPublicSite } from "@/lib/public-site";

// The access gate: one shared password for the whole site. Pure decisions only; proxy.ts applies them.
//
// Modes:
//  - "on":     PION_ACCESS_PASSWORD and PION_SESSION_SECRET (at least 32 characters) are set. Every page and
//              API route needs a valid session cookie.
//  - "open":   local development only (NODE_ENV is not "production" and VERCEL is unset) with
//              PION_ACCESS_PASSWORD unset. No gate, so `npm run dev` keeps working.
//  - "public": PION_PUBLIC is "1" or "true" (lib/public-site.ts). No sign-in at all; /login goes to the home page.
//              The per-visitor rate limit and the daily ceiling (lib/rate-limit.ts) still apply.
//  - "closed": fail closed. Production (or Vercel) without a password, or a password without a usable secret.
//              Pages go to the login page, which says access is not configured; API routes answer 401.

export const MIN_SECRET_LENGTH = 32;

export type GateEnv = {
  NODE_ENV?: string;
  VERCEL?: string;
  PION_ACCESS_PASSWORD?: string;
  PION_SESSION_SECRET?: string;
  PION_PUBLIC?: string;
};

export type GateMode = { kind: "public" } | { kind: "open" } | { kind: "closed" } | ({ kind: "on" } & SessionKeys);

export function gateMode(env: GateEnv): GateMode {
  if (isPublicSite(env)) return { kind: "public" };
  const password = env.PION_ACCESS_PASSWORD ?? "";
  const secret = env.PION_SESSION_SECRET ?? "";
  const production = env.NODE_ENV === "production" || Boolean(env.VERCEL);
  if (password.trim() === "") return production ? { kind: "closed" } : { kind: "open" };
  if (secret.trim().length < MIN_SECRET_LENGTH) return { kind: "closed" };
  return { kind: "on", password, secret };
}

/** Paths anyone may load: the login page and its routes, robots.txt, and the static files the login page uses. */
export function isPublicPath(pathname: string): boolean {
  return (
    pathname === "/login" ||
    pathname === "/api/login" ||
    pathname === "/api/logout" ||
    pathname === "/robots.txt" ||
    pathname === "/favicon.ico" ||
    pathname === "/icon.svg" ||
    pathname === "/pion-logo.svg" ||
    pathname === "/pion-logo-day.svg" ||
    pathname.startsWith("/_next/static/") ||
    pathname.startsWith("/_next/image")
  );
}

export const isApiPath = (pathname: string) => pathname === "/api" || pathname.startsWith("/api/");

/**
 * The Telegram webhook (app/api/telegram/webhook/route.ts): Telegram cannot sign in, so this one exact path,
 * and only for POST, skips the session check. The route checks Telegram's secret header itself and refuses
 * everything when TELEGRAM_WEBHOOK_SECRET is not set (fail closed). Every other path and method stays gated.
 * (Same value as TELEGRAM_WEBHOOK_PATH in lib/bot/webhook-logic.ts; a test keeps them equal.)
 */
export const WEBHOOK_PATH = "/api/telegram/webhook";
export function isWebhookRequest(pathname: string, method: string): boolean {
  return pathname === WEBHOOK_PATH && method === "POST";
}

/**
 * The alert run (app/api/alerts/run/route.ts): an outside scheduler cannot sign in either, so this one exact path,
 * and only for POST, skips the session check. The route checks ALERTS_CRON_SECRET itself (fail closed).
 * (Same value as ALERTS_RUN_PATH in lib/alerts/logic.ts; a test keeps them equal.)
 */
export const ALERTS_PATH = "/api/alerts/run";
export function isAlertsRunRequest(pathname: string, method: string): boolean {
  return pathname === ALERTS_PATH && method === "POST";
}

export type AccessDecision =
  | { action: "allow" }
  /** Public site: the sign-in page is not needed, so send the browser to the home page. */
  | { action: "home" }
  /** Pages: send the browser to /login. */
  | { action: "login"; error: "config" | null }
  /** API routes: 401 with a short JSON message. */
  | { action: "unauthorized" };

export function decideAccess(pathname: string, mode: GateMode, hasValidSession: boolean, method = "GET"): AccessDecision {
  if (mode.kind === "public") return pathname === "/login" ? { action: "home" } : { action: "allow" };
  if (isPublicPath(pathname) || mode.kind === "open" || isWebhookRequest(pathname, method) || isAlertsRunRequest(pathname, method)) return { action: "allow" };
  if (mode.kind === "on" && hasValidSession) return { action: "allow" };
  if (isApiPath(pathname)) return { action: "unauthorized" };
  return { action: "login", error: mode.kind === "closed" ? "config" : null };
}

/**
 * Where to go after signing in. Only a same-site path is accepted ("/..." but not "//host" or "/\host"), so the
 * login form cannot be used to send someone to another website. Anything else becomes "/".
 */
export function safeNextPath(value: unknown): string {
  if (typeof value !== "string" || value.length > 512) return "/";
  if (!value.startsWith("/") || value.startsWith("//") || value.startsWith("/\\")) return "/";
  if (/[\u0000-\u001f\\]/.test(value)) return "/";
  if (value === "/login" || value.startsWith("/login?") || isApiPath(value.split("?")[0])) return "/";
  return value;
}

export const GATE_TEXT = {
  unauthorized: "Sign in to use Pion. Your session may have ended.",
  notConfigured: "Access is not configured on this server.",
};
