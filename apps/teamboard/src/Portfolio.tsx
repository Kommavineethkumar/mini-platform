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
import { KeepsFocus } from "./parts";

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
  const head = useRef<HTMLDivElement>(null);
  const [error, setError] = useState<string | null>(null);
  type DetailRetry = { api: typeof api; id: string; checking: boolean };
  const detailRetryRef = useRef<DetailRetry>();
  const [detailRetry, paintDetailRetry] = useState<DetailRetry>();
  const setDetailRetry = useCallback((next?: DetailRetry) => {
    detailRetryRef.current = next;
    paintDetailRetry(next);
  }, []);
  const reviewing = useMemo(() => new Set<string>(), [api]);
  const [, updateReviewStatus] = useState(0);
  const busy = reviewing.has(id);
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

  const load = useCallback(async (portfolio: string) => {
    const request = ++readGeneration.current;
    const isCurrent = () => request === readGeneration.current && current.current.api === api && current.current.id === portfolio;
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
        setDetailRetry();
        setDetailRefresh(undefined);
        denied.delete(portfolio); setData(fresh); setError(null); setNeedsRefresh(false);
      }
    } catch (e) {
      if (!isCurrent()) return;
      setNeedsRefresh(true);
      if (accessUnavailable(e)) {
        denied.add(portfolio);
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
  }, [api, denied, setDetailRetry]);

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
    if (!id || denied.has(id) || reviewing.has(id) || reviewNeedsRefresh.current || !stillHere() || data?.portfolio.id !== id || !version) return;
    const checking = activeDetailRead.current;
    if ((checking?.api === api && checking.id === id) || acceptedDetail.current !== data) return;
    reviewing.add(id);
    updateReviewStatus(n => n + 1);
    try {
      await api.review(id, version);
      if (stillHere()) { setNeedsRefresh(true); await load(id); }
    } catch (e) {
      if (stillHere()) { ++readGeneration.current; setNeedsRefresh(true); setError(explain(e)); }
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
        {/* "Refresh portfolio" and each "Retry" leave once they worked: the keyboard goes on to what is beside them, not to the page. */}
        <KeepsFocus box={head} class="tb-head-row">
          {listing && listing.length > 1 ? (
            <select class="pf-pick" aria-label="Portfolio" value={id} onChange={(e) => selectPortfolio(e.currentTarget.value)}>
              {listing.map((p) => <option value={p.id}>{denied.has(p.id) ? "Portfolio not available" : p.name}</option>)}
            </select>
          ) : <h1 class="pf-title">{data?.portfolio.name ?? (error || listError ? "Portfolio" : <Skeleton width={160} height={16} />)}</h1>}
          <span class="tb-head-sub muted" role="status">{data ? (lead ? reviewLine(data) : "Shared commitments only") : ""}</span>
          {lead && data?.portfolio.id === id && <Button onClick={openGoal}>Propose goal change</Button>}
          {lead && data?.portfolio.id === id && <>
            {needsRefresh && <Button disabled={busy} onClick={() => void load(id)}>Refresh portfolio</Button>}
            <Button kind="primary" icon="check" disabled={busy || needsRefresh || detailPhase === "checking" || !data.reviewVersion} onClick={markReviewed}>Mark reviewed</Button>
          </>}
        </KeepsFocus>
        {lead && !data?.reviewVersion && <p class="muted">Update Portal to mark this portfolio reviewed.</p>}
        {sum && lead && (
          <div class="pf-sum" role="status">
            {detailPhase ? <span class="muted">{detailPhase === "checking"
              ? "Checking current portfolio summary. Showing the last confirmed commitments."
              : "Current portfolio summary unavailable. Showing the last confirmed commitments."}</span> : <>
              {sum.atRisk ? <Pill kind="danger" icon="warn">{`${sum.atRisk} at risk`}</Pill> : <span class="muted">Nothing at risk</span>}
              {data?.review && sum.changed + sum.removed > 0 && <Pill kind="warn">{sum.changed} changed{sum.removed ? `, ${sum.removed} removed` : ""} since review</Pill>}
            </>}
          </div>
        )}
      </header>
      {lead && data?.portfolio.id === id && goalFor === id &&
        <GoalChangeProposal key={JSON.stringify([ctx.account, ctx.workspace, id, data.portfolio.leadUserId])}
          ctx={ctx} portfolio={id} owner={data.portfolio.leadUserId} onClose={() => setGoalFor(undefined)} />}
      <KeepsFocus box={body} class="pf-body">
        <ErrorNote error={error} />
        {id && denied.has(id) && <Button onClick={() => void load(id)}>Retry portfolio access</Button>}
        {detailRetry?.api === api && detailRetry.id === id && <Button disabled={detailRetry.checking} onClick={() => {
          if (detailRetryRef.current === detailRetry && !detailRetry.checking && current.current.api === api && current.current.id === id) void load(id);
        }}>{detailRetry.checking ? "Checking portfolio details…" : "Retry portfolio details"}</Button>}
        {listError && <><ErrorNote error={listError} />{refreshListing("Retry portfolio list")}</>}
        {!data && !error && !listError && <Skeleton width={320} height={120} />}
        {data && timeline && rows.length > 0 && <PortfolioTimelineView timeline={timeline} selected={selected} onReveal={revealCommitment} />}
        {data && <PortfolioTable data={data} rows={rows} lead={!!lead} selected={selected} onSelect={setSelected} detailPhase={detailPhase} />}
        {data && lead && data.removedSince && (data.removedSince.items.length > 0 || data.removedSince.dependencies.length > 0) && (
          <section class="pf-removed" aria-label="Removed since the last review">
            <h2>Removed since the last review</h2>
            <ul>
              {data.removedSince.items.map((r) => <li key={`${r.kind}:${r.itemId}`}>{r.title} <span class="muted">· {r.kind === "task" ? "Task" : "Milestone"}, no longer shared, or deleted</span></li>)}
              {data.removedSince.dependencies.length > 0 && <li>{data.removedSince.dependencies.length} dependency link{data.removedSince.dependencies.length === 1 ? "" : "s"} gone</li>}
            </ul>
          </section>
        )}
      </KeepsFocus>
    </div>
  );
}

