// What fills a chat's memory and what would save some: the short view that opens from the message box's meter (`MemoryPop`), and
// the full one in the details' Context tab (`MemorySection`). The figures are core/context-fill.ts and core/session-waste.ts,
// the words memoryWords.ts; everything is worked out in the view from the open chat, and only a press changes anything.
import { Button, Icon, Spinner, useListMotion } from "@mini/kit";
import { useMemo, useRef, useState } from "preact/hooks";
import { biggestPieces, fillOf, type Piece } from "../core/context-fill";
import type { Waste, WasteReport } from "../core/session-waste";
import type { Run } from "../core/types";
import { kTokens, openRun } from "./common";
import type { Controller, UiState } from "./controller";
import { fillRows, type FillRow, pieceName, roomOf, roomWords, shareWords, stepsByCall, waysLine, wayWords } from "./memoryWords";

/** The open thread's runs, oldest first. */
export function chatRuns(s: Pick<UiState, "conv" | "runs">): Run[] {
  return (s.conv?.items ?? []).flatMap((i) => (i.kind === "run" && s.runs?.[i.runId] ? [s.runs[i.runId]] : []));
}

function useWays(c: Controller, s: UiState): WasteReport | undefined {
  const { conv, runs, effort } = s;
  // Worked out when the chat rests, not on every word that streams in.
  const busy = s.session.running;
  return useMemo(() => (busy || typeof c.waysToSave !== "function" ? undefined : c.waysToSave()), [c, conv, runs, effort, busy]);
}

function FillBar({ rows, ratio }: { rows: readonly FillRow[]; ratio: number }) {
  return (
    <div class="mem-bar" role="img" aria-label={rows.map((r) => `${r.label} ${shareWords(r.pct)}`).join(", ")}>
      <span class="mem-used" style={{ width: `${Math.max(1, Math.min(100, ratio * 100))}%` }}>
        {rows.map((r) => <i key={r.part} data-part={r.part} style={{ flexGrow: r.tokens }} />)}
      </span>
    </div>
  );
}

function FillList({ rows, exact }: { rows: readonly FillRow[]; exact?: boolean }) {
  return (
    <ul class="mem-parts">
      {rows.map((r) => (
        <li key={r.part} data-part={r.part} title={`About ${kTokens(r.tokens)} tokens`}>
          <i aria-hidden="true" data-part={r.part} />
          <span>{r.label}</span>
          {exact && <span class="muted num">{kTokens(r.tokens)}</span>}
          <span class="num">{shareWords(r.pct)}</span>
        </li>
      ))}
    </ul>
  );
}

const SUMMARIZE = "Summarise older messages";

/**
 * The meter's popover: how full, what fills it, and the one thing to do about it. `inPlace`: the side panel has no details
 * beside it, so they open here instead.
 */
export function MemoryPop({ c, s, inPlace, onClose }: { c: Controller; s: UiState; inPlace?: boolean; onClose: () => void }) {
  const [all, setAll] = useState(false);
  const m = c.contextMeter();
  const ways = useWays(c, s);
  if (!m || !s.conv) return null;
  if (all) return <div class="mem-pop"><MemorySection c={c} s={s} /></div>;
  const rows = fillRows(m.breakdown ?? fillOf(s.conv));
  const top = rows.slice().sort((a, b) => b.tokens - a.tokens).slice(0, 3);
  const pct = Math.min(100, Math.round(m.ratio * 100));
  const more = waysLine(ways);
  const details = () => { if (inPlace) { setAll(true); return; } onClose(); c.toggleInspector(true, "context"); };
  return (
    <div class="mem-pop">
      <div>
        <div class="mem-title">Conversation memory: {m.estimated ? "about " : ""}{pct}% full</div>
        <div class="muted">{roomWords(roomOf(m.ratio, m.near), c.compactsItself?.() ?? true)}</div>
      </div>
      {rows.length > 0 && <FillBar rows={rows} ratio={m.ratio} />}
      <FillList rows={top} />
      {more && <button type="button" class="mrow" onClick={details}><span class="l"><Icon name="wand" size={13} />{more}</span></button>}
      <div class="mem-acts">
        <Button size="sm" kind={m.near ? "primary" : undefined} disabled={s.session.running || s.compacting} onClick={() => { onClose(); void c.compact(); }}>{SUMMARIZE}</Button>
        <Button size="sm" kind="ghost" onClick={details}>See details</Button>
      </div>
    </div>
  );
}

function Way({ c, s, w }: { c: Controller; s: UiState; w: Waste }) {
  const words = wayWords(w);
  const [busy, setBusy] = useState(false);
  const fix = w.fix;
  const act = async () => {
    if (!fix || busy) return;
    if (fix.kind === "run") { openRun(c, fix.runId); return; }
    if (fix.kind === "effort") { c.lowerEffort(); return; }
    setBusy(true);
    try { await (fix.kind === "shorten" ? c.shortenResults(fix.ids) : c.compact()); } finally { setBusy(false); }
  };
  const changes = fix?.kind === "shorten" || fix?.kind === "summarize";
  return (
    <li data-way={w.kind} data-flip-key={w.kind}>
      <div class="mem-title">{words.title}</div>
      <div>{words.why}</div>
      <div class="muted num">{words.size}</div>
      {fix && words.action && <Button size="sm" disabled={busy || (changes && (s.session.running || s.compacting))} label={`${words.action}: ${words.title}`} onClick={() => void act()}>{words.action}</Button>}
    </li>
  );
}

