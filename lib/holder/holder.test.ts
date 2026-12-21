import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { privateKeyToAccount } from "viem/accounts";
import { holderConfig, tierOf } from "./config";
import { HOLDER_COOKIE, HOLDER_NONCE_COOKIE, readChallenge, readHolder, signChallenge, signHolder, trustedTier } from "./cookie";
import { holderMessage } from "./message";
import { reportRuleFor, REPORT_RULE, visitorTier } from "@/lib/rate-limit";

vi.mock("./balance", () => ({ wholeBalance: vi.fn(async () => 1_250_000) }));

const SECRET = "s".repeat(40);
const TOKEN = "0x1111111111111111111111111111111111111111";
const ENV = { PION_TOKEN_ADDRESS: TOKEN, PION_SESSION_SECRET: SECRET };
const NOW = 1_800_000_000_000;
const account = privateKeyToAccount("0x59c6995e998f97a5a0044966f0945389dc9e86dae88c7a8412f4603b6b78690d");

describe("holder settings", () => {
  it("is off without a token address or a usable secret, and reads the thresholds", () => {
    expect(holderConfig({})).toBeNull();
    expect(holderConfig({ PION_TOKEN_ADDRESS: TOKEN })).toBeNull();
    expect(holderConfig({ PION_TOKEN_ADDRESS: TOKEN, PION_SESSION_SECRET: "short" })).toBeNull();
    expect(holderConfig({ PION_TOKEN_ADDRESS: "nope", PION_SESSION_SECRET: SECRET })).toBeNull();
    expect(holderConfig(ENV)).toMatchObject({ holderMin: 1_000_000, proMin: 5_000_000 });
    expect(holderConfig({ ...ENV, PION_HOLDER_MIN: "2,000,000", PION_PRO_MIN: "1" })).toMatchObject({ holderMin: 2_000_000, proMin: 2_000_000 });
  });

  it("puts balances in tiers", () => {
    const c = { holderMin: 1_000_000, proMin: 5_000_000 };
    expect(tierOf(999_999, c)).toBe("free");
    expect(tierOf(1_000_000, c)).toBe("holder");
    expect(tierOf(5_000_000, c)).toBe("pro");
  });
});

describe("holder cookies", () => {
  it("round-trips and refuses tampering, other keys, expiry and the wrong kind", async () => {
    const v = await signHolder(SECRET, { address: account.address, tier: "holder", balance: 1_250_000, checkedSec: NOW / 1000 }, NOW);
    expect(await readHolder(SECRET, v, NOW)).toMatchObject({ address: account.address, tier: "holder", balance: 1_250_000 });
    expect(await readHolder(SECRET, v.replace(".holder.", ".pro."), NOW)).toBeNull();
    expect(await readHolder("x".repeat(40), v, NOW)).toBeNull();
    expect(await readHolder(SECRET, v, NOW + 8 * 86_400_000)).toBeNull();
    const c = await signChallenge(SECRET, "abcdefghijklmnopqrstuv", NOW);
    expect(await readChallenge(SECRET, c, NOW)).toMatchObject({ nonce: "abcdefghijklmnopqrstuv" });
    expect(await readChallenge(SECRET, c, NOW + 6 * 60_000)).toBeNull();
    expect(await readHolder(SECRET, c, NOW)).toBeNull();
  });

  it("trusts a tier only while its balance reading is under a day old", async () => {
    const h = await readHolder(SECRET, await signHolder(SECRET, { address: account.address, tier: "pro", balance: 6e6, checkedSec: NOW / 1000 }, NOW), NOW);
    expect(trustedTier(h, NOW + 3_600_000)).toBe("pro");
    expect(trustedTier(h, NOW + 25 * 3_600_000)).toBe("free");
    expect(trustedTier(null, NOW)).toBe("free");
  });

  it("says in the message that signing moves no funds", () => {
    const m = holderMessage({ site: "www.pionagent.xyz", address: account.address, nonce: "n", issuedSec: 0 });
    expect(m).toContain(account.address);
    expect(m).toContain("moves no funds");
  });
});

describe("rate limit tiers", () => {
  it("gives holders 3x and Pro 7.5x the free reports", async () => {
    expect(reportRuleFor("free")).toEqual(REPORT_RULE);
    expect(reportRuleFor("holder").perWindow).toBe(REPORT_RULE.perWindow * 3);
    expect(reportRuleFor("pro").perWindow).toBe(REPORT_RULE.perWindow * 7.5);
    const v = await signHolder(SECRET, { address: account.address, tier: "holder", balance: 1_250_000, checkedSec: NOW / 1000 }, NOW);
    const headers = new Headers({ cookie: `${HOLDER_COOKIE}=${v}` });
    expect(await visitorTier(headers, NOW, ENV)).toBe("holder");
    expect(await visitorTier(headers, NOW, {})).toBe("free");
  });
});

