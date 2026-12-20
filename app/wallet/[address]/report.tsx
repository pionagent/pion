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
import { SkeletonGhost, useArrival, useArrivalGhost, useScoreArrival } from "../../motion/arrival";
import CountUp from "../../motion/count-up";
import { Icon } from "../../explorer/icons";
import type { BehaviorResponse, EarlyBuyersResponse, FundingResponse, Launch, LaunchesResponse, OutcomeResponse, ScoreResponse, WalletResponse } from "./api-types";
import { CopyValue, dataOf, ErrorBox, Fact, NameTag, PartialBadge, Section, sectionIcon, SectionTitle, Skeleton, useApi, type Load } from "./ui";

const LAUNCH_PAGE = 20;

// The report page. Each section calls its own API route and has its own loading, error and partial states.
// Routes: /api/score, /api/wallet, /api/funding, /api/launches, /api/creator-behavior; /api/early-buyers only
// when a launch is opened.
export default function WalletReport({ address }: { address: string }) {
  const [score, reloadScore] = useApi<ScoreResponse>(`/api/score/${address}`);
  const [wallet, reloadWallet] = useApi<WalletResponse>(`/api/wallet/${address}`);
  const [funding, reloadFunding] = useApi<FundingResponse>(`/api/funding/${address}`);
  const [launches, reloadLaunches] = useApi<LaunchesResponse>(`/api/launches/${address}`);
  const [behavior, reloadBehavior] = useApi<BehaviorResponse>(`/api/creator-behavior/${address}`);
  const checking = [score, wallet, funding, launches, behavior].some((l) => l.state === "loading");
  // "Checking wallet…" fades out once everything is in, instead of vanishing.
  const statusGhost = useArrivalGhost(!checking);

  return (
    <>
      <div className="report-head">
        <span className="report-icon" aria-hidden="true">
          <Icon name="wallet" size={28} />
        </span>
        <h2>Wallet report</h2>
        <CopyValue value={address} full />
        <Link href="/" className="small">
          Check another wallet
        </Link>
        <span className="report-status" role="status">
          {checking ? LAYOUT.checking : ""}
        </span>
        {statusGhost && (
          <span className="report-status status-ghost" aria-hidden="true">
            {LAYOUT.checking}
          </span>
        )}
      </div>
      <ReportTabs />
      <p className="neutral-note">{NEUTRAL_NOTE}</p>

      <SummarySection score={score} reloadScore={reloadScore} behavior={behavior} reloadBehavior={reloadBehavior} />

      <Section id="facts" title={SECTION.facts} load={wallet} reload={reloadWallet} meta={() => `Loaded in ${seconds(wallet)}.`}>
        {(w) => <FactsBody w={w} score={score} />}
      </Section>

      <Section id="breakdown" title={SECTION.breakdown} load={score} reload={reloadScore}>
        {(s) => <BreakdownBody s={s} />}
      </Section>

      <Section id="funding" title={SECTION.funding} load={funding} reload={reloadFunding} meta={(f) => `${formatCountOf(f.rpcCalls, "RPC call")} · loaded in ${seconds(funding)}.`}>
        {(f) => <FundingBody f={f} />}
      </Section>

      <Section
        id="launches"
        title={SECTION.launches}
        load={launches}
        reload={reloadLaunches}
        partial={(l) => !l.coverage.completeForCheckedLaunchpads}
        meta={(l) => `${formatCountOf(l.rpcCalls, "RPC call")} · loaded in ${seconds(launches)}.`}
      >
        {(l) => <LaunchesBody l={l} />}
      </Section>

      <Section
        id="behavior"
        title={SECTION.behavior}
        load={behavior}
        reload={reloadBehavior}
        partial={(b) => b.status === "partial"}
        meta={(b) => `Rules version ${b.configVersion} · ${formatCountOf(b.rpcCalls, "RPC call")} · loaded in ${seconds(behavior)}.`}
      >
        {(b) => <BehaviorBody b={b} />}
      </Section>

      <LimitsSection score={score} wallet={wallet} funding={funding} launches={launches} behavior={behavior} />
    </>
  );
}

