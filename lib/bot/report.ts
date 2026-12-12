import type { CheckOutcome, PartState } from "@/lib/bot/check";
import { BOT_TEXT } from "@/lib/bot/texts";
import { plural } from "@/lib/plural";
import {
  formatAgeDays,
  formatAmount,
  formatCount,
  formatCountOf,
  formatDateTime,
  formatMultiple,
  formatPct,
  formatWindowDays,
  shortenAddress,
} from "@/lib/ui/format";
import { FUNDING } from "@/lib/ui/strings";

// Turns one CheckOutcome into the plain-text Telegram reply (no Markdown, so nothing needs escaping).
// Same facts and neutral wording as the web report, in a phone-sized summary.

const NAMES = { wallet: "wallet score and facts", funding: "first funder", launches: "launches", behavior: "launch behavior" } as const;
type PartName = keyof typeof NAMES;

const MAX_OBSERVATIONS = 3;

function unavailable(p: PartState<unknown>): string {
  return p.state === "timeout" ? "not finished in time" : p.state === "error" ? `not available (${p.reason})` : "";
}

export function formatReport(o: CheckOutcome): string {
  const lines: string[] = [];
  const w = o.wallet.state === "ok" ? o.wallet.value : null;
  const f = o.funding.state === "ok" ? o.funding.value : null;
  const l = o.launches.state === "ok" ? o.launches.value : null;
  const b = o.behavior.state === "ok" ? o.behavior.value : null;

  lines.push(`Pion report for ${shortenAddress(o.address)}`);

  // Headline: score and launch behavior.
  const head: string[] = [];
  if (w) {
    const s = w.score;
    const value = s.totalScore === null ? `not scored (${s.band})` : `${s.totalScore}/100, ${s.band}`;
    head.push(`Wallet score: ${value} (confidence: ${s.confidence})`);
  } else head.push(`Wallet score: ${unavailable(o.wallet)}`);
  if (b) head.push(`Launch behavior: ${b.assessment.label} (confidence: ${b.assessment.confidence})`);
  else head.push(`Launch behavior: ${unavailable(o.behavior)}`);
  lines.push(head.join("\n"));

  // Wallet facts, first funder, launches.
  const facts: string[] = [];
  if (w) {
    const h = w.history;
    const active =
      h.activeDaysMin !== null && h.activeDaysMax !== null && h.activeDaysMin !== h.activeDaysMax
        ? `${h.activeDaysMin}-${h.activeDaysMax} (estimate)`
        : formatCount(h.activeDays);
    const ofDays = h.daysSinceFirstSent !== null ? ` of ${formatCountOf(h.daysSinceFirstSent, "calendar day", "calendar days")}` : "";
    facts.push(`Age: ${formatAgeDays(h.ageDays)}`);
    facts.push(`Transactions sent: ${formatCount(h.transactionCount)} in total`);
    facts.push(`Active days: ${active}${ofDays}`);
    if (h.isContract) facts.push("Address type: contract (not a wallet)");
  } else facts.push(`Wallet facts: ${unavailable(o.wallet)}`);

  if (f) {
    if (f.status !== "found" || !f.funding) facts.push("First funder: no incoming HYPE transfer found");
    else {
      const x = f.funding;
      const type = x.funderType === "contract" ? FUNDING.funderContract : FUNDING.funderEoa;
      const parent = x.parentChain ? ", came from the parent chain" : "";
      facts.push(`First funder: ${shortenAddress(x.funder)} (${type.toLowerCase()}${parent}), ${formatAmount(x.amountHype, "HYPE")} on ${formatDateTime(x.time)}`);
    }
  } else facts.push(`First funder: ${unavailable(o.funding)}`);

  const found = l ? l.coverage.launchTransactionsFound : b ? b.coverage.launchTransactionsFound : null;
  if (found === null) facts.push(`Montra launches: ${unavailable(o.launches)}`);
  else if (found === 0) facts.push("Montra launches: none found");
  else {
    const checked = b
      ? `${formatCountOf(b.coverage.launchesSelected, "most recent launch", "most recent launches")} checked, ${formatCount(b.coverage.launchesMeasured)} measured`
      : `launch behavior ${unavailable(o.behavior)}`;
    facts.push(`Montra launches: ${formatCount(found)} found in total; ${checked}`);
  }
  const ol = outcomeText(o);
  if (ol) facts.push(ol);
  lines.push(facts.join("\n"));

  // The most important observations, in plain words.
  const obs = observations(o).slice(0, MAX_OBSERVATIONS);
  if (obs.length) lines.push(["Observations:", ...obs.map((x) => `- ${x}`)].join("\n"));

  // Partial or missing parts.
  const partial = partialParts(o);
  if (partial.length) {
    lines.push(`⚠ Partial result: ${partial.join("; ")}. Send the address again to continue.`);
  }
  const failed = (Object.keys(NAMES) as PartName[]).filter((k) => o[k].state === "error");
  if (failed.length) lines.push(`Could not load: ${failed.map((k) => NAMES[k]).join(", ")}. Send the address again to retry.`);

  // Short limitations line, with the number of detailed notes behind it.
  const notes = new Set<string>([
    ...(w ? w.score.limitations : []),
    ...(f ? f.limitations : []),
    ...(l ? l.limitations : []),
    ...(b ? b.limitations : []),
  ]);
  lines.push(`${BOT_TEXT.limitationsLine}${notes.size ? ` The full web report lists ${plural(notes.size, "more detailed note")}.` : ""}`);
  lines.push(BOT_TEXT.neutralNote);
  return lines.join("\n\n");
}

