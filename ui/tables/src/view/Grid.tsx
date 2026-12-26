/** biome-ignore-all lint/a11y/useSemanticElements: only the rows and columns in sight are drawn, which a <table> cannot do; the ARIA grid pattern says the same */
/** biome-ignore-all lint/a11y/useFocusableInteractive: the ARIA grid pattern with aria-activedescendant: the grid takes the focus, its cells never do */
// The table itself: rows and columns to scroll, sort, read, select, copy and type in. Only the cells in sight are on the page,
// in both directions, so two hundred thousand rows by two hundred columns scroll like twenty. It holds where the person is and
// how wide the columns are; the sheet, which rows to show and every change belong to the app (props in, callbacks out).
// The sums it stands on are in gridMath.ts.
import type { VNode } from "preact";
import { useCallback, useEffect, useId, useLayoutEffect, useMemo, useReducer, useRef } from "preact/hooks";
import { Icon, keyWord } from "@mini/kit";
import type { FileSheet, RowSort, Sheet } from "../types";
import { CellReader } from "./CellReader";
import { columnWords, goesOn } from "./complete";
import { useGridMotion } from "./gridMotion";
import { clamp, colAt, drawnWidth, edgesOf, FIGURE_SIGNS, fitWidths, forms, MIN_W, oneLine, pasted, type Pen, sampleRows, sortWords, type Tall, tallPlace, tallScroll, wantWidth, wordsPattern } from "./gridMath";
import "./tables.css";

export interface GridHandle {
  reveal(row: number, col?: number): void;
  /** Slides sideways until this column is in sight. The cell the person is on stays the one it was. */
  show(col: number): void;
  focus(): void;
  /** Puts the person in a heading, to give the column a name. */
  name(col: number): void;
  /** On to the first cell that holds the words that were looked for, if any does. */
  found(): void;
}
export interface GridCell { row: number; col: number; text: string }
/** How far the table is scrolled, in px. */
export interface GridPlace { top: number; left: number }
/** Somebody else, and the cell they are on. */
export interface GridPeer { row: number; col: number; name: string; /** 0 to 7, of the kit's presence colours. */ hue: number; typing?: boolean }
export interface GridLive {
  peers: readonly GridPeer[];
  /** The number drawn beside a row, from 1: the row numbers of a table that others change have gaps, and say nothing of its place. */
  number: (row: number) => number;
  /** How many rows there are, shown or not. */
  total: number;
  /** Which rows are asked for (the words looked for). Another value: they are read from the top. The same: the person stays on their row, whatever came or went around it. */
  view: string;
  /** The cell the person is on, and whether they type in it. Null: they are on none. */
  onAt?: (at: { row: number; col: number; typing: boolean } | null) => void;
}
/** What else can be done with what is selected where the menu of the rows was asked for. */
export interface GridRowsMore {
  /** Puts what the top row says into the selected cells under it. Left out while one row is selected, or nothing can be typed. */
  onDown?: () => void;
  /** Across how many columns that would be. */
  columns: number;
}
export interface GridProps {
  sheet: Sheet | FileSheet;
  /** Which rows, in the order to draw them. */
  rows: readonly number[];
  sort: RowSort | null;
  onSort: (sort: RowSort | null) => void;
  /** What the table is called, for a screen reader. */
  name: string;
  /** Which rows are asked for, as a key of the app's own (the words looked for, the conditions). While it stays the same, rows that come or go leave the person at their place; without it, or when it changes, the rows are read from the top. */
  which?: string;
  /** The rows behind the chosen figure: marked softly. */
  lit?: ReadonlySet<number>;
  /** Words that were looked for: marked in the cells. */
  words?: string;
  /** Left out: the table can be read, not typed in. `was`: what the cell said when the typing began, given with `live`. */
  onEdit?: (row: number, col: number, text: string, was?: string) => void;
  /** Several cells changed at once: pasted, or cleared together. Left out: only one cell at a time changes, through `onEdit`. */
  onEdits?: (cells: GridCell[]) => void;
  onAddRow?: () => void;
  /** Left out: the columns keep their names. */
  onRename?: (col: number, name: string) => void;
  /** One more column at the end was asked for, with the button that was pressed. With it, cells pasted past the last column are handed over too. */
  onAddColumn?: (anchor: HTMLElement) => void;
  /** A column was put in another place: `to` is where it stands afterwards. Left out: the columns stay where they are. */
  onMoveColumn?: (col: number, to: number) => void;
  /** The menu of some rows was asked for, at a place in the window: the ones that are selected, `row` among them. */
  onRows?: (rows: number[], row: number, at: { x: number; y: number }, more: GridRowsMore) => void;
  /** The heading's own menu was asked for. `anchor` is what to open it under. */
  onColumn?: (col: number, anchor: HTMLElement) => void;
  gridRef?: { current: GridHandle | null };
  /** Where to be scrolled to: when the table is first drawn, and again whenever another object is given. */
  place?: GridPlace;
  /** Something that belongs to a row and opens elsewhere, such as the file it was read from: shown at the foot while the person is on that row. */
  rowLink?: (row: number) => { label: string; onOpen: () => void } | undefined;
  onPlace?: (place: GridPlace) => void;
  /** The widths the person gave the columns, by column. Left out: they last as long as the table is on the page. */
  widths?: readonly (number | undefined)[];
  onWidths?: (widths: (number | undefined)[]) => void;
  /** Several people have this table open at once: rows come and go while someone types, and their cells are marked. */
  live?: GridLive;
  /** No column is narrower than this by itself: a table that is only being filled has nothing to be measured by. */
  roomy?: number;
}

/** A place in the grid: `v` counts the rows as shown, from 0, and -1 is the heading row. */
interface Place { v: number; c: number }
interface Typing extends Place { row: number; was: string; /** Begun by typing: the arrows then leave the cell. */ quick: boolean }
interface Held { sig: readonly unknown[]; node: VNode }

/** Rows drawn beyond each edge, and how far a scroll goes before the drawn rows are worked out again. */
const OVER = 8, STEP = 4;
/** The button for one more column. */
const PLUS = 34;
/** Room under the last row, for scroll bars that lie over the table. */
const END = 12;
/** Copying more than this would hold the page still for seconds. */
const COPY_MAX = 400_000;
/** More cells than this are not emptied or filled in one go: as many as can be pasted. */
const FILL_MAX = 200_000;
/** How often a selection goes on while the pointer is held past an edge. */
const HOLD_MS = 60;
const FORMULA = "This cell is worked out by a formula in the file.", WORKED = "This column is worked out from others.";

/** Kept: making one for every row drawn took longer than drawing the row. */
const digits = new Intl.NumberFormat("en-US");

const same = (a: readonly unknown[], b: readonly unknown[]): boolean => a.length === b.length && a.every((x, i) => x === b[i]);
const formulaAt = (sheet: Sheet | FileSheet, row: number, col: number): string | null => ("formula" in sheet && sheet.formulas && row < sheet.rows ? sheet.formula(row, col) : null);

let ink: CanvasRenderingContext2D | null | undefined;
/** How much wider than on a canvas the grid draws a digit and each sign: its digits have one width, which a canvas cannot be asked for. All in one look at the page. */
function signsIn(el: HTMLElement | null, weight: number, canvas: CanvasRenderingContext2D): Map<string, number> {
  const out = new Map<string, number>(), many = 20;
  if (!el) return out;
  const box = document.createElement("div");
  box.setAttribute("aria-hidden", "true");
  box.style.cssText = `position:absolute;visibility:hidden;white-space:pre;font-weight:${weight}`;
  for (const sign of FIGURE_SIGNS) box.appendChild(document.createElement("span")).textContent = sign.repeat(many);
  el.append(box);
  FIGURE_SIGNS.forEach((sign, i) => { const drawn = box.children[i]?.getBoundingClientRect().width; if (drawn) out.set(sign, (drawn - canvas.measureText(sign.repeat(many)).width) / many); });
  box.remove();
  return out;
}
function penFor(el: HTMLElement | null): Pen {
  if (ink === undefined) { try { ink = document.createElement("canvas").getContext("2d"); } catch { ink = null; } }
  const cs = el ? getComputedStyle(el) : null, size = Number.parseFloat(cs?.fontSize ?? "") || 13, family = cs?.fontFamily || "sans-serif";
  const by = (weight: number) => {
    let wider: Map<string, number> | undefined;
    return (text: string): number => {
      if (!ink?.measureText) return text.length * size * 0.56;
      ink.font = `${weight} ${size}px ${family}`;
      const width = ink.measureText(text).width;
      if (!width) return text.length * size * 0.56;
      wider ??= signsIn(el, weight, ink);
      return drawnWidth(text, width, wider);
    };
  };
  return { cell: by(400), head: by(600) };
}

