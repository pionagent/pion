"use client";

import Link from "next/link";
import { useEffect, useState } from "react";
import {
  formatAgeDays,
  formatAmount,
  formatCount,
  formatCountOf,
  formatDateTime,
  formatMultiple,
  formatPct,
  formatPoints,
  formatShareOfSupply,
  formatWindowDays,
} from "@/lib/ui/format";
import {
  BEHAVIOR,
  BREAKDOWN,
  DISCOVERY_PATH,
  FACTS,
  FUNDING,
  NAME_TAG,
  LAUNCHES,
  LAYOUT,
  LIMITS,
  NEUTRAL_NOTE,
  OUTCOME,
  SECTION,
  STATE,
  SUMMARY,
} from "@/lib/ui/strings";
import { countKindOf, RING_LENGTH, RING_RADIUS, ringOffset } from "@/lib/motion";
import { SkeletonGhost, useArrival, useArrivalGhost, useScoreArrival } from "@/app/motion/arrival";
import CountUp from "@/app/motion/count-up";
import { Icon } from "@/app/explorer/icons";
import { useT } from "@/app/lang-provider";
import { FollowButton } from "@/app/watchlist";
import type { BehaviorResponse, EarlyBuyersResponse, FundingResponse, Launch, LaunchesResponse, OutcomeResponse, ScoreResponse, WalletResponse } from "./api-types";
import { CopyValue, dataOf, ErrorBox, Fact, NameTag, PartialBadge, Section, sectionIcon, SectionTitle, Skeleton, useApi, type Load } from "./ui";

const LAUNCH_PAGE = 20;

// The report page. Each section calls its own API route and has its own loading, error and partial states.
// Routes: /api/score, /api/wallet, /api/funding, /api/launches, /api/creator-behavior; /api/early-buyers only
// when a launch is opened.
export default function WalletReport({ address, follow = false }: { address: string; follow?: boolean }) {
  const [score, reloadScore] = useApi<ScoreResponse>(`/api/score/${address}`);
  const [wallet, reloadWallet] = useApi<WalletResponse>(`/api/wallet/${address}`);
  const [funding, reloadFunding] = useApi<FundingResponse>(`/api/funding/${address}`);
  const [launches, reloadLaunches] = useApi<LaunchesResponse>(`/api/launches/${address}`);
  const [behavior, reloadBehavior] = useApi<BehaviorResponse>(`/api/creator-behavior/${address}`);
  const checking = [score, wallet, funding, launches, behavior].some((l) => l.state === "loading");
  // "Checking wallet…" fades out once everything is in, instead of vanishing.
  const statusGhost = useArrivalGhost(!checking);
  const t = useT();

  return (
    <>
      <div className="report-head">
        <span className="report-icon" aria-hidden="true">
          <Icon name="wallet" size={28} />
        </span>
        <h2>{t("Wallet report")}</h2>
        <CopyValue value={address} full />
        <Link href="/" className="small">
          {t("Check another wallet")}
        </Link>
        {/* PION holders: follow this wallet (off until the token launches and the database is connected). */}
        {follow && <FollowButton address={address} />}
        <span className="report-status" role="status">
          {checking ? t(LAYOUT.checking) : ""}
        </span>
        {statusGhost && (
          <span className="report-status status-ghost" aria-hidden="true">
            {t(LAYOUT.checking)}
          </span>
        )}
      </div>
      <ReportTabs />
      <p className="neutral-note">{t(NEUTRAL_NOTE)}</p>

      <SummarySection score={score} reloadScore={reloadScore} behavior={behavior} reloadBehavior={reloadBehavior} />

      <Section id="facts" title={t(SECTION.facts)} load={wallet} reload={reloadWallet} meta={() => t("Loaded in {s}.", { s: seconds(wallet) })}>
        {(w) => <FactsBody w={w} score={score} />}
      </Section>

      <Section id="breakdown" title={t(SECTION.breakdown)} load={score} reload={reloadScore}>
        {(s) => <BreakdownBody s={s} />}
      </Section>

      <Section id="funding" title={t(SECTION.funding)} load={funding} reload={reloadFunding} meta={(f) => `${t(formatCountOf(f.rpcCalls, "RPC call"))} · ${t("loaded in {s}.", { s: seconds(funding) })}`}>
        {(f) => <FundingBody f={f} />}
      </Section>

      <Section
        id="launches"
        title={t(SECTION.launches)}
        load={launches}
        reload={reloadLaunches}
        partial={(l) => !l.coverage.completeForCheckedLaunchpads}
        meta={(l) => `${t(formatCountOf(l.rpcCalls, "RPC call"))} · ${t("loaded in {s}.", { s: seconds(launches) })}`}
      >
        {(l) => <LaunchesBody l={l} />}
      </Section>

      <Section
        id="behavior"
        title={t(SECTION.behavior)}
        load={behavior}
        reload={reloadBehavior}
        partial={(b) => b.status === "partial"}
        meta={(b) => `${t("Rules version {v}", { v: b.configVersion })} · ${t(formatCountOf(b.rpcCalls, "RPC call"))} · ${t("loaded in {s}.", { s: seconds(behavior) })}`}
      >
        {(b) => <BehaviorBody b={b} />}
      </Section>

      <LimitsSection score={score} wallet={wallet} funding={funding} launches={launches} behavior={behavior} />
    </>
  );
}

export function ReportSkeleton() {
  const t = useT();
  return (
    <>
      <div className="report-head">
        <h2>{t("Wallet report")}</h2>
        <span className="report-status" role="status">
          {t(LAYOUT.checking)}
        </span>
      </div>
      <section className="section">
        <Skeleton lines={4} label={t(STATE.loading)} />
      </section>
    </>
  );
}

function seconds(load: Load<unknown>): string {
  return load.state === "ok" ? `${(load.ms / 1000).toFixed(1)} s` : "n/a";
}

