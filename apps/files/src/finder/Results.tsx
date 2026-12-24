// Find a file (Labs): the files that fit, in a list that draws only the rows in sight, so twenty thousand of them scroll like twenty.
import { useCallback, useLayoutEffect, useMemo, useRef, useState } from "preact/hooks";
import { Icon, useScrollEdges } from "@mini/kit";
import { fileTone, formatBytes, relativeTime } from "../core";
import { parentPath } from "../policy";
import { KINDS, kindOf, type Row } from "./model";
import { bitsOf, fold, holds, marksFor, nameBits, type Bit } from "./words";

const ICON = Object.fromEntries(KINDS.map((k) => [k.id, k.icon]));
const Marked = ({ bits }: { bits: readonly Bit[] }) => <>{bits.map((b, i) => b.hit ? <mark key={i}>{b.text}</mark> : b.text)}</>;

/** The folder a file is in, below the one looked in: the first and the last two of a long way down, and any that holds a word looked for. */
export function folderWords(path: string, root: string, words: readonly string[]): string {
  const at = parentPath(path), below = root ? at.slice(root.length).replace(/^\//, "") : at;
  if (!below) return root ? root.slice(root.lastIndexOf("/") + 1) : "Workspace";
  const parts = below.split("/");
  if (parts.length <= 3) return below;
  const out: string[] = [];
  parts.forEach((part, i) => {
    if (i === 0 || i >= parts.length - 2 || words.some((w) => holds(fold(part), w))) out.push(part);
    else if (out[out.length - 1] !== "…") out.push("…");
  });
  return out.join("/");
}

const HEAD = 30, PLAIN = 46, LINED = 64, SPARE = 320;
/** The text size the person chose: rows grow with it. */
const textScale = () => { const n = Number.parseFloat(getComputedStyle(document.documentElement).getPropertyValue("--text-scale")); return n > 0.5 && n < 3 ? n : 1; };

export interface ResultsProps {
  id: string;
  rows: readonly Row[];
  words: readonly string[];
  root: string;
  cursor?: string;
  /** Counts up when the cursor was moved with the keys: it is brought into sight then, and only then. */
  moved: number;
  open: string | null;
  onPick: (path: string) => void;
  onKey: (e: KeyboardEvent) => void;
}
export const optionId = (id: string, path: string) => `${id}-${path}`;

export function Results({ id, rows, words, root, cursor, moved, open, onPick, onKey }: ResultsProps) {
  const box = useRef<HTMLDivElement>(null), [view, setView] = useState({ top: 0, height: 600 }), [scale] = useState(textScale);
  const { tops, total, places } = useMemo(() => {
    const tops: number[] = [], places = new Map<string, number>();
    let total = 0;
    rows.forEach((row, i) => { tops.push(total); if (row.t === "hit") places.set(row.hit.file.path, i); total += Math.round((row.t === "head" ? HEAD : row.hit.line ? LINED : PLAIN) * scale); });
    return { tops, total, places };
  }, [rows, scale]);
  const count = places.size;
  const rowAt = (y: number) => { let lo = 0, hi = tops.length - 1; while (lo < hi) { const mid = (lo + hi + 1) >> 1; if ((tops[mid] ?? 0) <= y) lo = mid; else hi = mid - 1; } return lo; };
  const bottomOf = (i: number) => tops[i + 1] ?? total;

  // Results that arrive above do not push away the ones being looked at.
  const anchor = useRef<{ path: string; by: number }>();
  const look = useCallback(() => {
    const el = box.current;
    if (el) setView((v) => v.top === el.scrollTop && v.height === (el.clientHeight || 600) ? v : { top: el.scrollTop, height: el.clientHeight || 600 });
  }, []);
  const onScroll = () => {
    const el = box.current;
    if (!el) return;
    look();
    let i = rowAt(el.scrollTop);
    while (rows[i]?.t === "head") i++;
    const row = rows[i];
    anchor.current = el.scrollTop > 4 && row?.t === "hit" ? { path: row.hit.file.path, by: el.scrollTop - (tops[i] ?? 0) } : undefined;
  };
  useLayoutEffect(() => {
    const el = box.current, held = anchor.current, i = held && places.get(held.path);
    if (el && held && i !== undefined) { const top = (tops[i] ?? 0) + held.by; if (Math.abs(el.scrollTop - top) > 1) el.scrollTop = top; }
    look();
  }, [tops]);
  useLayoutEffect(() => {
    const el = box.current;
    if (!el || typeof ResizeObserver === "undefined") return;
    const watch = new ResizeObserver(look);
    watch.observe(el);
    return () => watch.disconnect();
  }, []);
  useLayoutEffect(() => {
    const el = box.current, i = cursor === undefined ? undefined : places.get(cursor);
    if (!el || i === undefined || !moved) return;
    // The heading over the first row of a group comes into sight with it.
    const top = tops[rows[i - 1]?.t === "head" ? i - 1 : i] ?? 0, bottom = bottomOf(i);
    if (top < el.scrollTop) el.scrollTop = top; else if (bottom > el.scrollTop + (el.clientHeight || 600)) el.scrollTop = bottom - (el.clientHeight || 600);
    look();
  }, [moved]);
  useScrollEdges(box, `${total}`);

  const from = rowAt(Math.max(0, view.top - SPARE)), to = rowAt(view.top + view.height + SPARE), drawn: number[] = [];
  for (let i = from; i <= to && i < rows.length; i++) drawn.push(i);
  // The row the keys are on stays on the page, since the list names it to a screen reader.
  const at = cursor === undefined ? undefined : places.get(cursor);
  if (at !== undefined && (at < from || at > to)) drawn.push(at);
  let heads = 0;
  const headsBefore = rows.map((r) => r.t === "head" ? heads++ : heads);
  return <div ref={box} class="finder-list mini-scroll-fade" id={id} role="listbox" aria-label="Files that fit" tabIndex={0} aria-activedescendant={at === undefined || cursor === undefined ? undefined : optionId(id, cursor)} onScroll={onScroll} onKeyDown={onKey}>
    <div class="finder-room" role="presentation" style={{ height: total }}>
      {drawn.map((i) => {
        const row = rows[i], style = { top: tops[i], height: bottomOf(i) - (tops[i] ?? 0) };
        if (!row) return null;
        if (row.t === "head") return <div key={`head:${row.label}`} class="finder-head-row" role="presentation" style={style}><span>{row.label}</span><span class="num">{row.count.toLocaleString("en-US")}</span></div>;
        const { file, line } = row.hit, when = relativeTime(file.mtime), folder = folderWords(file.path, root, words);
        return <button key={file.path} type="button" id={optionId(id, file.path)} role="option" tabIndex={-1} aria-selected={cursor === file.path} aria-current={open === file.path || undefined} aria-setsize={count} aria-posinset={i - (headsBefore[i] ?? 0) + 1}
          class={`finder-row${cursor === file.path ? " at" : ""}${open === file.path ? " open" : ""}`} style={style} title={file.path}
          onPointerDown={(e) => e.preventDefault()} onMouseDown={(e) => e.preventDefault()} onClick={() => { box.current?.focus({ preventScroll: true }); onPick(file.path); }}>
          <span class={`ficon tone-${fileTone({ kind: "file", name: file.name })}`} aria-hidden="true"><Icon name={ICON[kindOf(file.name)] ?? "file"} size={14} /></span>
          <span class="finder-what">
            <bdi class="finder-name"><Marked bits={nameBits(file.name, marksFor(file.name, words))} /></bdi>
            <bdi class="finder-where"><Marked bits={bitsOf(folder, marksFor(folder, words))} /></bdi>
            {line && <bdi class="finder-line"><Marked bits={bitsOf(line, marksFor(line, words))} /></bdi>}
          </span>
          <span class="finder-facts">{when && <span title={`Changed ${new Date(file.mtime).toLocaleString()}`}>{when}</span>}<span class="num">{formatBytes(file.size)}</span></span>
        </button>;
      })}
    </div>
  </div>;
}
