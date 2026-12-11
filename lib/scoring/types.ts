// Types for Pion's deterministic, rule-based wallet reputation score.
// Every point in a score comes from one named Factor with a plain-English reason.

/** How much a factor (or the whole score) can be trusted. */
export type Confidence = "high" | "medium" | "low" | "unknown";

export type Factor = {
  /** Stable rule id, e.g. "wallet-age". */
  id: string;
  label: string;
  /** Points this factor adds (can be negative for small penalties). Informational factors give 0. */
  points: number;
  /** Highest points this factor can give. 0 for informational factors. */
  maxPoints: number;
  /** Plain-English explanation of why it got these points. */
  reason: string;
  /** The raw values the rule used, so anyone can re-check it. */
  evidence: Record<string, string | number | boolean | null>;
  confidence: Confidence;
};

/** A warning that does not change the score by itself. */
export type Flag = {
  id: "likely-automated" | "serial-deployer";
  label: string;
  reason: string;
};

export type Band =
  | "insufficient data"
  /** Scored, but too young or too little activity to judge: shown instead of a risk band. */
  | "insufficient history"
  | "weak signals"
  | "caution"
  | "neutral"
  | "established"
  | "not a wallet";

export type ScoreResult = {
  address: string;
  /** 0-100, or null when the address cannot be scored fairly (contract, or wallet age unknown). */
  totalScore: number | null;
  band: Band;
  confidence: Confidence;
  /** Plain-English reason when the band is not the one the total maps to ("insufficient history"); otherwise null. */
  bandReason: string | null;
  /** One-sentence plain-English summary, including why totalScore is null when it is. */
  summary: string;
  factors: Factor[];
  flags: Flag[];
  /**
   * Signals the score does not include: those Pion does not score yet (from the config) plus any this
   * request could not measure (e.g. "contract deployments" when the RPC could not list them).
   */
  missingSignals: string[];
  /** Data limitations from the wallet history plus scoring notes. */
  limitations: string[];
  scoredAt: string;
};