/* ---------------- Tabs ---------------- */

const TABS: [id: string, title: string][] = [
  ["summary", SECTION.summary],
  ["facts", SECTION.facts],
  ["breakdown", SECTION.breakdown],
  ["funding", SECTION.funding],
  ["launches", SECTION.launches],
  ["behavior", SECTION.behavior],
  ["limits", LAYOUT.tabLimits],
];

/**
 * The sections as tabs: one section is shown at a time (the others stay loaded, only hidden, so switching is
 * instant). A link to #section (also from inside the report) opens that tab. On phones the tabs wrap into a
 * two-column grid, so every tab stays visible.
 */
export function ReportTabs({ tabs = TABS }: { tabs?: [id: string, title: string][] }) {
  const [active, setActive] = useState(tabs[0][0]);
  useEffect(() => {
    const fromHash = () => {
      const id = decodeURIComponent(window.location.hash.slice(1));
      if (tabs.some(([t]) => t === id)) setActive(id);
    };
    fromHash();
    window.addEventListener("hashchange", fromHash);
    return () => window.removeEventListener("hashchange", fromHash);
  }, [tabs]);
  const t = useT();
  const hidden = tabs.filter(([id]) => id !== active).map(([id]) => `#${CSS_ESCAPE(id)}`);
  return (
    <>
      {hidden.length > 0 && <style>{`${hidden.join(",")}{display:none}`}</style>}
      <nav className="tabs report-tabs" aria-label={t(LAYOUT.tabsLabel)}>
        {tabs.map(([id, title]) => (
          <a
            key={id}
            href={`#${id}`}
            className={active === id ? "tab active" : "tab"}
            aria-current={active === id ? "page" : undefined}
            onClick={(e) => {
              e.preventDefault();
              setActive(id);
              history.replaceState(null, "", `#${id}`);
            }}
          >
            <Icon name={sectionIcon(id)} size={18} />
            {t(title)}
          </a>
        ))}
      </nav>
    </>
  );
}

/** Section ids are plain words and dashes; anything else is dropped so the style rule stays valid. */
function CSS_ESCAPE(id: string): string {
  return id.replace(/[^a-zA-Z0-9_-]/g, "");
}

/* ---------------- Summary ---------------- */

function SummarySection({
  score,
  reloadScore,
  behavior,
  reloadBehavior,
}: {
  score: Load<ScoreResponse>;
  reloadScore: () => void;
  behavior: Load<BehaviorResponse>;
  reloadBehavior: () => void;
}) {
  const s = dataOf(score);
  const b = dataOf(behavior);
  const scoreGhost = useArrivalGhost(s !== null);
  const behaviorGhost = useArrivalGhost(b !== null);
  const behaviorRef = useArrival<HTMLDivElement>(b !== null);
  const t = useT();
  return (
    <section className="section section-bare" id="summary" aria-labelledby="summary-title">
      <div className="section-head">
        <SectionTitle id="summary" title={t(SECTION.summary)} />
      </div>
      <div className="summary-grid">
        <div className="summary-card score-card" aria-busy={score.state === "loading"}>
          <span className="label">
            {t(SUMMARY.walletScore)}
            {scoreGhost && <SkeletonGhost />}
          </span>
          {score.state === "error" ? (
            <ErrorBox message={score.message} status={score.status} onRetry={reloadScore} />
          ) : !s ? (
            <Skeleton label={`${t(SUMMARY.walletScore)}: ${t(STATE.loading)}`} />
          ) : (
            <ScoreCardBody s={s} />
          )}
        </div>
        <div className="summary-card" ref={behaviorRef} aria-busy={behavior.state === "loading"}>
          <span className="label">
            {t(SUMMARY.launchBehavior)}
            {behaviorGhost && <SkeletonGhost />}
          </span>
          {behavior.state === "error" ? (
            <ErrorBox message={behavior.message} status={behavior.status} onRetry={reloadBehavior} />
          ) : !b ? (
            <Skeleton label={`${t(SUMMARY.launchBehavior)}: ${t(STATE.loading)}`} />
          ) : (
            <>
              <p className="band">{t(b.assessment.label)}</p>
              <p className="small">
                {formatPoints(b.assessment.points)} {t(SUMMARY.points)} · {t(SUMMARY.confidence)}: <strong>{t(b.assessment.confidence)}</strong>
                {b.status === "partial" && (
                  <>
                    {" "}
                    · <span className="badge badge-partial">⚠ {t(STATE.partial)}</span>
                  </>
                )}
              </p>
              <p className="small">{t(b.assessment.bandReason)}</p>
              <p className="small muted">{t(b.assessment.confidenceReason)}</p>
              {b.coverage.launchTransactionsFound === 0 && <p className="small">{t(SUMMARY.noLaunches)}</p>}
            </>
          )}
        </div>
      </div>
      <p className="info-bar">
        <span className="info-icon" aria-hidden="true">
          i
        </span>
        {t(LAYOUT.infoBar)}
      </p>
    </section>
  );
}

