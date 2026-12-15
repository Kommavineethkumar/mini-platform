import { useCallback, useEffect, useMemo, useRef, useState } from "preact/hooks";
import { GoalChangeProposal } from "./GoalChangeProposal";
import { mini } from "@mini/sdk";
import { Button, Empty, EmptyPanel, ErrorNote, Icon, Pill, Skeleton } from "@mini/kit";
import { dayString, explain } from "./core";
import type { Ctx } from "./core";
import { viewClient } from "./api";
import { buildPortfolioTimeline, buildRows, portfolioApi, summarize } from "./portfolio-model";
import type { PortfolioData, PortfolioListing, PortfolioMarker, PortfolioRow, PortfolioTimeline } from "./portfolio-model";
import { shortDay } from "./plan";

const accessUnavailable = (error: unknown) => {
  const failure = error as { code?: string; status?: number } | null;
  return failure?.code === "not_found" || failure?.code === "forbidden" || failure?.code === "unauthenticated"
    || failure?.status === 404 || failure?.status === 403 || failure?.status === 401;
};

const when = (ms: number) => new Date(ms).toLocaleString(undefined, { dateStyle: "medium", timeStyle: "short" });

/** The portfolio view: a lead sees every shared commitment across the projects, what changed since the last review and
 *  what is at risk with who decides next; a listed viewer sees the shared commitments only. */
type DetailPhase = "checking" | "unavailable";

