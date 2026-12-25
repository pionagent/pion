"use client";

import Link from "next/link";
import { useT } from "@/app/lang-provider";
import { formatAmount, formatCount, formatCountOf, formatDateTime, formatShare } from "@/lib/ui/format";
import { LAYOUT, STATE, TOKEN } from "@/lib/ui/strings";
import type { HoldersHeadline } from "@/lib/ui/token-headline";
import { SkeletonGhost, useArrival, useArrivalGhost } from "@/app/motion/arrival";
import { ReportTabs } from "../../wallet/[address]/report";
import { BusyNote, CopyValue, dataOf, Fact, isRateLimited, NameTag, PartialBadge, Section, SectionTitle, Skeleton, useApi, type Load } from "../../wallet/[address]/ui";
import { Icon } from "@/app/explorer/icons";
import { pionMatch } from "@/lib/holder/official";

// The token report: one API route (/api/token/:address) feeds every section, because one transfer read gives
// the basic facts, the activity and the holders. Facts only: no price and no assessment.

type Bucket = { key: string; transfers: number; addresses: number };

export type TokenCheckResponse = {
  token: string;
  name: string | null;
  symbol: string | null;
  decimals: number;
  totalSupply: string | null;
  launch: { launchpad: string; txHash: string; block: number; launchedAt: string; creator: string; launcherCaller: string | null; minted: string };
  activity: { transfers: number; lastTransferAt: string | null; hours: Bucket[]; days: Bucket[] };
  holders: {
    count: number;
    top: { address: string; label: string | null; balance: string; pctOfSupply: number | null }[];
    topNPctOutsidePool: number | null;
    topNPctOfSupply: number | null;
    poolPctOfSupply: number | null;
    outsidePoolPctOfSupply: number | null;
    headline: HoldersHeadline;
    topN: number;
    outsidePool: string;
    burned: string;
  };
  check: { status: "agrees" | "differs" | "not-checked"; block: number; checked?: number; reason?: string };
  /** Optional: older cached answers have no source code field. */
  sourceCode?: {
    status: "published" | "not-published" | "unknown";
    contractName?: string | null;
    compiler?: string | null;
    explorerUrl: string;
    cloneOf?: { base: string; baseStatus: "published" | "not-published" | "unknown"; launchpadBase: boolean; baseExplorerUrl: string } | null;
  };
  /** Optional: older cached answers have no names. */
  names?: Record<string, { name: string; source: "pion" | "explorer" }>;
  status: "complete" | "partial";
  coverage: { transfersApplied: number; readToChainHead: boolean; throughBlock: number; throughTime: string | null; pagesThisRequest: number };
  limitations: string[];
  cached: boolean;
  rpcCalls: number;
};

const TABS: [string, string][] = [
  ["token-facts", TOKEN.sections.facts],
  ["token-activity", TOKEN.sections.activity],
  ["token-holders", TOKEN.sections.holders],
  ["token-limits", TOKEN.sections.limits],
];

export default function TokenReport({ address, official = null }: { address: string; official?: string | null }) {
  const [load, reload] = useApi<TokenCheckResponse>(`/api/token/${address}`);
  // "Checking token…" fades out when the answer is in, instead of vanishing.
  const statusGhost = useArrivalGhost(load.state !== "loading");
  const t = useT();
  const head = (
    <div className="report-head">
      <span className="report-icon" aria-hidden="true">
        <Icon name="coin" size={28} />
      </span>
      <h2>{t(TOKEN.reportTitle)}</h2>
      <CopyValue value={address} label={t("token address")} full />
      <Link href="/" className="small">
        {t(TOKEN.checkAnother)}
      </Link>
      <span className="report-status" role="status">
        {load.state === "loading" ? t(LAYOUT.checkingToken) : ""}
      </span>
      {statusGhost && (
        <span className="report-status status-ghost" aria-hidden="true">
          {t(LAYOUT.checkingToken)}
        </span>
      )}
    </div>
  );

  // Checking quite fast (per-visitor limit): one neutral note with a retry button instead of the sections.
  if (load.state === "error" && isRateLimited(load.status)) {
    return (
      <>
        {head}
        <BusyNote onRetry={reload} />
      </>
    );
  }

  // Not a Pons token, or checks paused for today: one neutral panel instead of the sections.
  if (load.state === "error" && (load.status === 404 || load.status === 503)) {
    return (
      <>
        {head}
        <section className="section token-notice" aria-live="polite">
          <p>{t(load.message)}</p>
          {load.status === 404 && (
            <p style={{ marginTop: 10 }}>
              <Link href={`/wallet/${address}`}>{t(TOKEN.openWalletReport)}</Link>
            </p>
          )}
        </section>
      </>
    );
  }

  return (
    <>
      {head}
      {dataOf(load) && <PionNote address={address} d={dataOf(load)!} official={official} />}
      <ReportTabs tabs={TABS} />
      <p className="neutral-note">{t(TOKEN.note)}</p>

      <Section id="token-facts" title={t(TOKEN.sections.facts)} load={load} reload={reload} partial={(d) => d.status === "partial"}>
        {(d) => <FactsBody d={d} />}
      </Section>
      <Section id="token-activity" title={t(TOKEN.sections.activity)} load={load} reload={reload}>
        {(d) => <ActivityBody d={d} />}
      </Section>
      <Section id="token-holders" title={t(TOKEN.sections.holders)} load={load} reload={reload} partial={(d) => d.status === "partial"}>
        {(d) => <HoldersBody d={d} />}
      </Section>
      <LimitsSection load={load} />
    </>
  );
}