/** The wallet score: ring, band / confidence / flag pills, the reason, and one bar per scored factor. */
function ScoreCardBody({ s }: { s: ScoreResponse }) {
  const scored = s.factors.filter((f) => f.maxPoints > 0);
  // When the score arrives (once the card is in view): the ring fills and the number counts, the bars grow and
  // their points count, then the pills pop in (app/motion/arrival.tsx).
  const layoutRef = useScoreArrival<HTMLDivElement>(s.totalScore ?? 0);
  const t = useT();
  return (
    <div className="score-layout" ref={layoutRef}>
      <div className="score-main">
        <ScoreRing score={s.totalScore} />
        <div className="score-pills">
          <span className={s.band === "caution" ? "pill pill-warn" : "pill"}>
            {t(SUMMARY.band)}: {t(s.band)}
          </span>
          <span className="pill">
            {t(SUMMARY.confidence)}: {t(s.confidence)}
          </span>
          {s.flags.map((f) => (
            <span className="pill pill-warn" key={f.id}>
              {t(SUMMARY.flag)}: {t(f.label)}
            </span>
          ))}
        </div>
        <p className="small score-reason">{t(s.bandReason ?? s.summary)}</p>
      </div>
      {scored.length > 0 && (
        <div className="score-bars">
          {scored.map((f) => (
            <div className="score-bar" key={f.id}>
              <div className="score-bar-head">
                <span>{t(f.label)}</span>
                <span className="mono">
                  <CountUp value={f.points} final={formatPoints(f.points)} kind={countKindOf(formatPoints(f.points))} /> / {formatPoints(f.maxPoints)}
                </span>
              </div>
              <div className="bar" role="img" aria-label={`${t(f.label)}: ${t("{a} of {b} points", { a: formatPoints(f.points), b: formatPoints(f.maxPoints) })}`}>
                <span style={{ width: `${Math.max(0, Math.min(100, (f.points / f.maxPoints) * 100))}%` }} />
              </div>
            </div>
          ))}
        </div>
      )}
    </div>
  );
}

/** The score out of 100 as a ring. The fill animates from empty when the score arrives (not under reduced motion). */
function ScoreRing({ score }: { score: number | null }) {
  const t = useT();
  return (
    <div className="ring-wrap">
      <svg className="ring" viewBox="0 0 200 200" width="200" height="200" aria-hidden="true">
        <circle className="ring-track" cx="100" cy="100" r={RING_RADIUS} />
        <circle
          className="ring-fill"
          cx="100"
          cy="100"
          r={RING_RADIUS}
          transform="rotate(-90 100 100)"
          style={{ strokeDasharray: RING_LENGTH, strokeDashoffset: ringOffset(score ?? 0), ["--ring-length" as string]: RING_LENGTH }}
        />
      </svg>
      <p className="ring-center">
        <span className="ring-number">
          {score === null ? "—" : <CountUp value={score} final={String(score)} />}
        </span>
        <span className="ring-of">{t(SUMMARY.outOf)}</span>
      </p>
    </div>
  );
}

/* ---------------- Wallet facts ---------------- */

function FactsBody({ w, score }: { w: WalletResponse; score: Load<ScoreResponse> }) {
  const s = dataOf(score);
  const activeRange = w.activeDaysMin !== null && w.activeDaysMax !== null && w.activeDaysMin !== w.activeDaysMax;
  const t = useT();
  return (
    <dl className="facts">
      <Fact label={t(FACTS.age)}>
        {t(formatAgeDays(w.ageDays))}
        {w.ageDays !== null && <span className="muted"> {t(FACTS.sinceFirstSent)}</span>}
      </Fact>
      <Fact label={t(FACTS.firstSent)}>{t(formatDateTime(w.firstSentAt))}</Fact>
      <Fact label={t(FACTS.transactions)}>
        {formatCount(w.transactionCount)} <span className="muted">{t(FACTS.allTime)}</span>
      </Fact>
      <Fact label={t(FACTS.activeDays)}>
        {activeRange ? `${w.activeDaysMin}-${w.activeDaysMax}` : formatCount(w.activeDays)}
        {w.daysSinceFirstSent !== null && (
          <span className="muted">
            {" "}
            {t("of the {days} since the first sent transaction", { days: t(formatCountOf(w.daysSinceFirstSent, "UTC calendar day", "UTC calendar days")) })}
          </span>
        )}
        {w.daysSinceFirstSent !== null && w.ageDays !== null && (
          <p className="small muted" style={{ marginTop: 4 }}>
            {t(FACTS.calendarNote)}
          </p>
        )}
      </Fact>
      <Fact label={t(FACTS.balance)}>{t(formatAmount(w.nativeBalance, "ETH"))}</Fact>
      <Fact label={t(FACTS.addressType)}>{t(w.isContract ? FACTS.contract : FACTS.wallet)}</Fact>
      <Fact label={t(FACTS.contractsCreated)}>
        {formatCount(w.contractsCreatedCount)}
        {formatWindowDays(w.dataWindowStart, w.dataWindowEnd) && (
          <>
            {" "}
            {t(FACTS.inTheLast)} {t(formatWindowDays(w.dataWindowStart, w.dataWindowEnd) ?? "")}
          </>
        )}
        {w.dataWindowStart && <span className="muted"> {t("(since {date})", { date: t(formatDateTime(w.dataWindowStart)) })}</span>}
        {!w.contractsCreatedComplete && <span className="badge badge-partial" style={{ marginLeft: 8 }}>⚠ {t(STATE.partial)}</span>}
      </Fact>
      <Fact label={t(FACTS.flags)}>
        {score.state === "error" ? (
          <span className="muted">{t(FACTS.flagsFromScore)} {t(STATE.errorPrefix)} {t(score.message)}</span>
        ) : !s ? (
          <span className="muted">{t(STATE.loading)}</span>
        ) : s.flags.length === 0 ? (
          t(FACTS.noFlags)
        ) : (
          <ul className="list">
            {s.flags.map((f) => (
              <li key={f.id}>
                <strong>{t(f.label)}</strong>: {t(f.reason)}
              </li>
            ))}
          </ul>
        )}
      </Fact>
    </dl>
  );
}

/* ---------------- Score breakdown ---------------- */

