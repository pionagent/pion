import { OUTSIDE_POOL_MIN_PCT_OF_SUPPLY } from "@/lib/tools/token-check-parse";
import { formatAmount, formatCountOf, formatShare } from "@/lib/ui/format";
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

export function holdersHeadline(h: HoldersHeadlineInput): HoldersHeadline {
  if (!h.complete) return { kind: "pending", text: TOKEN.noHeadline };
  const outsidePct = h.outsidePoolPctOfSupply;
  const small = h.topNPctOutsidePool === null || (outsidePct !== null && outsidePct < OUTSIDE_POOL_MIN_PCT_OF_SUPPLY);
  if (small) {
    const pool = h.poolPctOfSupply;
    const first =
      pool === null
        ? TOKEN.inPoolUnknown
        : formatShare(pool) === "100%" // only an exact 100% (formatShare never rounds up to it)
          ? TOKEN.inPoolAll
          : pool >= 100 - OUTSIDE_POOL_MIN_PCT_OF_SUPPLY
          ? TOKEN.inPoolAlmostAll(formatShare(pool))
          : TOKEN.inPoolWithLabelled(formatShare(pool));
    const second =
      h.holderCount === 0 || Number(h.outsidePool) === 0
        ? TOKEN.nothingOutside
        : TOKEN.outsideAmount(formatAmount(h.outsidePool), outsidePct === null ? null : formatShare(outsidePct, { nonZero: true }), formatCountOf(h.holderCount, "address", "addresses"));
    return { kind: "in-pool", text: `${first} ${second}` };
  }
  const emphasis = formatShare(h.topNPctOutsidePool, { nonZero: true });
  return {
    kind: "concentration",
    text: TOKEN.topNHeadline(h.topN, emphasis),
    emphasis,
    context: h.topNPctOfSupply === null ? null : TOKEN.topNOfTotal(formatShare(h.topNPctOfSupply, { nonZero: true })),
  };
}
