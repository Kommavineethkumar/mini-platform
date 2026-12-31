/** biome-ignore-all lint/a11y/useSemanticElements: only the rows and columns in sight are drawn, which a <table> cannot do; the ARIA grid pattern says the same */
/** biome-ignore-all lint/a11y/useFocusableInteractive: the ARIA grid pattern with aria-activedescendant: the grid takes the focus, its cells never do */
// "Tables as a grid" (Labs): a .csv or .tsv file as rows and columns. The CodeMirror document of the tab stays the one copy
// of the text: this pane reads it, and every edit here goes back into it as a small text change of its own undo step, so
// Save, autosave, drafts, Diff and "changed on disk" work as they do for text. The caret sits at the active cell, so
// going to a line, going back to a pin and switching to Edit all land in the same place. Sorting and filtering are a view.
import { useEffect, useId, useLayoutEffect, useMemo, useRef, useState } from "preact/hooks";
import { isolateHistory, redo, undo } from "@codemirror/commands";
import type { Text } from "@codemirror/state";
import type { EditorView } from "@codemirror/view";
import { mini } from "@mini/sdk";
import { Button, Icon, IconButton, MenuItem, MenuSep, Popover } from "@mini/kit";
import { type CellEdit, type Change, type Sort, type Table, cellAt, cellStart, cellValue, colLetter, deleteCols, deleteRows, detectDelim, fromClipboard, insertCol, insertRow, isNumericCol, movedCols, parseTable, rowFrom, rowLen, rowTo, setCells, stats, toClipboard, usesDecimalComma, viewAfterDelete, viewAfterInsert, viewRows } from "./csv";
import type { GridLink } from "./link";

const HEAD = 30, MIN_W = 48, MAX_W = 340, NEW_W = 120, OVER = 6;
/** More selected cells than this are not summed: the status bar never slows the person down. */
const STATS_MAX = 400_000;

/** A place in the grid. `v` counts the rows as shown, from 0; -1 is the header row. */
interface Place { v: number; c: number }
interface Look { sort: Sort | null; filter: string; header: boolean; widths: number[]; top: number; left: number }
interface Editing { v: number; c: number; row: number; was: string; line: string; /** Begun by typing: the arrows then leave the cell. */ quick: boolean }
interface Model { doc: Text; table: Table; view: number[] | null; comma: boolean; numeric: boolean[] }

const clamp = (n: number, lo: number, hi: number): number => Math.max(lo, Math.min(hi, n));
const many = (n: number, one: string): string => `${n.toLocaleString()} ${one}${n === 1 ? "" : "s"}`;

let pen: CanvasRenderingContext2D | null | undefined;
const widthOf = (text: string, font: string): number => {
  if (pen === undefined) { try { pen = document.createElement("canvas").getContext("2d"); } catch { pen = null; } }
  if (!pen?.measureText) return text.length * 7;
  if (font) pen.font = font;
  const w = pen.measureText(text).width;
  return Number.isFinite(w) && w > 0 ? w : text.length * 7;
};

/** A column as wide as what is in it, judged from the first rows, within reason. Digits are drawn all as wide as a 0 here. */
function fitCol(t: Table, c: number, font: string, rows = Math.min(150, Math.ceil(20_000 / Math.max(1, t.cols)))): number {
  let long: string[] = [], head = "";
  // The first rows, and then some from all over the file: numbers grow and names get longer further down.
  const near = Math.min(rows, t.rows), step = Math.max(1, Math.floor((t.rows - near) / 50));
  for (let i = 0; i < near + 50; i++) {
    const r = i < near ? i : t.rows - 1 - (i - near) * step;
    if (r < 0 || (i >= near && r < near)) break;
    const v = cellValue(t, r, c);
    if (r === 0) head = v;
    // The few longest are measured: which is widest depends on the letters.
    long.push((v.includes("\n") ? v.replaceAll("\n", " ⏎ ") : v).slice(0, 80));
    if (long.length > 40) long = long.sort((a, b) => b.length - a.length).slice(0, 6);
  }
  const wide = Math.max(...long.sort((a, b) => b.length - a.length).slice(0, 6).map((s) => widthOf(s.replace(/\d/g, "0"), font)), 0);
  return Math.round(clamp(Math.max(wide * 1.03 + 24, widthOf(head, font) * 1.06 + 46), 64, MAX_W));
}

