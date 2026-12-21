import type { Address } from "viem";

// The exact text the wallet shows and signs. It names the site, the address and a one-time code, and says that
// signing moves nothing. The server rebuilds it from the challenge cookie and the address, so the browser cannot
// change a word of it.

export function holderMessage(o: { site: string; address: Address; nonce: string; issuedSec: number }): string {
  return [
    "Pion holder check",
    "",
    `Site: ${o.site}`,
    `Address: ${o.address}`,
    `Code: ${o.nonce}`,
    `Issued: ${new Date(o.issuedSec * 1000).toISOString()}`,
    "",
    "Signing proves you own this wallet. It is free, sends no transaction and moves no funds.",
  ].join("\n");
}

/** The site name for the message: the request's host, or "Pion" when it is missing or odd. */
export function siteOf(headers: Headers): string {
  const host = (headers.get("x-forwarded-host") ?? headers.get("host") ?? "").split(",")[0].trim().toLowerCase();
  return /^[a-z0-9.-]{1,100}(:\d{1,5})?$/.test(host) ? host : "Pion";
}