/** A token named like PION that is not the official one gets a red warning; the official one gets a short note. */
function PionNote({ address, d, official }: { address: string; d: TokenCheckResponse; official: string | null }) {
  const t = useT();
  const match = pionMatch(address, d.name, d.symbol, official);
  if (!match || !official) return null;
  if (match === "official") {
    return (
      <div className="pion-official-note">
        <span className="pion-match-badge">✓ {t("Official")}</span>
        <span>
          {t("This is the official PION token.")} <Link href="/pion">{t("About the PION token")}</Link>
        </span>
      </div>
    );
  }
  return (
    <div className="pion-warning" role="alert">
      <span className="pion-warning-icon" aria-hidden="true">
        ⚠
      </span>
      <div>
        <b>{t("Not the official PION.")}</b> {t("This token uses the name PION, but Pion did not launch it. The official PION is:")} <code>{official}</code>{" "}
        <Link href="/pion">{t("See the PION token page")}</Link>
      </div>
    </div>
  );
}

export function TokenReportSkeleton() {
  const t = useT();
  return (
    <>
      <div className="report-head">
        <h2>{t(TOKEN.reportTitle)}</h2>
        <span className="report-status" role="status">
          {t(LAYOUT.checkingToken)}
        </span>
      </div>
      <section className="section">
        <Skeleton lines={4} label={t(STATE.loading)} />
      </section>
    </>
  );
}

const tokenTitle = (d: TokenCheckResponse) => (d.name || d.symbol ? `${d.name ?? TOKEN.unnamed}${d.symbol ? ` (${d.symbol})` : ""}` : TOKEN.unnamed);

function FactsBody({ d }: { d: TokenCheckResponse }) {
  const t = useT();
  return (
    <>
      <p className="token-name">{t(tokenTitle(d))}</p>
      <dl className="facts">
        <Fact label={t("Name")}>{d.name ?? "n/a"}</Fact>
        <Fact label={t("Symbol")}>{d.symbol ?? "n/a"}</Fact>
        <Fact label={t("Decimals")}>{d.decimals}</Fact>
        <Fact label={t("Total supply")}>{d.totalSupply === null ? "n/a" : formatAmount(d.totalSupply)}</Fact>
        <Fact label={t("Launched")}>
          {t("{date} on {pad}", { date: t(formatDateTime(d.launch.launchedAt)), pad: d.launch.launchpad })}
        </Fact>
        <Fact label={t("Launch block")}>{formatCount(d.launch.block)}</Fact>
        <Fact label={t("Launch transaction")}>
          <CopyValue value={d.launch.txHash} label={t("transaction hash")} />
        </Fact>
        <Fact label={t("Creator")}>
          <CopyValue value={d.launch.creator} label={t("creator address")} />{" "}
          <Link href={`/wallet/${d.launch.creator}`} className="small">
            {t(TOKEN.creatorReport)}
          </Link>
        </Fact>
        {d.launch.launcherCaller && (
          <Fact label={t("Launched through")}>
            <CopyValue value={d.launch.launcherCaller} label={t("address")} />
          </Fact>
        )}
        <Fact label={t("Token")}>
          <CopyValue value={d.token} label={t("token address")} />
        </Fact>
        {d.sourceCode && (
          <Fact label={t(TOKEN.sourceCode.label)}>
            <SourceCodeFact s={d.sourceCode} />
          </Fact>
        )}
      </dl>
    </>
  );
}

/** Published / not published / unknown, in neutral words, with a link to the explorer page. */
export function SourceCodeFact({ s }: { s: NonNullable<TokenCheckResponse["sourceCode"]> }) {
  return (
    <>
      <OwnSourceCode s={s} />
      {s.cloneOf && <CloneLine c={s.cloneOf} />}
    </>
  );
}