function BreakdownBody({ s }: { s: ScoreResponse }) {
  const t = useT();
  return (
    <>
      <p className="small">{t(s.summary)}</p>
      <div style={{ marginTop: 8 }}>
        {s.factors.map((f) => (
          <div className="factor" key={f.id}>
            <div className="factor-head">
              <span>{t(f.label)}</span>
              <span>{f.maxPoints > 0 ? `${formatPoints(f.points)} / ${formatPoints(f.maxPoints)}` : t(BREAKDOWN.informational)}</span>
            </div>
            {f.maxPoints > 0 && (
              <div className="bar" role="img" aria-label={t("{a} of {b} points", { a: formatPoints(f.points), b: formatPoints(f.maxPoints) })}>
                <span style={{ width: `${Math.max(0, Math.min(100, (f.points / f.maxPoints) * 100))}%` }} />
              </div>
            )}
            <p className="small">{t(f.reason)}</p>
            <p className="small muted">{t(SUMMARY.confidence)}: {t(f.confidence)}</p>
          </div>
        ))}
      </div>
    </>
  );
}

/* ---------------- Funding ---------------- */

function FundingBody({ f }: { f: FundingResponse }) {
  const t = useT();
  if (f.status !== "found" || !f.funding) return <p>{t(FUNDING.noIncoming)}</p>;
  const x = f.funding;
  return (
    <>
      <dl className="facts">
        <Fact label={t(FUNDING.firstFunder)}>
          <CopyValue value={x.funder} /> <NameTag names={f.names} address={x.funder} />
        </Fact>
        <Fact label={t(FUNDING.amount)}>{t(formatAmount(x.amountNative, "ETH"))}</Fact>
        <Fact label={t(FUNDING.time)}>{t(formatDateTime(x.time))}</Fact>
        <Fact label={t(FUNDING.funderType)}>
          {t(x.funderType === "contract" ? FUNDING.funderContract : FUNDING.funderEoa)}
          {x.funderEip7702Delegated && ` (${t(FUNDING.delegated)})`}
        </Fact>
        <Fact label={t(FUNDING.fanOut)}>
          {t(formatCountOf(x.funderFanOut.distinctRecipients, "address", "addresses"))}
          {x.funderFanOut.isLowerBound ? ` ${t("or more")}` : ""}
          <span className="muted">
            {" "}
            {x.funderFanOut.isLowerBound
              ? `(${t(FUNDING.fanOutWindow)} ${t(formatCountOf(x.funderFanOut.transfersScanned, "outgoing ETH transfer"))})`
              : `(${t(FUNDING.fanOutAll)}: ${t(formatCountOf(x.funderFanOut.transfersScanned, "outgoing ETH transfer"))})`}
          </span>
          <p className="small" style={{ marginTop: 4 }}>
            {x.funderFanOut.high ? `⚠ ${t(FUNDING.highVolume)}` : t(FUNDING.notHighVolume)}
          </p>
        </Fact>
        {x.parentChain && (
          <Fact label={t(FUNDING.parentChain)}>
            {t(x.parentChain.description)}
            {x.parentChain.sameAddressAsRecipient ? ` ${t("(from this wallet's own address on the parent chain)")}` : ""}
          </Fact>
        )}
        {f.firstLargerFunding && (
          <Fact label={t(FUNDING.firstLarger)}>
            {t(formatAmount(f.firstLargerFunding.amountNative, "ETH"))} {t("from")} <CopyValue value={f.firstLargerFunding.funder} /> <NameTag names={f.names} address={f.firstLargerFunding.funder} /> {t("on")} {t(formatDateTime(f.firstLargerFunding.time))}
          </Fact>
        )}
        {f.funderFirstFunding && (
          <Fact label={t(FUNDING.oneHopBack)}>
            <CopyValue value={f.funderFirstFunding.from} /> <NameTag names={f.names} address={f.funderFirstFunding.from} /> ({t(formatAmount(f.funderFirstFunding.amountNative, "ETH"))}, {t(formatDateTime(f.funderFirstFunding.time))})
          </Fact>
        )}
      </dl>
      {f.names && Object.keys(f.names).length > 0 && (
        <p className="muted small" style={{ marginTop: 10 }}>
          {t(NAME_TAG.note)}
        </p>
      )}
    </>
  );
}

/* ---------------- Launches ---------------- */

function LaunchesBody({ l }: { l: LaunchesResponse }) {
  const [shown, setShown] = useState(LAUNCH_PAGE);
  const c = l.coverage;
  const t = useT();
  return (
    <>
      <p>
        <strong>{t(LAUNCHES.coverage)}:</strong> {formatCount(c.launchTransactionsFound)} {t(c.launchTransactionsFound === 1 ? LAUNCHES.foundOne : LAUNCHES.found)} · {formatCount(c.launchesDetailed)} {t(LAUNCHES.detailed)}
        {c.launchesPending > 0 && ` · ${formatCount(c.launchesPending)} ${t(LAUNCHES.pending)}`} ·{" "}
        {t(c.completeForCheckedLaunchpads ? "complete for the checked launchpads" : "partial")}
      </p>
      <p className="small muted">
        {t(LAUNCHES.checkedPads)}: {l.launchpadsChecked.join(", ")} · {t(LAUNCHES.notCheckedPads)}: {l.launchpadsNotChecked.map((x) => t(x)).join(", ")}
      </p>
      {l.launches.length === 0 ? (
        <p style={{ marginTop: 12 }}>{t(LAUNCHES.none)}</p>
      ) : (
        <>
          <p className="small muted" style={{ marginTop: 8 }}>
            {t(LAUNCHES.curveNote)}
          </p>
          {l.launches.slice(0, shown).map((x) => (
            <LaunchItem key={x.txHash} x={x} />
          ))}
          {shown < l.launches.length && (
            <p style={{ marginTop: 12 }}>
              <button type="button" className="btn btn-quiet" onClick={() => setShown((n) => n + LAUNCH_PAGE)}>
                {t(LAUNCHES.showMore)} ({t("{n} left", { n: formatCount(l.launches.length - shown) })})
              </button>
            </p>
          )}
        </>
      )}
    </>
  );
}