/** What a row draws: one element per cell in sight, and no more, for that is what scrolling costs. Rows are kept and drawn again only when something in them changed. */
function Row({ id, sheet, row, v, cols, pin, before, edges, on, sel, lit, pattern, menu, no, peers }: {
  id: string; sheet: Sheet | FileSheet; row: number; v: number; cols: readonly number[]; pin: boolean; before: number; edges: readonly number[];
  on: number; sel: readonly [number, number] | null; lit: boolean; pattern: RegExp | null; menu: boolean; no: number; peers: readonly GridPeer[] | undefined;
}) {
  const cell = (c: number) => {
    const text = sheet.text(row, c), number = sheet.columns[c]?.kind === "number", picked = !!sel && c >= sel[0] && c <= sel[1];
    const line = oneLine(text), worked = formulaAt(sheet, row, c) !== null, here = peers?.filter((p) => p.col === c), who = here?.[0];
    return (
      <span key={c} id={`${id}-${v}-${c}`} role="gridcell" aria-colindex={c + 2} aria-selected={picked || on === c} aria-readonly={worked || undefined} data-c={c}
        data-cut-tip={who ? undefined : ""} class={`tb-cell${number ? " n" : ""}${pin && c === 0 ? " pin" : ""}${worked ? " fx" : ""}${picked ? " sel" : ""}${on === c ? " on" : ""}${who ? " peer" : ""}`} data-peer-hue={who?.hue} style={{ width: (edges[c + 1] ?? 0) - (edges[c] ?? 0) }}>
        {pattern && line ? line.split(pattern).map((part, i) => (i % 2 ? <mark key={i}>{part}</mark> : part)) : line}
        {who && <span class="tb-peer" aria-hidden="true">{here?.map((p) => p.name).join(", ")}{here?.some((p) => p.typing) ? "…" : ""}</span>}
      </span>
    );
  };
  return (
    <>
      <span class="tb-num" role="rowheader" aria-colindex={1}>{lit && <span class="tb-lit" aria-hidden="true" />}{menu && <button type="button" class="tb-rows" tabIndex={-1} data-rows aria-haspopup="menu" aria-label={`More for row ${digits.format(no)}`}><Icon name="more" size={14} /></button>}{digits.format(no)}{lit && <span class="sr-only">, in the answer</span>}</span>
      {pin && cell(0)}
      <span role="presentation" class="tb-gap" style={{ width: before }} />
      {cols.map(cell)}
    </>
  );
}