const WAYS_SHOWN = 3;
function Ways({ c, s, report }: { c: Controller; s: UiState; report: WasteReport }) {
  const [first, rest] = [report.found.slice(0, WAYS_SHOWN), report.found.slice(WAYS_SHOWN)];
  const list = useRef<HTMLUListElement>(null);
  useListMotion(list, first.map((w) => w.kind));
  return (
    <div class="mem-block">
      <div class="cap">Ways to save</div>
      {first.length === 0 ? <div class="muted" role="status">Nothing in this chat looks wasted.</div> : <ul ref={list} class="mem-ways" aria-label="Ways to save in this chat">{first.map((w) => <Way key={w.kind} c={c} s={s} w={w} />)}</ul>}
      {rest.length > 0 && <details class="ag-fold"><summary>{rest.length} more</summary><ul class="mem-ways" aria-label="More ways to save">{rest.map((w) => <Way key={w.kind} c={c} s={s} w={w} />)}</ul></details>}
    </div>
  );
}

function Biggest({ c, s, pieces, runs, used }: { c: Controller; s: UiState; pieces: readonly Piece[]; runs: readonly Run[]; used: number }) {
  const steps = useMemo(() => stepsByCall(runs), [runs]);
  const locked = s.session.running || s.compacting;
  const list = useRef<HTMLUListElement>(null);
  useListMotion(list, pieces.map((p) => p.id));
  return (
    <details class="ag-fold">
      <summary>What takes the most room</summary>
      <ul ref={list} class="mem-big" aria-label="What takes the most room">
        {pieces.map((p) => {
          const name = pieceName(p, steps);
          return (
            <li key={p.id} data-flip-key={p.id}>
              <span class="mem-name" title={name}>{name}</span>
              <span class="muted num" title={`About ${kTokens(p.tokens)} tokens`}>{shareWords(Math.round((p.tokens / Math.max(1, used)) * 100))}</span>
              {p.old ? <Button size="sm" kind="ghost" label={`Shorten ${name}`} disabled={locked} onClick={() => void c.shortenResults([p.id])}>Shorten</Button> : <span class="muted" title="The latest steps are still being used">In use</span>}
            </li>
          );
        })}
      </ul>
    </details>
  );
}

/** How full the memory was at each call to the model, from what the provider counted. */
export function fillStory(runs: readonly Run[]): { full: number; at: number }[] {
  return runs.flatMap((r) => (r.provider?.startsWith("acp_") ? [] : r.steps.flatMap((x) => (x.kind === "model" && (x.tokens?.inputTokens ?? 0) > 0 ? [{ full: x.tokens!.inputTokens + x.tokens!.outputTokens, at: x.startedAt }] : []))));
}
const COLUMNS = 40;
function Story({ runs, window }: { runs: readonly Run[]; window: number }) {
  const all = useMemo(() => fillStory(runs), [runs]);
  if (all.length < 3) return null;
  const each = Math.ceil(all.length / COLUMNS);
  const cols = Array.from({ length: Math.ceil(all.length / each) }, (_, i) => Math.max(...all.slice(i * each, (i + 1) * each).map((x) => x.full)));
  const share = (x: number) => Math.min(100, Math.round((x / window) * 100));
  const [start, end, top] = [share(all[0].full), share(all[all.length - 1].full), share(Math.max(...cols))];
  return (
    <details class="ag-fold">
      <summary>How it filled up</summary>
      <div class="mem-story" aria-hidden="true">{cols.map((x, i) => <span key={i} style={{ height: `${Math.max(2, share(x))}%` }} />)}</div>
      <div class="muted">From {start}% to {end}% over {all.length} calls to the model{top > Math.max(start, end) ? `, ${top}% at its fullest` : ""}.</div>
    </details>
  );
}

/** The Context tab's first part. */
export function MemorySection({ c, s }: { c: Controller; s: UiState }) {
  const m = c.contextMeter();
  const conv = s.conv;
  const ways = useWays(c, s);
  const runs = useMemo(() => chatRuns(s), [conv?.items, s.runs]);
  const history = conv?.history;
  const pieces = useMemo(() => (history ? biggestPieces(history) : []), [history]);
  if (!m || !conv) return <div class="ag-ctx-breakdown" role="group" aria-label="Conversation memory"><div class="cap">Conversation memory</div><div class="muted ag-insp-empty" role="status">Nothing is in the memory yet.</div></div>;
  const rows = fillRows(m.breakdown ?? fillOf(conv));
  const locked = s.session.running || s.compacting;
  return (
    <>
      <div class="ag-ctx-breakdown" role="group" aria-label="Conversation memory">
        <div class="cap">Conversation memory</div>
        <div>
          <span class="mem-title">{m.estimated ? "About " : ""}{Math.min(100, Math.round(m.ratio * 100))}% full. </span>
          {roomWords(roomOf(m.ratio, m.near), c.compactsItself?.() ?? true)}
          <div class="muted num">{kTokens(m.used)} of {kTokens(m.window)} tokens</div>
        </div>
        <FillBar rows={rows} ratio={m.ratio} />
        <FillList rows={rows} exact />
        <div><Button size="sm" icon="layers" disabled={locked} onClick={() => void c.compact()}>{s.compacting ? <Spinner size={10} /> : null}{SUMMARIZE}</Button></div>
        {pieces.length > 0 && <Biggest c={c} s={s} pieces={pieces} runs={runs} used={m.used} />}
        <Story runs={runs} window={m.window} />
      </div>
      {ways && <Ways c={c} s={s} report={ways} />}
    </>
  );
}