function LaunchItem({ x }: { x: Launch }) {
  const [open, setOpen] = useState(false);
  const t = useT();
  const title = x.name || x.symbol ? `${x.name ?? t("Unnamed token")}${x.symbol ? ` (${x.symbol})` : ""}` : t("Token without a name");
  return (
    <details className="launch" onToggle={(e) => setOpen((e.currentTarget as HTMLDetailsElement).open)}>
      <summary>
        <span className="launch-title">{title}</span>
        <span className="launch-meta">
          <span>
            {t(LAUNCHES.launchedAt)}: <strong>{t(formatDateTime(x.launchedAt))}</strong>
          </span>
          <span>
            {t(LAUNCHES.creatorFirstBuy)}:{" "}
            <strong>{x.creatorFirstBuy ? formatShareOfSupply(x.creatorFirstBuy.shareOfSupplyPct, x.creatorFirstBuy.tokens) : t(LAUNCHES.noFirstBuy)}</strong>
          </span>
          {x.curveState && (
            <span>
              {t(LAUNCHES.curve)}:{" "}
              <strong>
                {x.curveState.graduated
                  ? t(LAUNCHES.graduated)
                  : `${t("{a} of {b}", { a: formatAmount(x.curveState.raised, x.curveState.quoteSymbol), b: formatAmount(x.curveState.threshold, x.curveState.quoteSymbol) })}${
                      x.curveState.progressPct !== null ? ` (${formatPct(x.curveState.progressPct)})` : ""
                    }`}
              </strong>
            </span>
          )}
          <span>
            {t(LAUNCHES.path)}: <strong>{t(DISCOVERY_PATH[x.discovery.path] ?? x.discovery.description)}</strong>
          </span>
        </span>
      </summary>
      {open && <LaunchDetails x={x} />}
    </details>
  );
}

function LaunchDetails({ x }: { x: Launch }) {
  const [eb, reloadEb] = useApi<EarlyBuyersResponse>(`/api/early-buyers/${x.token}`);
  const e = dataOf(eb);
  const h = x.holders;
  const t = useT();
  return (
    <div className="launch-body">
      <dl className="facts">
        <Fact label={t("Token")}>
          <CopyValue value={x.token} label={t("token address")} />{" "}
          <Link href={`/token/${x.token}`} className="small">
            {t("Token report")}
          </Link>
        </Fact>
        <Fact label={t("Launch transaction")}>
          <CopyValue value={x.txHash} label={t("transaction hash")} />
        </Fact>
        {x.creatorFirstBuy && (
          <Fact label={t(LAUNCHES.creatorFirstBuy)}>
            {t("{tokens} tokens ({share} of supply) for {spent}", {
              tokens: formatAmount(x.creatorFirstBuy.tokens),
              share: formatShareOfSupply(x.creatorFirstBuy.shareOfSupplyPct, x.creatorFirstBuy.tokens),
              spent: formatAmount(x.creatorFirstBuy.quoteSpent, x.creatorFirstBuy.quoteSymbol),
            })}
          </Fact>
        )}
        {x.discovery.otherAddressFirstBuy && (
          <Fact label={t("Other address in the launch")}>
            <CopyValue value={x.discovery.otherAddressFirstBuy.address} /> {t("received {share} of supply", { share: formatPct(x.discovery.otherAddressFirstBuy.shareOfSupplyPct) })}
          </Fact>
        )}
        {x.creatorAfterLaunch && (
          <Fact label={t(LAUNCHES.creatorSold)}>
            {t(x.creatorAfterLaunch.sellCount === 1 ? "{pct} of the first buy in {n} sell; now holds {now} of supply" : "{pct} of the first buy in {n} sells; now holds {now} of supply", {
              pct: formatPct(x.creatorAfterLaunch.soldShareOfFirstBuyPct),
              n: formatCount(x.creatorAfterLaunch.sellCount),
              now: formatPct(x.creatorAfterLaunch.currentShareOfSupplyPct),
            })}
          </Fact>
        )}
        <Fact label={t(LAUNCHES.holders)}>
          {h.status === "computed" ? (
            <>
              {t(formatCountOf(h.holderCount, "holder"))} · {t(LAUNCHES.top10)} {formatPct(h.top10SharePct)} · {t(LAUNCHES.pool)} {formatPct(h.poolSharePct)}
            </>
          ) : (
            <span className="muted">{t(h.reason)}</span>
          )}
        </Fact>
      </dl>

      <h3>
        {t(LAUNCHES.earlyBuyers)} {e && <PartialBadge partial={e.status === "partial"} />}
      </h3>
      {eb.state === "error" ? (
        <ErrorBox message={eb.message} status={eb.status} onRetry={reloadEb} />
      ) : !e ? (
        <Skeleton label={t(LAUNCHES.earlyBuyersLoading)} />
      ) : (
        <EarlyBuyers e={e} reload={reloadEb} refreshing={eb.state === "loading"} />
      )}

      <Outcome token={x.token} ready={e !== null} />
    </div>
  );
}

/** What happened after the launch. Requested only once the early buyers are loaded (they share a cache). */
function Outcome({ token, ready }: { token: string; ready: boolean }) {
  const [load, reload] = useApi<OutcomeResponse>(ready ? `/api/outcome/${token}` : null);
  const o = dataOf(load);
  const t = useT();
  return (
    <>
      <h3>
        {t(OUTCOME.title)} {o && <PartialBadge partial={o.status === "partial"} />}
      </h3>
      {!ready ? (
        <p className="small muted">{t(OUTCOME.waiting)}</p>
      ) : load.state === "error" ? (
        <ErrorBox message={load.message} status={load.status} onRetry={reload} />
      ) : !o ? (
        <Skeleton label={t(OUTCOME.loading)} />
      ) : (
        <OutcomeBody o={o} reload={reload} refreshing={load.state === "loading"} />
      )}
    </>
  );
}

