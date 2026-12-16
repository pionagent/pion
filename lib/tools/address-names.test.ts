import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { NAME_TAG } from "@/lib/ui/strings";
import { knownName, MAX_LOOKUPS, nameAddresses } from "./address-names";
import { LAUNCHPADS, UNISWAP_V4 } from "./launchpads";
import { MONTRA_TOKEN_BASE } from "./source-code";

const addr = (n: number) => `0x${n.toString(16).padStart(40, "0")}`;

describe("address names (public-tag style)", () => {
  it("knows the contracts Pion already relies on", () => {
    expect(knownName(UNISWAP_V4.poolManager)?.name).toBe("Uniswap v4 PoolManager");
    expect(knownName(LAUNCHPADS[0].launcher.toLowerCase())).toEqual({ name: "Montra launcher", source: "pion" });
    expect(knownName(MONTRA_TOKEN_BASE)?.name).toBe("Montra token base contract");
    expect(knownName(addr(12345))).toBeNull();
  });

  it("adds contract names published on the explorer, and leaves the rest unnamed", async () => {
    const names = await nameAddresses([UNISWAP_V4.poolManager, addr(1), addr(2), null, "not an address", addr(1)], async (a) =>
      a.endsWith("1") ? { status: "published", contractName: "  WHYPE  " } : { status: "not-published" },
    );
    expect(names[UNISWAP_V4.poolManager].source).toBe("pion");
    expect(Object.values(names).find((n) => n.source === "explorer")).toEqual({ name: "WHYPE", source: "explorer" });
    expect(Object.keys(names)).toHaveLength(2);
  });

  it("asks the explorer at most a few times per call, and never throws", async () => {
    let asked = 0;
    const names = await nameAddresses(
      Array.from({ length: 12 }, (_, i) => addr(100 + i)),
      async () => {
        asked++;
        throw new Error("timeout");
      },
    );
    expect(asked).toBe(MAX_LOOKUPS);
    expect(names).toEqual({});
  });

  it("says where a name comes from, in neutral words", () => {
    const words = Object.values(NAME_TAG).join(" ");
    expect(words).not.toMatch(/scam|rug|fraud|risky|danger|unsafe/i);
    expect(NAME_TAG.note).toMatch(/without a name is ordinary/);
    expect(readFileSync("app/wallet/[address]/report.tsx", "utf8")).toContain("<NameTag names={f.names} address={x.funder} />");
    expect(readFileSync("app/token/[address]/token-report.tsx", "utf8")).toContain("<NameTag names={d.names} address={x.address} />");
  });
});
