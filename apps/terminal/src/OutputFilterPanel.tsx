// Labs: Only the lines that match. One command's output as a list of lines, cut down by what is typed, over the lower part of its
// pane; choosing a line goes to it in the terminal, and the panel moves to the other half when it would lie over that line.
// It reads the terminal's own buffer (outputFilter.ts holds the rules), runs nothing, and keeps nothing once it is closed.
import { mini } from "@mini/sdk";
import { Button, Chip, IconButton, Select } from "@mini/kit";
import type { ComponentChildren } from "preact";
import { useEffect, useLayoutEffect, useMemo, useRef, useState } from "preact/hooks";
import { shortCommand } from "./cmdLog";
import type { Rect } from "./layout";
import { copyToClipboard, debounce, type LiveSession } from "./live";
import { FILTER_ROWS, NO_FILTER, filterLines, matches, pattern, placeLine, windowOf, type Around, type Filter } from "./outputFilter";
import { coverLines, goingOn, masked, maskedText, secretRanges, startsInKey, type Range } from "./secretCover";
import type { ReadOutput, SessionLog } from "./sessionLog";
import "./outputFilter.css";

/** A row's height until one has been measured. */
const ROW = 20;
/** Longer lines are cut on screen; copying takes all of them. */
const LINE_SHOWN = 2000;
/** While the command still prints, its output is read again this often, and less often when reading takes long. */
const AGAIN_MS = 1000;
const AROUND: { value: "0" | "2" | "5"; label: string }[] = [{ value: "0", label: "No lines around" }, { value: "2", label: "2 lines around" }, { value: "5", label: "5 lines around" }];

const count = (n: number) => `${n.toLocaleString("en-US")} ${n === 1 ? "line" : "lines"}`;

function Marked({ text, re }: { text: string; re: RegExp | null }) {
  const shown = text.length > LINE_SHOWN ? text.slice(0, LINE_SHOWN) : text;
  const out: ComponentChildren[] = [];
  let at = 0;
  for (const [a, b] of matches(re, shown)) { if (a > at) out.push(shown.slice(at, a)); out.push(<mark>{shown.slice(a, b)}</mark>); at = b; }
  out.push(shown.slice(at));
  if (shown !== text) out.push("…");
  return <>{out}</>;
}

export interface OutputFilterProps {
  session: LiveSession;
  log: SessionLog;
  /** Which command (CmdEntry `n`). */
  n: number;
  /** Where the pane is on the screen, as fractions of it. */
  rect: Rect;
  /** Told whenever a command log changes. */
  onLogs(fn: () => void): () => void;
  onClose(): void;
}