function OutcomeBody({ o, reload, refreshing }: { o: OutcomeResponse; reload: () => void; refreshing: boolean }) {
  const p = o.price;
  const eb = o.earlyBuyers;
  const t = useT();
  return (
    <>
      <p className="small muted">{t(OUTCOME.samplesNote)}</p>
      <dl className="facts">
        <Fact label={t(OUTCOME.peak)}>
          {formatMultiple(p.peakMultiple)}
          {p.minutesFromLaunchToPeak !== null && (
            <span className="muted"> {p.minutesFromLaunchToPeak < 1 ? t("within the first minute") : t("{time} after launch", { time: t(formatCountOf(Math.round(p.minutesFromLaunchToPeak), "minute")) })}</span>
          )}
        </Fact>
        <Fact label={t(OUTCOME.now)}>
          {formatMultiple(p.nowMultiple)}
          {p.changeFromPeakPct !== null && p.changeFromPeakPct < 0 && <span className="muted"> {t("({pct} below the highest price)", { pct: formatPct(-p.changeFromPeakPct) })}</span>}
          <p className="small muted" style={{ marginTop: 4 }}>
            {t(o.graduated ? OUTCOME.graduatedNote : OUTCOME.floorNote)}
          </p>
        </Fact>
        <Fact label={t(OUTCOME.samples)}>
          {p.horizons.map((h) => `${t(h.label)}: ${h.status === "sampled" ? formatMultiple(h.multiple) : t("not reached yet")}`).join(" · ")}
        </Fact>
        <Fact label={t(OUTCOME.bought)}>
          {t("{a} of supply at the highest point, {b} now", { a: formatPct(o.supply.boughtAtPeakPctOfSupply), b: formatPct(o.supply.boughtNowPctOfSupply) })}
          {o.supply.stillHeldPctOfPeak !== null && <span className="muted"> {t("({pct} of the highest amount still held)", { pct: formatPct(o.supply.stillHeldPctOfPeak) })}</span>}
        </Fact>
        <Fact label={t(OUTCOME.creatorSold)}>
          {t("{pct} of supply", { pct: formatPct(o.creator.soldPctOfSupply) })}
          {(o.creator.movedPctOfSupply ?? 0) > 0 && <span className="muted"> · {t("moved to other addresses")}: {formatPct(o.creator.movedPctOfSupply)}</span>}
        </Fact>
        <Fact label={t(OUTCOME.earlyBuyersSold)}>
          {eb.status === "computed" ? (
            <>
              {t("{pct} of supply by {buyers} other than the creator", { pct: formatPct(eb.soldPctOfSupply), buyers: t(formatCountOf(eb.buyers, "early buyer")) })}
              {(eb.movedPctOfSupply ?? 0) > 0 && <span className="muted"> · {t("moved to other addresses")}: {formatPct(eb.movedPctOfSupply)}</span>}
            </>
          ) : (
            <span className="muted">{t(eb.reason)}</span>
          )}
        </Fact>
        <Fact label={t(OUTCOME.check)}>
          <span className={p.check.status === "differs" ? "" : "muted"}>
            {p.check.status === "differs" ? "⚠ " : ""}
            {t(p.check.note)}
          </span>
        </Fact>
      </dl>
      {o.status === "partial" && (
        <button type="button" className="btn btn-quiet btn-tiny" onClick={reload} disabled={refreshing}>
          {t(STATE.checkAgain)}
        </button>
      )}
      <h4 className="small" style={{ marginTop: 8 }}>
        {t(OUTCOME.limitations)}
      </h4>
      <ul className="list small">
        {o.limitations.map((l) => (
          <li key={l}>{t(l)}</li>
        ))}
      </ul>
      <p className="small muted">
        {t(o.cached ? "Continued from the cache" : "Computed now")} · {t(formatCountOf(o.rpcCalls, "RPC call"))}
      </p>
    </>
  );
}

function linkText(l: EarlyBuyersResponse["buyers"][number]["links"], t: (s: string, v?: Record<string, string | number>) => string): string {
  const out: string[] = [];
  if (l.fundedByCreator) out.push("funded by creator");
  if (l.sharesFunderWithCreator) out.push("shares creator's funder");
  if (l.signedByCreator) out.push("buy signed by creator");
  if (l.fundedByOtherEarlyBuyer) out.push("funded by another early buyer");
  if (l.fundedOtherEarlyBuyers > 0) out.push(l.fundedOtherEarlyBuyers === 1 ? "funded 1 other early buyer" : `funded ${l.fundedOtherEarlyBuyers} other early buyers`);
  if (l.sharesFunderWithOtherBuyers) out.push("shares a funder with other buyers");
  return out.map((x) => t(x)).join(", ");
}