function CloneLine({ c }: { c: NonNullable<NonNullable<TokenCheckResponse["sourceCode"]>["cloneOf"]> }) {
  const published = c.baseStatus === "unknown" ? null : c.baseStatus === "published";
  const t = useT();
  return (
    <span className="muted small" style={{ display: "block", marginTop: 4 }}>
      {t(c.launchpadBase ? TOKEN.sourceCode.launchpadBase(published) : TOKEN.sourceCode.otherBase(published))}{" "}
      <a href={c.baseExplorerUrl} target="_blank" rel="noopener noreferrer">
        {t(TOKEN.sourceCode.openBase)}
      </a>
    </span>
  );
}

function OwnSourceCode({ s }: { s: NonNullable<TokenCheckResponse["sourceCode"]> }) {
  const t = useT();
  const link = (
    <a href={s.explorerUrl} className="small" target="_blank" rel="noopener noreferrer">
      {t(TOKEN.sourceCode.open)}
    </a>
  );
  if (s.status === "published") {
    const detail = [s.contractName, s.compiler].filter(Boolean).join(", ");
    return (
      <>
        <span className="badge">{t(TOKEN.sourceCode.published)}</span>
        {detail && <span className="muted small"> ({detail})</span>} {link}
      </>
    );
  }
  if (s.status === "not-published") {
    return (
      <>
        {t(TOKEN.sourceCode.notPublished)} {link}
        {!s.cloneOf?.launchpadBase && (
          <span className="muted small" style={{ display: "block" }}>
            {t(TOKEN.sourceCode.notPublishedNote)}
          </span>
        )}
      </>
    );
  }
  return (
    <>
      <span className="muted">{t(TOKEN.sourceCode.unknown)}</span> {link}
    </>
  );
}

/** Hourly rows while the token is young (all activity within 2 days), otherwise daily rows. */
function activityRows(d: TokenCheckResponse): { unit: "hour" | "day"; rows: Bucket[] } {
  const { hours, days } = d.activity;
  return days.length <= 2 && hours.length > 0 ? { unit: "hour", rows: hours } : { unit: "day", rows: days };
}

const bucketLabel = (key: string, unit: "hour" | "day") => (unit === "hour" ? `${formatDateTime(key).replace(" UTC", "")}–${key.slice(11, 13)}:59 UTC` : key);