export function OutputFilter(p: OutputFilterProps) {
  const { session, log, n } = p;
  const entry = log.log.entries.find((e) => e.n === n);
  const [out, setOut] = useState<ReadOutput | null>(null);
  const [f, setF] = useState<Filter>(NO_FILTER);
  const [at, setAt] = useState(-1);
  const [view, setView] = useState({ top: 0, height: 400, row: ROW });
  const [high, setHigh] = useState(false);
  const place = useRef<HTMLDivElement>(null);
  const box = useRef<HTMLElement>(null);
  const input = useRef<HTMLInputElement>(null);
  const list = useRef<HTMLDivElement>(null);
  const held = useRef<ReadOutput | null>(null);
  const last = useRef(0);

  // ---- reading: once, again when the pane is resized (its rows are laid out anew), and now and then while the command runs
  useEffect(() => {
    let timer: ReturnType<typeof setTimeout> | undefined, running = false;
    const read = () => {
      const e = log.log.entries.find((x) => x.n === n), from = performance.now();
      const next = e ? log.numbered(e) : null;
      last.current = performance.now() - from;
      // What has left the terminal can still be read here.
      if (!next) return;
      held.current?.mark?.dispose();
      held.current = next;
      setOut(next);
    };
    const tick = () => {
      clearTimeout(timer);
      const now = log.log.entries.find((x) => x.n === n)?.running === true;
      if (now || running || !held.current) read();
      running = now;
      if (now) timer = setTimeout(tick, Math.max(AGAIN_MS, last.current * 20));
    };
    tick();
    const resized = debounce(read, 120);
    const offs = [p.onLogs(tick), () => size.dispose(), () => resized.cancel()];
    const size = session.term.onResize(resized);
    return () => { clearTimeout(timer); for (const off of offs) off(); held.current?.mark?.dispose(); held.current = null; log.unlight(); };
  }, [log, n]);

  useLayoutEffect(() => {
    input.current?.focus({ preventScroll: true });
    // A press ends here: the screen behind gives the keyboard to the terminal on any press.
    place.current?.addEventListener("click", (e) => e.stopPropagation());
  }, []);

  // ---- filtering
  const lines = out?.lines ?? [];
  const re = useMemo(() => pattern(f), [f.query, f.regex]);
  // While an expression is half typed the list stays as it was.
  const good = useRef<RegExp | null>(null);
  if (re !== undefined) good.current = re;
  const result = useMemo(() => filterLines(lines, good.current, f), [lines, re, f.hide, f.around]);
  const { rows } = result;
  const change = (next: Partial<Filter>) => { setF({ ...f, ...next }); setAt(-1); if (list.current) list.current.scrollTop = 0; setView((v) => ({ ...v, top: 0 })); };

  // Cover secrets on screen counts here too. Looking for something is still done in the real text, and copying copies it.
  const covered = session.covering;
  // Only a private key needs the lines before it; everything else is looked at as it is drawn.
  const keys = useMemo(() => (covered && lines.some((l) => l.includes("PRIVATE KEY")) ? coverLines(lines, startsInKey(lines)) : null), [lines, covered]);
  // Some programs print a whole file on one line, and only its start is drawn.
  const start = (i: number) => (lines[i] ?? "").slice(0, LINE_SHOWN * 2);
  const { cols } = session.term;
  /** A line as wide as the pane may have been broken there by the program, in the middle of a value. */
  const covers = (i: number, up = 20): Range[] => {
    const own = keys?.[i] ?? secretRanges(start(i)), above = start(i - 1);
    if (!up || !above || above.length % cols) return [...own];
    return (covers(i - 1, up - 1).at(-1)?.[1] ?? 0) >= above.length ? goingOn(start(i), own) : [...own];
  };
  const shownLine = (i: number) => (covered ? masked(start(i), covers(i)) : lines[i] ?? "");

  // ---- the part that is drawn
  const measure = () => {
    const el = list.current;
    if (!el) return;
    const row = el.querySelector<HTMLElement>(".ofil-row")?.getBoundingClientRect().height || ROW;
    setView((v) => { const next = { top: el.scrollTop, height: el.clientHeight || 400, row }; return v.top === next.top && v.height === next.height && v.row === next.row ? v : next; });
  };
  useLayoutEffect(measure, [rows.length > 0, high]);
  useEffect(() => {
    const el = list.current;
    if (!el || typeof ResizeObserver === "undefined") return;
    const seen = new ResizeObserver(measure);
    seen.observe(el);
    return () => seen.disconnect();
  }, []);
  const { from, to } = windowOf(rows.length, view.top, view.height, view.row);

  const move = (to: number) => {
    const next = Math.max(0, Math.min(rows.length - 1, to)), el = list.current;
    if (!rows.length) return;
    setAt(next);
    if (!el) return;
    const y = next * view.row, h = el.clientHeight || view.height;
    if (y < el.scrollTop) el.scrollTop = y; else if (y + view.row > el.scrollTop + h) el.scrollTop = y + view.row - h;
    measure();
  };

  // ---- what can be done with it
  const go = (k: number) => {
    const row = rows[k], o = held.current;
    if (!row || !o) return;
    setAt(k);
    if (session.term.buffer.active.type === "alternate") { mini.ui.toast("A full-screen program is using this terminal"); return; }
    const line = log.lineOf(o, row.i);
    if (line === null) { mini.ui.toast("That line has scrolled out of the terminal"); return; }
    const screen = session.el.querySelector(".xterm-screen")?.getBoundingClientRect(), panel = box.current?.getBoundingClientRect();
    const all = session.term.rows, cell = screen ? screen.height / all : 0;
    const covered = cell > 0 && panel ? Math.min(all, Math.ceil(panel.height / cell)) : Math.ceil(all * 0.55);
    const to = placeLine(line, session.term.buffer.active.baseY, all, covered);
    session.term.scrollToLine(to.top);
    log.light(line, log.heightOf(o, row.i), session.findColors().activeMatchBackground);
    if (to.panel === "hide") p.onClose(); else setHigh(to.panel === "top");
  };
  const copy = async () => {
    if (await copyToClipboard(rows.map((r) => lines[r.i]).join("\n"))) mini.ui.toast(`Copied ${count(rows.length)}`); else mini.ui.toastError("Could not copy");
  };
  const key = (e: KeyboardEvent) => {
    if (e.defaultPrevented || e.isComposing || e.keyCode === 229) return;
    if (e.key === "Escape") { e.preventDefault(); e.stopPropagation(); if (!e.repeat) p.onClose(); return; }
    if (e.target !== input.current || e.altKey || e.ctrlKey || e.metaKey || e.shiftKey) return;
    const page = Math.max(1, Math.floor(view.height / view.row) - 1);
    const step = { ArrowDown: 1, ArrowUp: -1, PageDown: page, PageUp: -page }[e.key];
    if (step !== undefined) { e.preventDefault(); move(at < 0 ? (step > 0 ? 0 : rows.length - 1) : at + step); return; }
    if (e.key === "Enter") { e.preventDefault(); if (!e.repeat && rows.length) { const k = at < 0 ? rows.findIndex((r) => r.hit) : at; move(k); go(k); } }
  };

  const total = lines.length;
  const command = entry?.command && covered ? maskedText(entry.command) : entry?.command;
  const name = entry ? shortCommand({ ...entry, command: command ?? null }) : "Output";
  const notes = [
    re === undefined && "This is not a valid regular expression yet.",
    result.stopped !== null && `This expression is slow. Only the first ${count(result.stopped)} were looked at.`,
    out?.capped && `Only the last ${FILTER_ROWS.toLocaleString("en-US")} rows are read.`,
    out?.cut && "The start of this output has scrolled out of the terminal.",
  ].filter(Boolean).join(" ");
  const { rect: r } = p;
  return (
    <div ref={place} class="ofil-place" style={{ left: `${r.x * 100}%`, top: `${r.y * 100}%`, width: `${r.w * 100}%`, height: `${r.h * 100}%` }}>
      <section ref={box} class="ofil" data-high={high ? "" : undefined} aria-label="Filter the output" onKeyDown={key} data-mini-region="output-filter" data-mini-region-label="Filter the output">
        <div class="ofil-head">
          <h2 title={command ?? undefined}>{command ? <code>{name}</code> : name}</h2>
          <span class="ofil-count" aria-live="polite">{f.query ? `${result.hits.toLocaleString("en-US")} of ${count(total)}` : count(total)}</span>
          <span class="ofil-acts">
            <Button size="sm" kind="ghost" icon="copy" disabled={!rows.length} onClick={() => void copy()}>Copy lines</Button>
            <IconButton icon="x" label="Close the filter" onClick={p.onClose} />
          </span>
        </div>
        <div class="ofil-bar">
          <input ref={input} class="inp" type="text" role="combobox" aria-expanded="true" aria-controls="ofil-list" aria-autocomplete="list" aria-activedescendant={at >= from && at < to ? `ofil-${at}` : undefined}
            aria-label="Show only lines with" placeholder={f.hide ? "Hide lines with" : "Show only lines with"} aria-invalid={re === undefined || undefined} aria-describedby={notes ? "ofil-note" : undefined}
            spellcheck={false} autocomplete="off" value={f.query} onInput={(e) => change({ query: e.currentTarget.value })} />
          <Chip pressed={f.regex} onClick={() => change({ regex: !f.regex })}>Regular expression</Chip>
          <Chip pressed={f.hide} onClick={() => change({ hide: !f.hide })}>Hide matching lines instead</Chip>
          {!f.hide && <Select ariaLabel="Lines before and after each match" value={String(f.around) as "0" | "2" | "5"} options={AROUND} onChange={(v) => change({ around: Number(v) as Around })} />}
        </div>
        {notes && <div class="ofil-note" id="ofil-note" role="status">{notes}</div>}
        <div class="ofil-list" id="ofil-list" ref={list} role="listbox" aria-label="Lines" onScroll={measure}>
          {out && !rows.length && <div class="ofil-none">{total ? "No lines match." : entry?.running ? "This command has printed nothing yet." : "This command printed nothing that is still in the terminal."}</div>}
          <div class="ofil-all" style={{ height: `${rows.length * view.row}px`, "--ofil-digits": String((out?.first ?? 1) + total).length }}>
            {rows.slice(from, to).map((x, k) => {
              const i = from + k;
              return (
                <button type="button" tabIndex={-1} key={x.i} id={`ofil-${i}`} class="ofil-row" role="option" aria-selected={i === at} aria-posinset={i + 1} aria-setsize={rows.length} data-near={x.hit ? undefined : ""} data-gap={x.gap ? "" : undefined}
                  style={{ top: `${i * view.row}px` }} onMouseDown={(e) => e.preventDefault()} onClick={() => go(i)}>
                  <span class="ofil-n"><span class="sr-only">Line </span>{(out?.first ?? 1) + x.i}</span>
                  <code><Marked text={shownLine(x.i)} re={f.hide ? null : good.current} /></code>
                </button>
              );
            })}
          </div>
        </div>
      </section>
    </div>
  );
}