export function Grid({ path, name, view, link, onRefuse }: { path: string; name: string; /** The editor, while this file is the one in front. */ view: () => EditorView | null; link: GridLink; onRefuse: (reason: string) => void }) {
  const kept = link.looks.get(path) as Look | undefined;
  const look = useRef<Look>(kept ?? { sort: null, filter: "", header: true, widths: [], top: 0, left: 0 });
  const model = useRef<Model | null>(null);
  const at = useRef<Place>({ v: 0, c: 0 });
  const anchor = useRef<Place>({ v: 0, c: 0 });
  const caret = useRef(-1);
  /** A change this pane is making itself, so its own echo is not taken for someone else's. */
  const own = useRef(false);
  const editing = useRef<Editing | null>(null);
  const [, draw] = useState(0);
  const paint = () => draw((n) => n + 1);
  const [menu, setMenu] = useState<{ x: number; y: number } | null>(null);
  const [box, setBox] = useState({ w: 0, h: 0, top: 0, left: 0 });
  const root = useRef<HTMLDivElement>(null);
  const area = useRef<HTMLTextAreaElement>(null);
  const filterBox = useRef<HTMLInputElement>(null);
  const leaving = useRef(false);
  const drag = useRef<"cells" | { c: number; x: number; w: number } | null>(null);
  const id = useId();
  const refuse = useRef(onRefuse); refuse.current = onRefuse;
  /** Why the file could not be read as a table, found while drawing for the first time: said once that is over. */
  const refusal = useRef("");
  /** What the selection was made of, so the menu offers to delete rows for rows and columns for columns. */
  const kind = useRef<"cells" | "rows" | "cols">("cells");
  const rowH = useMemo(() => (window.matchMedia?.("(pointer: coarse)").matches ? 40 : 28), []);

  // ------------------------------------------------------------------ reading the document
  const font = (): string => { const s = getComputedStyle(root.current ?? document.body); return `500 ${root.current ? s.fontSize : `${12 * (Number.parseFloat(s.getPropertyValue("--text-scale")) || 1)}px`} ${s.fontFamily || "sans-serif"}`; };
  /** Read the document again. `keepView`: the rows as shown stay in their order (an edit must not make its row jump away). `elsewhere`: the change was not made by a button here, which moves the sort and the widths itself. */
  const load = (keepView?: number[] | null, elsewhere = false): boolean => {
    const v = view();
    if (!v) return false;
    const doc = v.state.doc, had = model.current, text = had?.doc === doc ? had.table.text : doc.toString();
    const p = had?.doc === doc ? { ok: true as const, table: had.table } : parseTable(text, had && had.table.rows > 0 ? had.table.delim : detectDelim(text, name));
    if (!p.ok) { refusal.current = p.reason; if (had) refuse.current(p.reason); return false; }
    const t = p.table, L = look.current, moved = elsewhere && had ? movedCols(had.table, t) : null;
    // A column that an Undo brings back or takes away: the sort and the widths stay with the columns they were for.
    if (moved && moved.by > 0) L.widths.splice(moved.at, 0, ...Array.from({ length: moved.by }, (_, i) => fitCol(t, moved.at + i, font())));
    else if (moved) L.widths.splice(moved.at, -moved.by);
    if (moved && L.sort && L.sort.col >= moved.at) L.sort = moved.by < 0 && L.sort.col < moved.at - moved.by ? null : { ...L.sort, col: L.sort.col + moved.by };
    if (L.sort && L.sort.col >= t.cols) L.sort = null;
    const cols = Math.max(1, t.cols);
    for (let c = L.widths.length; c < cols; c++) L.widths.push(t.rows ? fitCol(t, c, font()) : NEW_W * 1.5);
    L.widths.length = cols;
    model.current = { doc, table: t, comma: usesDecimalComma(t), numeric: Array.from({ length: cols }, (_, c) => isNumericCol(t, c, L.header)), view: keepView !== undefined ? keepView : viewRows(t, L.header, L.sort, L.filter) };
    return true;
  };
  const top = (): number => (look.current.header ? -1 : 0);
  const shown = (m: Model): number => (m.view ? m.view.length : Math.max(m.table.rows - (look.current.header ? 1 : 0), look.current.header ? 0 : 1));
  const cols = (m: Model): number => Math.max(1, m.table.cols);
  const fileRow = (m: Model, v: number): number => (v < 0 ? 0 : m.view ? m.view[v] ?? m.table.rows : v + (look.current.header ? 1 : 0));
  const placeOf = (m: Model, row: number): number => { if (look.current.header && row === 0) return -1; return m.view ? Math.max(0, m.view.indexOf(row)) : row - (look.current.header ? 1 : 0); };
  const legal = (m: Model, p: Place): Place => { const n = shown(m); return { v: n || look.current.header ? clamp(p.v, top(), Math.max(top(), n - 1)) : 0, c: clamp(p.c, 0, cols(m) - 1) }; };

  if (!model.current) load();

  /** Where the caret belongs: in the active cell. Not an edit, so it is not an undo step. */
  const putCaret = () => {
    const v = view(), m = model.current;
    if (!v || !m || v.state.doc !== m.doc) return;
    const p = Math.min(cellStart(m.table, fileRow(m, at.current.v), at.current.c), v.state.doc.length);
    caret.current = p;
    if (v.state.selection.main.head === p && v.state.selection.main.empty) return;
    own.current = true;
    try { v.dispatch({ selection: { anchor: p } }); } finally { own.current = false; }
  };
  const reveal = (p: Place) => {
    const el = root.current, L = look.current;
    if (!el) return;
    const h = el.clientHeight || 0, w = el.clientWidth || 0;
    if (h && p.v >= 0) {
      const y = p.v * rowH;
      if (y < el.scrollTop) el.scrollTop = y;
      else if (y + rowH + HEAD > el.scrollTop + h) el.scrollTop = y + rowH + HEAD - h;
    }
    if (w) {
      const x = L.widths.slice(0, p.c).reduce((a, b) => a + b, 0), cw = L.widths[p.c] ?? 0, gut = gutter(model.current);
      if (x < el.scrollLeft) el.scrollLeft = x;
      else if (x + cw + gut > el.scrollLeft + w) el.scrollLeft = Math.min(x, x + cw + gut - w);
    }
  };
  const go = (p: Place, extend = false) => {
    const m = model.current;
    if (!m) return;
    at.current = legal(m, p);
    kind.current = "cells";
    if (!extend) anchor.current = at.current;
    reveal(at.current);
    putCaret();
    paint();
  };
  /** Select from `from` to `to` without scrolling: whole rows, whole columns, everything. `from` is the active cell. */
  const take = (from: Place, to: Place, what: "cells" | "rows" | "cols") => {
    const m = model.current;
    if (!m) return;
    at.current = legal(m, from); anchor.current = legal(m, to); kind.current = what;
    putCaret();
    paint();
  };
  /** Go to where CodeMirror's caret is: someone went to a line, a pin or an undo. */
  const followCaret = () => {
    const v = view(), m = model.current;
    if (!v || !m) return;
    const pos = v.state.selection.main.head, cell = cellAt(m.table, pos);
    if (m.view && !(look.current.header && cell.row === 0) && !m.view.includes(cell.row)) { look.current.filter = ""; m.view = viewRows(m.table, look.current.header, look.current.sort, ""); }
    caret.current = pos;
    at.current = legal(m, { v: placeOf(m, cell.row), c: cell.col });
    anchor.current = at.current;
    reveal(at.current);
    paint();
  };

  // ------------------------------------------------------------------ changing the document
  /** Put `changes` into the document as one undo step, then show the table as it now is. */
  const change = (changes: Change[], next?: { view?: number[] | null; at?: Place; anchor?: Place }): void => {
    const v = view(), m = model.current;
    if (!v || !m || v.state.doc !== m.doc) return;
    if (changes.length) {
      own.current = true;
      try { v.dispatch({ changes, userEvent: "input.table", annotations: isolateHistory.of("full") }); } finally { own.current = false; }
      if (!load(next?.view !== undefined ? next.view : m.view)) return;
    }
    const now = model.current ?? m;
    if (next?.at) { at.current = legal(now, next.at); anchor.current = next.anchor ? legal(now, next.anchor) : at.current; }
    else { at.current = legal(now, at.current); anchor.current = legal(now, anchor.current); }
    reveal(at.current);
    putCaret();
    paint();
  };
  const range = () => { const a = anchor.current, b = at.current; return { v1: Math.min(a.v, b.v), v2: Math.max(a.v, b.v), c1: Math.min(a.c, b.c), c2: Math.max(a.c, b.c) }; };

  const startEdit = (quick: boolean) => {
    const m = model.current, el = area.current;
    if (!m || !el || editing.current || !view()) return;
    const { v, c } = at.current, row = fileRow(m, v);
    reveal(at.current);
    const was = cellValue(m.table, row, c);
    editing.current = { v, c, row, was, line: row < m.table.rows ? m.table.text.slice(rowFrom(m.table, row), rowTo(m.table, row)) : "", quick };
    anchor.current = at.current;
    // The field is always there, so a key pressed on the grid lands in it as text, and an input method can begin in it.
    el.value = quick ? "" : was;
    el.focus({ preventScroll: true });
    if (!quick) el.setSelectionRange(was.length, was.length);
    grow();
    paint();
  };
  const grow = () => {
    const el = area.current, e = editing.current;
    if (!el || !e) return;
    const w = look.current.widths[e.c] ?? NEW_W, longest = el.value.split("\n").reduce((a, b) => (b.length > a.length ? b : a), "");
    el.style.width = `${Math.max(w, Math.min(MAX_W, widthOf(longest, font()) + 30))}px`;
    el.style.height = "auto";
    el.style.height = `${clamp(el.scrollHeight, rowH, 190)}px`;
  };
  /** End editing. `keep`: put what was typed into the document. */
  const endEdit = (keep: boolean, move?: { v: number; c: number }) => {
    const e = editing.current, m = model.current, el = area.current;
    if (!e || !m || !el) return;
    const value = el.value;
    editing.current = null;
    const next = move ? { v: e.v + move.v, c: e.c + move.c } : undefined;
    if (el.ownerDocument.activeElement === el && move) root.current?.focus({ preventScroll: true });
    if (keep && value !== e.was) change(setCells(m.table, [{ row: e.row, col: e.c, value }]), { at: next ?? at.current });
    else if (next) go(next); else paint();
  };

  const lost = (typed: string) => { mini.ui.toastError(`The file changed while you were typing, so “${typed.slice(0, 80)}” was not put in.`); };
  /** The document changed under this pane: another app's step, a file changed on disk, or Undo. */
  const outside = () => {
    const v = view(), m = model.current;
    if (!v || !m) return;
    if (v.state.doc !== m.doc) {
      const e = editing.current;
      if (!load(undefined, true)) { if (e && area.current && area.current.value !== e.was) lost(area.current.value); editing.current = null; return; }
      const now = model.current;
      if (e && now) {
        const line = (r: number) => (r < now.table.rows ? now.table.text.slice(rowFrom(now.table, r), rowTo(now.table, r)) : "");
        // What is being typed stays with its row: where it was, or where the same row is now.
        let row = line(e.row) === e.line ? e.row : -1;
        for (let r = 0; row < 0 && r < now.table.rows; r++) if (line(r) === e.line) row = r;
        const place = row < 0 ? -2 : look.current.header && row === 0 ? -1 : now.view ? now.view.indexOf(row) : row - (look.current.header ? 1 : 0);
        if (place >= top()) { editing.current = { ...e, row, v: place }; at.current = anchor.current = { v: place, c: e.c }; }
        else {
          const typed = area.current?.value ?? "";
          editing.current = null;
          if (typed !== e.was) lost(typed);
        }
      }
      if (now) { at.current = legal(now, at.current); anchor.current = legal(now, anchor.current); }
      // Not from inside CodeMirror's own update.
      queueMicrotask(putCaret);
      paint();
      return;
    }
    if (v.state.selection.main.head !== caret.current && !editing.current) followCaret();
  };
  const history = (which: typeof undo) => {
    const v = view();
    if (!v) return;
    own.current = true;
    let did = false;
    try { did = which(v); } finally { own.current = false; }
    if (did && load(undefined, true)) followCaret();
  };

  const live = useRef({ endEdit, outside, putCaret, followCaret });
  live.current = { endEdit, outside, putCaret, followCaret };
  useLayoutEffect(() => {
    if (!model.current) { refuse.current(refusal.current || "This file could not be read as a table, so it opens as text."); return; }
    const L = look.current;
    link.looks.set(path, L);
    // The caret of a file just opened, or left in Edit, says which cell to start in.
    live.current.followCaret();
    if (root.current && kept) { root.current.scrollTop = L.top; root.current.scrollLeft = L.left; reveal(at.current); }
    const detach = link.attach({
      commit: () => live.current.endEdit(true),
      focus: () => root.current?.focus({ preventScroll: true }),
      changed: () => { if (!own.current) live.current.outside(); },
    });
    return () => { live.current.endEdit(true); detach(); };
  }, []);
  useLayoutEffect(() => {
    const el = root.current;
    if (!el) return;
    const size = () => setBox((b) => (b.w === el.clientWidth && b.h === el.clientHeight ? b : { ...b, w: el.clientWidth, h: el.clientHeight }));
    size();
    const ro = new ResizeObserver(size);
    ro.observe(el);
    return () => ro.disconnect();
  }, []);

  // ------------------------------------------------------------------ actions
  const setLook = (next: Partial<Look>) => {
    const m = model.current, row = m ? fileRow(m, at.current.v) : 0;
    Object.assign(look.current, next);
    if (!load()) return;
    const now = model.current;
    if (!now) return;
    // The active cell stays with its row when that row is still shown.
    const place = look.current.header && row === 0 ? -1 : now.view ? now.view.indexOf(row) : row - (look.current.header ? 1 : 0);
    at.current = anchor.current = legal(now, { v: place >= top() ? place : 0, c: at.current.c });
    if (next.filter === undefined) reveal(at.current); else if (root.current) root.current.scrollTop = 0;
    putCaret();
    paint();
  };
  const sortBy = (c: number) => { const s = look.current.sort; setLook({ sort: !s || s.col !== c ? { col: c, dir: 1 } : s.dir === 1 ? { col: c, dir: -1 } : null }); };
  const addRow = (below: boolean, end = false) => {
    const m = model.current;
    if (!m?.table.rows) return; // an empty file starts with its first column's name
    const n = shown(m), v = end ? n - 1 : at.current.v;
    const after = v < 0 ? -1 : below ? v : v - 1;
    const row = end ? m.table.rows : v < 0 ? 1 : fileRow(m, v) + (below ? 1 : 0);
    change(insertRow(m.table, row), { view: m.view ? viewAfterInsert(m.view, row, after) : null, at: { v: after + 1, c: 0 } });
  };
  const removeRows = () => {
    const m = model.current;
    if (!m) return;
    const { v1, v2 } = range(), rows: number[] = [];
    for (let v = Math.max(0, v1); v <= v2; v++) rows.push(fileRow(m, v));
    if (rows.length) change(deleteRows(m.table, rows), { view: m.view ? viewAfterDelete(m.view, rows) : null, at: { v: Math.max(top(), Math.max(0, v1)), c: at.current.c } });
  };
  const addCol = (c: number) => {
    const m = model.current;
    if (!m?.table.rows) return;
    const L = look.current, changes = insertCol(m.table, c);
    L.widths.splice(c, 0, NEW_W);
    if (L.sort && L.sort.col >= c) L.sort = { ...L.sort, col: L.sort.col + 1 };
    // Straight to the new column's name.
    change(changes, { at: { v: top(), c } });
  };
  const removeCols = () => {
    const m = model.current;
    if (!m) return;
    const { c1, c2 } = range(), L = look.current;
    const changes = deleteCols(m.table, c1, c2);
    if (!changes.length) return;
    L.widths.splice(c1, c2 - c1 + 1);
    if (L.sort) L.sort = L.sort.col > c2 ? { ...L.sort, col: L.sort.col - (c2 - c1 + 1) } : L.sort.col >= c1 ? null : L.sort;
    change(changes, { at: { v: at.current.v, c: c1 }, ...(L.sort ? {} : { view: m.view && L.filter.trim() ? m.view : null }) });
  };
  const clear = () => {
    const m = model.current;
    if (!m) return;
    const { v1, v2, c1, c2 } = range(), edits: CellEdit[] = [];
    for (let v = v1; v <= v2; v++) { const row = fileRow(m, v); for (let c = c1; c <= Math.min(c2, rowLen(m.table, row) - 1); c++) edits.push({ row, col: c, value: "" }); }
    const changes = setCells(m.table, edits);
    if (changes.length) change(changes, { at: at.current, anchor: anchor.current });
  };
  const block = (): string[][] => {
    const m = model.current;
    if (!m) return [];
    const { v1, v2, c1, c2 } = range(), out: string[][] = [];
    for (let v = v1; v <= v2; v++) { const row = fileRow(m, v), line: string[] = []; for (let c = c1; c <= c2; c++) line.push(cellValue(m.table, row, c)); out.push(line); }
    return out;
  };
  const paste = (text: string) => {
    const m = model.current;
    if (!m || !text) return;
    let cells = fromClipboard(text);
    if (!cells.length) return;
    const r = range(), one = cells.length === 1 && cells[0]?.length === 1 ? cells[0][0] : undefined;
    // One value goes into every selected cell, as in a spreadsheet.
    if (one !== undefined && (r.v2 > r.v1 || r.c2 > r.c1)) cells = Array.from({ length: r.v2 - r.v1 + 1 }, () => Array.from({ length: r.c2 - r.c1 + 1 }, () => one));
    const n = shown(m), edits: CellEdit[] = [], added: number[] = [];
    let wide = 0;
    cells.forEach((line, i) => {
      const v = r.v1 + i;
      // Rows past the last one shown are made at the end of the file.
      const row = v < n ? fileRow(m, v) : Math.max(m.table.rows, look.current.header ? 1 : 0) + (v - Math.max(n, 0));
      if (v >= n && v >= 0) added.push(row);
      line.forEach((value, k) => { edits.push({ row, col: r.c1 + k, value }); });
      wide = Math.max(wide, line.length);
    });
    change(setCells(m.table, edits), { view: m.view ? [...m.view, ...added] : null, at: { v: r.v1 + cells.length - 1, c: r.c1 + wide - 1 }, anchor: { v: r.v1, c: r.c1 } });
  };

  // ------------------------------------------------------------------ keys and pointer
  const onKey = (e: KeyboardEvent) => {
    if (e.defaultPrevented) return;
    const m = model.current;
    if (!m) return;
    const typing = editing.current, mod = e.metaKey || e.ctrlKey, k = e.key;
    if (typing) {
      if (e.isComposing || e.keyCode === 229) return;
      if (mod && !e.altKey && k.toLowerCase() === "s") { endEdit(true, { v: 0, c: 0 }); return; } // the Editor's own Save follows
      if (k === "Escape") { e.preventDefault(); e.stopPropagation(); endEdit(false, { v: 0, c: 0 }); }
      else if (k === "Enter" && (mod || e.altKey)) {
        e.preventDefault();
        const el = area.current;
        if (el) { el.setRangeText("\n", el.selectionStart, el.selectionEnd, "end"); grow(); }
      }
      else if (k === "Enter") { e.preventDefault(); endEdit(true, { v: e.shiftKey ? -1 : 1, c: 0 }); }
      else if (k === "Tab") { e.preventDefault(); endEdit(true, { v: 0, c: e.shiftKey ? -1 : 1 }); }
      else if (typing.quick && !mod && !e.shiftKey && !e.altKey && k.startsWith("Arrow")) { e.preventDefault(); endEdit(true, { v: k === "ArrowUp" ? -1 : k === "ArrowDown" ? 1 : 0, c: k === "ArrowLeft" ? -1 : k === "ArrowRight" ? 1 : 0 }); }
      return;
    }
    if (e.target !== root.current) return;
    const p = at.current, n = shown(m), last = cols(m) - 1, page = Math.max(1, Math.floor(((root.current?.clientHeight ?? 0) - HEAD) / rowH) - 1);
    const hold = () => { e.preventDefault(); leaving.current = false; };
    const low = k.toLowerCase();
    if (k === "Tab" && !mod && !e.altKey) {
      // Tab walks the cells; from the last one (or the first, backwards), or after Escape, it leaves the table.
      const next = e.shiftKey ? (p.c > 0 ? { v: p.v, c: p.c - 1 } : { v: p.v - 1, c: last }) : (p.c < last ? { v: p.v, c: p.c + 1 } : { v: p.v + 1, c: 0 });
      if (leaving.current || next.v < top() || next.v >= n) { leaving.current = false; return; }
      hold(); go(next);
    }
    else if (k.startsWith("Arrow") && !e.altKey) {
      hold();
      const dv = k === "ArrowUp" ? -1 : k === "ArrowDown" ? 1 : 0, dc = k === "ArrowLeft" ? -1 : k === "ArrowRight" ? 1 : 0;
      go(mod ? { v: dv < 0 ? Math.min(p.v, 0) : dv > 0 ? n - 1 : p.v, c: dc < 0 ? 0 : dc > 0 ? last : p.c } : { v: p.v + dv, c: p.c + dc }, e.shiftKey);
    }
    else if (k === "Home" || k === "End") { hold(); go(k === "Home" ? { v: mod ? 0 : p.v, c: 0 } : { v: mod ? n - 1 : p.v, c: last }, e.shiftKey); }
    else if (k === "PageDown" || k === "PageUp") { hold(); go({ v: clamp(p.v + (k === "PageDown" ? page : -page), 0, n - 1), c: p.c }, e.shiftKey); }
    else if (k === "ContextMenu" || (k === "F10" && e.shiftKey)) { hold(); const r = root.current?.querySelector(".g-cell.on")?.getBoundingClientRect(); setMenu({ x: r?.left ?? 40, y: (r?.bottom ?? 80) + 4 }); }
    else if (mod && !e.altKey && low === "z") { hold(); history(e.shiftKey ? redo : undo); }
    else if (e.ctrlKey && !e.metaKey && !e.altKey && low === "y") { hold(); history(redo); }
    else if (mod && !e.altKey && !e.shiftKey && low === "a") { hold(); take({ v: 0, c: 0 }, { v: n - 1, c: last }, "cells"); }
    else if (mod && !e.altKey && !e.shiftKey && low === "f") { hold(); filterBox.current?.focus(); filterBox.current?.select(); }
    else if (mod) return;
    else if (k === "Escape") { if (anchor.current.v !== p.v || anchor.current.c !== p.c) { hold(); go(p); } leaving.current = true; }
    else if ((k === "Enter" && !e.shiftKey) || k === "F2") { hold(); startEdit(false); }
    else if (k === "Delete" || k === "Backspace") { hold(); clear(); }
    // No preventDefault: the key goes on into the field that now has the focus.
    else if ((k.length === 1 && !e.altKey) || (k.length === 1 && e.getModifierState?.("AltGraph")) || k === "Process" || k === "Dead" || e.keyCode === 229) { leaving.current = false; startEdit(true); }
  };

  const hit = (x: number, y: number): Place | null => {
    const el = root.current, m = model.current;
    if (!el || !m) return null;
    const r = el.getBoundingClientRect();
    let left = x - r.left + el.scrollLeft - gutter(m), c = 0;
    const ws = look.current.widths;
    while (c < cols(m) - 1 && left >= (ws[c] ?? 0)) { left -= ws[c] ?? 0; c++; }
    return { v: clamp(Math.floor((y - r.top + el.scrollTop - HEAD) / rowH), 0, Math.max(0, shown(m) - 1)), c };
  };
  const pick = (target: Element, shift: boolean): boolean => {
    const m = model.current;
    if (!m) return false;
    const n = shown(m), last = cols(m) - 1;
    const num = (el: Element, a: string) => Number(el.getAttribute(a));
    const cell = target.closest("[data-c]"), rowEl = target.closest("[data-v]"), num1 = target.closest(".g-num");
    if (target.closest(".g-corner")) { take({ v: 0, c: 0 }, { v: n - 1, c: last }, "cells"); return true; }
    if (num1 && rowEl) { const v = num(rowEl, "data-v"); take({ v, c: 0 }, { v: shift ? anchor.current.v : v, c: last }, "rows"); return true; }
    if (!cell) return false;
    const c = num(cell, "data-c");
    // A header takes its whole column; its own text is one double click, or one arrow up, away.
    if (!rowEl) { take({ v: 0, c }, { v: n - 1, c: shift ? anchor.current.c : c }, "cols"); return true; }
    go({ v: num(rowEl, "data-v"), c }, shift);
    return true;
  };
  const onDown = (e: PointerEvent) => {
    const el = e.target as Element;
    if (el === area.current || el.closest("button")) return;
    const grip = el.closest(".g-grip");
    if (grip && e.button === 0) {
      e.preventDefault();
      const c = Number(grip.closest("[data-c]")?.getAttribute("data-c"));
      drag.current = { c, x: e.clientX, w: look.current.widths[c] ?? NEW_W };
      return;
    }
    if (e.pointerType === "touch" || (e.button !== 0 && e.button !== 2)) return; // a finger may be scrolling: its tap is a click
    endEdit(true);
    if (e.button === 2) { const p = el.closest("[data-v]") ? hit(e.clientX, e.clientY) : null, r = range(); if (p && p.v >= r.v1 && p.v <= r.v2 && p.c >= r.c1 && p.c <= r.c2) return; }
    if (pick(el, e.shiftKey) && e.button === 0 && el.closest("[data-v] [data-c]")) drag.current = "cells";
  };
  const onMove = (e: PointerEvent) => {
    const d = drag.current;
    if (!d) return;
    if (!e.buttons) { endDrag(); return; }
    // Held only once it moves: a pointer held from the press would take the double click away from the cell.
    const holdOn = () => { if (!root.current?.hasPointerCapture?.(e.pointerId)) root.current?.setPointerCapture?.(e.pointerId); };
    if (d === "cells") { const p = hit(e.clientX, e.clientY); if (p && (p.v !== at.current.v || p.c !== at.current.c)) { holdOn(); go(p, true); } return; }
    if (e.clientX !== d.x) holdOn();
    look.current.widths[d.c] = Math.round(clamp(d.w + e.clientX - d.x, MIN_W, 900));
    paint();
  };
  const endDrag = () => { drag.current = null; };

  // ------------------------------------------------------------------ drawing
  const m = model.current;
  const scroll = useRef(0);
  const onScroll = () => {
    if (scroll.current) return;
    scroll.current = requestAnimationFrame(() => {
      scroll.current = 0;
      const el = root.current;
      if (!el) return;
      look.current.top = el.scrollTop; look.current.left = el.scrollLeft;
      setBox((b) => ({ ...b, top: el.scrollTop, left: el.scrollLeft }));
    });
  };
  useEffect(() => () => cancelAnimationFrame(scroll.current), []);

  const sel = range(), sized = m ? (sel.v2 - sel.v1 + 1) * (sel.c2 - sel.c1 + 1) : 0;
  const status = useMemo(() => {
    if (!m) return "";
    if (!m.table.rows) return "Empty table";
    const n = shown(m), total = Math.max(0, m.table.rows - (look.current.header ? 1 : 0));
    const size = `${m.view && n !== total ? `${n.toLocaleString()} of ${many(total, "row")}` : many(total, "row")} · ${many(m.table.cols, "column")}`;
    if (sized < 2 || sized > STATS_MAX) return size;
    const s = stats((function* () { for (let v = sel.v1; v <= sel.v2; v++) { const row = fileRow(m, v); for (let c = sel.c1; c <= sel.c2; c++) yield cellValue(m.table, row, c); } })(), m.comma);
    if (!s.numbers) return `Count ${s.count.toLocaleString()}`;
    const show = (x: number, digits: number) => `${x.toLocaleString(undefined, { maximumFractionDigits: digits, minimumFractionDigits: Math.min(s.decimals, 2, digits) })}${s.percent ? "%" : ""}`;
    return `Sum ${show(s.sum, Math.max(2, s.decimals))} · Average ${show(s.average, Math.max(2, s.decimals))} · Count ${s.count.toLocaleString()}`;
  }, [m, m?.view, m?.view?.length, sel.v1, sel.v2, sel.c1, sel.c2, look.current.header]);
  useLayoutEffect(() => link.say(status), [link, status]);

  if (!m) return null;
  const L = look.current, t = m.table, n = shown(m), nCols = cols(m), gut = gutter(m), ws = L.widths;
  const width = gut + ws.reduce((a, b) => a + b, 0);
  const h = box.h || 600, w = box.w || 1200;
  const r1 = clamp(Math.floor(box.top / rowH) - OVER, 0, Math.max(0, n - 1)), r2 = Math.min(n, Math.ceil((box.top + h) / rowH) + OVER);
  let c1 = 0, before = 0;
  while (c1 < nCols - 1 && before + (ws[c1] ?? 0) < box.left) { before += ws[c1] ?? 0; c1++; }
  let c2 = c1, across = before;
  while (c2 < nCols && across < box.left + w) { across += ws[c2] ?? 0; c2++; }
  const shownCols = Array.from({ length: c2 - c1 }, (_, i) => c1 + i);
  const a = at.current, inSel = (v: number, c: number): boolean => v >= sel.v1 && v <= sel.v2 && c >= sel.c1 && c <= sel.c2;
  const leftOf = (c: number): number => { let x = gut; for (let i = 0; i < c; i++) x += ws[i] ?? 0; return x; };
  const title = (c: number): string => (L.header ? cellValue(t, 0, c) : colLetter(c));
  const sayCol = (c: number): string => title(c).trim() || `column ${colLetter(c)}`;
  const way = (c: number, up: boolean): string => (m.numeric[c] ? (up ? "small to large" : "large to small") : up ? "A to Z" : "Z to A");
  const cellId = (v: number, c: number): string => `${id}-${v + 1}-${c}`;
  const text = (s: string): string => (s.length > 400 ? `${s.slice(0, 400)}…` : s).replaceAll("\n", " ⏎ ");
  const e = editing.current;
  const cls = (v: number, c: number): string => `g-cell${m.numeric[c] ? " n" : ""}${inSel(v, c) && sized > 1 ? " sel" : ""}${a.v === v && a.c === c ? " on" : ""}`;
  const rowsSel = Math.min(sel.v2, n - 1) - Math.max(0, sel.v1) + 1, colsSel = sel.c2 - sel.c1 + 1;
  const delRows = kind.current !== "cols" && rowsSel > 0 && n > 0, delCols = kind.current !== "rows" && nCols > colsSel;
  const act = (fn: () => void) => () => { setMenu(null); fn(); requestAnimationFrame(() => { if (!editing.current) root.current?.focus({ preventScroll: true }); }); };
  const viewing = L.sort || L.filter.trim();

  return (
    <div class="ed-pane g">
      {/* An empty table has nothing to look through yet, so no bar either. */}
      {t.rows > 0 && <div class="pane-bar g-bar">
        <label class="g-filter"><Icon name="search" size={14} />
          <input ref={filterBox} type="text" value={L.filter} placeholder="Show rows with…" aria-label="Show only rows with this text" spellcheck={false}
            onInput={(ev) => { endEdit(true); setLook({ filter: ev.currentTarget.value }); }}
            onKeyDown={(ev) => { if (ev.isComposing) return; if (ev.key === "Escape" && L.filter) { ev.preventDefault(); setLook({ filter: "" }); } else if (ev.key === "Enter" || ev.key === "ArrowDown" || ev.key === "Escape") { ev.preventDefault(); root.current?.focus({ preventScroll: true }); } }} />
        </label>
        {viewing ? <span class="what" role="note">{L.sort ? `Sorted by ${sayCol(L.sort.col)}. ` : ""}The file keeps its own order.</span> : null}
        <span class="grow" />
        {viewing ? <Button size="sm" kind="ghost" onClick={() => { endEdit(true); setLook({ sort: null, filter: "" }); }}>Show as in the file</Button> : null}
        <IconButton icon="columns" label="Rows and columns" haspopup="menu" expanded={!!menu} size={14}
          onClick={(ev) => { endEdit(true); const r = (ev.currentTarget as HTMLElement).getBoundingClientRect(); setMenu((x) => (x ? null : { x: Math.max(8, r.right - 236), y: r.bottom + 6 })); }} />
      </div>}
      {/* One tab stop with an active cell, as a spreadsheet is: the arrows move it, and the cells themselves are not controls. */}
      <div ref={root} class="g-scroll" role="grid" tabIndex={0} aria-label={`Table of ${name}`} aria-describedby={`${id}-how`} aria-multiselectable="true"
        aria-rowcount={n + (L.header ? 1 : 0)} aria-colcount={nCols} aria-activedescendant={e ? undefined : cellId(a.v, a.c)}
        onKeyDown={onKey} onScroll={onScroll} onPointerDown={onDown} onPointerMove={onMove} onPointerUp={endDrag} onPointerCancel={endDrag}
        onClick={(ev) => { if ((ev as unknown as PointerEvent).pointerType === "touch" && !(ev.target as Element).closest("button, textarea")) { endEdit(true); pick(ev.target as Element, false); } }}
        onDblClick={(ev) => {
          const el = ev.target as Element, head = el.closest(".g-head [data-c]");
          if (el.closest("button, textarea")) return;
          if (head) {
            const c = Number(head.getAttribute("data-c"));
            if (el.closest(".g-grip")) { ws[c] = fitCol(t, c, font(), 5_000); paint(); return; }
            if (!L.header) return;
            go({ v: -1, c });
          } else if (!el.closest("[data-v] [data-c]")) return;
          startEdit(false);
        }}
        onContextMenu={(ev) => { if ((ev.target as Element).closest("textarea")) return; ev.preventDefault(); if (t.rows) setMenu({ x: ev.clientX, y: ev.clientY }); }}
        onCopy={(ev) => { if (e || !ev.clipboardData) return; ev.preventDefault(); ev.clipboardData.setData("text/plain", toClipboard(block())); }}
        onCut={(ev) => { if (e || !ev.clipboardData) return; ev.preventDefault(); ev.clipboardData.setData("text/plain", toClipboard(block())); clear(); }}
        onPaste={(ev) => { if (e || !ev.clipboardData) return; ev.preventDefault(); paste(ev.clipboardData.getData("text/plain")); }}>
        <div class="g-in" role="presentation" style={{ width: width + (t.rows > 0 ? 34 : 0), height: HEAD + n * rowH + 34 }}>
          <div class="g-head" role="row" aria-rowindex={1} style={{ height: HEAD }}>
            <span class="g-corner" role="columnheader" aria-label="Row number" style={{ width: gut }} title="Select everything" />
            <span role="presentation" style={{ width: before, flex: "none" }} />
            {shownCols.map((c) => {
              const s = L.sort?.col === c ? L.sort.dir : 0;
              return (
                <span key={c} id={cellId(-1, c)} class={`${cls(-1, c)}${s ? " sorted" : ""}${(sized > 1 || a.v >= 0) && c >= sel.c1 && c <= sel.c2 ? " in" : ""}`} data-c={c} role="columnheader" aria-colindex={c + 1} aria-sort={s === 1 ? "ascending" : s === -1 ? "descending" : "none"} aria-selected={inSel(-1, c)} style={{ width: ws[c] }}>
                  <span class="g-tx" title={title(c).length > 12 ? title(c) : undefined}>{text(title(c)) || <span class="g-none">{t.rows ? colLetter(c) : "Column name"}</span>}</span>
                  <button type="button" class="g-sort" tabIndex={-1} aria-label={s === -1 ? "Stop sorting" : `Sort by ${sayCol(c)}, ${way(c, s === 0)}`} title={s === -1 ? "Stop sorting" : `Sort ${way(c, s === 0)}`} onClick={() => { endEdit(true); sortBy(c); root.current?.focus({ preventScroll: true }); }}>
                    <Icon name={s === -1 ? "down" : "up"} size={12} /></button>
                  <span class="g-grip" aria-hidden="true" />
                </span>
              );
            })}
            {c2 === nCols && t.rows > 0 && <span class="g-more" role="presentation"><IconButton icon="plus" size={14} label="Add a column" onClick={() => { endEdit(true); addCol(nCols); root.current?.focus({ preventScroll: true }); }} /></span>}
          </div>
          {Array.from({ length: Math.max(0, r2 - r1) }, (_, i) => r1 + i).map((v) => {
            const row = fileRow(m, v), len = rowLen(t, row);
            return (
              <div key={v} class="g-row" role="row" data-v={v} aria-rowindex={v + (L.header ? 2 : 1)} style={{ top: HEAD + v * rowH, height: rowH }}>
                <span class={`g-num${v >= sel.v1 && v <= sel.v2 ? " in" : ""}`} role="rowheader" style={{ width: gut }}>{row + (L.header ? 0 : 1)}</span>
                <span role="presentation" style={{ width: before, flex: "none" }} />
                {shownCols.map((c) => {
                  const value = cellValue(t, row, c);
                  return <span key={c} id={cellId(v, c)} class={`${cls(v, c)}${c >= len ? " g-short" : ""}`} data-c={c} role="gridcell" aria-colindex={c + 1} aria-selected={inSel(v, c)} title={value.length > 24 ? value.slice(0, 1_000) : undefined} style={{ width: ws[c] }}><span class="g-tx">{text(value)}</span></span>;
                })}
              </div>
            );
          })}
          <div class="g-foot" role="presentation" style={{ top: HEAD + n * rowH }}>
            {!t.rows ? <span class="g-empty">Type a column name, or paste a table.</span> : n === 0 && L.filter.trim() ? <span class="g-empty">No row has “{L.filter.trim()}”.</span>
              : <Button size="sm" kind="ghost" icon="plus" onClick={() => { endEdit(true); addRow(true, true); root.current?.focus({ preventScroll: true }); }}>Add a row</Button>}
          </div>
          <textarea ref={area} class={`g-field${e ? " open" : ""}`} rows={1} tabIndex={-1} aria-hidden={e ? undefined : "true"} aria-label={`${sayCol(a.c)}${a.v < 0 ? ", column name" : `, row ${a.v + 1}`}`} spellcheck={false}
            style={{ left: leftOf(a.c), top: a.v < 0 ? box.top : HEAD + a.v * rowH, minHeight: a.v < 0 ? HEAD : rowH, zIndex: a.v < 0 ? 5 : 1 }}
            onInput={grow} onBlur={() => endEdit(true)} />
        </div>
      </div>
      <span id={`${id}-how`} class="sr-only">Arrow keys move, Enter edits a cell, Delete clears it. Press Escape and then Tab to leave the table.</span>
      {menu && (
        <Popover x={menu.x} y={menu.y} width={236} label="Rows and columns" onClose={() => setMenu(null)}>
          {kind.current !== "cols" && a.v >= 0 && <MenuItem icon="plus" onClick={act(() => addRow(false))}>Insert row above</MenuItem>}
          {kind.current !== "cols" && <MenuItem icon="plus" onClick={act(() => addRow(true))}>Insert row below</MenuItem>}
          {kind.current !== "rows" && <MenuItem icon="plus" onClick={act(() => addCol(sel.c1))}>Insert column before</MenuItem>}
          {kind.current !== "rows" && <MenuItem icon="plus" onClick={act(() => addCol(Math.min(sel.c2 + 1, nCols)))}>Insert column after</MenuItem>}
          <MenuSep />
          <MenuItem icon="up" onClick={act(() => setLook({ sort: { col: a.c, dir: 1 } }))}>{`Sort ${way(a.c, true)}`}</MenuItem>
          <MenuItem icon="down" onClick={act(() => setLook({ sort: { col: a.c, dir: -1 } }))}>{`Sort ${way(a.c, false)}`}</MenuItem>
          <MenuItem icon="columns" onClick={act(() => { ws[a.c] = fitCol(t, a.c, font(), 5_000); paint(); })}>Fit column to its text</MenuItem>
          <MenuItem check={L.header} onClick={act(() => setLook({ header: !L.header }))}>First row is the header</MenuItem>
          {delRows || delCols ? <MenuSep /> : null}
          {delRows && <MenuItem icon="trash" danger onClick={act(removeRows)}>{rowsSel === 1 ? "Delete row" : `Delete ${rowsSel.toLocaleString()} rows`}</MenuItem>}
          {delCols && <MenuItem icon="trash" danger onClick={act(removeCols)}>{colsSel === 1 ? "Delete column" : `Delete ${colsSel} columns`}</MenuItem>}
        </Popover>
      )}
    </div>
  );
}

/** Room for the longest row number. */
function gutter(m: Model | null): number { return Math.max(40, String(m?.table.rows ?? 0).length * 8 + 20); }
