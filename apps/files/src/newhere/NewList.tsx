// What is new here (Labs): the changes by day, in a list that draws only the rows in sight.
import { useCallback, useLayoutEffect, useMemo, useRef, useState } from "preact/hooks";
import { Icon, useScrollEdges } from "@mini/kit";
import { fileTone, formatBytes } from "../core";
import type { Clock } from "../finder/dates";
import { KINDS as FILE_KINDS, kindOf } from "../finder/model";
import { folderWords } from "../finder/Results";
import { parentPath } from "../policy";
import { leafOf, momentOf, whatWords, type Kind, type Row } from "./model";

const ICON = Object.fromEntries(FILE_KINDS.map((k) => [k.id, k.icon]));
/** What happened, as a small sign beside the words that say it. */
const SIGN: Record<Kind, string> = { added: "plus", touched: "clock", changed: "edit", moved: "move", gone: "x" };
const HEAD = 32, ITEM = 48, SPARE = 320;
const textScale = () => { const n = Number.parseFloat(getComputedStyle(document.documentElement).getPropertyValue("--text-scale")); return n > 0.5 && n < 3 ? n : 1; };
export const optionId = (id: string, path: string) => `${id}-${path}`;

export function NewList({ id, rows, root, cursor, moved, open, clock, onPick, onKey }: {
  id: string; rows: readonly Row[]; root: string; cursor?: string;
  /** Counts up when the keys moved the cursor: it is brought into sight then, and only then. */
  moved: number; open: string | null; clock: Clock; onPick: (change: Extract<Row, { t: "item" }>["change"]) => void; onKey: (e: KeyboardEvent) => void;
}) {
  const box = useRef<HTMLDivElement>(null), [view, setView] = useState({ top: 0, height: 600 }), [scale] = useState(textScale);
  const { tops, total, places } = useMemo(() => {
    const tops: number[] = [], places = new Map<string, number>();
    let total = 0;
    rows.forEach((row, i) => { tops.push(total); if (row.t === "item") places.set(row.change.path, i); total += Math.round((row.t === "head" ? HEAD : ITEM) * scale); });
    return { tops, total, places };
  }, [rows, scale]);
  const rowAt = (y: number) => { let lo = 0, hi = tops.length - 1; while (lo < hi) { const mid = (lo + hi + 1) >> 1; if ((tops[mid] ?? 0) <= y) lo = mid; else hi = mid - 1; } return lo; };
  const look = useCallback(() => { const el = box.current; if (el) setView((v) => v.top === el.scrollTop && v.height === (el.clientHeight || 600) ? v : { top: el.scrollTop, height: el.clientHeight || 600 }); }, []);
  useLayoutEffect(() => {
    look();
    const el = box.current;
    if (!el || typeof ResizeObserver === "undefined") return;
    const watch = new ResizeObserver(look);
    watch.observe(el);
    return () => watch.disconnect();
  }, []);
  useLayoutEffect(look, [tops]);
  useLayoutEffect(() => {
    const el = box.current, i = cursor === undefined ? undefined : places.get(cursor);
    if (!el || i === undefined || !moved) return;
    const height = el.clientHeight || 600, top = tops[rows[i - 1]?.t === "head" ? i - 1 : i] ?? 0, bottom = tops[i + 1] ?? total;
    if (top < el.scrollTop) el.scrollTop = top; else if (bottom > el.scrollTop + height) el.scrollTop = bottom - height;
    look();
  }, [moved]);
  useScrollEdges(box, `${total}`);

  const from = rowAt(Math.max(0, view.top - SPARE)), to = rowAt(view.top + view.height + SPARE), drawn: number[] = [], at = cursor === undefined ? undefined : places.get(cursor);
  for (let i = from; i <= to && i < rows.length; i++) drawn.push(i);
  if (at !== undefined && (at < from || at > to)) drawn.push(at);
  const headsBefore = useMemo(() => { let heads = 0; return rows.map((r) => r.t === "head" ? heads++ : heads); }, [rows]);
  return <div ref={box} class="finder-list fresh-list mini-scroll-fade" id={id} role="listbox" aria-label="What is new, by day" tabIndex={0} aria-activedescendant={at === undefined || cursor === undefined ? undefined : optionId(id, cursor)} onScroll={look} onKeyDown={onKey}>
    <div class="finder-room" role="presentation" style={{ height: total }}>
      {drawn.map((i) => {
        const row = rows[i], style = { top: tops[i], height: (tops[i + 1] ?? total) - (tops[i] ?? 0) };
        if (!row) return null;
        if (row.t === "head") return <div key={`head:${row.key}`} class="finder-head-row" role="presentation" style={style}><span>{row.label}</span><span class="num">{row.count.toLocaleString("en-US")}</span></div>;
        const c = row.change, name = leafOf(c.path), moment = momentOf(c), where = parentPath(c.path) === root ? "" : folderWords(c.path, root, []);
        return <button key={c.path} type="button" id={optionId(id, c.path)} role="option" tabIndex={-1} aria-selected={cursor === c.path} aria-current={open === c.path || undefined} aria-setsize={places.size} aria-posinset={i - (headsBefore[i] ?? 0) + 1}
          class={`finder-row fresh-row${cursor === c.path ? " at" : ""}${open === c.path && c.kind !== "gone" ? " open" : ""}${c.kind === "gone" ? " lost" : ""}`} style={style} title={c.path}
          onPointerDown={(e) => e.preventDefault()} onMouseDown={(e) => e.preventDefault()} onClick={() => { box.current?.focus({ preventScroll: true }); onPick(c); }}>
          <span class={`ficon tone-${fileTone({ kind: c.dir ? "dir" : "file", name })}`} aria-hidden="true"><Icon name={c.dir ? "folder" : ICON[kindOf(name)] ?? "file"} size={14} /></span>
          <span class="finder-what">
            <bdi class="finder-name">{name}</bdi>
            <span class="finder-where fresh-what"><span class="fresh-sign" data-kind={c.kind}><Icon name={SIGN[c.kind]} size={11} /></span><bdi>{whatWords(c, formatBytes, root)}</bdi></span>
          </span>
          <span class="finder-facts">{moment !== undefined ? <span title={`File dated ${new Date(moment).toLocaleString()}`}>{new Date(moment).toLocaleTimeString(clock.locale, { hour: "numeric", minute: "2-digit" })}</span> : null}{where && <bdi class="fresh-folder">{where}</bdi>}</span>
        </button>;
      })}
    </div>
  </div>;
}
