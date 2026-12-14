import { OUTSIDE_POOL_MIN_PCT_OF_SUPPLY } from "@/lib/tools/token-check-parse";
import { formatAmount, formatCountOf, formatPct } from "@/lib/ui/format";
import { TOKEN } from "@/lib/ui/strings";

// The one place the token report's holders headline is built. The API returns it and the page shows it as is.

export type HoldersHeadline =
  /** Not every transfer is read yet (or the cross-check differs): no figure. */
  | { kind: "pending"; text: string }
  /** Less than OUTSIDE_POOL_MIN_PCT_OF_SUPPLY of the supply is outside the pool: a plain statement of where it is. */
  | { kind: "in-pool"; text: string }
  /** The top-N share of the supply outside the pool, with the same holders' share of the total supply below it. */
  | { kind: "concentration"; text: string; emphasis: string; context: string | null };

export type HoldersHeadlineInput = {
  complete: boolean;
  topN: number;
  topNPctOutsidePool: number | null;
  topNPctOfSupply: number | null;
  poolPctOfSupply: number | null;
  outsidePoolPctOfSupply: number | null;
  /** Decimal amount, as the API returns it. */
  outsidePool: string;
  holderCount: number;
};

/** "99.99%": rounded down, so a pool short of the whole supply never reads as 100%. */
export function poolShareText(p: number): string {
  if (p >= 100) return "100%";
  const floored = Math.floor(p * 100) / 100;
  return floored < 0.01 ? formatPct(p) : `${floored.toFixed(2).replace(/\.?0+$/, "")}%`;
}

/** Share of a non-zero amount: "<0.01%" rather than "0%" when it rounds to zero. */
function smallShareText(p: number): string {
  return p < 0.01 ? "<0.01%" : formatPct(p);
}

export function holdersHeadline(h: HoldersHeadlineInput): HoldersHeadline {
  if (!h.complete) return { kind: "pending", text: TOKEN.noHeadline };
  const outsidePct = h.outsidePoolPctOfSupply;
  const small = h.topNPctOutsidePool === null || (outsidePct !== null && outsidePct < OUTSIDE_POOL_MIN_PCT_OF_SUPPLY);
  if (small) {
    const pool = h.poolPctOfSupply;
    const first =
      pool === null
        ? TOKEN.inPoolUnknown
        : pool >= 100 - OUTSIDE_POOL_MIN_PCT_OF_SUPPLY
          ? TOKEN.inPoolAlmostAll(poolShareText(pool))
          : TOKEN.inPoolWithLabelled(poolShareText(pool));
    const second =
      h.holderCount === 0 || Number(h.outsidePool) === 0
        ? TOKEN.nothingOutside
        : TOKEN.outsideAmount(formatAmount(h.outsidePool), outsidePct === null ? null : smallShareText(outsidePct), formatCountOf(h.holderCount, "address", "addresses"));
    return { kind: "in-pool", text: `${first} ${second}` };
  }
  const emphasis = formatPct(h.topNPctOutsidePool);
  return {
    kind: "concentration",
    text: TOKEN.topNHeadline(h.topN, emphasis),
    emphasis,
    context: h.topNPctOfSupply === null ? null : TOKEN.topNOfTotal(formatPct(h.topNPctOfSupply)),
  };
}
