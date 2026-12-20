// Every fixed piece of text the pages show, in one place, so a test can check the wording. Text that comes from
// the API (reasons, limitations, explanations) is shown as returned and is tested on the server side.

export const SITE = {
  name: "Pion",
  tagline: "Wallet reputation for Robinhood Chain token launches",
  description:
    "Check a Robinhood Chain wallet: its age and activity, where its first ETH came from, the tokens it launched on Pons and how they compare with ordinary launches.",
};

export const NEUTRAL_NOTE = "Unusual means rare compared with ordinary launches. It is not a judgment of intent and not financial advice.";

export const HOME = {
  inputLabel: "Wallet or token address",
  inputPlaceholder: "Paste an address (0x…)",
  submit: "Check",
  /** Shown on the button while the search box finds out whether the address is a wallet or a token. */
  resolving: "Checking…",
  invalidInput: "Enter a wallet or token address: 0x followed by 40 hexadecimal characters (0-9, a-f).",
  invalidFromUrl: "That is not a valid wallet address, so there is no report for it. An address is 0x followed by 40 hexadecimal characters.",
  examplesTitle: "Try an example:",
  examples: [
    { kind: "wallet", address: "0x65467c70eb9456bb266b623839d029df89f0e7d7", note: "Many launches" },
    { kind: "wallet", address: "0xe2b03c5e7fa25927f92e27a9331e7daf5b72c029", note: "Several launches" },
    { kind: "token", address: "0x5a26a63f9b33d67dd1d0cf5d947a86222eb3ab3c", note: "Graduated token" },
  ] as const,
  methodLink: "How Pion works",
};

/** The token report (/token/<address>). Facts only: no price, no assessment. */
export const TOKEN = {
  reportTitle: "Token report",
  checkAnother: "Check another address",
  openWalletReport: "Open the wallet report for this address",
  note: "Listing facts about a token is not a judgment of it. No price is shown.",
  unnamed: "Token without a name",
  creatorReport: "Creator's wallet report",
  walletReport: "Wallet report",
  sections: { facts: "Token facts", activity: "Transfer activity", holders: "Holders", limits: "Limitations" },
  soFar: "(so far: not every transfer is read yet)",
  byHour: "Transfers and distinct addresses by hour",
  byDay: "Transfers and distinct addresses by day",
  byHourNote: "By UTC hour, newest first. Distinct addresses: addresses that sent or received the token in that hour, the pool included.",
  byDayNote: "By UTC day, newest first. Distinct addresses: addresses that sent or received the token that day, the pool included.",
  latestRows: (n: number) => `Only the latest ${n} rows are shown.`,
  noHeadline: "The concentration figure is shown once every transfer is read and the balances are confirmed.",
  topNHeadline: (n: number, pct: string) => `Top ${n} holders hold ${pct} of the supply outside the pool.`,
  topNOfTotal: (pct: string) => `That is ${pct} of the total supply.`,
  inPoolAll: "All of the supply (100%) is still in the pool.",
  inPoolAlmostAll: (pct: string) => `Almost all of the supply (${pct}) is still in the pool.`,
  inPoolWithLabelled: (pct: string) => `Almost all of the supply is in the pool and the labelled addresses; the pool holds ${pct}.`,
  inPoolUnknown: "Almost all of the supply is in the pool and the labelled addresses.",
  outsideAmount: (amount: string, pct: string | null, across: string) =>
    `Outside the pool: ${amount} tokens${pct === null ? "" : ` (${pct} of supply)`} across ${across}.`,
  nothingOutside: "Nothing is held outside the pool and the labelled addresses.",
  holdersCaption: "Largest balances, labelled addresses included",
  checkAgrees: (n: number, block: number) => `Cross-check: ${n} balances and the total supply read from the token contract at block ${block.toLocaleString("en-US")} match the balances rebuilt from transfers.`,
  checkDiffers: (block: number) => `Cross-check: the balances read from the token contract at block ${block.toLocaleString("en-US")} do not match the rebuilt balances, so the figures are marked partial.`,
  checkNotDone: "Cross-check: the token contract could not be read, so the balances are not confirmed.",
  labelsNote: "Labelled addresses (pools, launcher, routers, zero and burn addresses) are listed but not counted as holders.",
  coverage: (n: number, block: number) => `${n.toLocaleString("en-US")} transfers applied, up to block ${block.toLocaleString("en-US")}.`,
  fromCache: "Earlier transfers came from the cache; only new ones were read.",
  sourceCode: {
    label: "Source code",
    published: "Published on the Robinhood Chain explorer",
    notPublished: "Not published on the Robinhood Chain explorer",
    notPublishedNote: "Many launchpad tokens do not publish their source code; on its own this is a plain fact.",
    unknown: "Could not be read from the Robinhood Chain explorer right now",
    launchpadBase: (published: boolean | null) =>
      `This token is a copy (EIP-1167 clone) of the base contract shared by Pons tokens; the code that runs is that contract's${
        published === null ? "." : published ? ", and its source code is published." : ", and its source code is not published either."
      }`,
    otherBase: (published: boolean | null) =>
      `This token is a copy (EIP-1167 clone) of another contract; the code that runs is that contract's${
        published === null ? "." : published ? ", and its source code is published." : ", and its source code is not published."
      }`,
    openBase: "Open base contract",
    open: "Open in explorer",
  },
};