export function Portfolio({ ctx }: { ctx: Ctx }) {
  const api = useMemo(() => portfolioApi(viewClient(ctx.account ?? ""), ctx), [ctx.account, ctx.org]);
  const [listing, setListing] = useState<PortfolioListing[] | null>(null);
  const [listError, setListError] = useState<string | null>(null);
  const [listReading, setListReading] = useState(false);
  const listScope = useMemo(() => ({ active: false, reading: false }), [api]);
  const [id, setId] = useState<string>("");
  const [data, setData] = useState<PortfolioData | null>(null);
  const acceptedDetail = useRef<PortfolioData | null>(null);
  const [detailRefresh, setDetailRefresh] = useState<{ api: typeof api; snapshot: PortfolioData; phase: DetailPhase }>();
  const body = useRef<HTMLDivElement>(null);
  const [error, setError] = useState<string | null>(null);
  type DetailRetry = { api: typeof api; id: string; checking: boolean };
  const detailRetryRef = useRef<DetailRetry>();
  const [detailRetry, paintDetailRetry] = useState<DetailRetry>();
  const setDetailRetry = useCallback((next?: DetailRetry) => {
    detailRetryRef.current = next;
    paintDetailRetry(next);
  }, []);
  const reviewing = useMemo(() => new Set<string>(), [api]);
  const reviewRechecks = useMemo(() => new Map<string, { message: string }>(), [api]);
  const [, updateReviewStatus] = useState(0);
  const busy = reviewing.has(id);
  const reviewRecheck = reviewRechecks.get(id);
  const [needsRefresh, paintNeedsRefresh] = useState(false);
  const reviewNeedsRefresh = useRef(false);
  const setNeedsRefresh = (value: boolean) => { reviewNeedsRefresh.current = value; paintNeedsRefresh(value); };
  const readGeneration = useRef(0);
  const activeDetailRead = useRef<{ api: typeof api; id: string; request: number }>();
  const denied = useMemo(() => new Set<string>(), [api]);
  const current = useRef({ api, id });
  current.current = { api, id };
  const [goalFor, setGoalFor] = useState<string>();
  const selectPortfolio = (next: string) => {
    if (current.current.id === next) return;
    current.current = { api, id: next };
    acceptedDetail.current = null;
    setGoalFor(undefined);
    setId(next);
  };
  const openGoal = () => {
    if (current.current.api === api && current.current.id === id && !denied.has(id)) setGoalFor(id);
  };
  const [selected, setSelected] = useState<string | null>(null);

  const load = useCallback(async (portfolio: string, recheckReview = false) => {
    const request = ++readGeneration.current;
    const isCurrent = () => request === readGeneration.current && current.current.api === api && current.current.id === portfolio;
    const checkedReview = recheckReview ? reviewRechecks.get(portfolio) : undefined;
    const clearReviewRecheck = () => {
      if (reviewRechecks.delete(portfolio)) updateReviewStatus(n => n + 1);
    };
    if (isCurrent()) activeDetailRead.current = { api, id: portfolio, request };
    const snapshot = acceptedDetail.current;
    const lastDetail = snapshot?.portfolio.id === portfolio ? snapshot : undefined;
    const retry = detailRetryRef.current;
    if (isCurrent() && retry?.api === api && retry.id === portfolio) setDetailRetry({ ...retry, checking: true });
    if (lastDetail && isCurrent()) setDetailRefresh({ api, snapshot: lastDetail, phase: "checking" });
    try {
      const fresh = await api.read(portfolio);
      if (isCurrent()) {
        acceptedDetail.current = fresh;
        // A current detail read can update the commitments without settling a rejected review attempt.
        if (fresh.portfolio.id === portfolio && (fresh.view === "limited" ||
            (checkedReview && reviewRechecks.get(portfolio) === checkedReview))) clearReviewRecheck();
        setDetailRetry();
        setDetailRefresh(undefined);
        denied.delete(portfolio); setData(fresh); setError(null); setNeedsRefresh(false);
      }
    } catch (e) {
      if (!isCurrent()) return;
      setNeedsRefresh(true);
      if (accessUnavailable(e)) {
        denied.add(portfolio);
        clearReviewRecheck();
        acceptedDetail.current = null;
        setDetailRetry();
        setData(null);
        setGoalFor(undefined);
        setSelected(null);
        setDetailRefresh(undefined);
      } else {
        if (lastDetail && acceptedDetail.current === lastDetail) setDetailRefresh({ api, snapshot: lastDetail, phase: "unavailable" });
        // A lead with cached details can already use Refresh portfolio; a viewer needs the detail retry.
        if (!denied.has(portfolio) && (snapshot?.portfolio.id !== portfolio || snapshot.view === "limited")) {
          setDetailRetry({ api, id: portfolio, checking: false });
        }
      }
      setError(explain(e));
    } finally {
      if (activeDetailRead.current?.request === request) activeDetailRead.current = undefined;
    }
  }, [api, denied, reviewRechecks, setDetailRetry]);

  const loadListing = useCallback(async () => {
    if (!listScope.active || listScope.reading) return;
    listScope.reading = true;
    setListReading(true);
    try {
      const listings = await api.list();
      if (!listScope.active) return;
      setListing(listings);
      setListError(null);
      const wanted = (mini.view.params as { portfolio?: string } | undefined)?.portfolio;
      setId((cur) => cur || (listings.find((p) => p.id === wanted) ?? listings[0])?.id || "");
    } catch (e) { if (listScope.active) setListError(explain(e)); }
    finally { listScope.reading = false; if (listScope.active) setListReading(false); }
  }, [api, listScope]);
  useEffect(() => {
    listScope.active = true;
    void loadListing();
    return () => { listScope.active = false; };
  }, [loadListing, listScope]);
  useEffect(() => {
    if (!id) return;
    setData(null);
    void load(id);
    const onFocus = () => void load(id);
    window.addEventListener("focus", onFocus);
    return () => { ++readGeneration.current; window.removeEventListener("focus", onFocus); };
  }, [id, load]);
  useEffect(() => { try { mini.ui?.setTitle?.(data?.portfolio.name ?? "Portfolio", "Board"); } catch { /* not hosted */ } }, [data?.portfolio.name]);

  const rows = useMemo(() => (data ? buildRows(data) : []), [data]);
  const timeline = useMemo(() => (data ? buildPortfolioTimeline(data, rows, dayString(new Date())) : null), [data, rows]);
  const sum = data?.portfolio.id === id ? summarize(data) : null;
  const detailPhase = detailRefresh?.api === api && detailRefresh.snapshot === data && data?.portfolio.id === id
    ? detailRefresh.phase : undefined;
  const lead = data?.view === "lead";
  const revealCommitment = (marker: PortfolioMarker, projectId: string) => {
    if (!data || acceptedDetail.current !== data || current.current.api !== api || current.current.id !== id ||
        data.portfolio.id !== id || denied.has(id) || !marker.shareId) return;
    const active = mini.context;
    if (active?.account !== ctx.account || active?.org !== ctx.org || active?.workspace !== ctx.workspace ||
        active?.project !== ctx.project) return;
    const shared = rows.filter(row => row.item.shareId === marker.shareId);
    if (shared.length !== 1 || shared[0].item.projectId !== projectId || shared[0].key !== marker.key ||
        rows.filter(row => row.key === marker.key).length !== 1) return;
    const matches = [...(body.current?.querySelectorAll<HTMLButtonElement>("button.pf-open") ?? [])].filter(button =>
      button.dataset.key === marker.key && button.dataset.share === marker.shareId && button.dataset.project === projectId);
    if (matches.length !== 1 || !matches[0].isConnected) return;
    const target = matches[0];
    setSelected(marker.key);
    target.focus({ preventScroll: true });
    target.scrollIntoView({ block: "nearest", inline: "nearest" });
  };

  const markReviewed = async () => {
    const version = data?.reviewVersion;
    const stillHere = () => current.current.api === api && current.current.id === id;
    if (!id || denied.has(id) || reviewing.has(id) || reviewNeedsRefresh.current || reviewRechecks.has(id) ||
        !stillHere() || data?.portfolio.id !== id || !version) return;
    const checking = activeDetailRead.current;
    if ((checking?.api === api && checking.id === id) || acceptedDetail.current !== data) return;
    reviewing.add(id);
    updateReviewStatus(n => n + 1);
    try {
      await api.review(id, version);
      if (stillHere()) { setNeedsRefresh(true); await load(id); }
    } catch (e) {
      // Don't discard an ordinary read already checking whether the portfolio is still visible or has changed.
      if (stillHere() && !denied.has(id) && acceptedDetail.current?.view !== "limited") {
        reviewRechecks.set(id, { message: explain(e) });
      }
    } finally { reviewing.delete(id); updateReviewStatus(n => n + 1); }
  };

  const refreshListing = (label: string) =>
    <Button disabled={listReading} onClick={() => void loadListing()}>{listReading ? "Checking portfolios…" : label}</Button>;
  if (listing && !listing.length && !error && !listError) {
    return <div class="tb mini-root center compact"><Empty icon="flag" title="No portfolio yet"
      sub="A portfolio appears here when you lead one, or its lead lists you as a viewer."
      action={refreshListing("Refresh portfolios")} /></div>;
  }
  return (
    <div class="tb mini-root pf">
      <header class="tb-head">
        <div class="tb-head-row">
          {listing && listing.length > 1 ? (
            <select class="pf-pick" aria-label="Portfolio" value={id} onChange={(e) => selectPortfolio(e.currentTarget.value)}>
              {listing.map((p) => <option value={p.id}>{denied.has(p.id) ? "Unavailable portfolio" : p.name}</option>)}
            </select>
          ) : <h1 class="pf-title">{data?.portfolio.name ?? (error ? "Portfolio" : <Skeleton width={160} height={16} />)}</h1>}
          <span class="tb-head-sub muted">{data ? (lead ? reviewLine(data) : "Shared commitments only") : ""}</span>
          {lead && data?.portfolio.id === id && <Button onClick={openGoal}>Propose goal change</Button>}
          {lead && data?.portfolio.id === id && <>
            {(needsRefresh || reviewRecheck) && <Button disabled={busy} onClick={() => {
              if (current.current.api === api && current.current.id === id && !denied.has(id)) void load(id, true);
            }}>Refresh portfolio</Button>}
            <Button kind="primary" icon="check" disabled={busy || needsRefresh || !!reviewRecheck || detailPhase === "checking" || !data.reviewVersion} onClick={markReviewed}>Mark reviewed</Button>
          </>}
        </div>
        {lead && !data?.reviewVersion && <p class="muted">Update Portal to mark this portfolio reviewed.</p>}
        {sum && lead && (
          <div class="pf-sum" role="status">
            {detailPhase ? <span class="muted">{detailPhase === "checking"
              ? "Checking current portfolio summary. Showing the last confirmed commitments."
              : "Current portfolio summary unavailable. Showing the last confirmed commitments."}</span> : <>
              <Pill kind={sum.atRisk ? "danger" : "ok"} icon={sum.atRisk ? "warn" : "check"}>{sum.atRisk ? `${sum.atRisk} at risk` : "Nothing at risk"}</Pill>
              {data?.review && <Pill kind={sum.changed || sum.removed ? "warn" : "neutral"}>{sum.changed} changed{sum.removed ? `, ${sum.removed} removed` : ""} since review</Pill>}
            </>}
          </div>
        )}
      </header>
      {lead && data?.portfolio.id === id && goalFor === id &&
        <GoalChangeProposal key={JSON.stringify([ctx.account, ctx.workspace, id, data.portfolio.leadUserId])}
          ctx={ctx} portfolio={id} owner={data.portfolio.leadUserId} onClose={() => setGoalFor(undefined)} />}
      <div class="pf-body" ref={body}>
        <ErrorNote error={error ?? (lead && data?.portfolio.id === id ? reviewRecheck?.message : undefined)} />
        {id && denied.has(id) && <Button onClick={() => void load(id)}>Retry portfolio access</Button>}
        {detailRetry?.api === api && detailRetry.id === id && <Button disabled={detailRetry.checking} onClick={() => {
          if (detailRetryRef.current === detailRetry && !detailRetry.checking && current.current.api === api && current.current.id === id) void load(id);
        }}>{detailRetry.checking ? "Checking portfolio details…" : "Retry portfolio details"}</Button>}
        {listError && <><ErrorNote error={listError} />{refreshListing("Retry portfolio list")}</>}
        {!data && !error && !listError && <Skeleton width={320} height={120} />}
        {data && timeline && <PortfolioTimelineView timeline={timeline} selected={selected} onReveal={revealCommitment} />}
        {data && <PortfolioTable data={data} rows={rows} lead={!!lead} selected={selected} onSelect={setSelected} detailPhase={detailPhase} />}
        {data && lead && data.removedSince && (data.removedSince.items.length > 0 || data.removedSince.dependencies.length > 0) && (
          <section class="pf-removed" aria-label="Removed since the last review">
            <h2>Removed since the last review</h2>
            <ul>
              {data.removedSince.items.map((r) => <li key={`${r.kind}:${r.itemId}`}>{r.title} <span class="muted">({r.kind}, no longer shared or deleted)</span></li>)}
              {data.removedSince.dependencies.length > 0 && <li>{data.removedSince.dependencies.length} dependency link{data.removedSince.dependencies.length === 1 ? "" : "s"} gone</li>}
            </ul>
          </section>
        )}
      </div>
    </div>
  );
}

