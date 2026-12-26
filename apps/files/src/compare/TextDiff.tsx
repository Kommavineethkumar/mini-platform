// What differs between two texts, drawn line by line, and the way from one difference to the next. Compare two files draws with it
// (CompareSheet.tsx), and so does what changed since the last commit (../changed). Two columns when there is room, else one.
import { Fragment, type RefObject } from "preact";
import { useLayoutEffect, useMemo, useRef, useState } from "preact/hooks";
import { Icon, useMakesRoom } from "@mini/kit";
import { plural, stretches, type Piece, type Row, type Stretch } from "./compare";
import "./compare.css";

/** Rows drawn at first, and with each "Show more". */
const DRAWN = 1200;
/** What a screen reader calls each side, inside a sentence: "the older file". */
export interface Names { left: string; right: string }

const Words = ({ pieces, as: Tag }: { pieces: Piece[]; as: "del" | "ins" }) => <>{pieces.map((p, i) => p.on ? <Tag key={i}>{p.text}</Tag> : <Fragment key={i}>{p.text}</Fragment>)}</>;

function Line({ row, names }: { row: Row; names: Names }) {
  if (row.kind === "same") return <div class="cmp-row">
    <span class="cmp-n" aria-hidden="true">{row.a}</span><span class="cmp-sign" aria-hidden="true" /><span class="cmp-t">{row.text}</span>
    <span class="cmp-n cmp-twin" aria-hidden="true">{row.b}</span><span class="cmp-sign cmp-twin" aria-hidden="true" /><span class="cmp-t cmp-twin" aria-hidden="true">{row.text}</span>
  </div>;
  const left = row.kind === "right" ? undefined : row.kind === "left" ? row.text : <Words pieces={row.left} as="del" />;
  const right = row.kind === "left" ? undefined : row.kind === "right" ? row.text : <Words pieces={row.right} as="ins" />;
  return <div class={`cmp-row differs ${row.kind}`}>
    {left === undefined ? <span class="cmp-none" aria-hidden="true" /> : <>
      <span class="cmp-n left" aria-hidden="true">{row.kind === "right" ? "" : row.a}</span><span class="cmp-sign left" aria-hidden="true">−</span><span class="cmp-t left"><span class="sr-only">{row.kind === "changed" ? `Changed. In ${names.left}: ` : `Only in ${names.left}: `}</span>{left}</span></>}
    {right === undefined ? <span class="cmp-none" aria-hidden="true" /> : <>
      <span class="cmp-n right" aria-hidden="true">{row.kind === "left" ? "" : row.b}</span><span class="cmp-sign right" aria-hidden="true">+</span><span class="cmp-t right"><span class="sr-only">{row.kind === "changed" ? `In ${names.right}: ` : `Only in ${names.right}: `}</span>{right}</span></>}
  </div>;
}

/** The part of the stretches that is drawn, cut after `limit` rows. A fold counts as one row while it is closed. */
export function cut<T>(parts: readonly Stretch<T>[], open: ReadonlySet<number>, limit: number): { parts: Stretch<T>[]; more: number } {
  const out: Stretch<T>[] = [];
  let room = limit, more = 0;
  for (const part of parts) {
    const closed = part.kind === "fold" && !open.has(part.from);
    if (room <= 0) { more += part.rows.length; continue; }
    if (closed || part.rows.length <= room) { out.push(part); room -= closed ? 1 : part.rows.length; }
    else { out.push({ ...part, rows: part.rows.slice(0, room) }); more += part.rows.length - room; room = 0; }
  }
  return { parts: out, more };
}

export interface Views { at: number; open: ReadonlySet<number>; onOpen: (from: number) => void; limit: number; onMore: () => void }

/** Two texts, line by line. */
export function TextDiff({ rows, names, at, open, onOpen, limit, onMore }: { rows: Row[]; names: Names } & Views) {
  const all = useMemo(() => stretches(rows, (row) => row.kind === "same"), [rows]);
  const { parts, more } = cut(all, open, limit);
  // Equal lines a press shows come in where their button stood, and what is under them makes room.
  const box = useRef<HTMLDivElement>(null), last = [...open].at(-1);
  useMakesRoom(box, [...open].join(" "), `:scope > [data-from="${last}"]`);
  // A file that came or went whole has nothing to stand beside: half the pane was an empty column.
  const alone = useMemo(() => rows.length > 0 && (rows.every((row) => row.kind === "right") || rows.every((row) => row.kind === "left")), [rows]);
  return <div ref={box} class={`cmp-text${alone ? " alone" : ""}`}>
    {parts.map((part) => part.kind === "fold" && !open.has(part.from)
      ? <button key={part.from} type="button" class="cmp-fold" onClick={() => onOpen(part.from)}><Icon name="down" size={12} />Show {plural(part.rows.length, "equal line")}</button>
      : <div key={part.from} data-from={part.from} tabIndex={-1} class={`cmp-part${part.kind === "place" ? " place" : ""}${part.kind === "place" && part.place === at ? " at" : ""}`}
        {...(part.kind === "place" ? { role: "group", "aria-label": `Difference ${part.place}`, "data-place": part.place } : {})}>{part.rows.map((row, i) => <Line key={i} row={row} names={names} />)}</div>)}
    {more > 0 && <button type="button" class="cmp-fold" onClick={onMore}><Icon name="down" size={12} />Show more, {plural(more, "line")} left</button>}
  </div>;
}

export interface Places {
  /** The difference the keys are at, from 1; 0 before the first step. */
  at: number;
  go: (step: 1 | -1) => void;
  /** Other rows, or rows shown in another way: from the start again. */
  reset: () => void;
  views: Views;
}

/** Steps through the `count` differences of `rows`, which are drawn in `body`: only that box scrolls. */
export function usePlaces(body: RefObject<HTMLElement>, rows: readonly { kind: string }[], count: number): Places {
  const [at, setAt] = useState(0);
  const [open, setOpen] = useState<ReadonlySet<number>>(new Set());
  const [limit, setLimit] = useState(DRAWN);
  const want = useRef<{ place?: number; from?: number }>();
  const go = (step: 1 | -1) => {
    const next = Math.max(1, Math.min(count, at + step));
    if (!count || (next === at && at)) return;
    want.current = { place: next };
    setAt(next);
    // A place past what is drawn so far: draw up to it.
    for (let i = 0, seen = 0; i < rows.length; i++) if (rows[i]?.kind !== "same" && (i === 0 || rows[i - 1]?.kind === "same") && ++seen === next) { if (i >= limit) setLimit(i + DRAWN); break; }
  };
  useLayoutEffect(() => {
    const to = want.current, box = body.current;
    want.current = undefined;
    if (!to || !box) return;
    if (to.place !== undefined) {
      // Only the list itself scrolls: scrollIntoView would push the sheet's heading out of sight too.
      const place = box.querySelector(`[data-place="${to.place}"]`)?.getBoundingClientRect(), frame = box.getBoundingClientRect();
      if (place) box.scrollTop += place.top - frame.top - Math.max(48, (frame.height - place.height) / 3);
    }
    // The pressed button gave way to the lines, so the keyboard goes on from there.
    else if (to.from !== undefined) box.querySelector<HTMLElement>(`[data-from="${to.from}"]`)?.focus({ preventScroll: true });
  });
  return {
    at, go,
    reset: () => { setAt(0); setOpen(new Set()); setLimit(DRAWN); },
    views: { at, open, limit, onMore: () => setLimit((n) => n + DRAWN), onOpen: (from) => { want.current = { from }; setOpen((all) => new Set(all).add(from)); } },
  };
}