export const SECTION = {
  summary: "Summary",
  facts: "Wallet facts",
  breakdown: "Score breakdown",
  funding: "Funding",
  launches: "Launches",
  behavior: "Launch behavior",
  limits: "Limitations and missing signals",
};

export const STATE = {
  loading: "Loading…",
  retry: "Try again",
  checkAgain: "Check again to continue",
  partial: "Partial result",
  complete: "Complete",
  errorPrefix: "Could not load this section:",
  /** Shown when a visitor reaches the per-visitor request limit (lib/rate-limit.ts); the API answers 429. */
  rateLimited: "You are checking quite fast. Please wait a minute and try again.",
  /** Shown when the whole site has used its daily data allowance (lib/rate-limit.ts); the API answers 503. */
  dailyLimit: "Pion has used today's data allowance. Checks start again at 00:00 UTC.",
  networkError: "The request did not reach the server. Check your connection and try again.",
  empty: "Nothing to show.",
  copy: "Copy",
  copied: "Copied",
  copyFailed: "Copy failed",
  /** Shown when the host stops a request at its time limit without a JSON answer. */
  timeLimit:
    "This took longer than the hosted time limit (about 60 seconds) and was stopped. Try again in a minute: parts that finished may be cached, which can make the next try faster.",
  signedOut: "Your session has ended. Reload the page to sign in again.",
};

export const LOGIN = {
  title: "Sign in",
  intro: "This copy of Pion is private. Enter the shared password to continue.",
  passwordLabel: "Password",
  submit: "Sign in",
  signOut: "Sign out",
  signedOutNote: "You are signed out.",
  errors: {
    wrong: "That password is not correct.",
    blocked: "Too many failed attempts from this network. Wait 15 minutes, then try again.",
    config:
      "Access is not configured on this server yet. The owner needs to set PION_ACCESS_PASSWORD and PION_SESSION_SECRET (at least 32 characters), then redeploy.",
  } as Record<string, string>,
};

/** The hero at the top of the home page and the report page. */
/** The hero on the token pages: same layout and search box, token wording. */
export const TOKEN_HERO = {
  label: "Token report",
  titleLead: "Check a Pons token:",
  titleAccent: "its holders and activity.",
  body: "Basic facts, the largest holders and the transfer activity of a token launched on Pons, rebuilt from its transfers. No price, and not an assessment.",
};

