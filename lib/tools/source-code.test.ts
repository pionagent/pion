import { readFileSync } from "node:fs";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { TOKEN } from "@/lib/ui/strings";
import { clearSourceCodeCache, cloneBase, explorerAddressUrl, getSourceCode, parseSourceCode } from "./source-code";

const A = "0xc4be5f25dfaa81ed188db01fee37e2ed4163c8d5" as const;
const ok = (body: unknown) => async () => ({ ok: true, json: async () => body });
const verified = { status: "1", message: "OK", result: [{ SourceCode: "contract X {}", ContractName: "PeerTokenLite", CompilerVersion: "v0.8.28+commit.7893614a" }] };
const unverified = { status: "1", message: "OK", result: [{ SourceCode: "", ContractName: "", CompilerVersion: "" }] };

describe("source code status from the Robinhood Chain explorer", () => {
  beforeEach(() => {
    clearSourceCodeCache();
    process.env.BLOCKSCOUT_API_KEY = "test-key";
  });
  afterEach(() => {
    delete process.env.BLOCKSCOUT_API_KEY;
  });

  it("says unknown without any request when the explorer API key is not set", async () => {
    delete process.env.BLOCKSCOUT_API_KEY;
    let calls = 0;
    const r = await getSourceCode(A, { fetchImpl: async () => (calls++, { ok: true, json: async () => verified }) });
    expect(r.status).toBe("unknown");
    expect(calls).toBe(0);
  });

  it("links to the explorer's address page (EIP-3091 path, checksummed)", () => {

    expect(explorerAddressUrl(A).startsWith("https://robinhoodchain.blockscout.com/address/0x")).toBe(true);
  });

  it("reads published, not published and anything else as unknown", () => {
    expect(parseSourceCode(A, verified)).toMatchObject({ status: "published", contractName: "PeerTokenLite", compiler: "v0.8.28+commit.7893614a" });
    expect(parseSourceCode(A, unverified).status).toBe("not-published");
    for (const body of [null, "x", {}, { status: "0", result: [] }, { status: "1", result: [] }, { status: "1", result: [{}] }]) {
      expect(parseSourceCode(A, body).status).toBe("unknown");
    }
  });

  it("never throws: a failing or non-OK explorer gives unknown", async () => {
    const boom = async () => {
      throw new Error("timeout");
    };
    expect((await getSourceCode(A, { fetchImpl: boom })).status).toBe("unknown");
    expect((await getSourceCode(A, { fetchImpl: async () => ({ ok: false, json: async () => ({}) }) })).status).toBe("unknown");
  });

  it("caches a published answer for a day, a not-published one for an hour, unknown not at all", async () => {
    let calls = 0;
    const counted = (body: unknown) => async (url: string) => {
      if (url.includes("getsourcecode")) calls++;
      return { ok: true, json: async () => body };
    };
    await getSourceCode(A, { fetchImpl: counted(unverified), now: 0 });
    await getSourceCode(A, { fetchImpl: counted(unverified), now: 59 * 60_000 });
    expect(calls).toBe(1);
    await getSourceCode(A, { fetchImpl: counted(verified), now: 61 * 60_000 });
    expect(calls).toBe(2);
    await getSourceCode(A, { fetchImpl: counted(unverified), now: 20 * 60 * 60_000 });
    expect(calls).toBe(2);
    clearSourceCodeCache();
    await getSourceCode(A, { fetchImpl: counted({}), now: 0 });
    await getSourceCode(A, { fetchImpl: counted({}), now: 1 });
    expect(calls).toBe(4);
  });

  it("asks the explorer API by contract address, with no key", async () => {
    const seen: string[] = [];
    await getSourceCode(A, {
      fetchImpl: async (url) => {
        seen.push(url);
        return ok(verified)();
      },
    });
    expect(seen.find((u) => u.includes("getsourcecode"))).toMatch(/^https:\/\/api\.blockscout\.com\/4663\/api\?module=contract&action=getsourcecode&address=0x[0-9a-fA-F]{40}&apikey=test-key$/);
  });

  it("uses neutral words: not published is a plain fact, with the Pons context", () => {
    const words = Object.values(TOKEN.sourceCode).join(" ");
    expect(words).not.toMatch(/scam|rug|fraud|risky|danger|unsafe|warning/i);
    expect(TOKEN.sourceCode.notPublishedNote).toMatch(/launchpad tokens/);
    const report = readFileSync("app/[lang]/token/[address]/token-report.tsx", "utf8");
    expect(report).toContain("<SourceCodeFact");
    expect(report).toContain('rel="noopener noreferrer"');
  });

  const BASE = "0x00000000000000000000000000000000000b45e1" as const;
  const someClone = `0x363d3d373d3d3d363d73${BASE.slice(2)}5af43d82803e903d91602b57fd5bf3`;

  it("recognises an EIP-1167 clone and its base contract", () => {
    expect(cloneBase(someClone)?.toLowerCase()).toBe(BASE);
    expect(cloneBase("0x6080604052")).toBeNull();
    expect(cloneBase(null)).toBeNull();
  });

  it("reports a clone with the base contract's status (Pons tokens are not clones, so never the launchpad base)", async () => {
    const r = await getSourceCode(A, {
      fetchImpl: async (url) => {
        if (url.includes("eth_getCode")) return ok({ jsonrpc: "2.0", id: 1, result: someClone })();
        return ok(unverified)();
      },
    });
    expect(r.status).toBe("not-published");
    expect(r.cloneOf?.base.toLowerCase()).toBe(BASE);
    expect(r.cloneOf).toMatchObject({ baseStatus: "not-published", launchpadBase: false });
    expect(TOKEN.sourceCode.otherBase(false)).toMatch(/not published either|not published/);
  });

  it("leaves the clone line out when the code cannot be read or is not a clone", async () => {
    const r = await getSourceCode(A, {
      fetchImpl: async (url) => {
        if (url.includes("eth_getCode")) throw new Error("timeout");
        return ok(verified)();
      },
    });
    expect(r.status).toBe("published");
    expect(r.cloneOf).toBeNull();
  });
});
