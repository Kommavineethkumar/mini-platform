// The lines of a log: one row for each entry, its trace folded under it. Only the rows in sight are in the page.
import { Icon } from "@mini/kit";
import { useRowHeight } from "@mini/kit/src/json/rowWindow";
import { useEffect, useMemo, useRef, useState } from "preact/hooks";
import { matchInSight } from "../search";
import type { Shown } from "./file";
import { useLineWindow } from "./lineWindow";
import { count, plural } from "./model";
import { DEBUG, ERROR, exceptionIn, INFO, type Level, WARNING } from "./parse";
import { placesIn } from "./query";
import { type Ref, refsIn } from "./refs";
import type { LogSession } from "./session";
import { clockWords, dayWords, sameDay } from "./timeline";

export const LEVEL_WORDS: Record<Level, string> = { 0: "", 1: "Debug", 2: "Info", 3: "Warning", 4: "Error" };
const LEVEL_ICON: Partial<Record<Level, string>> = { [ERROR]: "danger", [WARNING]: "warn" };
const TONE: Record<Level, string> = { 0: "other", [DEBUG]: "debug", [INFO]: "info", [WARNING]: "warning", [ERROR]: "error" };
/** Rows an unfolded entry takes at most. */
const MOST_ROWS = 3000;
/** Letters of an unfolded entry said to a screen reader; Copy takes all of it. */
const TOLD = 2000;

/** A long line in pieces that fit. The letters are all as wide as each other. */
function fold(line: string, wide: number, out: string[], cont: boolean[]): void {
  const text = line.replace(/\t/g, "    ");
  if (text.length <= wide) { out.push(text); cont.push(false); return; }
  for (let i = 0; i < text.length && out.length < MOST_ROWS; i += wide) { out.push(text.slice(i, i + wide)); cont.push(i > 0); }
}

interface Props {
  s: LogSession; label: string;
  /** Which file of the workspace a place names, or null. */
  find(ref: Ref): string | null;
  onOpen(path: string, line: number, column?: number): void;
  onCopy(): void; onFind(): void; onChange(): void;
  /** Goes up when the entry the person is on is to be brought into view. */
  come: number;
}