export const HERO = {
  label: "Wallet reputation",
  titleLead: "Check a wallet",
  titleAccent: "before you buy.",
  body: "See a creator's track record on Robinhood Chain: wallet score, past Pons launches and who funded it first.",
};

export const LAYOUT = {
  nav: { check: "Check a wallet", method: "Method", label: "Main" },
  menu: { open: "Open menu", close: "Close menu" },
  footer: {
    tagline: "Read-only wallet reports for token launches on Robinhood Chain.",
    socialLabel: "Pion elsewhere",
    note: "Pion is an independent, read-only tool. It never signs or sends transactions. Not financial advice.",
    rights: "Pion. All rights reserved.",
  },
  /** Shown on the button: the theme it switches to. */
  settings: { open: "Settings", title: "Settings", theme: "Theme", night: "Night", day: "Day", language: "Language", close: "Close settings" },
  theme: { toDay: "Day mode", toNight: "Night mode", toDayLabel: "Switch to day mode", toNightLabel: "Switch to night mode" },
  infoBar: "A comprehensive view of this wallet on Robinhood Chain, powered by on-chain data from Pons.",
  tabsLabel: "Report sections",
  /** Short tab label for the "Limitations and missing signals" section (the heading keeps the full text). */
  tabLimits: "Limitations",
  checking: "Checking wallet…",
  checkingToken: "Checking token…",
};

export const SUMMARY = {
  walletScore: "Wallet score",
  launchBehavior: "Launch behavior",
  confidence: "Confidence",
  outOf: "out of 100",
  points: "points",
  noLaunches: "This wallet has no launches on the checked launchpads.",
  band: "Band",
  flag: "Flag",
};

export const FACTS = {
  age: "Age",
  firstSent: "First sent transaction",
  transactions: "Transactions sent",
  allTime: "in total, since the first sent transaction",
  sinceFirstSent: "since the first sent transaction",
  activeDays: "Active days",
  calendarNote:
    "Active days are counted in whole UTC calendar days, from the day of the first sent transaction through today, so that count can be one more than the age.",
  balance: "ETH balance",
  addressType: "Address type",
  contract: "Contract",
  wallet: "Wallet (no contract code)",
  contractsCreated: "Contracts and launches created (recent window)",
  inTheLast: "in the last",
  flags: "Flags",
  noFlags: "No flags.",
  flagsFromScore: "Flags come from the wallet score.",
};

export const BREAKDOWN = {
  factor: "Factor",
  points: "Points",
  max: "Max",
  informational: "Informational (no points)",
};

export const FUNDING = {
  firstFunder: "First funder",
  amount: "Amount",
  time: "Time",
  funderType: "Funder type",
  funderEoa: "Wallet",
  funderContract: "Contract",
  delegated: "EIP-7702 delegated wallet",
  fanOut: "Funder sent ETH to",
  fanOutWindow: "counted in its first",
  fanOutAll: "all of its outgoing transfers were counted",
  highVolume:
    "This funder sent ETH to many addresses (high-volume funder, such as an exchange, bridge or router). Sharing it with other wallets is not a link.",
  notHighVolume: "This funder sent ETH to few addresses.",
  firstLarger: "First transfer of at least 0.001 ETH",
  oneHopBack: "The funder's own first ETH came from",
  parentChain: "Came from the parent chain",
  noIncoming: "No incoming ETH transfer was found for this wallet.",
};

/** Name tags next to addresses (lib/tools/address-names.ts). */
export const NAME_TAG = {
  pion: "Name from Pion's list of known Robinhood Chain contracts",
  explorer: "Contract name published with its source code on the Robinhood Chain explorer (chosen by whoever published it)",
  note: "Names come from Pion's own list of known contracts or from contract names published on the Robinhood Chain explorer. An address without a name is ordinary.",
};