function reviewLine(data: PortfolioData): string {
  return data.review ? `Last reviewed ${when(data.review.reviewedAt)}` : "Not reviewed yet: nothing is marked as changed";
}

/** The row each marker sits on: commitments due on the same day go under each other, so none hides another. */
export function markerRows(markers: readonly Pick<PortfolioMarker, "offset">[]): number[] {
  const due = new Map<number, number>(); // how many already sit on each day
  return markers.map(({ offset }) => {
    const row = due.get(offset) ?? 0;
    due.set(offset, row + 1);
    return row;
  });
}

/** Fades the edge of a sideways scroller that hides more (the CSS reads the two attributes), so a cut column reads as "scroll". */
function useEdgeFade<T extends HTMLElement>() {
  const ref = useRef<T>(null);
  const cue = useCallback(() => {
    const el = ref.current;
    if (!el) return;
    el.toggleAttribute("data-more-start", el.scrollLeft > 1);
    el.toggleAttribute("data-more-end", el.scrollLeft + el.clientWidth < el.scrollWidth - 1);
  }, []);
  useEffect(() => {
    const el = ref.current;
    cue();
    if (!el || typeof ResizeObserver === "undefined") return;
    const ro = new ResizeObserver(cue);
    ro.observe(el);
    for (const c of el.children) ro.observe(c);
    return () => ro.disconnect();
  }, [cue]);
  return { ref, onScroll: cue };
}