function reviewLine(data: PortfolioData): string {
  return data.review ? `Last reviewed ${when(data.review.reviewedAt)}` : "Not reviewed yet: nothing is marked as changed";
}

function PortfolioTimelineView({ timeline, selected, onReveal }: { timeline: PortfolioTimeline; selected: string | null; onReveal: (marker: PortfolioMarker, project: string) => void }) {
  return (
    <div class="tl-scroll pf-tl" role="group" aria-label="Timeline by project">
      <div class="tl-grid" style={{ "--days": timeline.days } as never}>
        <div class="tl-row tl-head-row">
          <div class="tl-label tl-corner"><span class="muted">Project</span></div>
          <div class="tl-track">
            {timeline.weeks.map((w) => <span class="tl-wk num" style={{ left: `calc(${w.offset} * var(--day))` }}>{w.label}</span>)}
          </div>
        </div>
        {timeline.lanes.map((lane) => (
          <div class="tl-row" key={lane.projectId}>
            <div class="tl-label"><span class="tl-name-btn">{lane.name}</span>{lane.undated.length > 0 && <span class="muted">{lane.undated.length} without a date</span>}</div>
            <div class="tl-track pf-track">
              {lane.markers.map((m) => (
                <button
                  type="button" key={m.key}
                  class={`pf-mark${m.done ? " done" : ""}${m.late ? " late" : ""}${m.atRisk ? " risk" : ""}${selected === m.key ? " sel" : ""}`}
                  style={{ left: `calc(${m.offset} * var(--day))` }}
                  aria-pressed={selected === m.key}
                  aria-label={`${m.title}, ${lane.name}, due ${shortDay(m.due)}${m.done ? ", done" : m.late ? ", late" : ""}${m.atRisk ? ", at risk" : ""}`}
                  title={`${m.title} · ${shortDay(m.due)}`}
                  onClick={() => onReveal(m, lane.projectId)}
                ><Icon name="flag" size={12} /></button>
              ))}
              <span class="tl-today" aria-hidden="true" style={{ left: `calc(${timeline.todayOffset} * var(--day) + var(--day) / 2)` }} />
            </div>
          </div>
        ))}
      </div>
    </div>
  );
}