export const LAUNCHES = {
  coverage: "Coverage",
  foundOne: "launch transaction found in total",
  scrollHint: "Swipe sideways to see all columns.",
  found: "launch transactions found in total",
  detailed: "read in full",
  pending: "not read yet",
  checkedPads: "Launchpads checked",
  notCheckedPads: "Not checked",
  none: "No launches were found for this wallet on the checked launchpads.",
  showMore: "Show more launches",
  launchedAt: "Launched",
  path: "How it was found",
  creatorFirstBuy: "Creator first buy",
  curve: "Bonding curve",
  graduated: "graduated to its Uniswap pool",
  curveNote:
    "Bonding curve shows how much ETH the token's Pons bonding curve has raised toward graduation, when the token moves to its own Uniswap pool. It is not a price and not an assessment.",
  details: "Details",
  holders: "Holders",
  holderCount: "Holders",
  top10: "Top 10 hold",
  pool: "In the pool",
  earlyBuyers: "Early buyers",
  earlyBuyersLoading: "Loading early buyers (the first time can take 20-50 calls)…",
  creatorSold: "Creator sold",
  ofFirstBuy: "of the first buy",
  noFirstBuy: "none",
  buyer: "Buyer",
  share: "Share of supply",
  timing: "Bought",
  links: "Links",
  noLinks: "none found",
  creatorMark: "creator",
};

export const BEHAVIOR = {
  groups: "Groups",
  rules: "Rules",
  facts: "Facts (no points)",
  threshold: "Threshold",
  seenIn: "Seen in",
  baseRate: "Ordinary launches",
  pointsAlone: "Points on its own",
  groupPoints: "Group points",
  cap: "at most",
  repeats: "repeats",
  doesNotRepeat: "does not repeat",
  close: "close to the threshold",
  evidence: "Evidence behind linked buyers",
  noEvidence: "No linked buyers in the checked launches.",
  routine: "Routine",
  perLaunch: "Checked launches",
  coverage: "Coverage",
};

export const LIMITS = {
  intro: "What these results cannot show. These lists come straight from each data source and are never hidden.",
  missing: "Missing signals",
  limitations: "Limitations",
  pending: "Shown when the section has loaded.",
};

export const NOT_FOUND = {
  title: "Page not found",
  body: "There is nothing at this address.",
  back: "Back to the start page",
};

/** Plain-language names for the launch discovery paths returned by /api/launches. */
export const DISCOVERY_PATH: Record<string, string> = {
  direct: "Sent directly to the launcher",
  "own-7702-code": "Through this wallet's own EIP-7702 code",
  "called-by-this-address": "This address called the launcher; another wallet signed",
  "signed-via-7702-wallet": "Signed by this wallet through an EIP-7702 wallet",
  "signed-via-contract": "Signed by this wallet through a contract",
};

export const OUTCOME = {
  title: "After the launch",
  loading: "Loading what happened after the launch (usually 2-3 RPC calls, more the first time)…",
  waiting: "Shown after the early buyers have loaded.",
  peak: "Highest price",
  now: "Price now",
  samples: "Price at fixed times",
  samplesNote:
    "Fixed times are samples, not the peak: peaks often happen within minutes and last only seconds. Prices are multiples of the launch price on the bonding curve, in ETH.",
  floorNote: "On the bonding curve the launch price is the lowest possible price, so the price can fall back to it but not below it.",
  graduatedNote:
    "This token has graduated: it now trades in its Uniswap pool, which Pion does not follow yet. Price now is the price at graduation; the highest price and the samples cover its time on the bonding curve.",
  bought: "Supply bought by traders",
  creatorSold: "Creator sold",
  earlyBuyersSold: "Early buyers sold",
  check: "Price check",
  limitations: "Limitations",
};

/** Launch-behavior labels the page can show (from /api/creator-behavior). */
export const BEHAVIOR_LABELS = [
  "no unusual patterns observed",
  "some unusual patterns",
  "several unusual patterns",
  "unusual patterns in the only launch checked",
  "insufficient data",
] as const;
