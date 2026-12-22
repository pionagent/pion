import { pionMatch } from "@/lib/holder/official";
import type { TokenCheck } from "@/lib/tools/token-check";
import { formatAmount, formatCount, formatCountOf, formatDateTime, shortenAddress } from "@/lib/ui/format";
import { TOKEN } from "@/lib/ui/strings";

// The bot's token report: the same facts as the website's token report (lib/tools/token-check.ts), as plain
// text. Facts only: no price, no score, no assessment. A token named like PION that is not the official one
// gets the same warning as on the website (only once the PION token is launched).

export { SITE_URL } from "@/lib/site";
import { SITE_URL } from "@/lib/site";

export const TOKEN_REPORT_TEXT = {
  limitations: "Limitations: only tokens launched on Pons are covered, no price is shown, and Pion only reads public chain data.",
  note: "Listing facts about a token is not a judgment of it and not a guarantee of anything. Not financial advice.",
  partial: "Partial result: not every transfer is read yet, so the holder figures may change. Send the address again to continue.",
} as const;

/** "Published on the Robinhood Chain explorer" -> "published on the Robinhood Chain explorer" (names keep their capitals). */
const lowerFirst = (s: string) => s.charAt(0).toLowerCase() + s.slice(1);

function sourceLine(c: TokenCheck): string | null {
  const s = c.sourceCode;
  if (!s) return null;
  if (s.status === "published") return `Source code: ${lowerFirst(TOKEN.sourceCode.published)}`;
  if (s.status === "not-published") return `Source code: ${lowerFirst(TOKEN.sourceCode.notPublished)}`;
  return `Source code: ${lowerFirst(TOKEN.sourceCode.unknown)}`;
}

export function formatTokenReport(c: TokenCheck, official: string | null = null): string {
  const title = c.name || c.symbol ? `${c.name ?? TOKEN.unnamed}${c.symbol ? ` (${c.symbol})` : ""}` : TOKEN.unnamed;
  const blocks: string[] = [];
  blocks.push(`Pion token report for ${title}\n${shortenAddress(c.token)}`);

  const match = pionMatch(c.token, c.name, c.symbol, official);
  if (match === "fake" && official) {
    blocks.push(`⚠️ Not the official PION. This token uses the name PION, but Pion did not launch it. The official PION is ${official} (${SITE_URL}/pion).`);
  } else if (match === "official") {
    blocks.push(`✓ This is the official PION token (${SITE_URL}/pion).`);
  }

  blocks.push(
    [
      `Launched: ${formatDateTime(c.launch.launchedAt)} on ${c.launch.launchpad}`,
      `Creator: ${shortenAddress(c.launch.creator)}`,
      `Check the creator: /check ${c.launch.creator}`,
      `Total supply: ${c.totalSupply === null ? "n/a" : formatAmount(c.totalSupply)}`,
    ].join("\n"),
  );

  const facts = [
    `Activity: ${formatCountOf(c.activity.transfers, "transfer")}${c.activity.lastTransferAt ? `, last one ${formatDateTime(c.activity.lastTransferAt)}` : ""}`,
    `Holders: ${formatCount(c.holders.count)}`,
  ];
  const head = c.holders.headline;
  if (head.kind !== "pending") facts.push("context" in head && head.context ? `${head.text} ${head.context}` : head.text);
  const src = sourceLine(c);
  if (src) facts.push(src);
  if (c.check.status === "agrees") facts.push("Cross-check: the balances read from the token contract match the balances rebuilt from transfers.");
  if (c.check.status === "differs") facts.push(TOKEN.checkDiffers(c.check.block));
  blocks.push(facts.join("\n"));

  if (c.status === "partial") blocks.push(TOKEN_REPORT_TEXT.partial);
  blocks.push(`${TOKEN_REPORT_TEXT.limitations} Full report: ${SITE_URL}/token/${c.token}`);
  blocks.push(TOKEN_REPORT_TEXT.note);
  return blocks.join("\n\n");
}