/** Plain-word observations, most important first. */
export function observations(o: CheckOutcome): string[] {
  const out: string[] = [];
  const w = o.wallet.state === "ok" ? o.wallet.value : null;
  const f = o.funding.state === "ok" ? o.funding.value : null;
  const b = o.behavior.state === "ok" ? o.behavior.value : null;

  if (w?.score.bandReason) out.push(w.score.bandReason);
  for (const r of b?.rules ?? []) {
    if (!r.repeats) continue;
    out.push(
      `${r.label}: seen in ${r.launchesWithPattern} of ${plural(r.launchesChecked, "checked launch", "checked launches")}; ordinary launches show this in about ${formatPct(r.baseRate.launchesWithPatternPct)}.`,
    );
  }
  for (const flag of w?.score.flags ?? []) {
    if (flag.id === "serial-deployer" && w && w.history.contractsCreatedCount !== null) {
      const days = formatWindowDays(w.history.dataWindowStart, w.history.dataWindowEnd);
      out.push(`Flag "${flag.label}": ${formatCountOf(w.history.contractsCreatedCount, "contract or launch", "contracts and launches")} created${days ? ` in the last ${days}` : " recently"}.`);
    } else out.push(`Flag "${flag.label}" (from the wallet score).`);
  }
  if (b?.routine.note) out.push(b.routine.note);
  if (f?.funding?.funderFanOut.high) out.push(FUNDING.highVolume);
  if (out.length === 0 && (w || b)) out.push("No flags, and no unusual pattern repeats in the checked launches.");
  return out;
}

/** Parts that are partial (by the same rules as the web page) or did not finish in time. */
export function partialParts(o: CheckOutcome): string[] {
  const out: string[] = [];
  for (const k of Object.keys(NAMES) as PartName[]) if (o[k].state === "timeout") out.push(`${NAMES[k]} did not finish within ${o.timeoutSeconds} seconds`);
  if (o.launches.state === "ok" && !o.launches.value.coverage.completeForCheckedLaunchpads) out.push("not all launches are read yet");
  if (o.behavior.state === "ok" && o.behavior.value.status === "partial") out.push("launch behavior is not complete yet");
  if (o.wallet.state === "ok" && !o.wallet.value.history.contractsCreatedComplete) out.push("the recent contract count is a lower bound");
  return out;
}

/** One short line from the outcome cache (no extra calls), or null when nothing is cached. */
export function outcomeText(o: CheckOutcome): string | null {
  const x = o.outcome;
  if (!x) return null;
  const held = x.latest.stillHeldPctOfPeak === null ? "" : `, ${formatPct(x.latest.stillHeldPctOfPeak)} of the most bought supply still held`;
  return `After launch (cached for ${x.cachedLaunches} of ${plural(x.launches, "launch", "launches")}, most recent): highest price ${formatMultiple(x.latest.peakMultiple)}, now ${formatMultiple(x.latest.nowMultiple)}${held}`;
}