function EarlyBuyers({ e, reload, refreshing }: { e: EarlyBuyersResponse; reload: () => void; refreshing: boolean }) {
  const t = useT();
  return (
    <>
      <p className="small">
        {t("{buyers} ({others} besides the creator) bought {pct} of supply", {
          buyers: t(formatCountOf(e.counts.earlyBuyers, "early buyer")),
          others: formatCount(e.counts.otherBuyers),
          pct: formatPct(e.sharesOfSupplyPct.allEarlyBuyers),
        })}{" "}
        · {t("linked to the creator")}: {formatCount(e.counts.linkedToCreator)} ({formatPct(e.sharesOfSupplyPct.linkedToCreator)}) · {t("launch or next block")}:{" "}
        {formatCount(e.counts.boughtInLaunchBlock + e.counts.boughtInNextBlock)} ({formatPct(e.sharesOfSupplyPct.launchOrNextBlockBuyers)})
      </p>
      {e.status === "partial" && (
        <p>
          <button type="button" className="btn btn-quiet" onClick={reload} disabled={refreshing}>
            {t(refreshing ? STATE.loading : STATE.checkAgain)}
          </button>
        </p>
      )}
      <p className="scroll-hint small">{t(LAUNCHES.scrollHint)}</p>
      <div className="table-wrap">
        <table>
          <caption className="visually-hidden">{t(LAUNCHES.earlyBuyers)}</caption>
          <thead>
            <tr>
              <th scope="col">#</th>
              <th scope="col">{t(LAUNCHES.buyer)}</th>
              <th scope="col">{t(LAUNCHES.share)}</th>
              <th scope="col">{t(LAUNCHES.timing)}</th>
              <th scope="col">{t(LAUNCHES.links)}</th>
            </tr>
          </thead>
          <tbody>
            {e.buyers.map((b) => (
              <tr key={b.rank}>
                <td>{b.rank}</td>
                <td>
                  <CopyValue value={b.wallet} />
                  {b.isCreator && <span className="badge badge-muted" style={{ marginLeft: 6 }}>{t(LAUNCHES.creatorMark)}</span>}
                </td>
                <td>{formatPct(b.firstBuy.shareOfSupplyPct)}</td>
                <td>
                  {b.firstBuy.blocksAfterLaunch === 0 ? t("launch block") : t(b.firstBuy.blocksAfterLaunch === 1 ? "{n} block after" : "{n} blocks after", { n: formatCount(b.firstBuy.blocksAfterLaunch) })}
                  {b.firstBuy.secondsAfterLaunch !== null && <span className="muted"> ({formatCount(b.firstBuy.secondsAfterLaunch)} s)</span>}
                </td>
                <td>{b.isCreator ? "" : linkText(b.links, t) || t(LAUNCHES.noLinks)}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      {e.observations.length > 0 && (
        <ul className="list small">
          {e.observations.map((o) => (
            <li key={o}>{t(o)}</li>
          ))}
        </ul>
      )}
      <h3>{t(LIMITS.limitations)}</h3>
      <ul className="list small">
        {e.limitations.map((x) => (
          <li key={x}>{t(x)}</li>
        ))}
      </ul>
      <p className="muted small">
        {t(e.cached ? "From the cache" : "Computed now")} · {t(formatCountOf(e.rpcCalls, "RPC call"))}
      </p>
    </>
  );
}

/* ---------------- Launch behavior ---------------- */

function BehaviorBody({ b }: { b: BehaviorResponse }) {
  const ruleLabel = new Map(b.rules.map((r) => [r.id, r.label]));
  const evidence = b.launches.filter((l) => l.linkEvidence.length > 0);
  const c = b.coverage;
  const t = useT();
  return (
    <>
      <p className="band">{t(b.assessment.label)}</p>
      <p className="small">
        {formatPoints(b.assessment.points)} {t(b.assessment.points === 1 ? "point" : "points")} · {t(SUMMARY.confidence)}: {t(b.assessment.confidence)}
      </p>
      <p className="small" style={{ marginTop: 6 }}>
        <strong>{t(BEHAVIOR.coverage)}:</strong>{" "}
        {t("{selected} checked, {measured} measured, out of {found} found in total", {
          selected: t(formatCountOf(c.launchesSelected, "most recent launch", "most recent launches")),
          measured: formatCount(c.launchesMeasured),
          found: formatCount(c.launchTransactionsFound),
        })}
        {c.launchesNotComputedYet > 0 && ` · ${t("{n} not computed yet", { n: formatCount(c.launchesNotComputedYet) })}`}
        {c.launchesTooRecent > 0 && ` · ${t("{n} younger than one hour", { n: formatCount(c.launchesTooRecent) })}`}
        {!c.discoveryComplete && ` · ${t("discovery incomplete")}`}
      </p>
      <p className="small" style={{ marginTop: 6 }}>
        <strong>{t(BEHAVIOR.routine)}:</strong> {t(b.routine.description)}
        {b.routine.note && ` ${t(b.routine.note)}`}
      </p>

      <h3>{t(BEHAVIOR.groups)}</h3>
      {b.groups.map((g) => (
        <div className="rule" key={g.id}>
          <div className="rule-head">
            <span>{t(g.label)}</span>
            <span>
              {formatPoints(g.points)} {t("group points")} ({t(BEHAVIOR.cap)} {formatPoints(g.cap)})
            </span>
          </div>
          <p className="small">{t(BEHAVIOR.rules)}: {g.rules.map((r) => t(ruleLabel.get(r) ?? r)).join("; ")}</p>
          <p className="small">{t(g.explanation)}</p>
          <p className="small muted">
            {t(g.reason)} {t(g.scheme)}
          </p>
        </div>
      ))}

      <h3>{t(BEHAVIOR.rules)}</h3>
      {b.rules.map((r) => (
        <div className="rule" key={r.id}>
          <div className="rule-head">
            <span>{t(r.label)}</span>
            <span>
              {r.repeats ? `✓ ${t(BEHAVIOR.repeats)}` : t(BEHAVIOR.doesNotRepeat)} · {formatPoints(r.points)} {t("points on its own")}
            </span>
          </div>
          <p className="small">
            {t(BEHAVIOR.threshold)}: {t(r.threshold)} · {t("Seen in {a} of {b} checked launches", { a: r.launchesWithPattern, b: r.launchesChecked })} · {t(BEHAVIOR.baseRate)}:{" "}
            {t("about {pct}%", { pct: r.baseRate.launchesWithPatternPct })}
            {r.launchesCloseToThreshold > 0 && ` · ${r.launchesCloseToThreshold} ${t(BEHAVIOR.close)}`}
          </p>
          <p className="small">{t(r.explanation)}</p>
          <p className="small muted">
            {t("Base rate")}: {t(r.baseRate.detail)} {t("Source")}: {t(r.baseRate.source)}.
          </p>
        </div>
      ))}

      <h3>{t(BEHAVIOR.facts)}</h3>
      {b.facts.map((f) => (
        <div className="rule" key={f.id}>
          <div className="rule-head">
            <span>{t(f.label)}</span>
            <span>{t("0 points")}</span>
          </div>
          <p className="small">{t(f.note)}</p>
          <p className="small muted">{t("Base rate")}: {t(f.baseRate)}</p>
          {f.values.length > 0 && (
            <p className="small">{t("Values")}: {f.values.map((v) => formatPct(v.value)).join(", ")}</p>
          )}
        </div>
      ))}

      <h3>{t(BEHAVIOR.evidence)}</h3>
      {evidence.length === 0 ? (
        <p className="small">{t(BEHAVIOR.noEvidence)}</p>
      ) : (
        <ul className="list small">
          {evidence.map((l) => (
            <li key={l.txHash}>
              {t("Launch {date}", { date: t(formatDateTime(l.launchedAt)) })} (<CopyValue value={l.token} label={t("token address")} />):{" "}
              {l.linkEvidence.map((x) => `${t(x.type)}: ${t(formatCountOf(x.buyers, "buyer"))}`).join(", ")}
            </li>
          ))}
        </ul>
      )}

      <h3>{t(BEHAVIOR.perLaunch)}</h3>
      <p className="scroll-hint small">{t(LAUNCHES.scrollHint)}</p>
      <div className="table-wrap">
        <table>
          <thead>
            <tr>
              <th scope="col">{t("Launched")}</th>
              <th scope="col">{t("Status")}</th>
              <th scope="col">{t("Patterns")}</th>
            </tr>
          </thead>
          <tbody>
            {b.launches.map((l) => (
              <tr key={l.txHash}>
                <td>{t(formatDateTime(l.launchedAt))}</td>
                <td>
                  {t(l.status)}
                  {l.note && <span className="muted"> · {t(l.note)}</span>}
                </td>
                <td>
                  {l.patterns.length === 0
                    ? t("none")
                    : l.patterns
                        .map((p) => `${t(ruleLabel.get(p.rule) ?? p.rule)} (${formatPct(p.value)}${p.closeToThreshold ? `, ${t(BEHAVIOR.close)}` : ""})`)
                        .join("; ")}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </>
  );
}

/* ---------------- Limitations ---------------- */

function LimitsSection({
  score,
  wallet,
  funding,
  launches,
  behavior,
}: {
  score: Load<ScoreResponse>;
  wallet: Load<WalletResponse>;
  funding: Load<FundingResponse>;
  launches: Load<LaunchesResponse>;
  behavior: Load<BehaviorResponse>;
}) {
  const s = dataOf(score);
  const b = dataOf(behavior);
  // Its lists fill in as each route answers; once all are in, it comes in as a whole if it is still off screen
  // (on screen, parts of it were already shown, so it is left alone).
  const allIn = [score, wallet, funding, launches, behavior].every((l) => l.state !== "loading");
  const ref = useArrival<HTMLElement>(allIn, { whenInView: false });
  const t = useT();
  const blocks: { title: string; load: Load<unknown>; items: string[] | null }[] = [
    { title: t("Summary and score breakdown"), load: score, items: s?.limitations ?? null },
    { title: t(SECTION.facts), load: wallet, items: dataOf(wallet)?.limitations ?? null },
    { title: t(SECTION.funding), load: funding, items: dataOf(funding)?.limitations ?? null },
    { title: t(SECTION.launches), load: launches, items: dataOf(launches)?.limitations ?? null },
    { title: t(SECTION.behavior), load: behavior, items: b?.limitations ?? null },
  ];
  return (
    <section ref={ref} className="section limits" id="limits" aria-labelledby="limits-title">
      <div className="section-head">
        <SectionTitle id="limits" title={t(SECTION.limits)} />
      </div>
      <p className="small">{t(LIMITS.intro)}</p>

      <h3>{t(LIMITS.missing)}</h3>
      <p className="small" style={{ fontWeight: 600 }}>
        {t(SUMMARY.walletScore)}
      </p>
      {s ? (
        <ul>
          {s.missingSignals.map((m) => (
            <li key={m}>{t(m)}</li>
          ))}
        </ul>
      ) : (
        <p className="small muted">{score.state === "error" ? `${t(STATE.errorPrefix)} ${t(score.message)}` : t(LIMITS.pending)}</p>
      )}
      <p className="small" style={{ fontWeight: 600, marginTop: 8 }}>
        {t(SUMMARY.launchBehavior)}
      </p>
      {b ? (
        <ul>
          {b.missingSignals.map((m) => (
            <li key={m.signal}>
              <strong>{t(m.signal)}</strong>: {t(m.reason)}
            </li>
          ))}
        </ul>
      ) : (
        <p className="small muted">{behavior.state === "error" ? `${t(STATE.errorPrefix)} ${t(behavior.message)}` : t(LIMITS.pending)}</p>
      )}

      {blocks.map((blk) => (
        <div key={blk.title}>
          <h3>
            {t(LIMITS.limitations)}: {blk.title}
          </h3>
          {blk.items ? (
            blk.items.length === 0 ? (
              <p className="small muted">{t(STATE.empty)}</p>
            ) : (
              <ul>
                {blk.items.map((x) => (
                  <li key={x}>{t(x)}</li>
                ))}
              </ul>
            )
          ) : (
            <p className="small muted">{blk.load.state === "error" ? `${t(STATE.errorPrefix)} ${t((blk.load as { message: string }).message)}` : t(LIMITS.pending)}</p>
          )}
        </div>
      ))}
    </section>
  );
}
