import { NEUTRAL_NOTE } from "@/lib/ui/strings";

// Every fixed text the bot sends. Same wording rules as the web page: neutral labels only.
// A test scans all of these (and the bot sources) for forbidden words.

export const EXAMPLE_ADDRESS = "0x65467c70eb9456bb266b623839d029df89f0e7d7";

export const BOT_TEXT = {
  help: [
    "Pion checks a wallet on Robinhood Chain and replies with a short, read-only report: wallet score, launch behavior on Pons, first funder and limitations.",
    "Send the address of a token launched on Pons to get its token facts instead: launch, creator, holders and source code.",
    "Send a wallet or token address (0x followed by 40 hexadecimal characters), or use /check with an address, for example:",
    `/check ${EXAMPLE_ADDRESS}`,
    "A check can take up to a minute. Pion never asks for keys and never sends transactions.",
    NEUTRAL_NOTE,
  ].join("\n\n"),
  private: "Sorry, this bot is private.",
  holdersOnly: (min: string) =>
    `This bot is for PION holders (${min} PION or more).\n\nConnect your wallet on pionagent.xyz, then tap "Open the Pion bot" there to link this chat.`,
  belowThreshold: (min: string) =>
    `This chat is linked to a wallet that holds less than ${min} PION right now, so the bot is not available. Your access comes back as soon as the wallet holds ${min} PION again (checked once an hour).`,
  linked: (shortAddress: string, tier: string) =>
    `Linked to ${shortAddress} · ${tier}\n\nSend a wallet address to check it, for example:\n/check ${EXAMPLE_ADDRESS}\n\nYour access is checked against your PION balance once an hour. /unlink removes the link.`,
  linkedBelow: (shortAddress: string, min: string) =>
    `Linked to ${shortAddress}, but it holds less than ${min} PION, so the bot is not available yet.`,
  linkExpired: "This link has expired. Open the Pion bot again from the wallet panel on pionagent.xyz.",
  linkInvalid: "This link is not valid. Open the Pion bot from the wallet panel on pionagent.xyz.",
  linkChain: "The PION balance could not be read right now. Please open the link again in a minute.",
  unlinked: "This chat is no longer linked to a wallet.",
  helpWatch:
    "PION holders can follow wallets and get a message here when one of them launches a token on Pons:\n/watch <address> follows a wallet\n/unwatch <address> stops following it\n/watchlist shows your list",
  watchHoldersOnly: (min: string) =>
    `Following wallets is for PION holders (${min} PION or more).\n\nConnect your wallet on pionagent.xyz, then tap "Open the Pion bot" there to link this chat.`,
  watchOff: "The watchlist is not available right now.",
  watchMissingAddress: (command: "watch" | "unwatch") => `Please add a wallet address after /${command}, for example:\n/${command} ${EXAMPLE_ADDRESS}`,
  watched: (shortAddress: string, count: number, limit: number) =>
    `Following ${shortAddress} (${count} / ${limit}).\n\nYou will get a message here when this wallet launches a token on Pons, about an hour after the launch (the first hour of buyers is part of the message).\n/watchlist shows your list.`,
  alreadyWatched: (shortAddress: string, count: number, limit: number) => `You already follow ${shortAddress} (${count} / ${limit}).`,
  watchLimit: (limit: number, proHint: string | null) =>
    `Your watchlist is full (${limit} wallets). Remove one with /unwatch <address> first.${proHint ? `\n\n${proHint}` : ""}`,
  watchProHint: (proMin: string, proLimit: number) => `Pro holders (${proMin} PION or more) can follow ${proLimit} wallets.`,
  unwatched: (shortAddress: string, count: number, limit: number) => `Stopped following ${shortAddress} (${count} / ${limit}).`,
  watchlistEmpty: (limit: number) => `Your watchlist is empty (0 / ${limit}). Follow a wallet with:\n/watch <address>`,
  watchlist: (lines: string[], count: number, limit: number) =>
    `Your watchlist (${count} / ${limit}):\n\n${lines.join("\n")}\n\n/unwatch <address> stops following a wallet.`,
  invalidAddress: `That is not a valid wallet address. An address is 0x followed by 40 hexadecimal characters, for example:\n/check ${EXAMPLE_ADDRESS}`,
  checkMissingAddress: `Please add a wallet address after /check, for example:\n/check ${EXAMPLE_ADDRESS}`,
  unknown: "Send a wallet address (0x followed by 40 hexadecimal characters), or /help for how this bot works.",
  busy: "Your previous check is still running. Please wait for its result before starting another one.",
  rateLimited: (perMinute: number, seconds: number) =>
    `You can run ${perMinute} ${perMinute === 1 ? "check" : "checks"} per minute. Please try again in about ${seconds} ${seconds === 1 ? "second" : "seconds"}.`,
  checking: (shortAddress: string) => `Checking ${shortAddress}... This can take up to a minute.`,
  failed: (reason: string) => `The check could not be completed (${reason}). Please send the address again later.`,
  neutralNote: NEUTRAL_NOTE,
  limitationsLine:
    "Limitations: only the Pons launchpad is checked, token outcomes are not measured, and links between wallets use ETH transfers only.",
} as const;
