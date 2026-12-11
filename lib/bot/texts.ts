import { NEUTRAL_NOTE } from "@/lib/ui/strings";

// Every fixed text the bot sends. Same wording rules as the web page: neutral labels only.
// A test scans all of these (and the bot sources) for forbidden words.

export const EXAMPLE_ADDRESS = "0xab2f7579a94275e6d6904c6db83aecc1fa4e4557";

export const BOT_TEXT = {
  help: [
    "Pion checks a wallet on Elysium and replies with a short, read-only report: wallet score, launch behavior on Montra, first funder and limitations.",
    "Send a wallet address (0x followed by 40 hexadecimal characters), or use /check with an address, for example:",
    `/check ${EXAMPLE_ADDRESS}`,
    "A check can take up to a minute. Pion never asks for keys and never sends transactions.",
    NEUTRAL_NOTE,
  ].join("\n\n"),
  private: "Sorry, this bot is private.",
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
    "Limitations: only the Montra launchpad is checked, token outcomes are not measured, and links between wallets use HYPE transfers only.",
} as const;