export function ReportSkeleton() {
  return (
    <>
      <div className="report-head">
        <h2>Wallet report</h2>
        <span className="report-status" role="status">
          {LAYOUT.checking}
        </span>
      </div>
      <section className="section">
        <Skeleton lines={4} label={STATE.loading} />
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
  const hidden = tabs.filter(([id]) => id !== active).map(([id]) => `#${CSS_ESCAPE(id)}`);
  return (
    <>
      {hidden.length > 0 && <style>{`${hidden.join(",")}{display:none}`}</style>}
      <nav className="tabs report-tabs" aria-label={LAYOUT.tabsLabel}>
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
            {title}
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
  return (
    <section className="section section-bare" id="summary" aria-labelledby="summary-title">
      <div className="section-head">
        <SectionTitle id="summary" title={SECTION.summary} />
      </div>
      <div className="summary-grid">
        <div className="summary-card score-card" aria-busy={score.state === "loading"}>
          <span className="label">
            {SUMMARY.walletScore}
            {scoreGhost && <SkeletonGhost />}
          </span>
          {score.state === "error" ? (
            <ErrorBox message={score.message} status={score.status} onRetry={reloadScore} />
          ) : !s ? (
            <Skeleton label={`${SUMMARY.walletScore}: ${STATE.loading}`} />
          ) : (
            <ScoreCardBody s={s} />
          )}
        </div>
        <div className="summary-card" ref={behaviorRef} aria-busy={behavior.state === "loading"}>
          <span className="label">
            {SUMMARY.launchBehavior}
            {behaviorGhost && <SkeletonGhost />}
          </span>
          {behavior.state === "error" ? (
            <ErrorBox message={behavior.message} status={behavior.status} onRetry={reloadBehavior} />
          ) : !b ? (
            <Skeleton label={`${SUMMARY.launchBehavior}: ${STATE.loading}`} />
          ) : (
            <>
              <p className="band">{b.assessment.label}</p>
              <p className="small">
                {formatPoints(b.assessment.points)} {SUMMARY.points} · {SUMMARY.confidence}: <strong>{b.assessment.confidence}</strong>
                {b.status === "partial" && (
                  <>
                    {" "}
                    · <span className="badge badge-partial">⚠ {STATE.partial}</span>
                  </>
                )}
              </p>
              <p className="small">{b.assessment.bandReason}</p>
              <p className="small muted">{b.assessment.confidenceReason}</p>
              {b.coverage.launchTransactionsFound === 0 && <p className="small">{SUMMARY.noLaunches}</p>}
            </>
          )}
        </div>
      </div>
      <p className="info-bar">
        <span className="info-icon" aria-hidden="true">
          i
        </span>
        {LAYOUT.infoBar}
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
  return (
    <div className="score-layout" ref={layoutRef}>
      <div className="score-main">
        <ScoreRing score={s.totalScore} />
        <div className="score-pills">
          <span className={s.band === "caution" ? "pill pill-warn" : "pill"}>
            {SUMMARY.band}: {s.band}
          </span>
          <span className="pill">
            {SUMMARY.confidence}: {s.confidence}
          </span>
          {s.flags.map((f) => (
            <span className="pill pill-warn" key={f.id}>
              {SUMMARY.flag}: {f.label}
            </span>
          ))}
        </div>
        <p className="small score-reason">{s.bandReason ?? s.summary}</p>
      </div>
      {scored.length > 0 && (
        <div className="score-bars">
          {scored.map((f) => (
            <div className="score-bar" key={f.id}>
              <div className="score-bar-head">
                <span>{f.label}</span>
                <span className="mono">
                  <CountUp value={f.points} final={formatPoints(f.points)} kind={countKindOf(formatPoints(f.points))} /> / {formatPoints(f.maxPoints)}
                </span>
              </div>
              <div className="bar" role="img" aria-label={`${f.label}: ${formatPoints(f.points)} of ${formatPoints(f.maxPoints)} points`}>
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
        <span className="ring-of">{SUMMARY.outOf}</span>
      </p>
    </div>
  );
}

/* ---------------- Wallet facts ---------------- */

function FactsBody({ w, score }: { w: WalletResponse; score: Load<ScoreResponse> }) {
  const s = dataOf(score);
  const activeRange = w.activeDaysMin !== null && w.activeDaysMax !== null && w.activeDaysMin !== w.activeDaysMax;
  return (
    <dl className="facts">
      <Fact label={FACTS.age}>
        {formatAgeDays(w.ageDays)}
        {w.ageDays !== null && <span className="muted"> {FACTS.sinceFirstSent}</span>}
      </Fact>
      <Fact label={FACTS.firstSent}>{formatDateTime(w.firstSentAt)}</Fact>
      <Fact label={FACTS.transactions}>
        {formatCount(w.transactionCount)} <span className="muted">{FACTS.allTime}</span>
      </Fact>
      <Fact label={FACTS.activeDays}>
        {activeRange ? `${w.activeDaysMin}-${w.activeDaysMax}` : formatCount(w.activeDays)}
        {w.daysSinceFirstSent !== null && (
          <span className="muted">
            {" "}
            of the {formatCountOf(w.daysSinceFirstSent, "UTC calendar day", "UTC calendar days")} since the first sent transaction
          </span>
        )}
        {w.daysSinceFirstSent !== null && w.ageDays !== null && (
          <p className="small muted" style={{ marginTop: 4 }}>
            {FACTS.calendarNote}
          </p>
        )}
      </Fact>
      <Fact label={FACTS.balance}>{formatAmount(w.nativeBalance, "ETH")}</Fact>
      <Fact label={FACTS.addressType}>{w.isContract ? FACTS.contract : FACTS.wallet}</Fact>
      <Fact label={FACTS.contractsCreated}>
        {formatCount(w.contractsCreatedCount)}
        {formatWindowDays(w.dataWindowStart, w.dataWindowEnd) && (
          <>
            {" "}
            {FACTS.inTheLast} {formatWindowDays(w.dataWindowStart, w.dataWindowEnd)}
          </>
        )}
        {w.dataWindowStart && <span className="muted"> (since {formatDateTime(w.dataWindowStart)})</span>}
        {!w.contractsCreatedComplete && <span className="badge badge-partial" style={{ marginLeft: 8 }}>⚠ {STATE.partial}</span>}
      </Fact>
      <Fact label={FACTS.flags}>
        {score.state === "error" ? (
          <span className="muted">{FACTS.flagsFromScore} {STATE.errorPrefix} {score.message}</span>
        ) : !s ? (
          <span className="muted">{STATE.loading}</span>
        ) : s.flags.length === 0 ? (
          FACTS.noFlags
        ) : (
          <ul className="list">
            {s.flags.map((f) => (
              <li key={f.id}>
                <strong>{f.label}</strong>: {f.reason}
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
  return (
    <>
      <p className="small">{s.summary}</p>
      <div style={{ marginTop: 8 }}>
        {s.factors.map((f) => (
          <div className="factor" key={f.id}>
            <div className="factor-head">
              <span>{f.label}</span>
              <span>{f.maxPoints > 0 ? `${formatPoints(f.points)} / ${formatPoints(f.maxPoints)}` : BREAKDOWN.informational}</span>
            </div>
            {f.maxPoints > 0 && (
              <div className="bar" role="img" aria-label={`${formatPoints(f.points)} of ${formatPoints(f.maxPoints)} points`}>
                <span style={{ width: `${Math.max(0, Math.min(100, (f.points / f.maxPoints) * 100))}%` }} />
              </div>
            )}
            <p className="small">{f.reason}</p>
            <p className="small muted">Confidence: {f.confidence}</p>
          </div>
        ))}
      </div>
    </>
  );
}

/* ---------------- Funding ---------------- */

function FundingBody({ f }: { f: FundingResponse }) {
  if (f.status !== "found" || !f.funding) return <p>{FUNDING.noIncoming}</p>;
  const x = f.funding;
  return (
    <>
      <dl className="facts">
        <Fact label={FUNDING.firstFunder}>
          <CopyValue value={x.funder} /> <NameTag names={f.names} address={x.funder} />
        </Fact>
        <Fact label={FUNDING.amount}>{formatAmount(x.amountNative, "ETH")}</Fact>
        <Fact label={FUNDING.time}>{formatDateTime(x.time)}</Fact>
        <Fact label={FUNDING.funderType}>
          {x.funderType === "contract" ? FUNDING.funderContract : FUNDING.funderEoa}
          {x.funderEip7702Delegated && ` (${FUNDING.delegated})`}
        </Fact>
        <Fact label={FUNDING.fanOut}>
          {formatCountOf(x.funderFanOut.distinctRecipients, "address", "addresses")}
          {x.funderFanOut.isLowerBound ? " or more" : ""}
          <span className="muted">
            {" "}
            {x.funderFanOut.isLowerBound
              ? `(${FUNDING.fanOutWindow} ${formatCountOf(x.funderFanOut.transfersScanned, "outgoing ETH transfer")})`
              : `(${FUNDING.fanOutAll}: ${formatCountOf(x.funderFanOut.transfersScanned, "outgoing ETH transfer")})`}
          </span>
          <p className="small" style={{ marginTop: 4 }}>
            {x.funderFanOut.high ? `⚠ ${FUNDING.highVolume}` : FUNDING.notHighVolume}
          </p>
        </Fact>
        {x.parentChain && (
          <Fact label={FUNDING.parentChain}>
            {x.parentChain.description}
            {x.parentChain.sameAddressAsRecipient ? " (from this wallet's own address on the parent chain)" : ""}
          </Fact>
        )}
        {f.firstLargerFunding && (
          <Fact label={FUNDING.firstLarger}>
            {formatAmount(f.firstLargerFunding.amountNative, "ETH")} from <CopyValue value={f.firstLargerFunding.funder} /> <NameTag names={f.names} address={f.firstLargerFunding.funder} /> on {formatDateTime(f.firstLargerFunding.time)}
          </Fact>
        )}
        {f.funderFirstFunding && (
          <Fact label={FUNDING.oneHopBack}>
            <CopyValue value={f.funderFirstFunding.from} /> <NameTag names={f.names} address={f.funderFirstFunding.from} /> ({formatAmount(f.funderFirstFunding.amountNative, "ETH")}, {formatDateTime(f.funderFirstFunding.time)})
          </Fact>
        )}
      </dl>
      {f.names && Object.keys(f.names).length > 0 && (
        <p className="muted small" style={{ marginTop: 10 }}>
          {NAME_TAG.note}
        </p>
      )}
    </>
  );
}

/* ---------------- Launches ---------------- */

function LaunchesBody({ l }: { l: LaunchesResponse }) {
  const [shown, setShown] = useState(LAUNCH_PAGE);
  const c = l.coverage;
  return (
    <>
      <p>
        <strong>{LAUNCHES.coverage}:</strong> {formatCountOf(c.launchTransactionsFound, LAUNCHES.foundOne, LAUNCHES.found)} · {formatCount(c.launchesDetailed)} {LAUNCHES.detailed}
        {c.launchesPending > 0 && ` · ${formatCount(c.launchesPending)} ${LAUNCHES.pending}`} ·{" "}
        {c.completeForCheckedLaunchpads ? "complete for the checked launchpads" : "partial"}
      </p>
      <p className="small muted">
        {LAUNCHES.checkedPads}: {l.launchpadsChecked.join(", ")} · {LAUNCHES.notCheckedPads}: {l.launchpadsNotChecked.join(", ")}
      </p>
      {l.launches.length === 0 ? (
        <p style={{ marginTop: 12 }}>{LAUNCHES.none}</p>
      ) : (
        <>
          <p className="small muted" style={{ marginTop: 8 }}>
            {LAUNCHES.curveNote}
          </p>
          {l.launches.slice(0, shown).map((x) => (
            <LaunchItem key={x.txHash} x={x} />
          ))}
          {shown < l.launches.length && (
            <p style={{ marginTop: 12 }}>
              <button type="button" className="btn btn-quiet" onClick={() => setShown((n) => n + LAUNCH_PAGE)}>
                {LAUNCHES.showMore} ({formatCount(l.launches.length - shown)} left)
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
  const title = x.name || x.symbol ? `${x.name ?? "Unnamed token"}${x.symbol ? ` (${x.symbol})` : ""}` : "Token without a name";
  return (
    <details className="launch" onToggle={(e) => setOpen((e.currentTarget as HTMLDetailsElement).open)}>
      <summary>
        <span className="launch-title">{title}</span>
        <span className="launch-meta">
          <span>
            {LAUNCHES.launchedAt}: <strong>{formatDateTime(x.launchedAt)}</strong>
          </span>
          <span>
            {LAUNCHES.creatorFirstBuy}:{" "}
            <strong>{x.creatorFirstBuy ? formatShareOfSupply(x.creatorFirstBuy.shareOfSupplyPct, x.creatorFirstBuy.tokens) : LAUNCHES.noFirstBuy}</strong>
          </span>
          {x.curveState && (
            <span>
              {LAUNCHES.curve}:{" "}
              <strong>
                {x.curveState.graduated
                  ? LAUNCHES.graduated
                  : `${formatAmount(x.curveState.raised, x.curveState.quoteSymbol)} of ${formatAmount(x.curveState.threshold, x.curveState.quoteSymbol)}${
                      x.curveState.progressPct !== null ? ` (${formatPct(x.curveState.progressPct)})` : ""
                    }`}
              </strong>
            </span>
          )}
          <span>
            {LAUNCHES.path}: <strong>{DISCOVERY_PATH[x.discovery.path] ?? x.discovery.description}</strong>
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
  return (
    <div className="launch-body">
      <dl className="facts">
        <Fact label="Token">
          <CopyValue value={x.token} label="token address" />{" "}
          <Link href={`/token/${x.token}`} className="small">
            Token report
          </Link>
        </Fact>
        <Fact label="Launch transaction">
          <CopyValue value={x.txHash} label="transaction hash" />
        </Fact>
        {x.creatorFirstBuy && (
          <Fact label={LAUNCHES.creatorFirstBuy}>
            {formatAmount(x.creatorFirstBuy.tokens)} tokens ({formatShareOfSupply(x.creatorFirstBuy.shareOfSupplyPct, x.creatorFirstBuy.tokens)} of supply) for{" "}
            {formatAmount(x.creatorFirstBuy.quoteSpent, x.creatorFirstBuy.quoteSymbol)}
          </Fact>
        )}
        {x.discovery.otherAddressFirstBuy && (
          <Fact label="Other address in the launch">
            <CopyValue value={x.discovery.otherAddressFirstBuy.address} /> received {formatPct(x.discovery.otherAddressFirstBuy.shareOfSupplyPct)} of supply
          </Fact>
        )}
        {x.creatorAfterLaunch && (
          <Fact label={LAUNCHES.creatorSold}>
            {formatPct(x.creatorAfterLaunch.soldShareOfFirstBuyPct)} {LAUNCHES.ofFirstBuy} in {formatCount(x.creatorAfterLaunch.sellCount)} sell
            {x.creatorAfterLaunch.sellCount === 1 ? "" : "s"}; now holds {formatPct(x.creatorAfterLaunch.currentShareOfSupplyPct)} of supply
          </Fact>
        )}
        <Fact label={LAUNCHES.holders}>
          {h.status === "computed" ? (
            <>
              {formatCountOf(h.holderCount, "holder")} · {LAUNCHES.top10} {formatPct(h.top10SharePct)} · {LAUNCHES.pool} {formatPct(h.poolSharePct)}
            </>
          ) : (
            <span className="muted">{h.reason}</span>
          )}
        </Fact>
      </dl>

      <h3>
        {LAUNCHES.earlyBuyers} {e && <PartialBadge partial={e.status === "partial"} />}
      </h3>
      {eb.state === "error" ? (
        <ErrorBox message={eb.message} status={eb.status} onRetry={reloadEb} />
      ) : !e ? (
        <Skeleton label={LAUNCHES.earlyBuyersLoading} />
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
  return (
    <>
      <h3>
        {OUTCOME.title} {o && <PartialBadge partial={o.status === "partial"} />}
      </h3>
      {!ready ? (
        <p className="small muted">{OUTCOME.waiting}</p>
      ) : load.state === "error" ? (
        <ErrorBox message={load.message} status={load.status} onRetry={reload} />
      ) : !o ? (
        <Skeleton label={OUTCOME.loading} />
      ) : (
        <OutcomeBody o={o} reload={reload} refreshing={load.state === "loading"} />
      )}
    </>
  );
}

function OutcomeBody({ o, reload, refreshing }: { o: OutcomeResponse; reload: () => void; refreshing: boolean }) {
  const p = o.price;
  const eb = o.earlyBuyers;
  return (
    <>
      <p className="small muted">{OUTCOME.samplesNote}</p>
      <dl className="facts">
        <Fact label={OUTCOME.peak}>
          {formatMultiple(p.peakMultiple)}
          {p.minutesFromLaunchToPeak !== null && (
            <span className="muted"> {p.minutesFromLaunchToPeak < 1 ? "within the first minute" : `${formatCountOf(Math.round(p.minutesFromLaunchToPeak), "minute")} after launch`}</span>
          )}
        </Fact>
        <Fact label={OUTCOME.now}>
          {formatMultiple(p.nowMultiple)}
          {p.changeFromPeakPct !== null && p.changeFromPeakPct < 0 && <span className="muted"> ({formatPct(-p.changeFromPeakPct)} below the highest price)</span>}
          <p className="small muted" style={{ marginTop: 4 }}>
            {o.graduated ? OUTCOME.graduatedNote : OUTCOME.floorNote}
          </p>
        </Fact>
        <Fact label={OUTCOME.samples}>
          {p.horizons.map((h) => `${h.label}: ${h.status === "sampled" ? formatMultiple(h.multiple) : "not reached yet"}`).join(" · ")}
        </Fact>
        <Fact label={OUTCOME.bought}>
          {formatPct(o.supply.boughtAtPeakPctOfSupply)} of supply at the highest point, {formatPct(o.supply.boughtNowPctOfSupply)} now
          {o.supply.stillHeldPctOfPeak !== null && <span className="muted"> ({formatPct(o.supply.stillHeldPctOfPeak)} of the highest amount still held)</span>}
        </Fact>
        <Fact label={OUTCOME.creatorSold}>
          {formatPct(o.creator.soldPctOfSupply)} of supply
          {(o.creator.movedPctOfSupply ?? 0) > 0 && <span className="muted"> · moved to other addresses: {formatPct(o.creator.movedPctOfSupply)}</span>}
        </Fact>
        <Fact label={OUTCOME.earlyBuyersSold}>
          {eb.status === "computed" ? (
            <>
              {formatPct(eb.soldPctOfSupply)} of supply by {formatCountOf(eb.buyers, "early buyer")} other than the creator
              {(eb.movedPctOfSupply ?? 0) > 0 && <span className="muted"> · moved to other addresses: {formatPct(eb.movedPctOfSupply)}</span>}
            </>
          ) : (
            <span className="muted">{eb.reason}</span>
          )}
        </Fact>
        <Fact label={OUTCOME.check}>
          <span className={p.check.status === "differs" ? "" : "muted"}>
            {p.check.status === "differs" ? "⚠ " : ""}
            {p.check.note}
          </span>
        </Fact>
      </dl>
      {o.status === "partial" && (
        <button type="button" className="btn btn-quiet btn-tiny" onClick={reload} disabled={refreshing}>
          {STATE.checkAgain}
        </button>
      )}
      <h4 className="small" style={{ marginTop: 8 }}>
        {OUTCOME.limitations}
      </h4>
      <ul className="list small">
        {o.limitations.map((l) => (
          <li key={l}>{l}</li>
        ))}
      </ul>
      <p className="small muted">
        {o.cached ? "Continued from the cache" : "Computed now"} · {formatCountOf(o.rpcCalls, "RPC call")}
      </p>
    </>
  );
}

function linkText(l: EarlyBuyersResponse["buyers"][number]["links"]): string {
  const out: string[] = [];
  if (l.fundedByCreator) out.push("funded by creator");
  if (l.sharesFunderWithCreator) out.push("shares creator's funder");
  if (l.signedByCreator) out.push("buy signed by creator");
  if (l.fundedByOtherEarlyBuyer) out.push("funded by another early buyer");
  if (l.fundedOtherEarlyBuyers > 0) out.push(`funded ${l.fundedOtherEarlyBuyers} other early buyer${l.fundedOtherEarlyBuyers === 1 ? "" : "s"}`);
  if (l.sharesFunderWithOtherBuyers) out.push("shares a funder with other buyers");
  return out.join(", ");
}

function EarlyBuyers({ e, reload, refreshing }: { e: EarlyBuyersResponse; reload: () => void; refreshing: boolean }) {
  return (
    <>
      <p className="small">
        {formatCountOf(e.counts.earlyBuyers, "early buyer")} ({formatCount(e.counts.otherBuyers)} besides the creator) bought {formatPct(e.sharesOfSupplyPct.allEarlyBuyers)} of supply ·
        linked to the creator: {formatCount(e.counts.linkedToCreator)} ({formatPct(e.sharesOfSupplyPct.linkedToCreator)}) · launch or next block:{" "}
        {formatCount(e.counts.boughtInLaunchBlock + e.counts.boughtInNextBlock)} ({formatPct(e.sharesOfSupplyPct.launchOrNextBlockBuyers)})
      </p>
      {e.status === "partial" && (
        <p>
          <button type="button" className="btn btn-quiet" onClick={reload} disabled={refreshing}>
            {refreshing ? STATE.loading : STATE.checkAgain}
          </button>
        </p>
      )}
      <p className="scroll-hint small">{LAUNCHES.scrollHint}</p>
      <div className="table-wrap">
        <table>
          <caption className="visually-hidden">{LAUNCHES.earlyBuyers}</caption>
          <thead>
            <tr>
              <th scope="col">#</th>
              <th scope="col">{LAUNCHES.buyer}</th>
              <th scope="col">{LAUNCHES.share}</th>
              <th scope="col">{LAUNCHES.timing}</th>
              <th scope="col">{LAUNCHES.links}</th>
            </tr>
          </thead>
          <tbody>
            {e.buyers.map((b) => (
              <tr key={b.rank}>
                <td>{b.rank}</td>
                <td>
                  <CopyValue value={b.wallet} />
                  {b.isCreator && <span className="badge badge-muted" style={{ marginLeft: 6 }}>{LAUNCHES.creatorMark}</span>}
                </td>
                <td>{formatPct(b.firstBuy.shareOfSupplyPct)}</td>
                <td>
                  {b.firstBuy.blocksAfterLaunch === 0 ? "launch block" : `${formatCount(b.firstBuy.blocksAfterLaunch)} blocks after`}
                  {b.firstBuy.secondsAfterLaunch !== null && <span className="muted"> ({formatCount(b.firstBuy.secondsAfterLaunch)} s)</span>}
                </td>
                <td>{b.isCreator ? "" : linkText(b.links) || LAUNCHES.noLinks}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      {e.observations.length > 0 && (
        <ul className="list small">
          {e.observations.map((o) => (
            <li key={o}>{o}</li>
          ))}
        </ul>
      )}
      <h3>{LIMITS.limitations}</h3>
      <ul className="list small">
        {e.limitations.map((x) => (
          <li key={x}>{x}</li>
        ))}
      </ul>
      <p className="muted small">
        {e.cached ? "From the cache" : "Computed now"} · {formatCountOf(e.rpcCalls, "RPC call")}
      </p>
    </>
  );
}

/* ---------------- Launch behavior ---------------- */

function BehaviorBody({ b }: { b: BehaviorResponse }) {
  const ruleLabel = new Map(b.rules.map((r) => [r.id, r.label]));
  const evidence = b.launches.filter((l) => l.linkEvidence.length > 0);
  const c = b.coverage;
  return (
    <>
      <p className="band">{b.assessment.label}</p>
      <p className="small">
        {formatPoints(b.assessment.points)} {b.assessment.points === 1 ? "point" : "points"} · confidence {b.assessment.confidence}
      </p>
      <p className="small" style={{ marginTop: 6 }}>
        <strong>{BEHAVIOR.coverage}:</strong> {formatCountOf(c.launchesSelected, "most recent launch", "most recent launches")} checked, {formatCount(c.launchesMeasured)} measured, out of{" "}
        {formatCount(c.launchTransactionsFound)} found in total
        {c.launchesNotComputedYet > 0 && ` · ${formatCount(c.launchesNotComputedYet)} not computed yet`}
        {c.launchesTooRecent > 0 && ` · ${formatCount(c.launchesTooRecent)} younger than one hour`}
        {!c.discoveryComplete && " · discovery incomplete"}
      </p>
      <p className="small" style={{ marginTop: 6 }}>
        <strong>{BEHAVIOR.routine}:</strong> {b.routine.description}
        {b.routine.note && ` ${b.routine.note}`}
      </p>

      <h3>{BEHAVIOR.groups}</h3>
      {b.groups.map((g) => (
        <div className="rule" key={g.id}>
          <div className="rule-head">
            <span>{g.label}</span>
            <span>
              {formatPoints(g.points)} {BEHAVIOR.groupPoints.toLowerCase()} ({BEHAVIOR.cap} {formatPoints(g.cap)})
            </span>
          </div>
          <p className="small">Rules: {g.rules.map((r) => ruleLabel.get(r) ?? r).join("; ")}</p>
          <p className="small">{g.explanation}</p>
          <p className="small muted">
            {g.reason} {g.scheme}
          </p>
        </div>
      ))}

      <h3>{BEHAVIOR.rules}</h3>
      {b.rules.map((r) => (
        <div className="rule" key={r.id}>
          <div className="rule-head">
            <span>{r.label}</span>
            <span>
              {r.repeats ? `✓ ${BEHAVIOR.repeats}` : BEHAVIOR.doesNotRepeat} · {formatPoints(r.points)} {BEHAVIOR.pointsAlone.toLowerCase()}
            </span>
          </div>
          <p className="small">
            {BEHAVIOR.threshold}: {r.threshold} · {BEHAVIOR.seenIn} {r.launchesWithPattern} of {r.launchesChecked} checked launches · {BEHAVIOR.baseRate}: about{" "}
            {r.baseRate.launchesWithPatternPct}%
            {r.launchesCloseToThreshold > 0 && ` · ${r.launchesCloseToThreshold} ${BEHAVIOR.close}`}
          </p>
          <p className="small">{r.explanation}</p>
          <p className="small muted">
            Base rate: {r.baseRate.detail} Source: {r.baseRate.source}.
          </p>
        </div>
      ))}

      <h3>{BEHAVIOR.facts}</h3>
      {b.facts.map((f) => (
        <div className="rule" key={f.id}>
          <div className="rule-head">
            <span>{f.label}</span>
            <span>0 points</span>
          </div>
          <p className="small">{f.note}</p>
          <p className="small muted">Base rate: {f.baseRate}</p>
          {f.values.length > 0 && (
            <p className="small">Values: {f.values.map((v) => formatPct(v.value)).join(", ")}</p>
          )}
        </div>
      ))}

      <h3>{BEHAVIOR.evidence}</h3>
      {evidence.length === 0 ? (
        <p className="small">{BEHAVIOR.noEvidence}</p>
      ) : (
        <ul className="list small">
          {evidence.map((l) => (
            <li key={l.txHash}>
              Launch {formatDateTime(l.launchedAt)} (<CopyValue value={l.token} label="token address" />):{" "}
              {l.linkEvidence.map((x) => `${x.type}: ${x.buyers} buyer${x.buyers === 1 ? "" : "s"}`).join(", ")}
            </li>
          ))}
        </ul>
      )}

      <h3>{BEHAVIOR.perLaunch}</h3>
      <p className="scroll-hint small">{LAUNCHES.scrollHint}</p>
      <div className="table-wrap">
        <table>
          <thead>
            <tr>
              <th scope="col">Launched</th>
              <th scope="col">Status</th>
              <th scope="col">Patterns</th>
            </tr>
          </thead>
          <tbody>
            {b.launches.map((l) => (
              <tr key={l.txHash}>
                <td>{formatDateTime(l.launchedAt)}</td>
                <td>
                  {l.status}
                  {l.note && <span className="muted"> · {l.note}</span>}
                </td>
                <td>
                  {l.patterns.length === 0
                    ? "none"
                    : l.patterns
                        .map((p) => `${ruleLabel.get(p.rule) ?? p.rule} (${formatPct(p.value)}${p.closeToThreshold ? `, ${BEHAVIOR.close}` : ""})`)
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
  const blocks: { title: string; load: Load<unknown>; items: string[] | null }[] = [
    { title: SECTION.summary + " and " + SECTION.breakdown.toLowerCase(), load: score, items: s?.limitations ?? null },
    { title: SECTION.facts, load: wallet, items: dataOf(wallet)?.limitations ?? null },
    { title: SECTION.funding, load: funding, items: dataOf(funding)?.limitations ?? null },
    { title: SECTION.launches, load: launches, items: dataOf(launches)?.limitations ?? null },
    { title: SECTION.behavior, load: behavior, items: b?.limitations ?? null },
  ];
  return (
    <section ref={ref} className="section limits" id="limits" aria-labelledby="limits-title">
      <div className="section-head">
        <SectionTitle id="limits" title={SECTION.limits} />
      </div>
      <p className="small">{LIMITS.intro}</p>

      <h3>{LIMITS.missing}</h3>
      <p className="small" style={{ fontWeight: 600 }}>
        {SUMMARY.walletScore}
      </p>
      {s ? (
        <ul>
          {s.missingSignals.map((m) => (
            <li key={m}>{m}</li>
          ))}
        </ul>
      ) : (
        <p className="small muted">{score.state === "error" ? `${STATE.errorPrefix} ${score.message}` : LIMITS.pending}</p>
      )}
      <p className="small" style={{ fontWeight: 600, marginTop: 8 }}>
        {SUMMARY.launchBehavior}
      </p>
      {b ? (
        <ul>
          {b.missingSignals.map((m) => (
            <li key={m.signal}>
              <strong>{m.signal}</strong>: {m.reason}
            </li>
          ))}
        </ul>
      ) : (
        <p className="small muted">{behavior.state === "error" ? `${STATE.errorPrefix} ${behavior.message}` : LIMITS.pending}</p>
      )}

      {blocks.map((blk) => (
        <div key={blk.title}>
          <h3>
            {LIMITS.limitations}: {blk.title}
          </h3>
          {blk.items ? (
            blk.items.length === 0 ? (
              <p className="small muted">{STATE.empty}</p>
            ) : (
              <ul>
                {blk.items.map((x) => (
                  <li key={x}>{x}</li>
                ))}
              </ul>
            )
          ) : (
            <p className="small muted">{blk.load.state === "error" ? `${STATE.errorPrefix} ${(blk.load as { message: string }).message}` : LIMITS.pending}</p>
          )}
        </div>
      ))}
    </section>
  );
}