function ActivityBody({ d }: { d: TokenCheckResponse }) {
  const { unit, rows } = activityRows(d);
  const max = Math.max(1, ...rows.map((r) => r.transfers));
  const shown = [...rows].reverse().slice(0, 60);
  const t = useT();
  return (
    <>
      <p>
        <strong>{t(formatCountOf(d.activity.transfers, "transfer"))}</strong> {t("since the launch")}
        {d.activity.lastTransferAt && <> · {t("last on {date}", { date: t(formatDateTime(d.activity.lastTransferAt)) })}</>}
        {!d.coverage.readToChainHead && <> · {t(TOKEN.soFar)}</>}
      </p>
      {rows.length === 0 ? (
        <p className="muted" style={{ marginTop: 10 }}>
          {t(STATE.empty)}
        </p>
      ) : (
        <table className="launch-table token-table">
          <caption className="visually-hidden">{t(unit === "hour" ? TOKEN.byHour : TOKEN.byDay)}</caption>
          <thead>
            <tr>
              <th scope="col">{t(unit === "hour" ? "Hour (UTC)" : "Day (UTC)")}</th>
              <th scope="col">{t("Transfers")}</th>
              <th scope="col">{t("Distinct addresses")}</th>
              <th scope="col">
                <span className="visually-hidden">{t("Transfers, relative")}</span>
              </th>
            </tr>
          </thead>
          <tbody>
            {shown.map((r) => (
              <tr key={r.key}>
                <td data-label={t(unit === "hour" ? "Hour" : "Day")}>{bucketLabel(r.key, unit)}</td>
                <td data-label={t("Transfers")}>{formatCount(r.transfers)}</td>
                <td data-label={t("Distinct addresses")}>{formatCount(r.addresses)}</td>
                <td className="token-bar-cell">
                  <div className="bar" aria-hidden="true">
                    <span style={{ width: `${(r.transfers / max) * 100}%` }} />
                  </div>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      )}
      <p className="muted small" style={{ marginTop: 10 }}>
        {t(unit === "hour" ? TOKEN.byHourNote : TOKEN.byDayNote)}
        {rows.length > shown.length && ` ${t(TOKEN.latestRows(shown.length))}`}
      </p>
    </>
  );
}

/** A holder's share of the supply, with the same formatter as the headline. */
export function shareOfSupplyText(x: { balance: string; pctOfSupply: number | null }): string {
  return formatShare(x.pctOfSupply, { nonZero: Number(x.balance) > 0 });
}

/** Bolds the first occurrence of `emphasis` (the percentage) in the headline text. */
function withEmphasis(text: string, emphasis: string) {
  const i = text.indexOf(emphasis);
  if (i < 0) return text;
  return (
    <>
      {text.slice(0, i)}
      <strong>{emphasis}</strong>
      {text.slice(i + emphasis.length)}
    </>
  );
}

function HoldersBody({ d }: { d: TokenCheckResponse }) {
  const h = d.holders;
  const hl = h.headline;
  const t = useT();
  return (
    <>
      {hl.kind === "concentration" ? (
        <>
          <p className="token-headline">{withEmphasis(t(hl.text), hl.emphasis)}</p>
          {hl.context && <p className="token-headline-context">{t(hl.context)}</p>}
        </>
      ) : (
        <p className={hl.kind === "pending" ? "token-headline muted" : "token-headline"}>{t(hl.text)}</p>
      )}
      <p style={{ marginTop: 6 }}>
        <strong>{t(formatCountOf(h.count, "address", "addresses"))}</strong> {t("with a non-zero balance")}
        {!d.coverage.readToChainHead && ` ${t(TOKEN.soFar)}`} · {t("supply outside the pool")}: {formatAmount(h.outsidePool)}
        {Number(h.burned) > 0 && <> · {t("burned")}: {formatAmount(h.burned)}</>}
      </p>
      <table className="launch-table token-table" style={{ marginTop: 12 }}>
        <caption className="visually-hidden">{t(TOKEN.holdersCaption)}</caption>
        <thead>
          <tr>
            <th scope="col">#</th>
            <th scope="col">{t("Address")}</th>
            <th scope="col">{t("Balance")}</th>
            <th scope="col">{t("Share of supply")}</th>
          </tr>
        </thead>
        <tbody>
          {h.top.map((x, i) => (
            <tr key={x.address} className={x.label ? "token-labelled" : undefined}>
              <td data-label="#">{i + 1}</td>
              <td data-label={t("Address")}>
                <div className="token-holder">
                  <CopyValue value={x.address} label={t("holder address")} />
                  {x.label ? (
                    <span className="badge token-label">{t(x.label)}</span>
                  ) : (
                    <>
                      <NameTag names={d.names} address={x.address} />{" "}
                      <Link href={`/wallet/${x.address}`} className="small">
                        {t(TOKEN.walletReport)}
                      </Link>
                    </>
                  )}
                </div>
              </td>
              <td data-label={t("Balance")}>{formatAmount(x.balance)}</td>
              <td data-label={t("Share of supply")}>{shareOfSupplyText(x)}</td>
            </tr>
          ))}
        </tbody>
      </table>
      <p className="muted small" style={{ marginTop: 10 }}>
        {t(
          d.check.status === "agrees"
            ? TOKEN.checkAgrees(d.check.checked ?? 0, d.check.block)
            : d.check.status === "differs"
              ? TOKEN.checkDiffers(d.check.block)
              : TOKEN.checkNotDone,
        )}{" "}
        {t(TOKEN.labelsNote)}
      </p>
    </>
  );
}

function LimitsSection({ load }: { load: Load<TokenCheckResponse> }) {
  const d = dataOf(load);
  const ref = useArrival<HTMLElement>(d !== null);
  const ghost = useArrivalGhost(d !== null);
  const t = useT();
  return (
    <section ref={ref} className="section limits" id="token-limits" aria-labelledby="token-limits-title">
      <div className="section-head">
        <SectionTitle id="token-limits" title={t(TOKEN.sections.limits)} />
        <div className="actions">{d && <PartialBadge partial={d.status === "partial"} />}</div>
        {ghost && <SkeletonGhost lines={2} />}
      </div>
      {d === null ? (
        <Skeleton lines={2} label={`${t(TOKEN.sections.limits)}: ${t(STATE.loading)}`} />
      ) : (
        <>
          <ul>
            {d.limitations.map((l) => (
              <li key={l}>{t(l)}</li>
            ))}
          </ul>
          <p className="muted small" style={{ marginTop: 10 }}>
            {t(TOKEN.coverage(d.coverage.transfersApplied, d.coverage.throughBlock))} {d.cached ? t(TOKEN.fromCache) : ""}
          </p>
        </>
      )}
    </section>
  );
}
