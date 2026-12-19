// Labs: X-ray (browse.html#xray), threads in site information: the page on the left, a thread to each company or lone
// site it reached on the right (core/xrayThreads.ts), thicker the busier, marked for trackers Mini knows and broken when
// cut. The drawing is only a picture (hidden from screen readers); the ends are a list, each read in words. With
// `cutting` (site information passes it when this page can cut and its cuts aren't paused), each live thread's end has
// Cut: one press cuts that thread's sites on this site through the existing cut path (BRW-20, "cut a thread"), then the
// map says so, with Reload and Undo, which lifts only what the latest press cut and still holds here. With `widen`, that row
// also has Cut everywhere, which cuts the same sites on every site on a second press (ui/XrayCutDone.tsx); its Undo puts
// them back to this site only. Nothing is cut until the press, and nothing touches the Agent. While site information's
// Watch is on (`watch`), a thread whose sites are all new since the press is drawn in the accent colour and its end says
// when it first turned up ("new 0:04"); a busier one says "+N". Both are said in words on the end's own label.
import { useLayoutEffect, useRef, useState } from "preact/hooks";
import { Button } from "@mini/kit";
import type { OwnerRow } from "../core/xrayOwners";
import { stepUndoable, type CutStep } from "../core/xrayCutDone";
import { XrayCutDone, type WidenCutting } from "./XrayCutDone";
import { XrayWatchMark } from "./XrayWatchMark";
import { watchMarkOf, type FirstSeen, type WatchDelta } from "../core/xrayWatch";
import { THREAD_ROW, THREAD_SPAN, THREADS_FIRST, threadCutSites, threadCutTitle, threadLabel, threadPath, threadsLine, threadsMore, threadsOf, type Thread } from "../core/xrayThreads";

/** What a thread's Cut needs, as for a layer's (ui/XrayLayers.tsx). */
export interface ThreadCutting {
  here: readonly string[];
  letThrough: readonly string[];
  onCut: (sites: string[], on: boolean) => void;
  onReload: () => void;
  /** Cut everywhere after a thread's Cut, when this tab can cut on every site. */
  widen?: WidenCutting;
}

