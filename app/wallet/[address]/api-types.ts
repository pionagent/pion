// The parts of Pion's API responses that the report page reads. The routes return more; these types only
// describe what the page uses, so the page does not depend on server modules.

export type Confidence = "high" | "medium" | "low" | "unknown";

export type ScoreResponse = {
  address: string;
  totalScore: number;
  band: string;
  bandReason: string | null;
  confidence: Confidence;
  summary: string;
  factors: {
    id: string;
    label: string;
    points: number;
    maxPoints: number;
    reason: string;
    confidence: Confidence;
  }[];
  flags: { id: string; label: string; reason: string }[];
  missingSignals: string[];
  limitations: string[];
};

export type WalletResponse = {
  address: string;
  firstSentAt: string | null;
  ageDays: number | null;
  activeDays: number | null;
  activeDaysMin: number | null;
  activeDaysMax: number | null;
  daysSinceFirstSent: number | null;
  transactionCount: number;
  dataWindowStart: string | null;
  dataWindowEnd: string | null;
  contractsCreatedCount: number;
  contractsCreatedComplete: boolean;
  hypeBalance: string;
  isContract: boolean;
  limitations: string[];
};

type Transfer = {
  funder: string;
  amountHype: string;
  txHash: string;
  block: number;
  time: string | null;
  transferKind: "external" | "internal";
  txFrom: string;
  parentChain?: { description: string; parentChainSender: string; sameAddressAsRecipient: boolean } | null;
};

export type FundingResponse = {
  address: string;
  status: "found" | "no-incoming-transfer";
  funding:
    | (Transfer & {
        funderType: "eoa" | "contract";
        funderEip7702Delegated: boolean;
        funderFanOut: { distinctRecipients: number; transfersScanned: number; isLowerBound: boolean; high: boolean };
      })
    | null;
  firstLargerFunding: Transfer | null;
  funderFirstFunding: { from: string; amountHype: string; txHash: string; block: number; time: string | null } | null;
  rpcCalls: number;
  limitations: string[];
};

export type EarlyBuyerSummary =
  | { status: "cached"; earlyBuyers: number; linkedToCreator: number; boughtInLaunchOrNextBlock: number }
  | { status: "not-loaded"; reason: string };

export type Launch = {
  token: string;
  name: string | null;
  symbol: string | null;
  launchpad: string;
  launchedAt: string | null;
  txHash: string;
  discovery: { path: string; description: string; signer: string; launcherCaller: string; otherAddressFirstBuy: { address: string; shareOfSupplyPct: number | null } | null };
  supply: string;
  creatorFirstBuy: { tokens: string; quoteSpent: string; quoteSymbol: string; shareOfSupplyPct: number | null } | null;
  creatorAfterLaunch: { soldShareOfFirstBuyPct: number | null; sellCount: number; currentShareOfSupplyPct: number | null } | null;
  price: { quoteSymbol: string; atLaunch: number | null; now: number | null; changeSinceLaunchPct: number | null } | null;
  holders:
    | { status: "computed"; holderCount: number; top10SharePct: number; poolSharePct: number; transfersScanned: number }
    | { status: "skipped" | "too-many-transfers" | "unavailable"; reason: string };
  earlyBuyers?: EarlyBuyerSummary;
};

export type LaunchesResponse = {
  address: string;
  launchpadsChecked: string[];
  launchpadsNotChecked: string[];
  coverage: {
    completeForCheckedLaunchpads: boolean;
    allLaunchpadsChecked: boolean;
    launchTransactionsFound: number;
    launchesDetailed: number;
    launchesPending: number;
  };
  launchCount: number;
  launches: Launch[];
  rpcCalls: number;
  limitations: string[];
};

export type EarlyBuyersResponse = {
  status: "complete" | "partial";
  counts: { earlyBuyers: number; otherBuyers: number; linkedToCreator: number; linkedToOtherBuyers: number; boughtInLaunchBlock: number; boughtInNextBlock: number };
  sharesOfSupplyPct: { allEarlyBuyers: number | null; creator: number | null; linkedToCreator: number | null; linkedToOtherBuyers: number | null; launchOrNextBlockBuyers: number | null };
  buyers: {
    rank: number;
    wallet: string;
    isCreator: boolean;
    firstBuy: { blocksAfterLaunch: number; secondsAfterLaunch: number | null; shareOfSupplyPct: number | null };
    links: {
      fundedByCreator: boolean;
      sharesFunderWithCreator: boolean;
      sharesFunderWithOtherBuyers: boolean;
      fundedByOtherEarlyBuyer: string | null;
      fundedOtherEarlyBuyers: number;
      signedByCreator: boolean;
      inLaunchTx: boolean;
      inLaunchBlock: boolean;
      inNextBlock: boolean;
    };
  }[];
  observations: string[];
  limitations: string[];
  cached: boolean;
  rpcCalls: number;
};

export type BehaviorResponse = {
  address: string;
  configVersion: string;
  assessment: { label: string; points: number; bandReason: string; confidence: "medium" | "low"; confidenceReason: string };
  rules: {
    id: string;
    label: string;
    threshold: string;
    weight: number;
    baseRate: { launchesWithPatternPct: number; detail: string; source: string };
    launchesChecked: number;
    launchesWithPattern: number;
    shareOfCheckedPct: number | null;
    repeats: boolean;
    launchesCloseToThreshold: number;
    points: number;
    group: string;
    explanation: string;
  }[];
  groups: { id: string; label: string; rules: string[]; reason: string; scheme: string; points: number; cap: number; explanation: string }[];
  facts: { id: string; label: string; note: string; baseRate: string; values: { txHash: string; value: number | null }[] }[];
  routine: { description: string; serialLauncher: boolean; note: string | null };
  launches: {
    token: string;
    txHash: string;
    launchedAt: string | null;
    status: string;
    note: string | null;
    linkEvidence: { type: string; buyers: number }[];
    patterns: { rule: string; value: number; closeToThreshold: boolean }[];
  }[];
  coverage: {
    launchTransactionsFound: number;
    launchesSelected: number;
    launchesMeasured: number;
    launchesNotComputedYet: number;
    launchesTooRecent: number;
    discoveryComplete: boolean;
  };
  status: "complete" | "partial";
  missingSignals: { signal: string; reason: string }[];
  limitations: string[];
  rpcCalls: number;
};