function PortfolioTimelineView({ timeline, selected, onReveal }: { timeline: PortfolioTimeline; selected: string | null; onReveal: (marker: PortfolioMarker, project: string) => void }) {
  const fade = useEdgeFade<HTMLDivElement>();
  return (
    <div class="tl-scroll pf-tl" {...fade} role="group" aria-label="Timeline by project">
      <div class="tl-grid" style={{ "--days": timeline.days } as never}>
        <div class="tl-row tl-head-row">
          <div class="tl-label tl-corner"><span class="muted">Project</span></div>
          <div class="tl-track">
            {timeline.weeks.map((w) => <span class="tl-wk num" style={{ left: `calc(${w.offset} * var(--day))` }}>{w.label}</span>)}
            <span class="tl-today-tag" style={{ left: `calc(${timeline.todayOffset} * var(--day) + var(--day) / 2)` }}>Today</span>
          </div>
        </div>
        {timeline.lanes.map((lane) => {
          const rowsOf = markerRows(lane.markers);
          return <div class="tl-row" key={lane.projectId}>
            <div class="tl-label"><span class="tl-name-btn">{lane.name}</span>{lane.undated.length > 0 && <span class="muted">{lane.undated.length} without a date</span>}</div>
            <div class="tl-track pf-track" style={{ "--rows": Math.max(1, ...rowsOf.map((r) => r + 1)) } as never}>
              {lane.markers.map((m, i) => (
                <button
                  type="button" key={m.key}
                  class={`pf-mark${m.done ? " done" : ""}${m.late ? " late" : ""}${m.atRisk ? " risk" : ""}${selected === m.key ? " sel" : ""}`}
                  style={{ left: `calc(${m.offset} * var(--day) + var(--day) / 2)`, "--at": rowsOf[i] } as never}
                  aria-pressed={selected === m.key}
                  aria-label={`${m.title}, ${lane.name}, due ${shortDay(m.due)}${m.done ? ", done" : m.late ? ", late" : ""}${m.atRisk ? ", at risk" : ""}`}
                  title={`${m.title} · ${shortDay(m.due)}`}
                  onClick={() => onReveal(m, lane.projectId)}
                ><Icon name="flag" size={12} /></button>
              ))}
              <span class="tl-today" aria-hidden="true" style={{ left: `calc(${timeline.todayOffset} * var(--day) + var(--day) / 2)` }} />
            </div>
          </div>;
        })}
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
  const fade = useEdgeFade<HTMLDivElement>();
  if (!rows.length) return <EmptyPanel size="compact" icon={null} announce={!!detailPhase}
    title={detailPhase === "checking" ? "Checking shared commitments…" : detailPhase === "unavailable"
      ? "Could not confirm current shared commitments." : "Nothing is shared into this portfolio yet."} />;
  return (
    <div class="pf-table-wrap" {...fade}>
      <table class="tv pf-table" onKeyDown={onKeyDown as never}>
        <caption class="tb-sr">Shared commitments across {data.projects.length} projects, with waits and risks. Use the up and down arrow keys to move between rows.</caption>
        <thead>
          <tr>
            <th scope="col" class="pf-more">Project</th><th scope="col" class="tv-c-title">Commitment</th><th scope="col">Due</th><th scope="col">Status</th>
            {lead && <th scope="col" class="pf-more">Since last review</th>}
            <th scope="col" class="pf-more">Waits on</th><th scope="col" class="pf-more">Blocks</th>
            {lead && <th scope="col" class="pf-more">At risk</th>}
          </tr>
        </thead>
        <tbody>
          {rows.map((r) => (
            <tr key={r.key} class={`${selected === r.key ? "sel" : ""}${r.causes.length || r.exposed ? " pf-risk" : ""}`}>
              <td class="pf-c-project pf-more">{r.projectName}</td>
              <td class="tv-c-title"><button type="button" class="tv-open pf-open" data-key={r.key} data-share={r.item.shareId} data-project={r.item.projectId} aria-current={selected === r.key} onClick={() => onSelect(r.key)}>{r.item.title}</button><span class="muted pf-kind">{r.item.kind}</span>
                {/* In a slim pane the columns that do not fit are said here instead (styles.css shows one or the other). */}
                <div class="pf-sub">
                  <div class="pf-where">{r.item.kind} · {r.projectName}</div>
                  {lead && r.changes.length > 0 && <div>{r.changes.map((c) => <Pill key={c} kind="warn">{c}</Pill>)}</div>}
                  {r.waitsOn.length > 0 && <div>Waits on {r.waitsOn.join(", ")}</div>}
                  {r.blocks.length > 0 && <div>Blocks {r.blocks.join(", ")}</div>}
                  {lead && r.causes.map((c) => <div key={`${c.dependentTitle}${c.reasons.join()}`} class="pf-cause"><strong>{c.reasons.join("; ")}</strong> for {c.dependentTitle}. <span class="pf-owner">Decision: {c.owner}</span></div>)}
                  {lead && !r.causes.length && r.exposed && <div>Waits on something at risk</div>}
                </div></td>
              <td class="tv-c-due num">{r.item.due ? shortDay(r.item.due) : "No date"}</td>
              <td><Pill kind={r.status === "done" ? "ok" : r.status === "late" ? "danger" : "neutral"}>{r.status === "done" ? "Done" : r.status === "late" ? "Late" : "Open"}</Pill></td>
              {lead && <td class="pf-more">{r.changes.length ? r.changes.map((c) => <Pill kind="warn">{c}</Pill>) : <span class="muted">{data.review ? "No change" : "—"}</span>}</td>}
              <td class="pf-more">{r.waitsOn.length ? <div class="pf-c-link">{r.waitsOn.join(", ")}</div> : <span class="muted">—</span>}</td>
              <td class="pf-more">{r.blocks.length ? <div class="pf-c-link">{r.blocks.join(", ")}</div> : <span class="muted">—</span>}</td>
              {lead && (
                <td class="pf-more">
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
