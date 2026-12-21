import { readdirSync, readFileSync, statSync } from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";

// No secret in the repository's own files: code, tests, docs, scripts and config. Looks for token-shaped
// strings, secrets written into an example setting, and (when they are set in this environment, for example on
// CI) the actual values of the secret settings. Never prints a match itself: only the file name.

const root = process.cwd();
const SKIP_DIRS = new Set(["node_modules", ".next", ".cache", ".git", ".vercel", "coverage"]);
const TEXT = /\.(ts|tsx|mts|mjs|js|cjs|json|md|css|txt|cmd|yml|yaml)$/;

function files(): string[] {
  const out: string[] = [];
  const walk = (dir: string) => {
    for (const name of readdirSync(dir)) {
      if (SKIP_DIRS.has(name) || name.startsWith(".env")) continue;
      const p = path.join(dir, name);
      const st = statSync(p);
      if (st.isDirectory()) walk(p);
      else if (TEXT.test(name) && st.size < 2_000_000 && name !== "package-lock.json") out.push(p);
    }
  };
  walk(root);
  return out;
}

const rel = (p: string) => path.relative(root, p).split(path.sep).join("/");

const PATTERNS: [string, RegExp][] = [
  ["Telegram bot token", /\b\d{6,12}:[A-Za-z0-9_-]{30,}\b/],
  ["Telegram API URL with a token", /api\.telegram\.org\/bot\d/],
  ["a secret setting written with a value", /\b(TELEGRAM_BOT_TOKEN|TELEGRAM_WEBHOOK_SECRET|PION_SESSION_SECRET|PION_ACCESS_PASSWORD|BITQUERY_TOKEN|ROBINHOOD_RPC_URL|PION_HOLDER_SECRET)\s*=\s*["']?[A-Za-z0-9_:/.+-]{12,}/],
  ["a secret_token given as a literal", /secret_token["']?\s*:\s*["'][A-Za-z0-9_-]{8,}["']/],
];

const SECRET_ENV = ["TELEGRAM_BOT_TOKEN", "TELEGRAM_WEBHOOK_SECRET", "PION_SESSION_SECRET", "PION_ACCESS_PASSWORD", "BITQUERY_TOKEN", "ROBINHOOD_RPC_URL", "PION_HOLDER_SECRET"];

describe("no secrets in the repository's files", () => {
  const all = files();

  it("scans a real set of files", () => {
    const names = all.map(rel);
    for (const f of ["proxy.ts", "lib/bot/webhook.ts", "app/api/telegram/webhook/route.ts", "scripts/telegram-webhook.mts", "docs/telegram-bot.md", "README.md"]) expect(names).toContain(f);
  });

  it("no token-shaped strings or secrets written into settings", () => {
    const hits: string[] = [];
    for (const f of all) {
      const text = readFileSync(f, "utf8");
      for (const [what, re] of PATTERNS) if (re.test(text)) hits.push(`${rel(f)}: ${what}`);
    }
    expect(hits).toEqual([]);
  });

  it("no actual secret value (checked when the settings are present in this environment)", () => {
    const values = SECRET_ENV.map((k) => process.env[k]?.trim() ?? "").filter((v) => v.length >= 8);
    const hits: string[] = [];
    for (const f of all) {
      const text = readFileSync(f, "utf8");
      // Only the file name is reported, never the value.
      if (values.some((v) => text.includes(v))) hits.push(rel(f));
    }
    expect(hits).toEqual([]);
  });

  it("the patterns catch what they should (self-check, values built at run time)", () => {
    const fakeToken = ["987654321", "A".repeat(35)].join(":");
    expect(PATTERNS[0][1].test(fakeToken)).toBe(true);
    expect(PATTERNS[1][1].test("https://api.telegram.org/bot" + "1")).toBe(true);
    expect(PATTERNS[2][1].test("TELEGRAM_WEBHOOK_SECRET=" + "z".repeat(40))).toBe(true);
    expect(PATTERNS[2][1].test("TELEGRAM_WEBHOOK_SECRET")).toBe(false);
    expect(PATTERNS[3][1].test(`secret_token: "${"q".repeat(20)}"`)).toBe(true);
  });
});
