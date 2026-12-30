// Working in a table on the board (table.ts has its cells, tableDraw.ts how it looks): the cell in hand, a range of cells, typing, the
// keys, adding, taking off, moving and sizing rows and columns, and cells to and from a spreadsheet. The board draws the table; this
// lays the controls over it, and only over the one table a person has stepped into. A table that is merely selected is a shape like any
// other: it is dragged, resized, joined and coloured as they are.
//
// Stepping in is a second click on a selected table, a double-click (which also starts typing), or Enter. Escape steps out again.
//
// The cell in hand and the far end of a range are kept by the keys of their row and column, not by number, so a row a teammate adds
// above does not put someone in another cell. Each change is worked out against the table as it is at that moment and writes only
// the cells or the row it is about; what was typed for a cell that a teammate changed meanwhile is handed back, never written over theirs.
import { Icon, IconButton, MenuItem, MenuSep, Popover } from "@mini/kit";
import type { ComponentChildren, JSX, RefObject } from "preact";
import { useEffect, useLayoutEffect, useRef, useState } from "preact/hooks";
import { hintText } from "./CommandMenu";
import { commands, needsEditable, type CommandContext } from "./commands";
import { isLocked } from "./layerFlags";
import { letterKey } from "./letterKey";
import type { BoxShape, DocOp, Fill, Shape, ShapeId } from "./model";
import { copyText } from "./navigation";
import { BAR_FILLS, fingerSized, inSight, placeBar, dockRoom, screenBounds } from "./recolour";
import { FILL_LABEL } from "./review";
import type { Layout } from "./spatial";
import {
  alignNow, cellAt, CELL_LINE, CELL_PAD, cellKey, cellText, cleared, COL_MIN, fillNow, fitWidth, inserted, layoutOf, moved, pasted, rangeOf, ROW_MIN, lettersWide, readCells, readMarkdown, removed, roomFor,
  TABLE_FULL, TABLE_MAX, tableBytes, tableHtml, tableOf, tableText, tidyCell, TITLE_H, tooLarge, withAlign, withCells, withFill, withHeading, withSize,
  type Axis, type CellAlign, type CellRange, type StoredTable, type Table,
} from "./table";
import type { LiveCell } from "./collab";
import { cellsFrom } from "./tablePaste";
import { wrapLines } from "./textLayout";
import type { Pt, Viewport } from "./tools";
import { apply, invert } from "./transform";
import "./table.css";

/** A cell by the keys of its row and column. */
interface Spot { row: string; col: string }
/** The table a person is in: the cell in hand, and the other end of the range when more than one is picked. */
interface Within { id: ShapeId; at: Spot; to: Spot }
/** What is being typed: a cell's words or the table's name, and what it said when the typing began. */
interface Typing { spot: Spot | null; was: string }

export interface TablesHost {
  /** The board is open and on screen: not loading, presented, or showing its history. */
  ready: boolean;
  readOnly: boolean;
  selection: readonly ShapeId[];
  layout(): Layout;
  vp: Viewport;
  stageRef: RefObject<HTMLElement>;
  canvas(): HTMLCanvasElement | null;
  /** Whether the pointer picks things now: the Select tool, nothing else under way. */
  picking(): boolean;
  commit(ops: DocOp[], extend?: boolean): boolean;
  /** The same for words a person typed: what could not be kept is handed back to them. */
  commitTyped(ops: DocOp[], text: string): void;
  /** Hand back words that a teammate's change got in the way of. */
  keepText(text: string, reason: "changed" | "removed"): void;
  setSelection(ids: ShapeId[]): void;
  travel(dir: "undo" | "redo"): void;
  /** Moves the board just enough to show this part of it. */
  show(box: { x: number; y: number; w: number; h: number }): void;
  copyTarget(): (() => boolean) | null;
  /** For a screen reader. */
  tell(text: string): void;
  say(text: string, ok: boolean): void;
  /** Tells the others on the board which cell this person is in. */
  here(cell: LiveCell | null): void;
}

export interface Tables {
  /** The controls over the table in hand, for the board's stage. */
  node: JSX.Element | null;
  /** The table a person is in; the board leaves its resize handles and its colour bar away then. */
  inside: ShapeId | null;
  /** Step into a table at a point of the board, or its first cell. `type`: and start typing there. False when it is no table. */
  open(id: ShapeId, at?: Pt | null, type?: boolean): boolean;
  /** The board's own press and release: a click on a table that was selected already steps into it. */
  press(e: PointerEvent, at: Pt, under: ShapeId | null): void;
  release(e: PointerEvent): void;
}

const LETTER = (i: number): string => (i < 26 ? String.fromCharCode(65 + i) : `A${String.fromCharCode(39 + i)}`);
/** The strips beside the cells that a row or a column is held by, and the space to the bars that add one, in screen pixels. */
const GRIP = 18, GAP = 4;
const count = (n: number, one: string): string => (n === 1 ? one : `${n} ${one}s`);

const ALIGN_ICON: Record<CellAlign, JSX.Element> = {
  left: <path d="M2.5 4h11M2.5 8h7M2.5 12h9" />, center: <path d="M2.5 4h11M4.5 8h7M3.5 12h9" />, right: <path d="M2.5 4h11M6.5 8h7M4.5 12h9" />,
};
const Glyph = ({ children }: { children: ComponentChildren }) => <svg width="16" height="16" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">{children}</svg>;

/** Follows a press until it is let go: `move` for each step, `end` once, with whether it was let go and not broken off. */
function follow(e: PointerEvent, move: (e: PointerEvent) => void, end: (e: PointerEvent, kept: boolean) => void): void {
  const win = (e.currentTarget as Element).ownerDocument.defaultView ?? window, id = e.pointerId;
  const on = (x: PointerEvent) => { if (x.pointerId === id) move(x); };
  const stop = (x: PointerEvent, kept: boolean) => { if (x.pointerId !== id) return; win.removeEventListener("pointermove", on); win.removeEventListener("pointerup", up); win.removeEventListener("pointercancel", off); end(x, kept); };
  const up = (x: PointerEvent) => stop(x, true), off = (x: PointerEvent) => stop(x, false);
  win.addEventListener("pointermove", on); win.addEventListener("pointerup", up); win.addEventListener("pointercancel", off);
}