export function LogRowsView({ s, label, find, onOpen, onCopy, onFind, onChange, come }: Props) {
  const { file } = s, { store, rows } = file;
  const box = useRef<HTMLDivElement>(null), probe = useRef<HTMLSpanElement>(null), letter = useRef<HTMLSpanElement>(null);
  const rowH = useRowHeight(probe, 24);
  const [wide, setWide] = useState({ cols: 100, room: 90 });
  useEffect(() => {
    const el = box.current;
    if (!el) return;
    const look = () => {
      const one = (letter.current?.getBoundingClientRect().width ?? 0) / 20 || 7.3, w = el.clientWidth || 900;
      const cols = Math.max(20, Math.floor((w - 60) / one)), room = Math.max(16, Math.floor((w - (w > 640 ? 330 : 120)) / one));
      setWide((o) => (o.cols === cols && o.room === room ? o : { cols, room }));
    };
    look();
    const ro = new ResizeObserver(look);
    ro.observe(el);
    return () => ro.disconnect();
  }, []);

  // Unfolded entries add rows under their own.
  const opened: { row: number; id: number; lines: string[]; cont: boolean[]; more: number }[] = [];
  const cache = useRef(new Map<string, { lines: string[]; cont: boolean[]; more: number }>());
  for (const [id, held] of s.open) {
    if (!held || !rows.has(id)) continue;
    const key = `${id}:${wide.cols}:${held.text.length}`;
    let made = cache.current.get(key);
    if (!made) {
      const lines: string[] = [], cont: boolean[] = [], all = held.text.split("\n"), said = file.show(id);
      // The first line is on the row itself; it comes again only when it does not fit there. A JSON line shows its trace as lines.
      if ((said?.message.length ?? 0) > wide.room || said?.request) fold(all[0] ?? "", wide.cols, lines, cont);
      const under = [...(said?.inside ?? []), ...all.slice(1)];
      let i = 0;
      for (; i < under.length && lines.length < MOST_ROWS; i++) fold(under[i] ?? "", wide.cols, lines, cont);
      made = { lines, cont, more: under.length - i + (held.cut ? 1 : 0) };
      if (cache.current.size > 200) cache.current.clear();
      cache.current.set(key, made);
    }
    opened.push({ row: rows.row(id), id, ...made });
  }
  opened.sort((a, b) => a.row - b.row);
  let extra = 0, extraOlder = 0;
  for (const o of opened) { extra += o.lines.length + (o.more ? 1 : 0); if (o.id < 0) extraOlder += o.lines.length + (o.more ? 1 : 0); }
  const total = rows.length + extra;
  /** What is at a row of the page: an entry, or a line of one. */
  const what = (v: number): { row: number; part: number; of: (typeof opened)[number] | null } => {
    let before = 0;
    for (const o of opened) {
      const n = o.lines.length + (o.more ? 1 : 0);
      if (v <= o.row + before) break;
      if (v <= o.row + before + n) return { row: o.row, part: v - o.row - before - 1, of: o };
      before += n;
    }
    return { row: v - before, part: -1, of: null };
  };
  const shownRow = (row: number): number => { let v = row; for (const o of opened) if (o.row < row) v += o.lines.length + (o.more ? 1 : 0); return v; };

  // Unfolding above the place must not push it: only entries that were read count as "older rows".
  const olderKept = useRef({ rows, extra: 0 });
  if (olderKept.current.rows !== rows) olderKept.current = { rows, extra: extraOlder };
  const win = useLineWindow(box, total, rowH, rows.olderLength + olderKept.current.extra, rows, s.place, (stick) => { s.unseen = stick ? null : store.next; onChange(); });
  const sel = s.sel;
  useEffect(() => { if (come && sel !== null && rows.has(sel)) win.reveal(shownRow(rows.row(sel)), true); }, [come]);

  const [a, b] = sel === null ? [0, 0] : [Math.min(s.mark ?? sel, sel), Math.max(s.mark ?? sel, sel)];
  const go = (row: number, keep: boolean) => {
    if (!rows.length) return;
    const next = rows.id(Math.max(0, Math.min(rows.length - 1, row)));
    if (!keep) s.mark = null; else if (s.mark === null) s.mark = s.sel ?? next;
    s.sel = next;
    win.reveal(shownRow(rows.row(next)));
    onChange();
  };
  const toggle = (id: number, on = !s.open.has(id)) => {
    if (on === s.open.has(id)) return;
    if (!on) s.open.delete(id);
    else {
      s.open.set(id, null);
      const turn = file.store;
      // Unfolded at the very end, it would push itself out of view.
      s.place.stick = false;
      void file.text(id).then((t) => { if (file.store === turn && s.open.has(id)) { s.open.set(id, t); onChange(); } }).catch(() => { s.open.delete(id); onChange(); });
    }
    onChange();
  };
  /** Is there anything to unfold: lines under it, or more of the line than fits. */
  const folds = (id: number, said: Shown | null): boolean => store.more(id) > 0 || !!said?.request || (said?.message.length ?? 0) > wide.room;

  const days = !sameDay(store.from || 0, store.to || 0);
  const drawn = [];
  for (let v = win.from; v < win.to; v++) {
    const { row, part, of } = what(v), top = win.top(v);
    if (of) {
      if (part >= of.lines.length) { drawn.push(<div key={`${of.id}+more`} class="lg-under lg-rest" role="none" style={{ top }}>{file.start || of.more === 1 ? "There is more of this entry. Copy takes all of it." : `${plural(of.more, "more line")}. Copy takes all of them.`}</div>); continue; }
      const text = of.lines[part] ?? "", thrown = !of.cont[part] && exceptionIn(text);
      let at = 0;
      const bits = [];
      for (const ref of refsIn(text)) {
        const path = find(ref);
        if (!path) continue;
        bits.push(text.slice(at, ref.start), <button key={ref.start} type="button" class="lg-ref" tabIndex={of.id === sel ? 0 : -1} title={`Open ${path} at line ${ref.line}`} onClick={(e) => { e.stopPropagation(); onOpen(path, ref.line, ref.column); }}>{text.slice(ref.start, ref.end)}</button>);
        at = ref.end;
      }
      // biome-ignore lint/a11y/useKeyWithClickEvents: the keys are the list's own
      // biome-ignore lint/a11y/noStaticElementInteractions: a line of the entry above, which is what a press picks
      drawn.push(<div key={`${of.id}+${part}`} class={`lg-under${thrown ? " lg-thrown" : ""}`} data-in={of.id === sel ? "" : undefined} style={{ top }} onClick={() => { if (getSelection()?.toString()) return; s.sel = of.id; s.mark = null; onChange(); }}><Marked s={s} text={at ? null : text}>{at ? [...bits, text.slice(at)] : null}</Marked></div>);
      continue;
    }
    const id = rows.id(row), said = file.show(id), level = store.level(id), time = store.time(id), more = store.more(id), open = s.open.has(id);
    const can = folds(id, said), on = sel !== null && id >= a && id <= b, before = row > 0 ? store.time(rows.id(row - 1)) : 0, newDay = days && time > 0 && (row === 0 || !sameDay(before, time));
    const words = said ? cutTo(s, said.message || said.line.trim(), wide.room) : null, logger = said?.logger.split(".").pop() ?? "";
    drawn.push(
      // biome-ignore lint/a11y/useKeyWithClickEvents: the keys are the tree's own (it keeps the focus and names the row the person is on)
      // biome-ignore lint/a11y/useFocusableInteractive: as above
      <div key={id} id={`lg-row-${id}`} class={`lg-row lg-${TONE[level]}`} role="treeitem" aria-level={1} aria-selected={on} aria-current={id === sel ? "true" : undefined} aria-expanded={can ? open : undefined} aria-setsize={rows.length} aria-posinset={row + 1}
        aria-label={said ? `${time ? `${days ? `${dayWords(time)}, ` : ""}${clockWords(time)}, ` : ""}${LEVEL_WORDS[level] ? `${LEVEL_WORDS[level]}, ` : ""}${words?.text ?? ""}${more ? `, ${plural(more, "more line")}` : ""}` : "Reading"} style={{ top }}
        onClick={(e) => { if (e.shiftKey && s.sel !== null) { s.mark ??= s.sel; s.sel = id; } else { s.sel = id; s.mark = null; } onChange(); }} onDblClick={() => { if (can) toggle(id); }}>
        {/* biome-ignore lint/a11y/useKeyWithClickEvents: a second way for the mouse; the arrow keys and Enter do the same */}
        {/* biome-ignore lint/a11y/noStaticElementInteractions: as above */}
        <span class="lg-chev" data-open={open ? "" : undefined} onClick={(e) => { if (!can) return; e.stopPropagation(); s.sel = id; s.mark = null; toggle(id); }}>{can && <Icon name="right" size={12} />}</span>
        <span class="lg-when">{newDay && <span class="lg-day">{dayWords(time)}</span>}{time > 0 && (said === null || said.time >= 0) ? clockWords(time) : ""}</span>
        <span class="lg-level">{LEVEL_ICON[level] && <Icon name={LEVEL_ICON[level] ?? ""} size={12} />}<span class="lg-word">{LEVEL_WORDS[level]}</span></span>
        {logger && <span class="lg-logger" title={said?.logger}>{logger}</span>}
        <span class="lg-msg">{words ? <Marked s={s} text={words.text} ranges={words.ranges} /> : <span class="lg-wait" />}</span>
        {more > 0 && <span class="lg-more">{plural(more, "line")}</span>}
      </div>);
  }

  // The lines of an unfolded entry are no rows of the tree, so a screen reader is told them when the entry is the one it is on.
  const under = opened.find((o) => o.id === sel), told = under ? under.lines.map((l, i) => (i && !under.cont[i] ? `\n${l}` : l)).join("").slice(0, TOLD) : "";
  return <><span class="sr-only" role="status">{told}</span><div ref={box} class="lg-box" role="tree" aria-label={label} aria-multiselectable="true" tabIndex={0} aria-activedescendant={sel !== null && rows.has(sel) ? `lg-row-${sel}` : undefined}
    onFocus={() => { if (s.sel === null && rows.length) { s.sel = rows.id(Math.max(0, Math.min(rows.length - 1, what(Math.ceil(s.place.row + win.page)).row))); onChange(); } }}
    onKeyDown={(e) => {
      if (e.isComposing) return;
      const mod = e.metaKey || e.ctrlKey, row = sel === null ? rows.length - 1 : rows.row(sel);
      if (mod && !e.shiftKey && !e.altKey && e.key.toLowerCase() === "c") { if (getSelection()?.toString()) return; e.preventDefault(); onCopy(); return; }
      if (mod && !e.shiftKey && e.key.toLowerCase() === "a") { e.preventDefault(); if (rows.length) { s.mark = rows.id(0); s.sel = rows.id(rows.length - 1); onChange(); } return; }
      if (e.altKey || (mod && !/^(?:Home|End)$/.test(e.key))) return;
      const to = { ArrowUp: row - 1, ArrowDown: row + 1, PageUp: row - win.page, PageDown: row + win.page, Home: 0, End: rows.length - 1 }[e.key];
      if (to !== undefined) { e.preventDefault(); go(to, e.shiftKey); return; }
      // A place in a file, in the lines of the entry: Enter opens that.
      if (sel === null || (e.target !== e.currentTarget && (e.key === "Enter" || e.key === " "))) return;
      if (e.key === "ArrowRight" || e.key === "ArrowLeft" || e.key === "Enter" || e.key === " ") { e.preventDefault(); if (folds(sel, file.show(sel))) toggle(sel, e.key === "ArrowRight" ? true : e.key === "ArrowLeft" ? false : undefined); }
      else if (e.key === "/") { e.preventDefault(); onFind(); }
    }}>
    <span ref={probe} class="lg-probe" aria-hidden="true" /><span ref={letter} class="lg-letter" aria-hidden="true">00000000000000000000</span>
    <div class="lg-in" role="none" style={{ height: win.height }}>{drawn}</div>
  </div></>;
}

function cutTo(s: LogSession, message: string, room: number): { text: string; ranges: [number, number][] } {
  const text = message.length > 1000 ? message.slice(0, 1000) : message;
  return matchInSight(text.replace(/\t/g, " "), placesIn(s.file.query, text), room);
}
/** Text with what was looked for marked in it. */
function Marked({ s, text, ranges, children }: { s: LogSession; text: string | null; ranges?: [number, number][]; children?: preact.ComponentChildren }) {
  const places = useMemo(() => (text === null ? [] : ranges ?? placesIn(s.file.query, text)), [text, ranges, s.file.query]);
  if (text === null) return <>{children}</>;
  if (!places.length) return <>{text || " "}</>;
  const out = [];
  let at = 0;
  for (const [a, b] of places) { out.push(text.slice(at, a), <mark key={a}>{text.slice(a, b)}</mark>); at = b; }
  return <>{out}{text.slice(at)}</>;
}
export const levelCount = (n: number): string => count(n);