export function Grid(props: GridProps) {
  const { sheet, rows, sort, name, lit, words, onAddRow } = props;
  const now = useRef(props); now.current = props;
  const [, paint] = useReducer((n: number) => n + 1, 0);
  const id = useId();
  const root = useRef<HTMLDivElement>(null), area = useRef<HTMLTextAreaElement>(null), probe = useRef<HTMLSpanElement>(null), more = useRef<HTMLButtonElement>(null), plus = useRef<HTMLButtonElement>(null);
  const at = useRef<Place>({ v: 0, c: 0 }), anchor = useRef<Place>({ v: 0, c: 0 });
  /** The person has been in the grid: until then no cell is marked. */
  const touched = useRef(false);
  const typing = useRef<Typing | null>(null);
  /** The column a run of Tabs began in: Enter then goes to the start of the next row, as when filling in a form. */
  const run = useRef<number | null>(null);
  const leaving = useRef(false), adding = useRef(false);
  const drag = useRef<"cells" | "rows" | { c: number; x: number; w: number } | { carry: number; x: number; to: number } | null>(null);
  /** A heading that was just let go of is not pressed; and where the person goes once its column stands there. */
  const carried = useRef(false), bound = useRef<{ sheet: Sheet | FileSheet; c: number } | null>(null);
  /** What the column that is typed in says in other rows, and what of the field was put there from it. */
  const known = useRef<{ row: number; c: number; words: Map<string, string> } | null>(null), given = useRef<{ typed: string; whole: string } | null>(null);
  /** Where the pointer is held past an edge of the table, and the clock that goes on selecting there. */
  const beyond = useRef({ x: 0, y: 0 }), holding = useRef(0), onwards = useRef(() => {});
  useEffect(() => () => clearInterval(holding.current), []);
  const tip = useRef<{ v: number; c: number; text: string } | null>(null), tipTimer = useRef(0);
  /** The width a column was just given with the keys: it is seen, and nothing else says it. */
  const widthSaid = useRef("");
  const reading = useRef(false);
  const flash = useRef(-1);
  /** Cells were just put in: they stay selected while the table takes them in, also the ones it has no rows for yet. */
  const laid = useRef(false);
  /** The heading that is being given a name, and the key that began it. */
  const naming = useRef<{ c: number; first: string; /** Where a run of names began: the rows are begun there. */ run: number } | null>(null), nameField = useRef<HTMLInputElement>(null);
  const box = useRef({ w: 0, h: 0, row: 28, left: 0 }), tall = useRef<Tall>({ top: 0, off: 0 });
  const held = useRef(new Map<number, Held>()), line = useRef<number[]>([]);

  const count = rows.length, nCols = sheet.columns.length, rowH = box.current.row, HEAD = rowH + 4;
  const gut = Math.max(44, String(sheet.rows).length * 8 + 26) + (props.onRows ? 6 : 0);

  // ------------------------------------------------------------------ widths: worked out from what is in the columns, then the person's own
  const hand = useRef<(number | undefined)[]>([...(props.widths ?? [])]), handedIn = useRef(props.widths);
  const shape = `${name}\u0001${sheet.columns.map((c) => `${c.name}\u0002${c.kind}`).join("\u0001")}`;
  const last = useRef({ name, n: nCols });
  if (last.current.name !== name) { last.current = { name, n: nCols }; hand.current = []; at.current = anchor.current = { v: 0, c: 0 }; touched.current = false; typing.current = null; naming.current = null; }
  // A column came or went: the person stays where they are, and the widths they gave come from the app, which knows which one it was.
  else if (last.current.n !== nCols) { last.current.n = nCols; hand.current = [...(props.widths ?? [])]; const c = Math.max(0, Math.min(at.current.c, nCols - 1)); at.current = { v: at.current.v, c }; if (!laid.current) anchor.current = { v: at.current.v, c }; }
  // The app has other widths: the columns stand in another order.
  if (props.widths !== handedIn.current) { handedIn.current = props.widths; if (props.widths && props.widths !== hand.current) hand.current = [...props.widths]; }
  if (bound.current && bound.current.sheet !== sheet) { const { c } = bound.current; bound.current = null; at.current = anchor.current = { v: at.current.v, c: Math.max(0, Math.min(c, nCols - 1)) }; }
  // Once more when it is on the page, for only then is its font known. Not for every new cell: columns that move while someone types are worse than a cell that is cut.
  const want = useMemo(() => { const pen = penFor(root.current), some = sampleRows(sheet.rows); return sheet.columns.map((_, c) => Math.max(props.roomy ?? 0, wantWidth(sheet, c, pen, some))); }, [shape, box.current.row, box.current.w > 0]);
  const handed = hand.current.join();
  const edges = useMemo(() => edgesOf(fitWidths(want, hand.current, Math.max(0, box.current.w - gut - 2))), [want, handed, box.current.w, gut]);
  const wide = edges[nCols] ?? 0, first = edges[1] ?? 0;
  const pin = box.current.w >= 560 && nCols > 2 && first <= box.current.w * 0.34 && wide + gut > box.current.w;

  const live = props.live, noOf = (row: number): number => live?.number(row) ?? row + 1;
  const real = HEAD + count * rowH + (onAddRow ? rowH + 2 : 0) + END;
  const legal = (p: Place): Place => ({ v: clamp(p.v, -1, Math.max(-1, now.current.rows.length - 1)), c: clamp(p.c, 0, Math.max(0, nCols - 1)) });
  const range = () => { const a = anchor.current, b = at.current; return { v1: Math.max(0, Math.min(a.v, b.v)), v2: Math.min(count - 1, Math.max(a.v, b.v)), c1: Math.min(a.c, b.c), c2: Math.min(nCols - 1, Math.max(a.c, b.c)) }; };

  /** Scroll so that `y` px down the table is at the top. */
  const scrollTo = (y: number) => {
    const el = root.current;
    if (!el) return;
    const p = tallPlace(Math.max(0, y), box.current.h, real);
    tall.current = p;
    el.scrollTop = p.top;
  };
  const reveal = (p: Place, middle = false) => {
    const el = root.current, { h, w } = box.current;
    if (!el || !h) return;
    const top = tall.current.top + tall.current.off;
    if (p.v >= 0) {
      const y = p.v * rowH, out = y < top || y + rowH + HEAD + END > top + h;
      if (out) scrollTo(middle ? y - (h - HEAD) / 2 + rowH / 2 : y < top ? y : y + rowH + HEAD + END - h);
    }
    if (!w || (pin && p.c === 0)) return;
    const x = edges[p.c] ?? 0, cw = (edges[p.c + 1] ?? 0) - x, under = pin ? first : 0;
    if (x - under < el.scrollLeft) el.scrollLeft = x - under;
    else if (x + cw + gut > el.scrollLeft + w) el.scrollLeft = Math.min(x - under, x + cw + gut - w);
  };
  const go = (p: Place, extend = false) => {
    at.current = legal(p);
    if (!extend || anchor.current.v < 0 || at.current.v < 0) anchor.current = at.current;
    touched.current = true; laid.current = false; tip.current = null; widthSaid.current = ""; bound.current = null;
    reveal(at.current);
    paint(0);
  };
  const take = (from: Place, to: Place) => { at.current = legal(from); anchor.current = legal(to); touched.current = true; laid.current = false; tip.current = null; bound.current = null; paint(0); };

  // ------------------------------------------------------------------ typing
  const refuse = () => {
    widthSaid.current = "";
    tip.current = { ...at.current, text: sheet.columns[at.current.c]?.work ? WORKED : FORMULA };
    clearTimeout(tipTimer.current);
    tipTimer.current = window.setTimeout(() => { tip.current = null; paint(0); }, 5_000);
    paint(0);
  };
  useEffect(() => () => clearTimeout(tipTimer.current), []);
  const grow = () => {
    const el = area.current, e = typing.current;
    if (!el || !e) return;
    const cw = (edges[e.c + 1] ?? 0) - (edges[e.c] ?? 0), pen = penFor(root.current);
    const longest = el.value.split("\n").reduce((w, line) => Math.max(w, pen.cell(line)), 0);
    el.style.width = `${Math.max(cw, Math.min(360, Math.max(80, box.current.w - gut - 24), longest + 34))}px`;
    el.style.height = "0";
    el.style.height = `${clamp(el.scrollHeight, rowH, 180)}px`;
  };
  /** Goes on with a word of the column: what comes after the typed letters is selected, so the next letter takes its place and Backspace takes it away. */
  const onType = (ev: InputEvent) => {
    const el = area.current, e = typing.current;
    given.current = null;
    if (el && e && ev.inputType === "insertText" && !ev.isComposing && el.selectionStart === el.value.length && el.selectionEnd === el.value.length) {
      if (known.current?.row !== e.row || known.current.c !== e.c) known.current = { row: e.row, c: e.c, words: columnWords(sheet, e.c, e.row) };
      const typed = el.value, whole = goesOn(known.current.words, typed);
      if (whole) { el.value = typed + whole.slice(typed.length); el.setSelectionRange(typed.length, el.value.length); given.current = { typed: el.value, whole }; }
    }
    grow();
  };
  const startEdit = (quick: boolean) => {
    const { v, c } = at.current, row = rows[v], el = area.current;
    if (!el || row === undefined || typing.current || !now.current.onEdit) return;
    reveal(at.current);
    if (formulaAt(sheet, row, c) !== null) { refuse(); return; }
    const was = sheet.text(row, c);
    typing.current = { v, c, row, was, quick };
    known.current = given.current = null;
    anchor.current = at.current;
    // The field is always on the page, so a key pressed on the grid lands in it as text, and an input method can begin in it.
    el.value = quick ? "" : was;
    el.focus({ preventScroll: true });
    if (!quick) el.setSelectionRange(was.length, was.length);
    grow();
    paint(0);
  };
  /** End typing. `keep`: tell the app what the cell now says. */
  const endEdit = (keep: boolean, move?: Place) => {
    const e = typing.current, el = area.current;
    if (!e || !el) return;
    // Kept as the column writes it: "wa" that went on as "waiting" is its "Waiting".
    const text = given.current?.typed === el.value ? given.current.whole : el.value;
    typing.current = given.current = null;
    if (move) root.current?.focus({ preventScroll: true });
    if (keep && text !== e.was) { if (now.current.live) now.current.onEdit?.(e.row, e.c, text, e.was); else now.current.onEdit?.(e.row, e.c, text); }
    if (move) go(move); else paint(0);
  };
  const clear = (upTo = Number.POSITIVE_INFINITY) => {
    const { v1, v2, c1, c2 } = range(), cells: GridCell[] = [];
    for (let v = v1; v <= Math.min(v2, upTo) && cells.length < FILL_MAX; v++) { const row = rows[v] ?? 0; for (let c = c1; c <= c2; c++) if (sheet.text(row, c) && formulaAt(sheet, row, c) === null) cells.push({ row, col: c, text: "" }); }
    if (!cells.length) { if (at.current.v >= 0 && formulaAt(sheet, rows[at.current.v] ?? 0, at.current.c) !== null) refuse(); return; }
    if (cells.length === 1 && cells[0]) now.current.onEdit?.(cells[0].row, cells[0].col, "");
    else now.current.onEdits?.(cells);
  };
  /** Several cells at once, and then they are the ones that are selected, so it is seen what came. */
  const lay = (cells: GridCell[], from: Place, to: Place) => {
    if (cells.length === 1 && cells[0]) now.current.onEdit?.(cells[0].row, cells[0].col, cells[0].text);
    else now.current.onEdits?.(cells);
    at.current = from; anchor.current = to; touched.current = true; laid.current = true;
    paint(0);
  };
  /** What the top row says goes into the selected cells under it. With one row selected, what the row above says goes into it. */
  const down = () => {
    const { v1, v2, c1, c2 } = range(), from = v1 === v2 ? v1 - 1 : v1, source = rows[from], cells: GridCell[] = [];
    if (from < 0 || source === undefined || !now.current.onEdits) return;
    for (let v = from + 1; v <= v2 && cells.length < FILL_MAX; v++) { const row = rows[v] ?? 0; for (let c = c1; c <= c2; c++) if (formulaAt(sheet, row, c) === null) cells.push({ row, col: c, text: sheet.text(source, c) }); }
    if (!cells.length) { refuse(); return; }
    lay(cells, { v: v1, c: c1 }, { v: v2, c: c2 });
  };
  const paste = (text: string) => {
    let lines = pasted(text);
    const { v1, v2, c1, c2 } = range(), cells: GridCell[] = [], high = v2 - v1 + 1, broad = c2 - c1 + 1, wide = lines[0]?.length ?? 0;
    // One value for many cells, or a few rows over a stretch they fit into some whole number of times: all of it is filled.
    if (high * broad > lines.length * wide && high * broad <= FILL_MAX && wide && lines.every((l) => l.length === wide) && high % lines.length === 0 && broad % wide === 0) {
      const once = lines;
      lines = Array.from({ length: high }, (_, i) => Array.from({ length: broad }, (_, k) => once[i % once.length]?.[k % wide] ?? ""));
    }
    lines.forEach((line, i) => { line.forEach((value, k) => {
      const row = rows[v1 + i] ?? (now.current.onAddRow ? sheet.rows + v1 + i - rows.length : -1), col = c1 + k;
      if (row >= 0 && (col < nCols || (now.current.onAddColumn && value.trim())) && formulaAt(sheet, row, col) === null) cells.push({ row, col, text: value });
    }); });
    if (!cells.length) { if (lines[0]?.length) refuse(); return; }
    lay(cells, { v: v1, c: c1 }, { v: v1 + lines.length - 1, c: cells.reduce((c, x) => Math.max(c, x.col), c1) });
  };
  const copied = (): { text: string; html: string; last: number } | null => {
    const { v1, v2, c1, c2 } = range();
    if (!count) return null;
    // From a heading it is the whole column that is taken, with its name.
    if (at.current.v < 0) { const c = at.current.c, last = Math.min(count, COPY_MAX) - 1; return { ...forms([[sheet.columns[c]?.name ?? ""], ...rows.slice(0, last + 1).map((row) => [sheet.text(row, c)])], true), last }; }
    // Everything taken together is taken with its headings: that is a table, and not some cells of one.
    const whole = v1 === 0 && v2 === count - 1 && c1 === 0 && c2 === nCols - 1 && count > 1, lines: string[][] = [];
    if (whole) lines.push(sheet.columns.map((c) => c.name));
    const last = Math.min(v2, v1 + Math.floor(COPY_MAX / (c2 - c1 + 1)));
    for (let v = v1; v <= last; v++) { const row = rows[v] ?? 0, line: string[] = []; for (let c = c1; c <= c2; c++) line.push(sheet.text(row, c)); lines.push(line); }
    return { ...forms(lines, whole), last };
  };
  const addRow = () => { if (!now.current.onAddRow) return; endEdit(true); adding.current = true; now.current.onAddRow(); };

  // ------------------------------------------------------------------ the page around it: size, scrolling, what the app changed
  const keepIn = useRef(() => {}); keepIn.current = () => reveal(at.current);
  const measure = useCallback(() => {
    const el = root.current;
    if (!el) return;
    // Never more than the window can show: before the styles are there, or in a parent with no height of its own, the box is as
    // tall as everything in it, and a million rows would be drawn at once.
    const next = { w: Math.min(el.clientWidth, window.innerWidth || 4_000), h: Math.min(el.clientHeight, window.innerHeight || 2_000), row: Math.round(probe.current?.offsetHeight || 28), left: el.scrollLeft }, was = box.current;
    if (next.w === was.w && next.h === was.h && next.row === was.row) return;
    box.current = next;
    // The reader opened under the table, or the pane got smaller: the cell the person is on stays in sight.
    if (touched.current && next.h < was.h && document.activeElement && el.contains(document.activeElement)) keepIn.current();
    paint(0);
  }, []);
  useLayoutEffect(() => {
    measure();
    if (typeof ResizeObserver === "undefined") return;
    const ro = new ResizeObserver(measure);
    if (root.current) ro.observe(root.current);
    if (probe.current) ro.observe(probe.current);
    return () => ro.disconnect();
  }, []);
  const windowKey = useRef(""), moving = useRef(false), settle = useRef(0);
  useEffect(() => () => clearTimeout(settle.current), []);
  const onScroll = () => {
    const el = root.current;
    if (!el) return;
    tall.current = tallScroll(tall.current, el.scrollTop, box.current.h, real);
    clearTimeout(settle.current);
    moving.current = true;
    settle.current = window.setTimeout(() => { moving.current = false; paint(0); }, 120);
    box.current.left = el.scrollLeft;
    now.current.onPlace?.({ top: el.scrollTop, left: el.scrollLeft });
    // The browser moves the rows; only when others come into sight is anything drawn.
    if (keyOf() !== windowKey.current) paint(0);
  };

  const past = useRef({ rows, sort, view: live?.view, which: props.which });
  /** The row being typed in is gone, and how many rows came above what is in sight. */
  const lost = useRef(false), shift = useRef(0);
  if (live && past.current.rows !== rows && past.current.view === live.view && past.current.sort?.column === sort?.column && past.current.sort?.down === sort?.down) {
    // Others change the rows. The person stays on the row they are on, not at its place.
    const was = past.current.rows, places = new Map(rows.map((row, v) => [row, v]));
    const moved = (v: number): number => { for (let i = Math.max(0, v); i < was.length; i++) { const to = places.get(was[i] ?? -1); if (to !== undefined) return to; } return rows.length - 1; };
    const top = Math.floor((tall.current.top + tall.current.off) / rowH), e = typing.current;
    if (top > 0 && was.length) shift.current += moved(top) - top;
    if (at.current.v >= 0) at.current = legal({ v: moved(at.current.v), c: at.current.c });
    if (anchor.current.v >= 0) anchor.current = legal({ v: moved(anchor.current.v), c: anchor.current.c });
    if (e) { const v = places.get(e.row); if (v === undefined) lost.current = true; else { typing.current = { ...e, v }; at.current = anchor.current = { v, c: e.c }; } }
    past.current = { rows, sort, view: live.view, which: props.which };
  }
  if (past.current.rows !== rows || past.current.sort !== sort) {
    const was = past.current, n = was.rows.length, row = was.rows[at.current.v];
    const alike = !live && was.sort?.column === sort?.column && was.sort?.down === sort?.down, asked = alike && props.which !== undefined && props.which === was.which;
    const near = asked || (alike && Math.abs(count - n) <= 1 && (rows[0] === was.rows[0] || rows[count - 1] === was.rows[n - 1]));
    past.current = { rows, sort, view: live?.view, which: props.which };
    // Rows go by their places, so after several went the same number is another row: the place is what stays.
    if (asked && (laid.current || Math.abs(count - n) > 1)) { at.current = legal(at.current); anchor.current = laid.current ? legal(anchor.current) : at.current; }
    else if (near) { const v = row === undefined || rows[at.current.v] === row ? -1 : rows.indexOf(row); if (v >= 0) at.current = anchor.current = { v, c: at.current.c }; at.current = legal(at.current); anchor.current = legal(anchor.current); }
    else if (at.current.v >= 0) at.current = anchor.current = legal({ v: 0, c: at.current.c });
    if (!near) flash.current = -2; // other rows: they are read from the top
  }
  const placed = useRef<GridPlace | undefined>(undefined);
  useLayoutEffect(() => {
    const el = root.current, to = props.place;
    if (to && to !== placed.current) {
      placed.current = to;
      flash.current = -1;
      if (el && (el.scrollTop !== to.top || el.scrollLeft !== to.left)) { el.scrollTop = to.top; el.scrollLeft = to.left; tall.current = tallScroll(tall.current, el.scrollTop, box.current.h, real); box.current.left = el.scrollLeft; paint(0); }
    } else if (flash.current === -2) { flash.current = -1; scrollTo(0); }
    if (shift.current) { const by = shift.current * rowH; shift.current = 0; scrollTo(tall.current.top + tall.current.off + by); paint(0); }
    if (lost.current) { lost.current = false; const mine = document.activeElement === area.current; endEdit(true); if (mine) root.current?.focus({ preventScroll: true }); }
    if (adding.current && count > 0) { adding.current = false; root.current?.focus({ preventScroll: true }); go({ v: count - 1, c: 0 }); }
  }, [rows, sort, props.place]);
  const told = useRef("null");
  useEffect(() => {
    const p = at.current, row = touched.current && p.v >= 0 ? now.current.rows[p.v] : undefined, spot = row === undefined ? null : { row, col: p.c, typing: !!typing.current }, key = JSON.stringify(spot);
    if (!now.current.live?.onAt || key === told.current) return;
    told.current = key;
    now.current.live.onAt(spot);
  });
  useLayoutEffect(() => {
    const ref = props.gridRef;
    if (!ref) return;
    ref.current = {
      reveal: (row, col) => {
        const v = now.current.rows.indexOf(row);
        if (v < 0) return;
        at.current = anchor.current = legal({ v, c: col ?? at.current.c });
        touched.current = true; laid.current = false; flash.current = v;
        reveal(at.current, true);
        paint(0);
      },
      show: (col) => { if (col >= 0 && col < nCols) reveal({ v: -1, c: col }); },
      focus: () => root.current?.focus({ preventScroll: true }),
      found: () => {
        const row = now.current.rows[0], has = wordsPattern(now.current.words);
        if (row === undefined || !has) return;
        const c = sheet.columns.findIndex((_, i) => sheet.text(row, i).search(has) >= 0);
        go({ v: 0, c: Math.max(0, c) });
      },
      name: (col) => { if (now.current.onRename && col >= 0 && col < nCols) startName(col); },
    };
    return () => { ref.current = null; };
  });

  // ------------------------------------------------------------------ keys
  const nextSort = (c: number): RowSort | null => (sort?.column !== c ? { column: c, down: false } : sort.down ? null : { column: c, down: true });
  const startName = (c: number, first = "", run = c) => {
    endEdit(true);
    at.current = anchor.current = { v: -1, c }; touched.current = true; naming.current = { c, first, run };
    reveal(at.current);
    paint(0);
  };
  // Once the field is on the page, and again when the next heading's turn comes.
  const named = naming.current;
  useLayoutEffect(() => {
    const el = nameField.current;
    if (!named || !el) return;
    const col = sheet.columns[named.c];
    el.value = named.first || (col?.unnamed ? "" : col?.name ?? "");
    el.focus({ preventScroll: true });
    if (named.first) el.setSelectionRange(1, 1); else el.select();
  }, [named]);
  const endName = (keep: boolean, then?: "next" | "back" | "down" | "stay") => {
    const n = naming.current, text = nameField.current?.value.replace(/\s+/g, " ").trim() ?? "";
    if (!n) return;
    naming.current = null;
    if (keep && text && text !== sheet.columns[n.c]?.name) now.current.onRename?.(n.c, text);
    const to = then === "back" ? n.c - 1 : n.c + 1;
    if ((then === "next" || then === "back") && to >= 0 && to < nCols) { startName(to, "", n.run); return; }
    if (then) { root.current?.focus({ preventScroll: true }); if (then === "stay") go({ v: -1, c: n.c }); else go({ v: 0, c: n.run }); } else paint(0);
  };
  const onName = (e: KeyboardEvent) => {
    if (e.isComposing || e.keyCode === 229) return;
    e.stopPropagation();
    if (e.key === "Escape") { e.preventDefault(); endName(false, "stay"); }
    // In a new table Enter goes on to the next heading that waits for a name, and then to the rows.
    else if (e.key === "Enter") { e.preventDefault(); endName(true, sheet.columns[naming.current?.c ?? 0]?.unnamed && sheet.columns[(naming.current?.c ?? 0) + 1]?.unnamed ? "next" : "down"); }
    else if (e.key === "Tab") { e.preventDefault(); endName(true, e.shiftKey ? "back" : "next"); }
    else if (e.key === "ArrowDown") { e.preventDefault(); endName(true, "down"); }
  };
  const pressHead = (c: number) => {
    // There is nothing to put in order by a column that waits for its name.
    if (sheet.columns[c]?.unnamed && now.current.onRename) { startName(c); return; } endEdit(true); now.current.onSort(nextSort(c)); };
  /** The rows a menu is about: those selected with `v`, or that one alone. */
  const openRows = (v: number, x: number, y: number) => {
    if (!now.current.onRows || rows[v] === undefined) return;
    endEdit(true);
    const { v1, v2 } = range(), inside = touched.current && v >= v1 && v <= v2;
    if (!inside) { anchor.current = { v, c: nCols - 1 }; at.current = { v, c: 0 }; touched.current = true; }
    root.current?.focus({ preventScroll: true });
    paint(0);
    const { c1, c2 } = range();
    now.current.onRows(rows.slice(inside ? v1 : v, (inside ? v2 : v) + 1), rows[v] ?? 0, { x, y }, { columns: c2 - c1 + 1, ...(inside && v2 > v1 && now.current.onEdits ? { onDown: down } : {}) });
  };
  const openColumn = (c: number) => {
    const el = root.current?.querySelector<HTMLElement>(`.tb-head [data-c="${c}"]`);
    if (!el || !now.current.onColumn) return;
    endEdit(true);
    // The menu gives focus back to where it was: the grid, at this heading.
    root.current?.focus({ preventScroll: true });
    at.current = anchor.current = { v: -1, c }; touched.current = true;
    paint(0);
    now.current.onColumn(c, el);
  };
  const onKey = (e: KeyboardEvent) => {
    if (e.defaultPrevented) return;
    if (e.key === "Escape" && drag.current && typeof drag.current === "object" && "carry" in drag.current && drag.current.to >= 0) { e.preventDefault(); e.stopPropagation(); dropped(false); return; }
    const mod = e.metaKey || e.ctrlKey, k = e.key, e0 = typing.current;
    if (e0) {
      if (e.isComposing || e.keyCode === 229) return;
      if (k === "Escape") { e.preventDefault(); e.stopPropagation(); endEdit(false, e0); }
      else if (k === "Enter" && (e.altKey || mod)) { e.preventDefault(); const el = area.current; if (el) { el.setRangeText("\n", el.selectionStart, el.selectionEnd, "end"); grow(); } }
      else if (k === "Enter") { e.preventDefault(); const c = run.current ?? e0.c; run.current = null; endEdit(true, { v: Math.max(0, e0.v + (e.shiftKey ? -1 : 1)), c }); }
      else if (k === "Tab") { e.preventDefault(); run.current ??= e0.c; endEdit(true, step(e0, e.shiftKey) ?? e0); }
      else if (e0.quick && !mod && !e.shiftKey && !e.altKey && k.startsWith("Arrow")) { e.preventDefault(); run.current = null; endEdit(true, { v: Math.max(0, e0.v + (k === "ArrowUp" ? -1 : k === "ArrowDown" ? 1 : 0)), c: e0.c + (k === "ArrowLeft" ? -1 : k === "ArrowRight" ? 1 : 0) }); }
      return;
    }
    if (e.target !== root.current) return;
    const p = at.current, end = count - 1, last = nCols - 1, page = Math.max(1, Math.floor((box.current.h - HEAD) / rowH) - 1);
    const hold = () => { e.preventDefault(); leaving.current = false; };
    if (k.startsWith("Arrow") || k.startsWith("Page") || k === "Home" || k === "End" || k === "Escape") run.current = null;
    if (k === "Tab" && !mod && !e.altKey) {
      // While a table is being filled in, Tab goes from cell to cell. From the last one, after Escape, and in a table that is only read, it leaves.
      const next = step(p, e.shiftKey);
      if (!now.current.onEdit || leaving.current || !next || p.v < 0) { leaving.current = false; return; }
      hold(); run.current ??= p.c; go(next);
    }
    else if ((k === "ArrowLeft" || k === "ArrowRight") && e.altKey && e.shiftKey && !mod && now.current.onMoveColumn) { hold(); moveTo(p.c, p.c + (k === "ArrowLeft" ? -1 : 1)); }
    else if (k.startsWith("Arrow") && e.altKey && !mod) { if (k === "ArrowDown") { hold(); if (p.v < 0) openColumn(p.c); } else if (k !== "ArrowUp") { hold(); resize(p.c, (edges[p.c + 1] ?? 0) - (edges[p.c] ?? 0) + (k === "ArrowLeft" ? -16 : 16)); widthSaid.current = `${sheet.columns[p.c]?.name || `Column ${p.c + 1}`}, ${hand.current[p.c]} pixels wide`; paint(0); } }
    else if (k.startsWith("Arrow")) {
      hold();
      const dv = k === "ArrowUp" ? -1 : k === "ArrowDown" ? 1 : 0, dc = k === "ArrowLeft" ? -1 : k === "ArrowRight" ? 1 : 0;
      if (dv > 0 && p.v === end && !e.shiftKey && !mod && more.current) { scrollTo(real); more.current.focus({ preventScroll: true }); return; }
      // The "+" stands after the last heading and is no stop for Tab: without this only the mouse could add a column.
      if (dc > 0 && p.v < 0 && p.c === last && !e.shiftKey && !mod && plus.current) { if (root.current) root.current.scrollLeft = root.current.scrollWidth; plus.current.focus({ preventScroll: true }); return; }
      if (mod) go({ v: dv < 0 ? Math.min(p.v, 0) : dv > 0 ? end : p.v, c: dc < 0 ? 0 : dc > 0 ? last : p.c }, e.shiftKey);
      else go({ v: e.shiftKey ? Math.max(0, p.v + dv) : p.v + dv, c: p.c + dc }, e.shiftKey);
    }
    else if (k === "Home" || k === "End") { hold(); go(k === "Home" ? { v: mod ? 0 : p.v, c: 0 } : { v: mod ? end : p.v, c: last }, e.shiftKey); }
    else if (k === "PageDown" || k === "PageUp") { hold(); go({ v: clamp(p.v + (k === "PageDown" ? page : -page), 0, end), c: p.c }, e.shiftKey); }
    else if (mod && !e.altKey && !e.shiftKey && k.toLowerCase() === "a") { hold(); take({ v: 0, c: 0 }, { v: end, c: last }); }
    // As in other tables: Control with Space takes whole columns, Shift with Space whole rows.
    else if (k === " " && e.ctrlKey && !e.altKey && !e.shiftKey && count) { const { c1, c2 } = range(); hold(); take({ v: 0, c: c1 }, { v: end, c: c2 }); }
    else if (k === " " && e.shiftKey && !mod && !e.altKey && p.v >= 0) { const { v1, v2 } = range(); hold(); take({ v: v1, c: 0 }, { v: v2, c: last }); }
    else if (mod && !e.altKey && !e.shiftKey && k.toLowerCase() === "d" && now.current.onEdits && p.v >= 0) { hold(); down(); }
    else if (k === "ContextMenu" || (k === "F10" && e.shiftKey)) {
      hold();
      const el = p.v >= 0 && now.current.onRows ? root.current?.querySelector(`[data-v="${p.v}"] [data-c="${p.c}"]`)?.getBoundingClientRect() : null;
      if (el) openRows(p.v, el.left + 4, el.bottom + 2); else openColumn(p.c);
    }
    else if (mod) return;
    else if (k === "Escape") {
      if (anchor.current.v !== p.v || anchor.current.c !== p.c) { hold(); go(p); }
      else if (reading.current) { hold(); reading.current = false; paint(0); }
      leaving.current = true;
    }
    else if (p.v < 0) {
      if (k === "Enter" || k === " ") { hold(); pressHead(p.c); }
      else if (now.current.onRename && (k === "F2" || (k.length === 1 && !e.altKey))) { hold(); startName(p.c, k === "F2" ? "" : k); }
    }
    else if (k === " ") { hold(); reading.current = !reading.current; touched.current = true; paint(0); }
    else if (k === "Enter" && run.current !== null) { hold(); const c = run.current; run.current = null; go({ v: p.v + 1, c }); }
    else if ((k === "Enter" && !e.shiftKey) || k === "F2") { hold(); if (now.current.onEdit) startEdit(false); else { reading.current = !reading.current; paint(0); } }
    else if (!now.current.onEdit) return;
    else if (k === "Delete" || k === "Backspace") { hold(); clear(); }
    // Not held back: the key goes on into the field that now has the focus.
    else if ((k.length === 1 && !e.altKey) || (k.length === 1 && e.getModifierState?.("AltGraph")) || k === "Process" || k === "Dead" || e.keyCode === 229) { leaving.current = false; startEdit(true); if (!typing.current) e.preventDefault(); }
  };
  const step = (p: Place, back: boolean): Place | null => {
    const next = back ? (p.c > 0 ? { v: p.v, c: p.c - 1 } : { v: p.v - 1, c: nCols - 1 }) : p.c < nCols - 1 ? { v: p.v, c: p.c + 1 } : { v: p.v + 1, c: 0 };
    return next.v < 0 || next.v >= count ? null : next;
  };

  // ------------------------------------------------------------------ the pointer
  const resize = (c: number, w: number) => { hand.current = [...hand.current]; hand.current[c] = Math.round(clamp(w, MIN_W, 1_200)); now.current.onWidths?.(hand.current); paint(0); };
  const moveTo = (c: number, to: number) => {
    if (to < 0 || to >= nCols || to === c) return;
    bound.current = { sheet, c: to };
    now.current.onMoveColumn?.(c, to);
    widthSaid.current = `${sheet.columns[c]?.name || `Column ${c + 1}`}, column ${to + 1} of ${nCols}`;
    reveal({ v: -1, c: to });
    paint(0);
  };
  /** A heading in hand: its column goes to the edge nearest to the pointer, and the table slides on while it is held at a side. */
  const carry = (x: number) => {
    const d = drag.current, el = root.current, r = el?.getBoundingClientRect();
    if (!d || typeof d === "string" || !("carry" in d) || !el || !r) return;
    const from = r.left + gut + (pin ? first : 0), across = x - r.left - gut, y = pin && across < first ? across : across + el.scrollLeft;
    let gap = 0;
    while (gap < nCols && ((edges[gap] ?? 0) + (edges[gap + 1] ?? 0)) / 2 < y) gap++;
    d.to = gap > d.carry ? gap - 1 : gap;
    const slide = x > r.left + el.clientWidth - 24 ? 24 : x < from + 24 ? -24 : 0, was = el.scrollLeft;
    if (slide) el.scrollLeft += slide;
    beyond.current = { x, y: 0 };
    if (el.scrollLeft === was) letGo(); else if (!holding.current) holding.current = window.setInterval(() => onwards.current(), HOLD_MS);
    paint(0);
  };
  const dropped = (keep: boolean) => {
    const d = drag.current;
    drag.current = null;
    letGo();
    if (!d || typeof d === "string" || !("carry" in d) || d.to < 0) return;
    carried.current = true;
    root.current?.focus({ preventScroll: true });
    if (keep && d.to !== d.carry) { at.current = anchor.current = { v: -1, c: d.carry }; touched.current = true; moveTo(d.carry, d.to); } else paint(0);
  };
  const fitTo = (c: number) => resize(c, clamp(wantWidth(sheet, c, penFor(root.current), sampleRows(sheet.rows, 3_000, 2_000)), MIN_W, 640));
  const hit = (x: number, y: number): Place => {
    const el = root.current, r = el?.getBoundingClientRect();
    if (!el || !r) return at.current;
    const across = x - r.left - gut, c = pin && across < first ? 0 : colAt(edges, across + el.scrollLeft);
    return { v: clamp(Math.floor((y - r.top + tall.current.top + tall.current.off - HEAD) / rowH), 0, Math.max(0, count - 1)), c };
  };
  const pick = (el: Element, x: number, y: number, extend: boolean): "cells" | "rows" | false => {
    if (el.closest(".tb-corner")) { take({ v: 0, c: 0 }, { v: count - 1, c: nCols - 1 }); return false; }
    if (!el.closest("[data-v]")) return false;
    const p = hit(x, y);
    if (el.closest(".tb-num")) { const from = extend ? anchor.current.v : p.v; take({ v: p.v, c: 0 }, { v: from, c: nCols - 1 }); return "rows"; }
    if (!el.closest("[data-c]")) return false;
    go(p, extend);
    return "cells";
  };
  const onDown = (e: PointerEvent) => {
    const el = e.target as Element, held = el.closest("[data-head]");
    carried.current = false;
    if (el === area.current || el === nameField.current) return;
    if (held && now.current.onMoveColumn && nCols > 1 && e.button === 0 && e.pointerType !== "touch") { drag.current = { carry: Number(held.getAttribute("data-head")), x: e.clientX, to: -1 }; return; }
    const grip = el.closest(".tb-grip");
    if (grip && e.button === 0) {
      e.preventDefault();
      const c = Number(grip.getAttribute("data-grip"));
      drag.current = { c, x: e.clientX, w: (edges[c + 1] ?? 0) - (edges[c] ?? 0) };
      root.current?.setPointerCapture?.(e.pointerId);
      return;
    }
    if (el.closest("button") || e.pointerType === "touch" || e.button !== 0) return; // a finger may be scrolling: its tap is a click
    endEdit(true);
    run.current = null;
    drag.current = pick(el, e.clientX, e.clientY, e.shiftKey) || null;
  };
  /** The selection reaches to where the pointer is. Past an edge that is the next row or column out of sight, and it goes on while the pointer is held there. */
  const reach = (x: number, y: number) => {
    const p = hit(x, y), el = root.current, r = el?.getBoundingClientRect();
    if (drag.current === "rows") { if (p.v !== at.current.v) { const from = anchor.current; take({ v: p.v, c: 0 }, from); reveal({ v: p.v, c: 0 }); } }
    else if (p.v !== at.current.v || p.c !== at.current.c) go(p, true);
    const out = !!el && !!r && (y > r.top + el.clientHeight || y < r.top + HEAD || (drag.current === "cells" && (x > r.left + el.clientWidth || x < r.left + gut)));
    // The words under the pointer outside the table are not what is being selected, and a menu for them would come in place of the table's own.
    const words = window.getSelection?.();
    if (words && !words.isCollapsed) words.removeAllRanges();
    beyond.current = { x, y };
    if (!out) letGo(); else if (!holding.current) holding.current = window.setInterval(() => onwards.current(), HOLD_MS);
  };
  const letGo = () => { clearInterval(holding.current); holding.current = 0; };
  onwards.current = () => { if (drag.current && typeof drag.current === "object" && "carry" in drag.current) carry(beyond.current.x); else if (drag.current === "cells" || drag.current === "rows") reach(beyond.current.x, beyond.current.y); else letGo(); };
  const onMove = (e: PointerEvent) => {
    const d = drag.current;
    if (!d) return;
    if (!e.buttons) { drag.current = null; letGo(); return; }
    if (typeof d === "object" && "carry" in d) {
      if (d.to < 0 && Math.abs(e.clientX - d.x) < 6) return;
      if (!root.current?.hasPointerCapture?.(e.pointerId)) { endEdit(true); root.current?.setPointerCapture?.(e.pointerId); }
      carry(e.clientX);
      return;
    }
    if (typeof d === "object") { resize(d.c, d.w + e.clientX - d.x); return; }
    const p = hit(e.clientX, e.clientY);
    if (p.v === at.current.v && (d === "rows" || p.c === at.current.c) && !holding.current) return;
    // Held only once it moves: a pointer held from the press would take the double press away from the cell.
    if (!root.current?.hasPointerCapture?.(e.pointerId)) root.current?.setPointerCapture?.(e.pointerId);
    reach(e.clientX, e.clientY);
  };
  const onClick = (e: MouseEvent) => {
    const el = e.target as Element, head = el.closest("button[data-head]"), menu = el.closest("button[data-menu]");
    if (carried.current) { carried.current = false; return; }
    if (head) { pressHead(Number(head.getAttribute("data-head"))); root.current?.focus({ preventScroll: true }); return; }
    if (menu) { openColumn(Number(menu.getAttribute("data-menu"))); return; }
    const more = el.closest("button[data-rows]");
    if (more) { const r = more.getBoundingClientRect(); openRows(Number(more.closest("[data-v]")?.getAttribute("data-v")), r.left, r.bottom + 4); return; }
    if ((e as PointerEvent).pointerType !== "touch" || el.closest("button, input, textarea, .tb-grip")) return;
    const p = hit(e.clientX, e.clientY), again = touched.current && el.closest("[data-v] [data-c]") && p.v === at.current.v && p.c === at.current.c;
    endEdit(true);
    // A second tap on the same cell opens it.
    if (again) startEdit(false); else pick(el, e.clientX, e.clientY, false);
  };
  const onDouble = (e: MouseEvent) => {
    const el = e.target as Element, grip = el.closest(".tb-grip");
    if (grip) { fitTo(Number(grip.getAttribute("data-grip"))); return; }
    if (el.closest("[data-v] [data-c]") && !el.closest("textarea")) { if (now.current.onEdit) startEdit(false); else { reading.current = true; paint(0); } }
  };

  // ------------------------------------------------------------------ drawing
  const spanOf = () => {
    const { h, w, left } = box.current, top = tall.current.top + tall.current.off, high = h || 600, broad = w || 1200;
    const v1 = Math.max(0, Math.floor((top / rowH - OVER) / STEP) * STEP), slots = Math.ceil((high / rowH + 2 * OVER) / STEP + 1) * STEP, v2 = Math.min(count, v1 + slots);
    const c1 = clamp(colAt(edges, left + (pin ? first : 0)) - 1, pin ? 1 : 0, Math.max(0, nCols - 1)), c2 = nCols ? Math.min(nCols - 1, colAt(edges, left + broad - gut) + 1) : -1;
    return { v1: Math.min(v1, Math.max(0, count - 1)), v2, c1, c2, slots };
  };
  const keyOf = (): string => { const s = spanOf(); return `${s.v1} ${s.v2} ${s.c1} ${s.c2} ${tall.current.off === 0 ? 0 : tall.current.off} ${box.current.left > 0}`; };
  windowKey.current = keyOf();
  // `slots`: as many places as are drawn. A row that scrolls out hands its elements to the one that scrolls in.
  const { v1, v2, c1, c2, slots } = spanOf(), across = `${c1} ${c2}`;
  const cols = useMemo(() => Array.from({ length: Math.max(0, c2 - c1 + 1) }, (_, i) => c1 + i), [across]);
  const pattern = useMemo(() => wordsPattern(words), [words]);
  const off = tall.current.off, before = (edges[c1] ?? 0) - (pin ? first : 0), full = gut + wide + (props.onAddColumn ? PLUS + 6 : 14);
  const a = at.current, sel = range(), several = sel.v2 > sel.v1 || sel.c2 > sel.c1, e = typing.current;

  const peersAt = new Map<number, GridPeer[]>();
  for (const p of live?.peers ?? []) { const l = peersAt.get(p.row); if (l) l.push(p); else peersAt.set(p.row, [p]); }
  const old = held.current, next = new Map<number, Held>();
  for (let v = v1; v < v2; v++) {
    const row = rows[v];
    if (row === undefined) continue;
    const inSel = touched.current && several && v >= sel.v1 && v <= sel.v2, on = touched.current && a.v === v ? a.c : -1, isLit = !!lit?.has(row), menu = !!props.onRows && on >= 0, top = HEAD + v * rowH - off, no = noOf(row), peers = peersAt.get(row);
    const sig = [sheet, row, v, cols, pin, before, edges, top, on, inSel, inSel ? sel.c1 : 0, inSel ? sel.c2 : 0, isLit, pattern, rowH, full, flash.current === v, no, peers ? peers.map((p) => `${p.col} ${p.hue} ${p.typing ? 1 : 0} ${p.name}`).join("\u0001") : ""];
    const slot = v % slots, kept = old.get(slot);
    const keep = kept && same(kept.sig, sig) ? kept : { sig, node: (
      <div key={slot} class={`tb-row${isLit ? " lit" : ""}${flash.current === v ? " found" : ""}`} role="row" aria-rowindex={v + 2} data-v={v} style={{ top, height: rowH, width: full }}>
        <Row id={id} sheet={sheet} row={row} v={v} cols={cols} pin={pin} before={before} edges={edges} on={on} sel={inSel ? [sel.c1, sel.c2] : null} lit={isLit} pattern={pattern} menu={menu} no={no} peers={peers} />
      </div>
    ) as VNode };
    next.set(slot, keep);
  }
  held.current = next;
  // On the page the rows are in their own order, for a screen reader reads them so. Putting them back in it costs a layout of
  // everything, so while the table is moving they stay where they are among each other (each is placed by its top anyway).
  const kept = moving.current ? line.current.filter((slot) => next.has(slot)) : [], had = new Set(kept);
  line.current = [...kept, ...[...next.keys()].filter((slot) => !had.has(slot))];
  const drawn = line.current.map((slot) => (next.get(slot) as Held).node);
  const inSight = pin ? [0, ...cols] : cols;
  useGridMotion(root, { rows, sort: sort ? `${sort.column}${sort.down ? " down" : ""}` : "", from: v1, to: v2, rowH, says: (row) => inSight.map((c) => sheet.text(row, c)).join("\u0001") });

  const inHand = drag.current, hold = inHand && typeof inHand === "object" && "carry" in inHand && inHand.to >= 0 ? inHand : null;
  const heading = (c: number) => {
    const col = sheet.columns[c], s = sort?.column === c ? (sort.down ? -1 : 1) : 0, to = nextSort(c), on = touched.current && a.v < 0 && a.c === c;
    const inside = touched.current && several && c >= sel.c1 && c <= sel.c2;
    return (
      <span key={c} id={`${id}--1-${c}`} role="columnheader" aria-colindex={c + 2} aria-sort={s === 1 ? "ascending" : s === -1 ? "descending" : "none"} data-c={c}
        class={`tb-cell${col?.kind === "number" ? " n" : ""}${pin && c === 0 ? " pin" : ""}${on ? " on" : ""}${s ? " sorted" : ""}${inside || (touched.current && a.c === c) ? " in" : ""}${hold?.carry === c ? " held" : ""}`} style={{ width: (edges[c + 1] ?? 0) - (edges[c] ?? 0) }}>
        {naming.current?.c === c ? <input ref={nameField} class="tb-name" type="text" aria-label="Name of the column" placeholder={col?.unnamed ? "Name" : undefined} maxLength={200} spellcheck={false} autoComplete="off" onKeyDown={onName} onBlur={() => endName(true)} /> : <>
        <button type="button" class={`tb-sort${col?.unnamed ? " tb-unnamed" : ""}`} tabIndex={-1} data-head={c} title={col?.unnamed ? "Give this column a name" : `${col?.name ?? ""}\n${to ? sortWords(col, to.down) : "Back to the order of the file"}${props.onMoveColumn && nCols > 1 ? "\nDrag to move the column" : ""}`}>
          <span class="tb-tx">{col?.name}</span>
          {s !== 0 && <Icon name={s === 1 ? "up" : "down"} size={12} />}
        </button>
        {props.onColumn && <button type="button" class="tb-menu" tabIndex={-1} data-menu={c} aria-haspopup="menu" aria-label={`More for ${col?.name ?? "this column"}`} title={`More for ${col?.name ?? "this column"}`}><Icon name="more" size={14} /></button>}</>}
        <span class="tb-grip" data-grip={c} aria-hidden="true" />
      </span>
    );
  };
  const edgeOf = (c: number) => (pin && c === 0 ? box.current.left : 0) + gut + (edges[c] ?? 0);
  const activeDrawn = a.v < 0 ? (a.c >= c1 && a.c <= c2) || (pin && a.c === 0) : a.v >= v1 && a.v < v2 && ((a.c >= c1 && a.c <= c2) || (pin && a.c === 0));
  const bubble = tip.current;

  return (
    <div class={`tb-grid${lit && lit.size >= count ? " all-lit" : ""}`} style={{ "--tb-gut": `${gut}px`, "--tb-row": `${rowH}px`, "--tb-head": `${HEAD}px` }}>
      <span ref={probe} class="tb-probe" aria-hidden="true" />
      <div ref={root} class={`tb-scroll${box.current.left > 0 ? " slid" : ""}${hold ? " carrying" : ""}`} role="grid" tabIndex={0} aria-label={name} aria-describedby={`${id}-how`} aria-multiselectable="true" aria-readonly={props.onEdit ? undefined : true}
        aria-rowcount={count + 1 + (onAddRow ? 1 : 0)} aria-colcount={nCols + 1} aria-activedescendant={!e && touched.current && activeDrawn ? `${id}-${a.v}-${a.c}` : undefined}
        onKeyDown={onKey} onScroll={onScroll} onPointerDown={onDown} onPointerMove={onMove} onPointerUp={() => dropped(true)} onPointerCancel={() => dropped(false)} onClick={onClick} onDblClick={onDouble}
        onFocus={(ev) => { if (ev.target === root.current && !touched.current) { touched.current = true; if (count && a.v < 0) at.current = anchor.current = { v: 0, c: 0 }; paint(0); } }}
        onContextMenu={(ev) => { const el = ev.target as Element, h = el.closest(".tb-head [data-c]"), r = el.closest("[data-v]"); if (r && props.onRows && !el.closest("textarea")) { ev.preventDefault(); openRows(Number(r.getAttribute("data-v")), ev.clientX, ev.clientY); return; } if (h && props.onColumn) { ev.preventDefault(); openColumn(Number(h.getAttribute("data-c"))); } }}
        onCopy={(ev) => { const out = e || naming.current ? null : copied(); if (!out || !ev.clipboardData) return; ev.preventDefault(); ev.clipboardData.setData("text/plain", out.text); ev.clipboardData.setData("text/html", out.html); }}
        onCut={(ev) => { const out = e || naming.current ? null : copied(); if (!out || !ev.clipboardData) return; ev.preventDefault(); ev.clipboardData.setData("text/plain", out.text); ev.clipboardData.setData("text/html", out.html); if (now.current.onEdit) clear(out.last); }}
        onPaste={(ev) => { if (e || naming.current || !props.onEdit || !ev.clipboardData || at.current.v < 0) return; ev.preventDefault(); paste(ev.clipboardData.getData("text/plain")); }}>
        <div class="tb-in" role="presentation" style={{ width: full, height: Math.min(real, 15_000_000) }}>
          {hold && <span class="tb-drop" aria-hidden="true" style={{ left: gut + (edges[hold.to > hold.carry ? hold.to + 1 : hold.to] ?? 0) }} />}
          <div class="tb-head" role="row" aria-rowindex={1} style={{ width: full }}>
            <span class="tb-corner" role="columnheader" aria-colindex={1} aria-label="Row number" title="Select everything" />
            {pin && heading(0)}
            <span role="presentation" class="tb-gap" style={{ width: before }} />
            {cols.map(heading)}
            {props.onAddColumn && c2 >= nCols - 1 && <span role="presentation" class="tb-addcol" style={{ width: PLUS }}><button ref={plus} type="button" tabIndex={-1} aria-label="Add a column" title="Add a column" onKeyDown={(ev) => { if (ev.key === "ArrowLeft") { ev.preventDefault(); root.current?.focus({ preventScroll: true }); go({ v: -1, c: nCols - 1 }); } }} onClick={(ev) => { endEdit(true); now.current.onAddColumn?.(ev.currentTarget); }}><Icon name="plus" size={14} /></button></span>}
          </div>
          <div role="rowgroup" class="tb-body">{drawn}</div>
          {onAddRow && (
            <div class="tb-add" role="row" aria-rowindex={count + 2} style={{ top: HEAD + count * rowH - off }}>
              <span role="gridcell" aria-colindex={1}>
                <button ref={more} type="button" onClick={addRow} onKeyDown={(ev) => { if (ev.key === "ArrowUp" && count) { ev.preventDefault(); root.current?.focus({ preventScroll: true }); go({ v: count - 1, c: a.c }); } }}><span class="tb-plus"><Icon name="plus" size={13} /></span>Add a row</button>
              </span>
            </div>
          )}
          {props.onEdit && <textarea ref={area} class={`tb-field${e ? " open" : ""}${sheet.columns[a.c]?.kind === "number" ? " n" : ""}`} rows={1} tabIndex={-1} aria-hidden={e ? undefined : "true"} aria-label={`${sheet.columns[a.c]?.name ?? ""}, row ${noOf(rows[a.v] ?? 0)}`} spellcheck={false} autocomplete="off"
            style={{ left: edgeOf(a.c), top: HEAD + Math.max(0, a.v) * rowH - off }} onInput={onType} onBlur={() => endEdit(true)} />}
          {bubble && <span class={`tb-tip${bubble.v * rowH + HEAD * 2 + rowH > tall.current.top + off + box.current.h ? " up" : ""}`} aria-hidden="true" style={{ left: clamp(edgeOf(bubble.c), box.current.left + gut, Math.max(gut, box.current.left + (box.current.w || 900) - 268)), top: HEAD + bubble.v * rowH - off }}>{bubble.text}</span>}
        </div>
        {!count && <p class="tb-none">{words?.trim() ? `No row holds “${words.trim().slice(0, 60)}”.` : (live?.total ?? sheet.rows) ? "No rows to show." : "No rows yet."}</p>}
      </div>
      <CellReader sheet={sheet} rows={rows} total={live?.total ?? sheet.rows} no={noOf(rows[a.v] ?? 0)} at={touched.current && a.v >= 0 && count ? a : null} range={several && touched.current ? sel : null} open={reading.current} link={!several && touched.current && a.v >= 0 && rows[a.v] !== undefined ? props.rowLink?.(rows[a.v] ?? 0) : undefined}
        formula={a.v >= 0 && rows[a.v] !== undefined ? formulaAt(sheet, rows[a.v] ?? 0, a.c) : null} onOpen={(open) => { reading.current = open; paint(0); root.current?.focus({ preventScroll: true }); }} />
      <span id={`${id}-how`} class="sr-only">{props.onEdit ? "Arrow keys move. Enter changes a cell, Space reads all of it, Shift and F10 open a menu. Press Escape and then Tab to leave the table." : "Arrow keys move, and Space reads all of a cell."}{` ${keyWord("Alt")} with the left or right arrow changes the width of a column${props.onMoveColumn ? ", and with Shift moves it" : ""}. Control and Space selects a column, Shift and Space a row.`}</span>
      <span class="sr-only" role="status">{bubble?.text ?? widthSaid.current}</span>
    </div>
  );
}
