// Labs: X-ray (browse.html#xray), threads in site information: the page on the left, a thread to each company or lone
// site it reached on the right (core/xrayThreads.ts), thicker the busier, marked for trackers Mini knows and broken when
// cut. The drawing is only a picture (hidden from screen readers); the ends are a list, each read in words. With
// `cutting` (site information passes it when this page can cut and its cuts aren't paused), each live thread's end has
// Cut: one press cuts that thread's sites on this site through the existing cut path (BRW-20, "cut a thread"), then the
// map says so, with Reload and Undo, which lifts only what the latest press cut and still holds here. Nothing is cut until the
// press, and nothing touches the Agent.
import { useState } from "preact/hooks";
import { Button } from "@mini/kit";
import type { OwnerRow } from "../core/xrayOwners";
import { trackersDone } from "../core/xrayTrackers";
import { THREAD_ROW, THREAD_SPAN, THREADS_FIRST, threadCutSites, threadCutTitle, threadLabel, threadPath, threadsLine, threadsMore, threadsOf, type Thread } from "../core/xrayThreads";

/** What a thread's Cut needs, as for a layer's (ui/XrayLayers.tsx). */
export interface ThreadCutting {
  here: readonly string[];
  letThrough: readonly string[];
  onCut: (sites: string[], on: boolean) => void;
  onReload: () => void;
}

const STROKE: Record<Thread["tone"], string> = { tracker: "var(--warn)", other: "var(--muted)", own: "var(--hair3)" };
const nameStyle = { minWidth: 0, overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" as const };

/** `rows` are site information's company rows; `cut` is every site cut on this page (here and on every site). */
export function XrayThreads({ rows, page, cut, paused, cutting }: { rows: readonly OwnerRow[]; page: string; cut: readonly string[]; paused: boolean; cutting?: ThreadCutting }) {
  const [all, setAll] = useState(false);
  const [done, setDone] = useState<string[] | null>(null);
  const t = threadsOf(rows, cut, all);
  const more = threadsMore(t);
  const n = t.threads.length + (more ? 1 : 0);
  const height = n * THREAD_ROW;
  const undoable = done && cutting ? done.filter((s) => cutting.here.includes(s)) : [];
  if (!t.total) return null;
  return (
    <div class="xray-threads" style={{ paddingTop: "var(--sp-1)" }}>
      <div style={{ fontSize: "var(--fs-sm)" }}>{threadsLine(t)}{paused && t.cut ? " Cuts are paused." : ""}</div>
      <div style={{ display: "grid", gridTemplateColumns: `minmax(0, 72px) ${THREAD_SPAN}px minmax(0, 1fr)`, alignItems: "center", marginTop: "var(--sp-1)" }}>
        <div class="xray-threads-page" title={page ? `This page, on ${page}` : "This page"} style={{ ...nameStyle, fontSize: "var(--fs-meta)", fontWeight: "var(--fw-semibold)", padding: "var(--sp-05) var(--sp-1)", border: "1px solid var(--hair2)", borderRadius: "var(--r-sm)", background: "var(--surface)" }}>{page || "This page"}</div>
        <svg class="xray-threads-lines" aria-hidden="true" width={THREAD_SPAN} height={height} viewBox={`0 0 ${THREAD_SPAN} ${height}`} style={{ display: "block", overflow: "visible" }}>
          {t.threads.map((th, i) => (
            <path key={th.key} data-state={th.state} data-tone={th.tone} d={threadPath(i, n)} fill="none" stroke-linecap="round" stroke-width={th.state === "cut" ? 1 : th.width}
              stroke-dasharray={th.state === "cut" ? "2 5" : th.state === "part" ? "6 3" : undefined}
              style={{ stroke: th.state === "cut" ? "var(--hair3)" : STROKE[th.tone] }} />
          ))}
          {more && <path data-state="more" d={threadPath(n - 1, n)} fill="none" stroke-width={1} stroke-dasharray="1 4" style={{ stroke: "var(--hair3)" }} />}
        </svg>
        <ul aria-label="Threads to other sites" style={{ listStyle: "none", margin: 0, padding: 0 }}>
          {t.threads.map((th) => <ThreadEnd key={th.key} thread={th} page={page} cut={cut} cutting={cutting} onCut={(sites) => { cutting?.onCut(sites, true); setDone(sites); }} />)}
          {more && (
            <li class="xray-thread-more" style={{ height: THREAD_ROW, display: "flex", alignItems: "center", justifyContent: "space-between", gap: "var(--sp-1)", fontSize: "var(--fs-meta)" }}>
              <span class="muted" style={nameStyle}>{more}</span>
              <Button size="sm" kind="ghost" title="Draw a thread to every site this page reached" onClick={() => setAll(true)}>Show all</Button>
            </li>
          )}
        </ul>
      </div>
      {all && t.threads.length > THREADS_FIRST && <Button size="sm" kind="ghost" onClick={() => setAll(false)}>Show fewer</Button>}
      {cutting && undoable.length > 0 && (
        <div class="xray-threads-done" style={{ display: "flex", justifyContent: "space-between", alignItems: "center", gap: "var(--sp-2)", fontSize: "var(--fs-sm)", paddingTop: "var(--sp-1)" }}>
          <span style={{ minWidth: 0 }}>{trackersDone(undoable.length, page)}</span>
          <span style={{ display: "flex", alignItems: "center", gap: "var(--sp-1)" }}>
            <Button size="sm" kind="ghost" title="Reload this page" onClick={cutting.onReload}>Reload</Button>
            <Button size="sm" kind="ghost" title={`Let pages of ${page} load from ${undoable.length === 1 ? undoable[0] : "them"} again`} onClick={() => { cutting.onCut(undoable, false); setDone(null); }}>Undo</Button>
          </span>
        </div>
      )}
    </div>
  );
}

/** A thread's end: its name, what it is for, its requests, and Cut while there is something here to cut. */
function ThreadEnd({ thread, page, cut, cutting, onCut }: { thread: Thread; page: string; cut: readonly string[]; cutting?: ThreadCutting; onCut: (sites: string[]) => void }) {
  const toCut = cutting ? threadCutSites(thread, page, cut, cutting.letThrough) : [];
  const label = threadLabel(thread);
  const gone = thread.state === "cut";
  return (
    <li class={`xray-thread xray-thread-${thread.tone}${gone ? " cut" : ""}`} title={`${label}\n${thread.sites.join("\n")}`} style={{ height: THREAD_ROW, display: "flex", alignItems: "center", justifyContent: "space-between", gap: "var(--sp-1)", fontSize: "var(--fs-sm)" }}>
      <span style={{ ...nameStyle, textDecoration: gone ? "line-through" : undefined }} class={gone ? "muted" : undefined}>
        <span class="sr-only">{label}</span>
        <span aria-hidden="true">{thread.name}{thread.short && <span class="muted"> · {thread.short}</span>}</span>
      </span>
      <span style={{ display: "flex", alignItems: "center", gap: "var(--sp-1)", flex: "none" }}>
        <span class="muted" aria-hidden="true" style={{ fontSize: "var(--fs-meta)" }}>{gone ? "cut" : thread.count}</span>
        {toCut.length > 0 && <Button size="sm" kind="ghost" label={`Cut the thread to ${thread.name}`} title={threadCutTitle(thread, toCut, page)} onClick={() => onCut(toCut)}>Cut</Button>}
      </span>
    </li>
  );
}
