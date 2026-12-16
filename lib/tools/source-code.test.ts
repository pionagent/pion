import { readFileSync } from "node:fs";
import { beforeEach, describe, expect, it } from "vitest";
import { TOKEN } from "@/lib/ui/strings";
import { clearSourceCodeCache, explorerAddressUrl, getSourceCode, parseSourceCode } from "./source-code";

const A = "0xc4be5f25dfaa81ed188db01fee37e2ed4163c8d5" as const;
const ok = (body: unknown) => async () => ({ ok: true, json: async () => body });
const verified = { status: "1", message: "OK", result: [{ SourceCode: "contract X {}", ContractName: "PeerTokenLite", CompilerVersion: "v0.8.28+commit.7893614a" }] };
const unverified = { status: "1", message: "OK", result: [{ SourceCode: "", ContractName: "", CompilerVersion: "" }] };

describe("source code status from the Elysium explorer", () => {
  beforeEach(() => clearSourceCodeCache());

  it("links to the explorer's address page (EIP-3091 path, checksummed)", () => {

    expect(explorerAddressUrl(A).startsWith("https://elysium.kinetiq.xyz/address/0x")).toBe(true);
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
    const counted = (body: unknown) => async () => {
      calls++;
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
    let seen = "";
    await getSourceCode(A, {
      fetchImpl: async (url) => {
        seen = url;
        return ok(verified)();
      },
    });
    expect(seen).toMatch(/^https:\/\/elysium\.kinetiq\.xyz\/api\?module=contract&action=getsourcecode&address=0x[0-9a-fA-F]{40}$/);
  });

  it("uses neutral words: not published is a plain fact, with the Montra context", () => {
    const words = Object.values(TOKEN.sourceCode).join(" ");
    expect(words).not.toMatch(/scam|rug|fraud|risky|danger|unsafe|warning/i);
    expect(TOKEN.sourceCode.notPublishedNote).toMatch(/Most tokens launched on Montra/);
    const report = readFileSync("app/token/[address]/token-report.tsx", "utf8");
    expect(report).toContain("<SourceCodeFact");
    expect(report).toContain('rel="noopener noreferrer"');
  });
});
