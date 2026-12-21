import { isAddress, type Address } from "viem";
import { MIN_SECRET_LENGTH } from "@/lib/auth/gate";

// Settings for the PION holder check (wallet connection by signed message). Everything comes from environment
// variables, so the thresholds can change in Vercel without a code change.
//
//   PION_TOKEN_ADDRESS   the PION token contract. Unset: the whole feature is off and no button is shown.
//   PION_HOLDER_MIN      whole tokens needed for the Holder tier (default 1,000,000 = 0.1% of 1B).
//   PION_PRO_MIN         whole tokens needed for the Pro tier (default 5,000,000 = 0.5% of 1B).
//   PION_HOLDER_SECRET   key for the holder cookie (at least 32 characters). Falls back to PION_SESSION_SECRET.
//
// The feature is on only when the token address and a usable secret are both set (fail closed).

export type Tier = "free" | "holder" | "pro";
export const TIERS: readonly Tier[] = ["free", "holder", "pro"];

export const DEFAULT_HOLDER_MIN = 1_000_000;
export const DEFAULT_PRO_MIN = 5_000_000;

/** Reports per 10 minutes for each tier (the free figure is REPORT_RULE in lib/rate-limit.ts). */
export const REPORTS_PER_WINDOW: Record<Tier, number> = { free: 20, holder: 60, pro: 150 };

export type HolderConfig = { token: Address; holderMin: number; proMin: number; secret: string };

type Env = Record<string, string | undefined>;

function wholeNumber(raw: string | undefined, fallback: number): number {
  const s = (raw ?? "").trim().replace(/[_,]/g, "");
  const n = Number(s);
  return s !== "" && Number.isInteger(n) && n > 0 ? n : fallback;
}

/** The holder settings, or null when the feature is off. */
export function holderConfig(env: Env = process.env): HolderConfig | null {
  const token = (env.PION_TOKEN_ADDRESS ?? "").trim();
  if (!isAddress(token, { strict: false })) return null;
  const secret = (env.PION_HOLDER_SECRET ?? "").trim() || (env.PION_SESSION_SECRET ?? "").trim();
  if (secret.length < MIN_SECRET_LENGTH) return null;
  const holderMin = wholeNumber(env.PION_HOLDER_MIN, DEFAULT_HOLDER_MIN);
  const proMin = Math.max(holderMin, wholeNumber(env.PION_PRO_MIN, DEFAULT_PRO_MIN));
  return { token: token.toLowerCase() as Address, holderMin, proMin, secret };
}

export const holderEnabled = (env: Env = process.env) => holderConfig(env) !== null;

/** The tier for a balance in whole tokens. */
export function tierOf(wholeTokens: number, c: Pick<HolderConfig, "holderMin" | "proMin">): Tier {
  if (wholeTokens >= c.proMin) return "pro";
  if (wholeTokens >= c.holderMin) return "holder";
  return "free";
}