export function useTables(host: TablesHost): Tables {
  const live = useRef(host);
  live.current = host;
  const [within, setWithin] = useState<Within | null>(null);
  const [typing, setTyping] = useState<Typing | null>(null);
  const [draft, setDraft] = useState("");
  const now = useRef({ within, typing, draft });
  now.current = { within, typing, draft };
  const field = useRef<HTMLTextAreaElement>(null);
  const [menu, setMenu] = useState<{ x: number; y: number; all: boolean } | null>(null);
  const [pop, setPop] = useState<{ what: "fill" | "align"; x: number; y: number } | null>(null);
  /** A row or column in hand, or an edge being pulled: where the line that says so stands, in the table's own units. */
  const [hand, setHand] = useState<{ kind: "move" | "size"; axis: Axis; line: number; from?: number; to?: number } | null>(null);
  const finger = useRef(false), lastTap = useRef<{ key: string; at: number } | null>(null), composing = useRef(false);

  const shapeOf = (id: ShapeId | undefined): { s: BoxShape; t: Table } | null => {
    const s = id === undefined ? undefined : live.current.layout().doc.get(id) as BoxShape | undefined, t = tableOf(s);
    return s && t ? { s, t } : null;
  };
  const indexOf = (t: Table, x: Spot) => ({ r: t.rows.findIndex((r) => r.id === x.row), c: t.cols.findIndex((c) => c.id === x.col) });
  const spotAt = (t: Table, r: number, c: number): Spot => ({ row: t.rows[Math.max(0, Math.min(r, t.rows.length - 1))]!.id, col: t.cols[Math.max(0, Math.min(c, t.cols.length - 1))]!.id });
  /** The range in hand by number. */
  const rangeIn = (t: Table, w: Within): CellRange => { const a = indexOf(t, w.at), b = indexOf(t, w.to), ok = (x: { r: number; c: number }) => ({ r: Math.max(0, x.r), c: Math.max(0, x.c) }); return rangeOf(ok(a), ok(b)); };

  const nameCell = (t: Table, r: number, c: number): string => {
    const text = cellText(t, t.rows[r]!.id, t.cols[c]!.id), head = t.head && r > 0 ? cellText(t, t.rows[0]!.id, t.cols[c]!.id) : "";
    return `${head || `Column ${LETTER(c)}`}, row ${r + 1}${text ? `: ${text}` : ", empty"}`;
  };

  /** Writes a changed table as one undo step. */
  const write = (id: ShapeId, table: StoredTable | null, extend = false): boolean => {
    const h = live.current, cur = shapeOf(id);
    if (!table || !cur || h.readOnly || table === cur.t.raw) return false;
    if (tooLarge(table) && tableBytes(table) > tableBytes(cur.t.raw)) { h.say(TABLE_FULL, false); return false; }
    return h.commit([{ op: "update", id, patch: { table } as Partial<Shape> }], extend);
  };

  /** Ends the typing and keeps what was typed. Safe to call when nothing is typed. */
  const finish = (): void => {
    const { within: w, typing: y, draft: text } = now.current, h = live.current;
    if (!y) return;
    now.current = { within: w, typing: null, draft: "" };
    setTyping(null); setDraft("");
    const id = w?.id, cur = shapeOf(id);
    if (!id || (y.spot ? tidyCell(text) === y.was : text.trim() === y.was)) return;
    if (!cur || (y.spot && (!cur.t.raw.rows[y.spot.row] || !cur.t.raw.cols[y.spot.col]))) { if (text.trim()) h.keepText(text, "removed"); return; }
    if (h.readOnly) { h.keepText(text, "changed"); return; }
    if (!y.spot) {
      const name = text.trim().replace(/\s+/g, " ").slice(0, 200);
      if ((cur.s.text ?? "").trim() !== y.was) { h.keepText(name, "changed"); return; }
      h.commitTyped([{ op: "update", id, patch: { text: name || undefined } as Partial<Shape> }], name);
      return;
    }
    const latest = cellText(cur.t, y.spot.row, y.spot.col), words = tidyCell(text);
    if (latest === words) return;
    if (latest !== y.was) { h.keepText(text, "changed"); return; }
    const table = withCells(cur.t, [[cellKey(y.spot.row, y.spot.col), words]]);
    if (tooLarge(table)) { h.say(TABLE_FULL, false); h.keepText(text, "changed"); return; }
    h.commitTyped([{ op: "update", id, patch: { table } as Partial<Shape> }], words);
  };
  const drop = () => { now.current = { ...now.current, typing: null, draft: "" }; setTyping(null); setDraft(""); };

  const go = (w: Within | null): void => {
    if (now.current.typing) finish();
    now.current = { ...now.current, within: w };
    setWithin(w);
  };
  const type = (spot: Spot | null, first?: string): void => {
    const w = now.current.within, cur = shapeOf(w?.id);
    if (!w || !cur || live.current.readOnly) return;
    const was = spot ? cellText(cur.t, spot.row, spot.col) : (cur.s.text ?? "").trim(), text = first ?? was;
    now.current = { within: spot ? { ...w, at: spot, to: spot } : w, typing: { spot, was }, draft: text };
    if (spot) setWithin({ ...w, at: spot, to: spot });
    setTyping({ spot, was }); setDraft(text);
  };

  /** Puts cell (r, c) in hand, or with `extend` makes it the far end of the range, and brings it into sight. */
  const pick = (r: number, c: number, extend = false): void => {
    const w = now.current.within, cur = shapeOf(w?.id);
    if (!w || !cur) return;
    const to = spotAt(cur.t, r, c);
    go({ id: w.id, at: extend ? w.at : to, to });
    reveal(cur.s, cur.t, to);
  };
  const reveal = (s: BoxShape, t: Table, x: Spot): void => {
    const h = live.current, w = now.current.within, m = w && h.layout().transform(w.id);
    if (!m) return;
    const l = layoutOf(s, t), { r, c } = indexOf(t, x), a = apply(m, { x: l.xs[c]!, y: l.ys[r]! }), b = apply(m, { x: l.xs[c + 1]!, y: l.ys[r + 1]! });
    h.show({ x: Math.min(a.x, b.x), y: Math.min(a.y, b.y), w: Math.abs(b.x - a.x), h: Math.abs(b.y - a.y) });
  };

  const open = (id: ShapeId, at?: Pt | null, start = false): boolean => {
    const h = live.current, cur = shapeOf(id), m = h.layout().transform(id);
    if (!cur || !m) return false;
    if (isLocked(cur.s)) return true;
    const p = at ? apply(invert(m), at) : null, l = layoutOf(cur.s, cur.t), hit = p ? cellAt(l, p.x, p.y) : { r: 0, c: 0 };
    if (h.selection.length !== 1 || h.selection[0] !== id) h.setSelection([id]);
    const spot = spotAt(cur.t, hit?.r ?? 0, hit?.c ?? 0);
    go({ id, at: spot, to: spot });
    if (start && !h.readOnly) type(hit ? spot : null);
    return true;
  };

  // A click that did not move, on a table that was the one selected shape when it began.
  const pressed = useRef<{ id: ShapeId; at: Pt; x: number; y: number; pointer: number } | null>(null);
  const press = (e: PointerEvent, at: Pt, under: ShapeId | null): void => {
    const h = live.current, [only, more] = h.selection;
    finger.current = e.pointerType === "touch";
    pressed.current = h.ready && e.button === 0 && !e.shiftKey && !e.altKey && !e.metaKey && !e.ctrlKey && h.picking() && only && !more && under === only && shapeOf(only) ? { id: only, at, x: e.clientX, y: e.clientY, pointer: e.pointerId } : null;
  };
  const release = (e: PointerEvent): void => {
    const p = pressed.current;
    pressed.current = null;
    if (!p || p.pointer !== e.pointerId || e.type === "pointercancel" || Math.hypot(e.clientX - p.x, e.clientY - p.y) > 4) return;
    if (live.current.selection.length === 1 && live.current.selection[0] === p.id) { open(p.id, p.at); const w = now.current.within; if (w) lastTap.current = { key: cellKey(w.at.row, w.at.col), at: Date.now() }; }
  };

  // ------------------------------------------------------------------ what can be done with the range

  const act = (f: (cur: { s: BoxShape; t: Table }, g: CellRange, w: Within) => void) => (): void => { finish(); const w = now.current.within, cur = shapeOf(w?.id); if (w && cur && !live.current.readOnly) f(cur, rangeIn(cur.t, w), w); };
  const add = (axis: Axis, where: "before" | "after" | "end") => act(({ t }, g, w) => {
    const from = axis === "rows" ? g.r0 : g.c0, to = axis === "rows" ? g.r1 : g.c1, n = where === "end" ? 1 : to - from + 1, at = where === "end" ? t[axis].length : where === "before" ? from : to + 1;
    if (!roomFor(t, axis, n)) { live.current.say(TABLE_FULL, false); return; }
    const made = inserted(t, axis, at, n);
    if (!write(w.id, made.table)) return;
    const first = made.ids[0]!, last = made.ids[made.ids.length - 1]!;
    // The new row or column is in hand, at the cell a person would fill in first.
    go(axis === "rows" ? { id: w.id, at: { row: first, col: spotAt(t, 0, where === "end" ? 0 : g.c0).col }, to: { row: first, col: spotAt(t, 0, where === "end" ? 0 : g.c0).col } }
      : { id: w.id, at: { row: spotAt(t, 0, 0).row, col: where === "before" ? first : last }, to: { row: spotAt(t, 0, 0).row, col: where === "before" ? first : last } });
    live.current.tell(`${count(n, axis === "rows" ? "row" : "column")} added.`);
  });
  const take = (axis: Axis) => act(({ t }, g, w) => {
    const from = axis === "rows" ? g.r0 : g.c0, to = axis === "rows" ? g.r1 : g.c1, table = removed(t, axis, from, to);
    if (!table) { live.current.say(`A table keeps at least one ${axis === "rows" ? "row" : "column"}. Delete the table to take it all off.`, false); return; }
    // The one that takes its place is in hand next; worked out before the write, as the cell in hand goes with it.
    const left = t[axis].filter((_, i) => i < from || i > to), next = left[Math.min(from, left.length - 1)]!.id;
    const spot = axis === "rows" ? { row: next, col: spotAt(t, 0, g.c0).col } : { row: spotAt(t, g.r0, 0).row, col: next };
    if (!write(w.id, table)) return;
    go({ id: w.id, at: spot, to: spot });
    live.current.tell(`${count(to - from + 1, axis === "rows" ? "row" : "column")} deleted.`);
  });
  const shift = (axis: Axis, by: -1 | 1) => act(({ t }, g, w) => {
    const from = axis === "rows" ? g.r0 : g.c0, to = axis === "rows" ? g.r1 : g.c1;
    if (write(w.id, moved(t, axis, from, to, by < 0 ? from - 1 : to + 2))) live.current.tell(`Moved ${axis === "rows" ? (by < 0 ? "up" : "down") : by < 0 ? "left" : "right"}.`);
  });
  const paint = (fill: Fill | null) => act(({ t }, g, w) => { if (write(w.id, withFill(t, g, fill))) live.current.tell(`Colour changed to ${fill ? FILL_LABEL[fill] : "none"}.`); });
  const align = (a: CellAlign) => act(({ t }, g, w) => { if (write(w.id, withAlign(t, g, a))) live.current.tell(`Aligned ${a === "center" ? "to the middle" : a}.`); });
  const heading = (which: "head" | "side") => act(({ t }, _, w) => { if (write(w.id, withHeading(t, which, !t[which]))) live.current.tell(`${which === "head" ? "Heading row" : "Heading column"} ${t[which] ? "off" : "on"}.`); });
  const clear = act(({ t }, g, w) => { if (write(w.id, cleared(t, g))) live.current.tell("Cleared."); });
  const fitWords = (cols?: readonly number[]) => act(({ s, t }, g, w) => {
    const px = layoutOf(s, t).px;
    let raw = t.raw;
    for (const c of cols ?? Array.from({ length: g.c1 - g.c0 + 1 }, (_, i) => g.c0 + i)) { const id = t.cols[c]?.id; if (id) raw = withSize({ ...t, raw }, "cols", [id], fitWidth(t, c, px)); }
    write(w.id, raw);
  });
  const grow = (axis: Axis, by: number) => act(({ s, t }, g, w) => {
    const l = layoutOf(s, t), edges = axis === "cols" ? l.xs : l.ys, from = axis === "cols" ? g.c0 : g.r0, to = axis === "cols" ? g.c1 : g.r1;
    let raw = t.raw;
    for (let i = from; i <= to; i++) raw = withSize({ ...t, raw }, axis, [t[axis][i]!.id], edges[i + 1]! - edges[i]! + by);
    write(w.id, raw);
  });

  const put = (rows: readonly (readonly string[])[]): void => {
    const w = now.current.within, cur = shapeOf(w?.id), h = live.current;
    if (!w || !cur || h.readOnly) return;
    const done = pasted(cur.t, rangeIn(cur.t, w), rows);
    if (!done) { h.say(TABLE_FULL, false); return; }
    if (!write(w.id, done.table)) return;
    const next = shapeOf(w.id)?.t ?? cur.t, g = done.range;
    go({ id: w.id, at: spotAt(next, g.r0, g.c0), to: spotAt(next, g.r1, g.c1) });
    h.tell(`Pasted ${count((g.r1 - g.r0 + 1) * (g.c1 - g.c0 + 1), "cell")}.`);
  };
  const onCopy = (e: ClipboardEvent): void => {
    const w = now.current.within, cur = shapeOf(w?.id);
    if (now.current.typing || !w || !cur || !e.clipboardData) return;
    e.preventDefault(); e.stopPropagation();
    const g = rangeIn(cur.t, w);
    e.clipboardData.setData("text/plain", tableText(cur.t, g));
    e.clipboardData.setData("text/html", tableHtml(cur.t, g));
    if (e.type === "cut" && !live.current.readOnly) clear();
    live.current.tell(`${e.type === "cut" ? "Cut" : "Copied"} ${count((g.r1 - g.r0 + 1) * (g.c1 - g.c0 + 1), "cell")}.`);
  };
  const onPaste = (e: ClipboardEvent): void => {
    if (now.current.typing || !e.clipboardData) return;
    e.preventDefault(); e.stopPropagation();
    const text = e.clipboardData.getData("text/plain");
    const rows = cellsFrom(e.clipboardData) ?? (text ? readCells(text) : null);
    if (rows) put(rows);
  };
  const copyRange = (cut: boolean) => (): void => {
    finish();
    const w = now.current.within, cur = shapeOf(w?.id), target = live.current.copyTarget();
    if (!w || !cur || !target) return;
    const g = rangeIn(cur.t, w);
    void copyText(tableText(cur.t, g), target).then((ok) => {
      if (!target()) return;
      if (ok && cut) clear();
      live.current.say(ok ? `${cut ? "Cut" : "Copied"} ${count((g.r1 - g.r0 + 1) * (g.c1 - g.c0 + 1), "cell")}.` : "Could not copy here: the clipboard was refused.", ok);
    });
  };
  const pasteHere = (): void => {
    const refused = () => live.current.say(`Could not read the clipboard here. Press ${hintText("Mod+V")} instead.`, false);
    if (!navigator.clipboard?.readText) { refused(); return; }
    const w = now.current.within;
    navigator.clipboard.readText().then((text) => { if (text && now.current.within === w) put(readMarkdown(text) ?? readCells(text)); }, refused);
  };

  // ------------------------------------------------------------------ keys

  const leave = (): void => { go(null); live.current.canvas()?.focus({ preventScroll: true }); };
  const onKey = (e: KeyboardEvent & { currentTarget: HTMLTextAreaElement }): void => {
    if (composing.current || e.isComposing || e.keyCode === 229) return;
    const w = now.current.within, y = now.current.typing, cur = shapeOf(w?.id);
    if (!w || !cur) return;
    const { t } = cur, mod = e.metaKey || e.ctrlKey, at = indexOf(t, w.to), here = indexOf(t, w.at), stop = () => { e.preventDefault(); e.stopPropagation(); };
    if (e.key === "Escape") { stop(); if (y) drop(); else leave(); return; }
    if (y) {
      // The arrows, Home and End move in the words; Shift+Enter is a new line in the cell.
      if (e.key === "Enter" && !e.shiftKey && !e.altKey) { stop(); finish(); if (y.spot && here.r < t.rows.length - 1) pick(here.r + 1, here.c); }
      else if (e.key === "Tab" && !mod && !e.altKey) { stop(); if (y.spot) tab(t, here, e.shiftKey); else finish(); }
      return;
    }
    if (mod && !e.altKey && letterKey(e) === "z") { stop(); live.current.travel(e.shiftKey ? "redo" : "undo"); return; }
    if (mod && !e.altKey && letterKey(e) === "y") { stop(); live.current.travel("redo"); return; }
    if (mod && !e.altKey && !e.shiftKey && letterKey(e) === "a") { stop(); go({ id: w.id, at: spotAt(t, 0, 0), to: spotAt(t, t.rows.length - 1, t.cols.length - 1) }); return; }
    const step = ({ ArrowUp: [-1, 0], ArrowDown: [1, 0], ArrowLeft: [0, -1], ArrowRight: [0, 1] } as Record<string, [number, number]>)[e.key];
    if (step) {
      stop();
      const [dr, dc] = step;
      if (e.altKey && !mod && !e.shiftKey) { if (!live.current.readOnly) shift(dr ? "rows" : "cols", (dr || dc) as -1 | 1)(); return; }
      if (mod && e.shiftKey) { if (!live.current.readOnly) grow(dr ? "rows" : "cols", (dr || dc) * 10)(); return; }
      const far = mod ? { r: dr < 0 ? 0 : dr > 0 ? t.rows.length - 1 : at.r, c: dc < 0 ? 0 : dc > 0 ? t.cols.length - 1 : at.c } : { r: at.r + dr, c: at.c + dc };
      pick(far.r, far.c, e.shiftKey);
      return;
    }
    if (e.key === "Home" || e.key === "End") { stop(); const end = e.key === "End"; pick(mod ? (end ? t.rows.length - 1 : 0) : at.r, end ? t.cols.length - 1 : 0, e.shiftKey); return; }
    if (e.key === "Tab" && !mod && !e.altKey) { stop(); tab(t, here, e.shiftKey); return; }
    if ((e.key === "Enter" || e.key === "F2") && !mod && !e.altKey) { stop(); if (e.shiftKey) pick(here.r - 1, here.c); else type(w.at); return; }
    if (e.key === "Delete" || e.key === "Backspace") { stop(); if (!live.current.readOnly) clear(); return; }
    if ((e.shiftKey && e.key === "F10") || e.key === "ContextMenu") { stop(); const r = e.currentTarget.getBoundingClientRect(); setMenu({ x: r.left + 12, y: r.bottom + 4, all: false }); return; }
    if (live.current.readOnly && !mod && e.key.length === 1) stop();
    // Any other key without a modifier is a letter: it lands in the empty field, and `onInput` begins the typing with it.
  };
  /** Tab goes on to the next cell and past the last one into a new row; back, it stops at the first. */
  const tab = (t: Table, here: { r: number; c: number }, back: boolean): void => {
    finish();
    const i = here.r * t.cols.length + here.c + (back ? -1 : 1);
    if (i < 0) return;
    if (i < t.rows.length * t.cols.length) { pick(Math.floor(i / t.cols.length), i % t.cols.length); return; }
    if (live.current.readOnly) return;
    add("rows", "end")();
  };

  // The table went, or something else was selected: what was being typed is kept, and the controls go.
  const on = within && host.ready && host.selection.length === 1 && host.selection[0] === within.id ? shapeOf(within.id) : null;
  const gone = !!within && !on;
  useEffect(() => { if (gone) go(null); }, [gone]);
  // A row or a column in hand was taken off by someone else: the nearest cell is in hand instead.
  useEffect(() => {
    if (!within || !on) return;
    const { t } = on, lost = (x: Spot) => !t.rows.some((r) => r.id === x.row) || !t.cols.some((c) => c.id === x.col);
    if (lost(within.at) || lost(within.to)) { const g = rangeIn(t, within), spot = spotAt(t, g.r0, g.c0); go({ id: within.id, at: spot, to: spot }); }
  });
  // The field has the keyboard for as long as someone is in the table, and has it again after a press on its bar.
  useLayoutEffect(() => { if (within && on && field.current && !menu && !pop) field.current.focus({ preventScroll: true }); }, [within, typing, menu, pop, !!on]);
  // It is as tall as what is typed, over the cells below, until the row makes room.
  useLayoutEffect(() => { const el = field.current; if (typing && el) { el.style.height = "auto"; el.style.height = `${el.scrollHeight}px`; } }, [typing, draft, host.vp.zoom]);
  useLayoutEffect(() => { const el = field.current; if (typing && el) { const n = el.value.length; el.setSelectionRange(n, n); } }, [typing]);

  // Teammates see which cell someone is in, and that they are typing.
  const hereCell = within && on && (!typing || typing.spot) ? cellKey(within.to.row, within.to.col) : null;
  useEffect(() => { live.current.here(within && hereCell ? { id: within.id, cell: hereCell, ...(typing ? { typing: true } : {}) } : null); }, [within?.id, hereCell, !!typing]);
  useEffect(() => () => live.current.here(null), []);

  // ------------------------------------------------------------------ commands

  const acts = useRef({ add, take, fitWords, heading, shift, open });
  acts.current = { add, take, fitWords, heading, shift, open };
  useEffect(() => {
    const one = (c: CommandContext): ShapeId | null => { const id = c.selection.length === 1 ? c.selection[0] as ShapeId : null; return id && tableOf(c.doc.get(id) as BoxShape | undefined) && !c.presenting ? id : null; };
    const can = (c: CommandContext) => needsEditable(c) && !!one(c);
    /** From the command menu a person may not be in the table yet: the last row or column is meant then. */
    const inside = (c: CommandContext, f: () => void) => { const id = one(c); if (!id) return; if (now.current.within?.id !== id) acts.current.open(id); f(); };
    const undo = [
      commands.register({ id: "table.cells", label: "Edit the cells of this table", shortcut: "Enter", keywords: ["table", "type", "cell"], enabled: (c) => !!one(c), run: (c) => inside(c, () => {}) }),
      commands.register({ id: "table.row", label: "Add a row", keywords: ["table", "insert", "line"], enabled: can, run: (c) => inside(c, () => acts.current.add("rows", "end")()) }),
      commands.register({ id: "table.column", label: "Add a column", keywords: ["table", "insert"], enabled: can, run: (c) => inside(c, () => acts.current.add("cols", "end")()) }),
      commands.register({ id: "table.head", label: "Heading row on or off", keywords: ["table", "header", "title"], enabled: can, run: (c) => inside(c, () => acts.current.heading("head")()) }),
      commands.register({ id: "table.side", label: "Heading column on or off", keywords: ["table", "header", "first column"], enabled: can, run: (c) => inside(c, () => acts.current.heading("side")()) }),
    ];
    return () => { for (const u of undo) u(); };
  }, []);

  // ------------------------------------------------------------------ on screen

  const node = within && on ? view(within, on) : null;

  function view(w: Within, { s, t }: { s: BoxShape; t: Table }): JSX.Element | null {
    const h = host, m = h.layout().transform(w.id), stage = h.stageRef.current;
    if (!m || !stage) return null;
    const z = h.vp.zoom, l = layoutOf(s, t), a = indexOf(t, w.at), g = rangeIn(t, w), many = g.r0 !== g.r1 || g.c0 !== g.c1, can = !h.readOnly;
    if (a.r < 0 || a.c < 0) return null;
    /** A place in the table for a pointer: its own units, whatever turns it. */
    const local = (e: MouseEvent): Pt => { const b = (h.canvas() ?? stage).getBoundingClientRect(), v = live.current.vp; return apply(invert(m), { x: v.x + (e.clientX - b.left) / v.zoom, y: v.y + (e.clientY - b.top) / v.zoom }); };
    const cellUnder = (e: MouseEvent) => { const p = local(e); return cellAt(l, p.x, p.y); };
    const box = (x0: number, y0: number, x1: number, y1: number) => ({ left: x0 * z, top: y0 * z, width: (x1 - x0) * z, height: (y1 - y0) * z });

    const downOnCells = (e: PointerEvent) => {
      if (e.button === 1) return;
      const hit = cellUnder(e);
      e.preventDefault(); e.stopPropagation();
      finger.current = e.pointerType === "touch";
      if (!hit) { if (e.button === 0) { finish(); type(null); } return; }
      const spot = spotAt(t, hit.r, hit.c), key = cellKey(spot.row, spot.col), typed = now.current.typing?.spot;
      if (e.button === 2) { if (hit.r < g.r0 || hit.r > g.r1 || hit.c < g.c0 || hit.c > g.c1) pick(hit.r, hit.c); return; }
      if (typed && cellKey(typed.row, typed.col) === key) return;
      // A second press on the cell in hand types in it: quickly with a mouse, any time with a finger, which has no other way.
      const last = lastTap.current, again = last?.key === key && (finger.current || Date.now() - last.at < 450);
      lastTap.current = { key, at: Date.now() };
      if (again && !e.shiftKey && can) { finish(); type(spot); return; }
      pick(hit.r, hit.c, e.shiftKey);
      let far = key;
      follow(e, (x) => {
        const to = cellUnder(x);
        if (!to) return;
        const next = spotAt(t, to.r, to.c), k = cellKey(next.row, next.col);
        if (k === far) return;
        far = k; lastTap.current = null;
        const cur = now.current.within;
        if (cur) go({ ...cur, to: next });
      }, () => {});
    };

    /** A press on a row's or a column's grip picks all of it; pulled along, it takes them to another place. */
    const hold = (axis: Axis, i: number) => (e: PointerEvent) => {
      if (e.button === 1) return;
      e.preventDefault(); e.stopPropagation();
      const rows = axis === "rows", edges = rows ? l.ys : l.xs, whole = rows ? g.c0 === 0 && g.c1 === t.cols.length - 1 : g.r0 === 0 && g.r1 === t.rows.length - 1;
      const inHand = whole && i >= (rows ? g.r0 : g.c0) && i <= (rows ? g.r1 : g.c1), from = inHand ? (rows ? g.r0 : g.c0) : i, to = inHand ? (rows ? g.r1 : g.c1) : i;
      const all = (x: number, y: number) => go(rows ? { id: w.id, at: spotAt(t, x, 0), to: spotAt(t, y, t.cols.length - 1) } : { id: w.id, at: spotAt(t, 0, x), to: spotAt(t, t.rows.length - 1, y) });
      if (e.button === 2) { if (!inHand) all(i, i); setMenu({ x: e.clientX, y: e.clientY, all: false }); return; }
      if (e.shiftKey) { const first = rows ? a.r : a.c; go(rows ? { id: w.id, at: spotAt(t, first, 0), to: spotAt(t, i, t.cols.length - 1) } : { id: w.id, at: spotAt(t, 0, first), to: spotAt(t, t.rows.length - 1, i) }); return; }
      if (!inHand) all(i, i);
      if (!can) return;
      const x0 = e.clientX, y0 = e.clientY;
      let at: number | null = null;
      follow(e, (x) => {
        if (at === null && Math.hypot(x.clientX - x0, x.clientY - y0) < 5) return;
        const p = local(x), v = rows ? p.y : p.x;
        at = 0;
        while (at < edges.length - 1 && v > (edges[at]! + edges[at + 1]!) / 2) at++;
        setHand({ kind: "move", axis, line: edges[at]!, from: edges[from]!, to: edges[to + 1]! });
      }, (_, kept) => {
        setHand(null);
        const cur = shapeOf(w.id);
        if (at === null) { if (inHand) all(i, i); return; }
        if (!kept || !cur) return;
        // By key, against the table as it is now: a teammate may have added a row while this one was in the hand.
        const list = cur.t[axis], id = t[axis][from]?.id, lastId = t[axis][to]?.id, before = t[axis][at]?.id;
        const f = list.findIndex((q) => q.id === id), n = list.findIndex((q) => q.id === lastId), b = before === undefined ? list.length : list.findIndex((q) => q.id === before);
        if (f >= 0 && n >= f && b >= 0 && write(w.id, moved(cur.t, axis, f, n, b))) live.current.tell(`${count(n - f + 1, rows ? "row" : "column")} moved.`);
      });
    };

    /** The edge after row or column `i` pulled to make it larger or smaller; all that are picked whole go along. */
    const pull = (axis: Axis, i: number) => (e: PointerEvent) => {
      if (e.button !== 0) return;
      e.preventDefault(); e.stopPropagation();
      finish();
      const rows = axis === "rows", edges = rows ? l.ys : l.xs, p0 = local(e), start = edges[i + 1]! - edges[i]!, grab = (rows ? p0.y : p0.x) - edges[i + 1]!;
      const from = rows ? g.r0 : g.c0, to = rows ? g.r1 : g.c1, whole = rows ? g.c0 === 0 && g.c1 === t.cols.length - 1 : g.r0 === 0 && g.r1 === t.rows.length - 1;
      const ids = whole && i >= from && i <= to ? t[axis].slice(from, to + 1).map((x) => x.id) : [t[axis][i]!.id];
      let size: number | null = null;
      follow(e, (x) => { const p = local(x); size = Math.max(rows ? ROW_MIN : COL_MIN, (rows ? p.y : p.x) - grab - edges[i]!); setHand({ kind: "size", axis, line: edges[i]! + size }); },
        (_, kept) => { setHand(null); const cur = shapeOf(w.id); if (kept && size !== null && Math.abs(size - start) >= 1 && cur) write(w.id, withSize(cur.t, axis, ids, size)); });
    };

    const typed = typing?.spot ? indexOf(t, typing.spot) : null, naming = !!typing && !typing.spot, c0 = typed ?? a;
    const cell = naming ? { x: 0, y: l.top ? 0 : -TITLE_H, w: l.w, h: TITLE_H } : { x: l.xs[c0.c]!, y: l.ys[c0.r]!, w: l.xs[c0.c + 1]! - l.xs[c0.c]!, h: l.ys[c0.r + 1]! - l.ys[c0.r]! };
    const col = t.cols[c0.c]!, bold = naming || (t.head && c0.r === 0) || (t.side && c0.c === 0), px = l.px + (naming ? 1 : 0), fill = !naming && typed ? t.raw.fills[cellKey(t.rows[c0.r]!.id, col.id)] ?? ((t.head && c0.r === 0) || (t.side && c0.c === 0) ? s.fill : null) : null;
    const inner = cell.w - CELL_PAD.x * 2, said = typing ? wrapLines(draft, inner, (x) => lettersWide(x, px, bold), inner).length : 1, step = px * CELL_LINE;
    const placed = Math.max(0, (cell.h - said * step) / 2);
    const label = naming ? "Name of the table" : many ? `${count((g.r1 - g.r0 + 1) * (g.c1 - g.c0 + 1), "cell")} picked` : nameCell(t, a.r, a.c);
    const grips = (axis: Axis) => t[axis].map((x, i) => {
      const rows = axis === "rows", edges = rows ? l.ys : l.xs, long = (edges[i + 1]! - edges[i]!) * z, picked = rows ? i >= g.r0 && i <= g.r1 : i >= g.c0 && i <= g.c1;
      return <button key={x.id} type="button" tabIndex={-1} class="table-grip" data-axis={axis} data-on={picked ? "" : undefined} aria-label={rows ? `Row ${i + 1}` : `Column ${LETTER(i)}`} title={can ? (rows ? "Pick this row, or drag to move it" : "Pick this column, or drag to move it") : undefined}
        style={rows ? { left: -(GRIP + GAP), top: edges[i]! * z, width: GRIP, height: long } : { left: edges[i]! * z, top: -(GRIP + GAP), width: long, height: GRIP }}
        onPointerDown={hold(axis, i)} onContextMenu={(e) => e.preventDefault()}><span /></button>;
    });
    const edges = (axis: Axis) => t[axis].map((x, i) => {
      const rows = axis === "rows", at = (rows ? l.ys : l.xs)[i + 1]! * z;
      return <div key={x.id} class="table-edge" data-axis={axis} aria-hidden="true" style={rows ? { left: -(GRIP + GAP), top: at - 4, width: GRIP + GAP + 6, height: 8 } : { left: at - 4, top: -(GRIP + GAP), width: 8, height: GRIP + GAP + 6 }}
        onPointerDown={pull(axis, i)} onDblClick={rows ? undefined : (e) => { e.stopPropagation(); fitWords([i])(); }} title={rows ? "Drag to change the height" : "Drag to change the width. Double-click fits the words."} />;
    });
    const world = h.layout().bounds(w.id), sel = world ? screenBounds([world], h.vp) : null, touch = fingerSized();
    // Room for the strips and the bars that add a row or a column, so the bar of tools never lies on them.
    const strip = naming && !l.top ? TITLE_H * z : 0;
    const around = sel && { x: sel.x - GRIP - GAP, y: sel.y - GRIP - GAP * 2 - strip, w: sel.w + 2 * (GRIP + GAP), h: sel.h + 2 * (GRIP + GAP) + GAP + strip };
    const wide = touch ? 6 * 46 + 8 : 6 * 32 + 8, size = { w: wide, h: touch ? 52 : 40 }, seen = { w: stage.clientWidth, h: stage.clientHeight - dockRoom(stage) };
    const bar = around && can && inSight(around, seen) ? placeBar(around, size, seen) : null;
    const same = fillNow(t, g), along = alignNow(t, g);
    const press = (what: "fill" | "align") => (e: MouseEvent) => { finish(); const r = (e.currentTarget as HTMLElement).getBoundingClientRect(); setPop(pop?.what === what ? null : { what, x: r.left, y: r.bottom + 6 }); };
    const done = (f: () => void) => () => { setMenu(null); setPop(null); f(); };
    const nr = g.r1 - g.r0 + 1, nc = g.c1 - g.c0 + 1;
    // Whole columns are picked by their strip: the menu is about columns then, and not about every row there is. The same the other way.
    const allRows = nr === t.rows.length && nr > 1, allCols = nc === t.cols.length && nc > 1, onRows = !allRows || allCols, onCols = !allCols || allRows;

    return (
      <>
        <div class="table-layer" data-readonly={can ? undefined : ""} style={{ transform: `matrix(${m[0]}, ${m[1]}, ${m[2]}, ${m[3]}, ${(m[4] - h.vp.x) * z}, ${(m[5] - h.vp.y) * z})` }}>
          {/* biome-ignore lint/a11y/noStaticElementInteractions: the keyboard works the cells from the field over them, which names each one */}
          <div role="presentation" class="table-cells" style={box(0, 0, l.w, l.h)} onPointerDown={downOnCells} onContextMenu={(e) => { e.preventDefault(); e.stopPropagation(); if (cellUnder(e)) setMenu({ x: e.clientX, y: e.clientY, all: false }); }} />
          {many && <div class="table-range" style={box(l.xs[g.c0]!, l.ys[g.r0]!, l.xs[g.c1 + 1]!, l.ys[g.r1 + 1]!)} />}
          {!typing && <div class="table-cell-ring" style={box(l.xs[a.c]!, l.ys[a.r]!, l.xs[a.c + 1]!, l.ys[a.r + 1]!)} />}
          {grips("cols")}{grips("rows")}
          {can && edges("cols")}{can && edges("rows")}
          {can && !typing && <button type="button" tabIndex={-1} class="table-add" data-axis="cols" aria-label="Add a column" title="Add a column" style={{ left: l.w * z + GAP, top: l.top * z, width: GRIP, height: (l.h - l.top) * z }} onPointerDown={(e) => { e.preventDefault(); e.stopPropagation(); }} onClick={add("cols", "end")}><Icon name="plus" size={14} /></button>}
          {can && !typing && <button type="button" tabIndex={-1} class="table-add" data-axis="rows" aria-label="Add a row" title="Add a row" style={{ left: 0, top: l.h * z + GAP, width: l.w * z, height: GRIP }} onPointerDown={(e) => { e.preventDefault(); e.stopPropagation(); }} onClick={add("rows", "end")}><Icon name="plus" size={14} /></button>}
          {hand?.kind === "move" && hand.from !== undefined && hand.to !== undefined && <div class="table-hand" style={hand.axis === "rows" ? box(0, hand.from, l.w, hand.to) : box(hand.from, l.top, hand.to, l.h)} />}
          {hand && <div class="table-line" style={hand.axis === "rows" ? { left: 0, top: hand.line * z - 1, width: l.w * z, height: 2 } : { left: hand.line * z - 1, top: l.top * z, width: 2, height: (l.h - l.top) * z }} />}
          <textarea ref={field} class="table-field" data-typing={typing ? "" : undefined} data-fill={fill ?? undefined} aria-label={label} value={typing ? draft : ""} readOnly={h.readOnly} spellcheck={!!typing} rows={1}
            maxLength={naming ? 200 : TABLE_MAX.cell} inputMode={finger.current && !typing ? "none" : undefined} placeholder={naming ? "Name this table" : undefined}
            style={{
              left: cell.x * z, top: cell.y * z, width: cell.w * z, ...(typing ? { minHeight: cell.h * z } : { height: cell.h * z }), padding: `${placed * z}px ${CELL_PAD.x * z}px`,
              fontFamily: "var(--font)", fontSize: px * z, lineHeight: CELL_LINE, fontWeight: bold ? 600 : 400, textAlign: naming ? "left" : col.align,
            }}
            onInput={(e) => {
              const text = e.currentTarget.value;
              if (now.current.typing) { now.current.draft = text; setDraft(text); return; }
              if (text) type(w.at, text);
            }}
            onCompositionStart={() => { composing.current = true; }} onCompositionEnd={(e) => { composing.current = false; if (now.current.typing) { now.current.draft = e.currentTarget.value; setDraft(e.currentTarget.value); } }}
            onKeyDown={onKey} onCopy={onCopy} onCut={onCopy} onPaste={onPaste} onBlur={() => finish()}
            onPointerDown={(e) => e.stopPropagation()} />
        </div>
        {bar && !hand && (
          <div class="colour-bar table-bar" role="toolbar" aria-label="Table" data-below={bar.below ? "" : undefined} style={{ left: bar.x, top: bar.y, height: size.h }} onMouseDown={(e) => e.preventDefault()} onPointerDown={(e) => e.stopPropagation()}>
            <button type="button" class="size-chip" title="Cell colour" aria-label={`Cell colour: ${same === undefined ? "mixed" : same ? FILL_LABEL[same] : "none"}`} aria-haspopup="menu" aria-expanded={pop?.what === "fill"} onClick={press("fill")}><span class="table-swatch" data-fill={same ?? undefined} /></button>
            <button type="button" class="size-chip" title="Align" aria-label={`Align: ${along === "center" ? "middle" : along ?? "mixed"}`} aria-haspopup="menu" aria-expanded={pop?.what === "align"} onClick={press("align")}><Glyph>{ALIGN_ICON[along ?? "left"]}</Glyph></button>
            <button type="button" class="size-chip" title="Heading row" aria-label="Heading row" aria-pressed={t.head} onClick={heading("head")}><Glyph><rect x="2" y="3" width="12" height="10" rx="1.5" /><path d="M2 6.5h12" /><path d="M2.6 4.7h10.8" stroke-width="2.4" /></Glyph></button>
            <button type="button" class="size-chip" title="Add a row under this one" aria-label="Add a row under this one" onClick={add("rows", "after")}><Glyph><path d="M2 3h12v5H2zM8 3v5" /><path d="M8 10.5v4M6 12.5h4" /></Glyph></button>
            <button type="button" class="size-chip" title="Add a column to the right" aria-label="Add a column to the right" onClick={add("cols", "after")}><Glyph><path d="M3 2h5v12H3zM3 8h5" /><path d="M10.5 8h4M12.5 6v4" /></Glyph></button>
            <IconButton icon="more" label="More for this table" haspopup="menu" expanded={menu !== null} onClick={(e) => { finish(); const r = (e.currentTarget as HTMLElement).getBoundingClientRect(); setMenu(menu ? null : { x: r.left, y: r.bottom + 6, all: false }); }} />
          </div>
        )}
        {pop?.what === "fill" && (
          <Popover x={pop.x} y={pop.y} width={200} onClose={() => setPop(null)} label="Cell colour">
            <MenuItem check={same === null} onClick={done(paint(null))}><span class="table-pick"><span class="table-swatch" />No colour</span></MenuItem>
            {BAR_FILLS.map((f) => <MenuItem key={f} check={same === f} onClick={done(paint(f))}><span class="table-pick"><span class="table-swatch" data-fill={f} />{FILL_LABEL[f]}</span></MenuItem>)}
          </Popover>
        )}
        {pop?.what === "align" && (
          <Popover x={pop.x} y={pop.y} width={180} onClose={() => setPop(null)} label="Align">
            {(["left", "center", "right"] as const).map((x) => <MenuItem key={x} check={along === x} onClick={done(align(x))}><span class="table-pick"><Glyph>{ALIGN_ICON[x]}</Glyph>{x === "center" ? "Middle" : x === "left" ? "Left" : "Right"}</span></MenuItem>)}
          </Popover>
        )}
        {menu && (
          <Popover x={menu.x} y={menu.y} width={250} onClose={() => setMenu(null)} label="Table">
            {!can ? <MenuItem icon="copy" shortcut={hintText("Mod+C")} onClick={done(copyRange(false))}>Copy</MenuItem> : menu.all ? (
              <>
                <MenuItem icon="up" shortcut={hintText("Alt+Up")} disabled={g.r0 === 0} onClick={done(shift("rows", -1))}>{`Move ${count(nr, "row")} up`}</MenuItem>
                <MenuItem icon="down" shortcut={hintText("Alt+Down")} disabled={g.r1 === t.rows.length - 1} onClick={done(shift("rows", 1))}>{`Move ${count(nr, "row")} down`}</MenuItem>
                <MenuItem icon="left" shortcut={hintText("Alt+Left")} disabled={g.c0 === 0} onClick={done(shift("cols", -1))}>{`Move ${count(nc, "column")} left`}</MenuItem>
                <MenuItem icon="right" shortcut={hintText("Alt+Right")} disabled={g.c1 === t.cols.length - 1} onClick={done(shift("cols", 1))}>{`Move ${count(nc, "column")} right`}</MenuItem>
                <MenuSep />
                <MenuItem onClick={done(fitWords())}>{nc === 1 ? "Fit column to its words" : "Fit columns to their words"}</MenuItem>
                <MenuItem check={t.side} onClick={done(heading("side"))}>Heading column</MenuItem>
                <MenuItem icon="edit" onClick={() => { setMenu(null); type(null); }}>{s.text?.trim() ? "Rename this table" : "Name this table"}</MenuItem>
                <MenuItem shortcut={hintText("Delete")} onClick={done(clear)}>{many ? "Clear these cells" : "Clear this cell"}</MenuItem>
              </>
            ) : (
              <>
                <MenuItem icon="copy" shortcut={hintText("Mod+C")} onClick={done(copyRange(false))}>Copy</MenuItem>
                <MenuItem shortcut={hintText("Mod+V")} onClick={done(pasteHere)}>Paste</MenuItem>
                <MenuSep />
                {onRows && <MenuItem onClick={done(add("rows", "before"))}>{`Insert ${count(nr, "row")} above`}</MenuItem>}
                {onRows && <MenuItem onClick={done(add("rows", "after"))}>{`Insert ${count(nr, "row")} below`}</MenuItem>}
                {onCols && <MenuItem onClick={done(add("cols", "before"))}>{`Insert ${count(nc, "column")} left`}</MenuItem>}
                {onCols && <MenuItem onClick={done(add("cols", "after"))}>{`Insert ${count(nc, "column")} right`}</MenuItem>}
                <MenuSep />
                {onRows && <MenuItem icon="trash" danger disabled={nr === t.rows.length} onClick={done(take("rows"))}>{`Delete ${count(nr, "row")}`}</MenuItem>}
                {onCols && <MenuItem icon="trash" danger disabled={nc === t.cols.length} onClick={done(take("cols"))}>{`Delete ${count(nc, "column")}`}</MenuItem>}
                <MenuItem icon="more" onClick={() => setMenu({ ...menu, all: true })}>More…</MenuItem>
              </>
            )}
          </Popover>
        )}
      </>
    );
  }

  const inside = on ? within?.id ?? null : null;
  return { node, inside, open, press, release };
}