const STROKE: Record<Thread["tone"], string> = { tracker: "var(--warn)", other: "var(--muted)", own: "var(--hair3)" };
const nameStyle = { minWidth: 0, overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" as const };

/** What Watch has seen since the press, while it is on. */
export interface ThreadWatch { delta: WatchDelta; seen: FirstSeen }

/** `rows` are site information's company rows; `cut` is every site cut on this page (here and on every site). */
export function XrayThreads({ rows, page, cut, paused, cutting, watch }: { rows: readonly OwnerRow[]; page: string; cut: readonly string[]; paused: boolean; cutting?: ThreadCutting; watch?: ThreadWatch }) {
  const [all, setAll] = useState(false);
  const [done, setDone] = useState<CutStep | null>(null);
  const root = useRef<HTMLDivElement>(null);
  const toggleFocus = useRef<{ from: HTMLButtonElement; root: HTMLDivElement; all: boolean; page: string } | null>(null);
  const showAll = (event: MouseEvent, next: boolean) => {
    const from = event.currentTarget;
    const container = root.current;
    toggleFocus.current = container && from instanceof HTMLButtonElement && container.contains(from) && from.ownerDocument.activeElement === from
      ? { from, root: container, all: next, page }
      : null;
    setAll(next);
  };
  useLayoutEffect(() => {
    const owned = toggleFocus.current;
    toggleFocus.current = null;
    if (!owned || owned.all !== all || owned.page !== page || owned.root !== root.current || owned.from.isConnected) return;
    const doc = owned.root.ownerDocument;
    if (doc.activeElement !== doc.body) return;
    const next = owned.root.querySelector<HTMLButtonElement>("button.xray-threads-toggle");
    if (next?.isConnected && !next.disabled) next.focus();
  }, [all, page]);
  const t = threadsOf(rows, cut, all);
  const more = threadsMore(t);
  const n = t.threads.length + (more ? 1 : 0);
  const height = n * THREAD_ROW;
  const undoable = cutting ? stepUndoable(done, cutting.here, cutting.widen?.everywhere) : [];
  if (!t.total) return null;
  return (
    <div ref={root} class="xray-threads" style={{ paddingTop: "var(--sp-1)" }}>
      <div style={{ fontSize: "var(--fs-sm)" }}>{threadsLine(t)}{paused && t.cut ? " Cuts are paused." : ""}</div>
      <div style={{ display: "grid", gridTemplateColumns: `minmax(0, 72px) ${THREAD_SPAN}px minmax(0, 1fr)`, alignItems: "center", marginTop: "var(--sp-1)" }}>
        <div class="xray-threads-page" title={page ? `This page, on ${page}` : "This page"} style={{ ...nameStyle, fontSize: "var(--fs-meta)", fontWeight: "var(--fw-semibold)", padding: "var(--sp-05) var(--sp-1)", border: "1px solid var(--hair2)", borderRadius: "var(--r-sm)", background: "var(--surface)" }}>{page || "This page"}</div>
        <svg class="xray-threads-lines" aria-hidden="true" width={THREAD_SPAN} height={height} viewBox={`0 0 ${THREAD_SPAN} ${height}`} style={{ display: "block", overflow: "visible" }}>
          {t.threads.map((th, i) => {
            const fresh = th.state !== "cut" && watchMarkOf(watch?.delta ?? null, watch?.seen ?? {}, th.sites)?.kind === "new";
            return (
              <path key={th.key} data-state={th.state} data-tone={th.tone} data-watch={fresh ? "new" : undefined} d={threadPath(i, n)} fill="none" stroke-linecap="round" stroke-width={th.state === "cut" ? 1 : th.width}
                stroke-dasharray={th.state === "cut" ? "2 5" : th.state === "part" ? "6 3" : undefined}
                style={{ stroke: th.state === "cut" ? "var(--hair3)" : fresh ? "var(--accent)" : STROKE[th.tone] }} />
            );
          })}
          {more && <path data-state="more" d={threadPath(n - 1, n)} fill="none" stroke-width={1} stroke-dasharray="1 4" style={{ stroke: "var(--hair3)" }} />}
        </svg>
        <ul aria-label="Threads to other sites" style={{ listStyle: "none", margin: 0, padding: 0 }}>
          {t.threads.map((th) => <ThreadEnd key={th.key} thread={th} page={page} cut={cut} cutting={cutting} watch={watch} onCut={(sites) => { cutting?.onCut(sites, true); setDone({ sites, everywhere: false }); }} />)}
          {more && (
            <li class="xray-thread-more" style={{ height: THREAD_ROW, display: "flex", alignItems: "center", justifyContent: "space-between", gap: "var(--sp-1)", fontSize: "var(--fs-meta)" }}>
              <span class="muted" style={nameStyle}>{more}</span>
              <Button size="sm" kind="ghost" class="xray-threads-toggle" title="Draw a thread to every site this page reached" onClick={(event) => showAll(event, true)}>Show all</Button>
            </li>
          )}
        </ul>
      </div>
      {all && t.threads.length > THREADS_FIRST && <Button size="sm" kind="ghost" class="xray-threads-toggle" onClick={(event) => showAll(event, false)}>Show fewer</Button>}
      {cutting && done && <XrayCutDone cls="xray-threads-done" pad step={done} undoable={undoable} page={page} widen={cutting.widen} onCut={cutting.onCut} onReload={cutting.onReload} onStep={setDone} />}
    </div>
  );
}

/** A thread's end: its name, what it is for, its requests, and Cut while there is something here to cut. */
function ThreadEnd({ thread, page, cut, cutting, watch, onCut }: { thread: Thread; page: string; cut: readonly string[]; cutting?: ThreadCutting; watch?: ThreadWatch; onCut: (sites: string[]) => void }) {
  const toCut = cutting ? threadCutSites(thread, page, cut, cutting.letThrough) : [];
  const mark = watchMarkOf(watch?.delta ?? null, watch?.seen ?? {}, thread.sites);
  const label = mark ? `${threadLabel(thread)}, ${mark.heard}` : threadLabel(thread);
  const gone = thread.state === "cut";
  return (
    <li class={`xray-thread xray-thread-${thread.tone}${gone ? " cut" : ""}`} title={`${label}\n${thread.sites.join("\n")}`} style={{ height: THREAD_ROW, display: "flex", alignItems: "center", justifyContent: "space-between", gap: "var(--sp-1)", fontSize: "var(--fs-sm)" }}>
      <span style={{ ...nameStyle, textDecoration: gone ? "line-through" : undefined }} class={gone ? "muted" : undefined}>
        <span class="sr-only">{label}</span>
        <span aria-hidden="true">{thread.name}{thread.short && <span class="muted"> · {thread.short}</span>}</span>
      </span>
      <span style={{ display: "flex", alignItems: "center", gap: "var(--sp-1)", flex: "none" }}>
        {mark && watch && <span aria-hidden="true"><XrayWatchMark delta={watch.delta} seen={watch.seen} sites={thread.sites} /></span>}
        <span class="muted" aria-hidden="true" style={{ fontSize: "var(--fs-meta)" }}>{gone ? "cut" : thread.count}</span>
        {toCut.length > 0 && <Button size="sm" kind="ghost" label={`Cut the thread to ${thread.name}`} title={threadCutTitle(thread, toCut, page)} onClick={() => onCut(toCut)}>Cut</Button>}
      </span>
    </li>
  );
}