describe("connect flow", () => {
  const saved = { ...process.env };
  beforeEach(() => Object.assign(process.env, ENV));
  afterEach(() => {
    for (const k of Object.keys(ENV)) delete process.env[k];
    Object.assign(process.env, saved);
  });

  const cookieOf = (res: Response, name: string) => /^([^=]+)=([^;]*)/.exec(res.headers.getSetCookie().find((c) => c.startsWith(`${name}=`)) ?? "")?.[2] ?? "";

  it("checks a real signature over the server's message and sets the holder cookie", async () => {
    const { holderChallenge, holderVerify, holderStatus } = await import("./service");
    const post = (path: string, body: unknown, cookie = "") =>
      new Request(`https://www.pionagent.xyz${path}`, { method: "POST", headers: { host: "www.pionagent.xyz", cookie, "content-type": "application/json" }, body: JSON.stringify(body) });
    const ch = await holderChallenge(post("/api/holder/challenge", { address: account.address }), NOW);
    const { message } = (await ch.json()) as { message: string };
    const nonce = cookieOf(ch, HOLDER_NONCE_COOKIE);
    const signature = await account.signMessage({ message });

    const bad = await holderVerify(post("/api/holder/verify", { address: account.address, signature: await account.signMessage({ message: "other" }) }, `${HOLDER_NONCE_COOKIE}=${nonce}`), NOW);
    expect(await bad.json()).toMatchObject({ ok: false, kind: "bad-signature" });
    const noNonce = await holderVerify(post("/api/holder/verify", { address: account.address, signature }), NOW);
    expect(await noNonce.json()).toMatchObject({ ok: false, kind: "expired" });

    const ok = await holderVerify(post("/api/holder/verify", { address: account.address, signature }, `${HOLDER_NONCE_COOKIE}=${nonce}`), NOW);
    expect(await ok.json()).toMatchObject({ ok: true, holder: { tier: "holder", balance: 1_250_000 } });
    const holder = cookieOf(ok, HOLDER_COOKIE);
    expect(holder).not.toBe("");

    const st = await holderStatus(new Request("https://www.pionagent.xyz/api/holder", { headers: { cookie: `${HOLDER_COOKIE}=${holder}` } }), NOW + 60_000);
    expect(await st.json()).toMatchObject({ enabled: true, holder: { address: account.address, tier: "holder", checkedAgoSec: 60 } });
  });

  it("gives a Holder a one-time bot link, and nobody else", async () => {
    process.env.TELEGRAM_BOT_USERNAME = "PionRhBot";
    const { holderTelegramLink } = await import("./service");
    const { readLinkCode } = await import("./telegram");
    const cookie = async (tier: "free" | "holder") =>
      `${HOLDER_COOKIE}=${await signHolder(SECRET, { address: account.address, tier, balance: tier === "free" ? 0 : 2e6, checkedSec: NOW / 1000 }, NOW)}`;
    const req = (c = "") => new Request("https://x/api/holder/telegram", { method: "POST", headers: { cookie: c } });
    expect((await holderTelegramLink(req(), NOW)).status).toBe(401);
    expect((await holderTelegramLink(req(await cookie("free")), NOW)).status).toBe(403);
    const { url } = (await (await holderTelegramLink(req(await cookie("holder")), NOW)).json()) as { url: string };
    expect(url).toMatch(/^https:\/\/t\.me\/PionRhBot\?start=[A-Za-z0-9_-]{48}$/);
    expect(await readLinkCode(SECRET, url.split("=")[1], NOW)).toEqual({ ok: true, address: account.address });
    delete process.env.TELEGRAM_BOT_USERNAME;
  });

  it("reports the feature as off without a token address", async () => {
    delete process.env.PION_TOKEN_ADDRESS;
    const { holderStatus } = await import("./service");
    expect(await (await holderStatus(new Request("https://x/api/holder"))).json()).toEqual({ enabled: false });
  });
});

describe("official PION", () => {
  it("spots look-alikes by name or symbol and leaves other tokens alone", async () => {
    const { looksLikePion, pionMatch, officialToken } = await import("./official");
    for (const n of ["PION", "$pion", "Pion Agent", "PionAI", "PION token", "p-i-o-n"]) expect(looksLikePion(n, null), n).toBe(true);
    for (const n of ["Pioneer", "Champion", "Pions", "Onion", null]) expect(looksLikePion(n, null), String(n)).toBe(false);
    expect(looksLikePion("Something", "PION")).toBe(true);
    expect(pionMatch(TOKEN.toUpperCase().replace("0X", "0x"), "PION", "PION", TOKEN)).toBe("official");
    expect(pionMatch("0x2222222222222222222222222222222222222222", "Pion", "PION", TOKEN)).toBe("fake");
    expect(pionMatch("0x2222222222222222222222222222222222222222", "Pion", "PION", null)).toBeNull();
    expect(pionMatch("0x2222222222222222222222222222222222222222", "Doge", "DOGE", TOKEN)).toBeNull();
    expect(officialToken({})).toBeNull();
    expect(officialToken({ ...ENV, PION_PONS_URL: "javascript:alert(1)" })?.ponsUrl).toBeNull();
    expect(officialToken({ ...ENV, PION_PONS_URL: "https://pons.example/token/x" })?.ponsUrl).toBe("https://pons.example/token/x");
  });
});