function PortfolioTable({ data, rows, lead, selected, onSelect, detailPhase }: { data: PortfolioData; rows: PortfolioRow[]; lead: boolean; selected: string | null; onSelect: (key: string) => void; detailPhase?: DetailPhase }) {
  // Arrow keys walk the rows (each row's title is its one tab stop), so the table is usable without a pointer.
  const onKeyDown = (e: KeyboardEvent) => {
    if (e.key !== "ArrowDown" && e.key !== "ArrowUp") return;
    const here = (e.target as HTMLElement).closest("button.pf-open");
    if (!here) return;
    const all = [...(e.currentTarget as HTMLElement).querySelectorAll<HTMLButtonElement>("button.pf-open")];
    const next = all[all.indexOf(here as HTMLButtonElement) + (e.key === "ArrowDown" ? 1 : -1)];
    if (!next) return;
    e.preventDefault();
    next.focus();
    onSelect(next.dataset.key ?? "");
  };
  if (!rows.length) return <EmptyPanel size="compact" icon={null} announce={!!detailPhase}
    title={detailPhase === "checking" ? "Checking shared commitments…" : detailPhase === "unavailable"
      ? "Could not confirm current shared commitments." : "Nothing is shared into this portfolio yet."} />;
  return (
    <div class="pf-table-wrap" onKeyDown={onKeyDown as never}>
      <table class="tv pf-table">
        <caption class="tb-sr">Shared commitments across {data.projects.length} projects, with waits and risks. Use the up and down arrow keys to move between rows.</caption>
        <thead>
          <tr>
            <th scope="col">Project</th><th scope="col" class="tv-c-title">Commitment</th><th scope="col">Due</th><th scope="col">Status</th>
            {lead && <th scope="col">Since last review</th>}
            <th scope="col">Waits on</th><th scope="col">Blocks</th>
            {lead && <th scope="col">At risk</th>}
          </tr>
        </thead>
        <tbody>
          {rows.map((r) => (
            <tr key={r.key} class={`${selected === r.key ? "sel" : ""}${r.causes.length || r.exposed ? " pf-risk" : ""}`}>
              <td>{r.projectName}</td>
              <td class="tv-c-title"><button type="button" class="tv-open pf-open" data-key={r.key} data-share={r.item.shareId} data-project={r.item.projectId} aria-current={selected === r.key} onClick={() => onSelect(r.key)}>{r.item.title}</button><span class="muted pf-kind">{r.item.kind}</span></td>
              <td class="tv-c-due num">{r.item.due ? shortDay(r.item.due) : "No date"}</td>
              <td><Pill kind={r.status === "done" ? "ok" : r.status === "late" ? "danger" : "neutral"}>{r.status === "done" ? "Done" : r.status === "late" ? "Late" : "Open"}</Pill></td>
              {lead && <td>{r.changes.length ? r.changes.map((c) => <Pill kind="warn">{c}</Pill>) : <span class="muted">{data.review ? "No change" : "—"}</span>}</td>}
              <td>{r.waitsOn.length ? r.waitsOn.join(", ") : <span class="muted">—</span>}</td>
              <td>{r.blocks.length ? r.blocks.join(", ") : <span class="muted">—</span>}</td>
              {lead && (
                <td>
                  {r.causes.map((c) => (
                    <div class="pf-cause"><strong>{c.reasons.join("; ")}</strong> for {c.dependentTitle}. <span class="pf-owner">Decision: {c.owner}</span></div>
                  ))}
                  {!r.causes.length && r.exposed && <span class="muted">Waits on something at risk</span>}
                  {!r.causes.length && !r.exposed && <span class="muted">—</span>}
                </td>
              )}
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}
