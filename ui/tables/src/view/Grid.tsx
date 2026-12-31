/** biome-ignore-all lint/a11y/useSemanticElements: only the rows and columns in sight are drawn, which a <table> cannot do; the ARIA grid pattern says the same */
/** biome-ignore-all lint/a11y/useFocusableInteractive: the ARIA grid pattern with aria-activedescendant: the grid takes the focus, its cells never do */
// The table itself: rows and columns to scroll, sort, read, select, copy and type in. Only the cells in sight are on the page,
// in both directions, so two hundred thousand rows by two hundred columns scroll like twenty. It holds where the person is and
// how wide the columns are; the sheet, which rows to show and every change belong to the app (props in, callbacks out).
// The sums it stands on are in gridMath.ts. What the person makes of the view (which columns, their order, what stands under them,
// groups, colours) is worked out around it, in `Grid` at the end, from gridLayout.ts: inside, a column is its place on screen.
import type { ComponentChildren, VNode } from "preact";
import { useCallback, useEffect, useId, useLayoutEffect, useMemo, useReducer, useRef, useState } from "preact/hooks";
import { Icon, keyWord } from "@mini/kit";
import type { FileSheet, RowSort, Sheet } from "../types";
import { CellReader } from "./CellReader";
import { type Figure, type GridLayout, headingAt, type Height, listOf, movedTo, overAt, type RowGroup, seenAs, shownOf, sortAlso, sortFrom, sortsOf } from "./gridLayout";
import { FootEnd, TableMenu, type TablePage, TotalMenu, TotalsRow } from "./GridFoot";
import { useGridMotion } from "./gridMotion";
import type { Paint } from "./gridRules";
import { useFeet, useGroups, usePaint } from "./gridReckon";
import { clamp, colAt, drawnWidth, edgesOf, FIGURE_SIGNS, fitWidths, forms, MIN_W, oneLine, pasted, type Pen, sampleRows, sortWords, type Tall, tallPlace, tallScroll, wantWidth, wordsPattern } from "./gridMath";
import "./tables.css";
import "./grid.css";

export interface GridHandle {
  reveal(row: number, col?: number): void;
  /** Slides sideways until this column is in sight. The cell the person is on stays the one it was. */
  show(col: number): void;
  focus(): void;
  /** Puts the person in a heading, to give the column a name. */
  name(col: number): void;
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
  /** A row more in one of the groups. `by`: the columns the group is of, the outer one first; `rows`: the rows in it. */
  onAddUnder?: (group: { by: number[]; rows: readonly number[] }) => void;
  /** Left out: the columns keep their names. */
  onRename?: (col: number, name: string) => void;
  /** One more column at the end was asked for, with the button that was pressed. With it, cells pasted past the last column are handed over too. */
  onAddColumn?: (anchor: HTMLElement) => void;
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
  /** Draws the inside of a cell another way; undefined: as its words, which are given with what was looked for marked in them. Another function draws every cell again. */
  cell?: (row: number, col: number, words: ComponentChildren) => ComponentChildren | undefined;
  /** Asked before the typing in a cell begins: true when the app opened something of its own for it. `key`: the letter that began it. */
  onOpenCell?: (row: number, col: number, el: HTMLElement | null, key?: string) => boolean;
  /** What the person made of the view (gridLayout.ts), by the sheet's columns. Kept by the app. */
  layout?: GridLayout;
  /** Some of it is to change. `said`: something went from where the person looks, in a few words, and Undo is offered. Left out: the view stays as it is. */
  onLayout?: (change: Partial<GridLayout>, said?: string) => void;
}
/** `fit` makes every column as wide as what it holds. */
interface InnerHandle extends GridHandle { fit(): void }
/** What the table itself is told besides: all of it by place on screen. */
interface Inner extends Omit<GridProps, "layout" | "onLayout" | "gridRef"> {
  gridRef: { current: InnerHandle | null };
  /** How many columns the sheet has, on screen or not. */
  wide: number;
  /** What one of the sheet's columns is called. */
  nameOf: (column: number) => string;
  /** The sheet's columns that are on screen, from the left. */
  order: readonly number[];
  /** The order as the app has it, by the sheet's columns: it stays the same while a column is only moved or hidden. */
  sorted: RowSort | null;
  frozen: number | undefined;
  height: Height | undefined;
  feet: readonly (Figure | undefined)[] | null;
  onFoot: (col: number, anchor: HTMLElement) => void;
  headings: readonly RowGroup[] | null;
  /** Where each heading stands among the rows. */
  places: readonly number[];
  onShut: (group: RowGroup) => void;
  /** The figures of a group, by place on screen. */
  figures: (group: RowGroup) => readonly (Figure | undefined)[] | null;
  paint: ((row: number, col: number) => Paint | undefined) | null;
  /** The rows are to go by this column too, after the ones they go by. */
  onAlso: (col: number) => void;
  /** A column was carried to another place. */
  onMove?: (from: number, to: number) => void;
  /** What stands at the end of the line at the foot. */
  end: VNode | null;
}

/** A place in the grid: `v` counts the rows as shown, from 0, and -1 is the heading row. */
interface Place { v: number; c: number }
interface Typing extends Place { row: number; was: string; /** Begun by typing: the arrows then leave the cell. */ quick: boolean }
interface Held { sig: readonly unknown[]; node: VNode }

/** A heading that is being carried: from where, and before which place it would be put down. Null until it has moved. */
interface Carry { carry: number; x: number; to: number | null }
const isCarry = (d: unknown): d is Carry => !!d && typeof d === "object" && "carry" in d;
const FIGURE_WORDS: Record<Figure["of"], string> = { sum: "sum", average: "average", lowest: "lowest", highest: "highest", filled: "filled", different: "different" };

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
const FORMULA = "This cell is worked out by a formula in the file.", WORKED = "This column is worked out from others.", JOINED = "This cell is joined with others in Excel. Type in the first of them.";

/** Kept: making one for every row drawn took longer than drawing the row. */
const digits = new Intl.NumberFormat("en-US");

const same = (a: readonly unknown[], b: readonly unknown[]): boolean => a.length === b.length && a.every((x, i) => x === b[i]);
const formulaAt = (sheet: Sheet | FileSheet, row: number, col: number): string | null => ("formula" in sheet && sheet.formulas && row >= 0 && row < sheet.rows ? sheet.formula(row, col) : null);
const joinedAt = (sheet: Sheet | FileSheet, row: number, col: number): boolean => "joined" in sheet && row >= 0 && row < sheet.rows && !!sheet.joined?.(row, col);
/** Whether the cell is worked out, or lies under one it is joined with: nothing can be typed there. */
const shutAt = (sheet: Sheet | FileSheet, row: number, col: number): boolean => formulaAt(sheet, row, col) !== null || joinedAt(sheet, row, col);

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

const pinLeft = (edges: readonly number[], c: number): string => `calc(var(--tb-gut) + ${edges[c] ?? 0}px)`;
const paintClass = (p: Paint): string => `${p.hue === undefined ? "" : " tinted"}${p.bar ? ` bar${p.bar.below ? " below" : ""}` : ""}${p.sign === "bold" ? " strong" : ""}`;
const paintStyle = (p: Paint) => ({
  ...(p.hue === undefined ? {} : { "--tb-hue": `var(--peer-${p.hue})`, "--tb-much": `${Math.round((p.strength ?? 1) * 26)}%` }),
  ...(p.bar ? { "--tb-bar": `var(--peer-${p.bar.hue})`, "--tb-bar-at": `${(p.bar.from * 100).toFixed(2)}%`, "--tb-bar-end": `${((p.bar.from + p.bar.size) * 100).toFixed(2)}%` } : {}),
});
/** What says a rule's colour without the colour. */
function PaintSign({ look }: { look: Paint }) {
  if (look.fifth) return <span class="tb-fifth" data-n={look.fifth} aria-hidden="true" />;
  return look.sign && look.sign !== "bold" ? <span class="tb-sign" data-sign={look.sign} aria-hidden="true" /> : null;
}

/** What a row draws: one element per cell in sight, and no more, for that is what scrolling costs. Rows are kept and drawn again only when something in them changed. */
function Row({ id, sheet, row, v, cols, pins, before, edges, on, sel, lit, pattern, menu, no, peers, draw, tall, paint, order }: {
  id: string; sheet: Sheet | FileSheet; row: number; v: number; cols: readonly number[]; pins: readonly number[]; before: number; edges: readonly number[];
  on: number; sel: readonly [number, number] | null; lit: boolean; pattern: RegExp | null; menu: boolean; no: number; peers: readonly GridPeer[] | undefined;
  draw: GridProps["cell"];
  /** The text may go over several lines. */
  tall: boolean; paint: Inner["paint"];
  /** The sheet's own columns by place on screen. `data-row` and `data-col` say to the app which cell of the sheet this is. */
  order: readonly number[];
}) {
  const cell = (c: number) => {
    const text = sheet.text(row, c), number = sheet.columns[c]?.kind === "number", picked = !!sel && c >= sel[0] && c <= sel[1];
    const line = tall ? text.slice(0, 600) : oneLine(text), said = pattern && line ? line.split(pattern).map((part, i) => (i % 2 ? <mark key={i}>{part}</mark> : part)) : line, worked = formulaAt(sheet, row, c) !== null, here = peers?.filter((p) => p.col === c), who = here?.[0], look = paint?.(row, c);
    return (
      <span key={c} id={`${id}-${v}-${c}`} role="gridcell" aria-colindex={c + 2} aria-selected={picked || on === c} aria-readonly={worked || joinedAt(sheet, row, c) || undefined} data-c={c} data-col={order[c]}
        data-cut-tip={who ? undefined : ""} class={`tb-cell${number ? " n" : ""}${c < pins.length ? " pin" : ""}${worked ? " fx" : ""}${picked ? " sel" : ""}${on === c ? " on" : ""}${who ? " peer" : ""}${look ? paintClass(look) : ""}`} data-peer-hue={who?.hue} style={{ width: (edges[c + 1] ?? 0) - (edges[c] ?? 0), ...(c > 0 && c < pins.length ? { left: pinLeft(edges, c) } : {}), ...(look ? paintStyle(look) : {}) }}>
        {look && <PaintSign look={look} />}
        {draw?.(row, c, said) ?? said}
        {who && <span class="tb-peer" aria-hidden="true">{here?.map((p) => p.name).join(", ")}{here?.some((p) => p.typing) ? "…" : ""}</span>}
      </span>
    );
  };
  return (
    <>
      <span class="tb-num" role="rowheader" aria-colindex={1}>{lit && <span class="tb-lit" aria-hidden="true" />}{menu && <button type="button" class="tb-rows" tabIndex={-1} data-rows aria-haspopup="menu" aria-label={`More for row ${digits.format(no)}`}><Icon name="more" size={14} /></button>}{digits.format(no)}{lit && <span class="sr-only">, in the answer</span>}</span>
      {pins.map(cell)}
      <span role="presentation" class="tb-gap" style={{ width: before }} />
      {cols.map(cell)}
    </>
  );
}

function Table(props: Inner) {
  const { sheet, rows, sort, name, lit, words, onAddRow, order, sorted, headings, places, feet, paint: colours } = props;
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
  const drag = useRef<"cells" | "rows" | { c: number; x: number; w: number } | Carry | null>(null);
  const fitting = useRef(() => {});
  /** A heading was carried: the click that ends it is no press on it. */
  const carried = useRef(false);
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

  const count = rows.length, nCols = sheet.columns.length, base = box.current.row, tallRows = props.height === "tall", rowH = props.height ? Math.round(base * (tallRows ? 2.4 : 0.82)) : base, HEAD = base + 4;
  const FOOT = feet ? base + 6 : 0, levels = headings ? headings.reduce((n, g) => Math.max(n, g.level + 1), 0) : 0;
  /** How many of what is listed are rows of the sheet, and not headings of groups. */
  const total = headings ? count - headings.length : count;
  const gut = Math.max(44, String(sheet.rows).length * 8 + 26) + (props.onRows ? 6 : 0);

  // ------------------------------------------------------------------ widths: worked out from what is in the columns, then the person's own
  const hand = useRef<(number | undefined)[]>([...(props.widths ?? [])]);
  const shape = `${name}\u0001${sheet.columns.map((c) => `${c.name}\u0002${c.kind}`).join("\u0001")}`;
  const last = useRef({ name, n: nCols, order, wide: props.wide });
  if (last.current.name !== name) { last.current = { name, n: nCols, order, wide: props.wide }; hand.current = []; at.current = anchor.current = { v: 0, c: 0 }; touched.current = false; typing.current = null; naming.current = null; }
  // The view shows the same columns in another way: the person stays on the column they are on, and each keeps its width.
  else if (last.current.wide === props.wide && last.current.order.join() !== order.join()) {
    const was = last.current.order, to = (c: number): number => { const at = order.indexOf(was[c] ?? -1); return at < 0 ? clamp(c, 0, nCols - 1) : at; };
    hand.current = props.widths ? [...props.widths] : order.map((c) => { const at = was.indexOf(c); return at < 0 ? undefined : hand.current[at]; });
    last.current = { name, n: nCols, order, wide: props.wide };
    at.current = { v: at.current.v, c: to(at.current.c) }; anchor.current = at.current;
  }
  // A column came or went: the person stays where they are, and the widths they gave come from the app, which knows which one it was.
  else if (last.current.n !== nCols || last.current.wide !== props.wide) { last.current = { name, n: nCols, order, wide: props.wide }; hand.current = [...(props.widths ?? [])]; const c = Math.max(0, Math.min(at.current.c, nCols - 1)); at.current = { v: at.current.v, c }; if (!laid.current) anchor.current = { v: at.current.v, c }; }
  // Once more when it is on the page, for only then is its font known. Not for every new cell: columns that move while someone types are worse than a cell that is cut.
  const want = useMemo(() => { const pen = penFor(root.current), some = sampleRows(sheet.rows); return sheet.columns.map((_, c) => Math.max(props.roomy ?? 0, wantWidth(sheet, c, pen, some))); }, [shape, box.current.row, box.current.w > 0]);
  const handed = hand.current.join();
  // A figure under a column is often longer than any of its cells. The column makes room for it, and does not shrink again while someone types.
  const room = useRef<{ for: string; w: number[] }>({ for: "", w: [] });
  if (room.current.for !== shape) room.current = { for: shape, w: [] };
  useMemo(() => {
    if (!feet?.some((f) => f && f.shown !== "…")) { if (!feet) room.current = { for: shape, w: [] }; return; }
    const pen = penFor(root.current), w = feet.map((f, c) => Math.max(room.current.w[c] ?? 0, f && f.shown !== "…" ? Math.ceil(pen.head(f.shown) + pen.cell(FIGURE_WORDS[f.of]) + 34) : 0));
    if (w.some((x, c) => x > (room.current.w[c] ?? 0))) room.current = { for: shape, w };
  }, [feet, shape, box.current.w > 0]);
  const under = room.current;
  const edges = useMemo(() => edgesOf(fitWidths(under.w.length ? want.map((w, c) => Math.max(w, under.w[c] ?? 0)) : want, hand.current, Math.max(0, box.current.w - gut - 2))), [want, under, handed, box.current.w, gut]);
  const wide = edges[nCols] ?? 0;
  // As many as the person asked for, as long as there is room beside them to read the others in.
  let frozen = props.frozen === undefined && box.current.w >= 560 && nCols > 2 && (edges[1] ?? 0) <= box.current.w * 0.34 && wide + gut > box.current.w ? 1 : 0;
  if (props.frozen) while (frozen < Math.min(props.frozen, nCols - 1) && (edges[frozen + 1] ?? 0) <= (box.current.w || 900) * 0.62) frozen++;
  const first = edges[frozen] ?? 0, pins = useMemo(() => Array.from({ length: frozen }, (_, c) => c), [frozen]);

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
      const y = p.v * rowH, over = (rows[p.v] ?? 0) >= 0 ? levels * rowH : 0, out = y < top + over || y + rowH + HEAD + END + FOOT > top + h;
      if (out) scrollTo(middle ? y - (h - HEAD - FOOT) / 2 + rowH / 2 : y < top + over ? y - over : y + rowH + HEAD + END + FOOT - h);
    }
    if (!w || p.c < frozen) return;
    const x = edges[p.c] ?? 0, cw = (edges[p.c + 1] ?? 0) - x, under = first;
    if (x - under < el.scrollLeft) el.scrollLeft = x - under;
    else if (x + cw + gut > el.scrollLeft + w) el.scrollLeft = Math.min(x - under, x + cw + gut - w);
  };
  const go = (p: Place, extend = false) => {
    at.current = legal(p);
    if (!extend || anchor.current.v < 0 || at.current.v < 0) anchor.current = at.current;
    touched.current = true; laid.current = false; tip.current = null; widthSaid.current = "";
    reveal(at.current);
    paint(0);
  };
  const take = (from: Place, to: Place) => { at.current = legal(from); anchor.current = legal(to); touched.current = true; laid.current = false; tip.current = null; paint(0); };

  // ------------------------------------------------------------------ typing
  /** A few words beside the cell the person is on, for a moment. */
  const tell = (text: string) => {
    widthSaid.current = "";
    tip.current = { ...at.current, text };
    clearTimeout(tipTimer.current);
    tipTimer.current = window.setTimeout(() => { tip.current = null; paint(0); }, 5_000);
    paint(0);
  };
  const refuse = () => { const { v, c } = at.current; tell(joinedAt(sheet, rows[v] ?? -1, c) ? JOINED : sheet.columns[c]?.work ? WORKED : FORMULA); };
  /** Not all of it was done, and which part was. */
  const tellPart = (n: number, done: string) => tell(`Only the first ${digits.format(n)} ${n === 1 ? "row was" : "rows were"} ${done}. That is the most that can be ${done} at once.`);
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
  /** Opens a group that is closed, and closes one that is open. */
  const shut = (row: number) => { const g = headings?.[headingAt(row)]; if (g) now.current.onShut(g); };
  /** A row more in the group with this heading. */
  const addUnder = (row: number) => {
    const at = headingAt(row), g = headings?.[at];
    if (!g || !now.current.onAddUnder) return;
    let outer = at;
    while (g.level && outer > 0 && headings?.[outer]?.level !== 0) outer--;
    now.current.onAddUnder({ by: g.level ? [headings?.[outer]?.column ?? g.column, g.column] : [g.column], rows: g.rows });
  };
  const startEdit = (quick: boolean, key?: string) => {
    const { v, c } = at.current, row = rows[v], el = area.current;
    if (!el || row === undefined || typing.current || !now.current.onEdit) return;
    if (row < 0) { if (!quick) shut(row); return; }
    reveal(at.current);
    if (shutAt(sheet, row, c)) { refuse(); return; }
    if (now.current.onOpenCell?.(row, c, document.getElementById(`${id}-${v}-${c}`), key)) return;
    const was = sheet.text(row, c);
    typing.current = { v, c, row, was, quick };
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
    const text = el.value;
    typing.current = null;
    if (move) root.current?.focus({ preventScroll: true });
    if (keep && text !== e.was) { if (now.current.live) now.current.onEdit?.(e.row, e.c, text, e.was); else now.current.onEdit?.(e.row, e.c, text); }
    if (move) go(move); else paint(0);
  };
  const clear = (upTo = Number.POSITIVE_INFINITY) => {
    const { v1, v2, c1, c2 } = range(), cells: GridCell[] = [];
    let v = v1;
    for (; v <= Math.min(v2, upTo) && cells.length < FILL_MAX; v++) { const row = rows[v] ?? 0; if (row >= 0) for (let c = c1; c <= c2; c++) if (sheet.text(row, c) && !shutAt(sheet, row, c)) cells.push({ row, col: c, text: "" }); }
    if (!cells.length) { if (at.current.v >= 0 && formulaAt(sheet, rows[at.current.v] ?? 0, at.current.c) !== null) refuse(); return; }
    if (cells.length === 1 && cells[0]) now.current.onEdit?.(cells[0].row, cells[0].col, "");
    else now.current.onEdits?.(cells);
    if (v <= Math.min(v2, upTo)) tellPart(v - v1, "emptied");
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
    const { v1, v2, c1, c2 } = range(), one = v1 === v2;
    let from = one ? v1 - 1 : v1;
    while ((rows[from] ?? 0) < 0 && (one ? from > 0 : from < v2)) from += one ? -1 : 1;
    const source = rows[from], cells: GridCell[] = [];
    if (from < 0 || source === undefined || source < 0 || !now.current.onEdits) return;
    let v = from + 1;
    for (; v <= v2 && cells.length < FILL_MAX; v++) { const row = rows[v] ?? 0; if (row >= 0) for (let c = c1; c <= c2; c++) if (!shutAt(sheet, row, c)) cells.push({ row, col: c, text: sheet.text(source, c) }); }
    if (!cells.length) { refuse(); return; }
    lay(cells, { v: v1, c: c1 }, { v: v2, c: c2 });
    if (v <= v2) tellPart(v - from - 1, "filled");
  };
  const paste = (text: string) => {
    let lines = pasted(text, FILL_MAX + 1);
    const part = lines.reduce((n, l) => n + l.length, 0) > FILL_MAX;
    // The last line may have been cut in the middle.
    if (part && lines.length > 1) lines = lines.slice(0, -1);
    const { v1, v2, c1, c2 } = range(), cells: GridCell[] = [], broad = c2 - c1 + 1, wide = lines[0]?.length ?? 0;
    // The heading of a group takes no value, so it is no row to fill.
    const high = headings ? rows.slice(v1, v2 + 1).filter((r) => r >= 0).length : v2 - v1 + 1;
    // One value for many cells, or a few rows over a stretch they fit into some whole number of times: all of it is filled.
    if (high * broad > lines.length * wide && high * broad <= FILL_MAX && wide && lines.every((l) => l.length === wide) && high % lines.length === 0 && broad % wide === 0) {
      const once = lines;
      lines = Array.from({ length: high }, (_, i) => Array.from({ length: broad }, (_, k) => once[i % once.length]?.[k % wide] ?? ""));
    }
    // The headings of groups are stepped over: what is pasted goes into the rows under them, and what is left over into new ones.
    const under: number[] = [];
    if (headings) for (let v = v1; v < rows.length && under.length < lines.length; v++) if ((rows[v] ?? -1) >= 0) under.push(v);
    lines.forEach((line, i) => { line.forEach((value, k) => {
      const row = headings ? rows[under[i] ?? -1] ?? (now.current.onAddRow ? sheet.rows + i - under.length : -1) : rows[v1 + i] ?? (now.current.onAddRow ? sheet.rows + v1 + i - rows.length : -1), col = c1 + k;
      if (row >= 0 && (col < nCols || (now.current.onAddColumn && value.trim())) && !shutAt(sheet, row, col)) cells.push({ row, col, text: value });
    }); });
    if (!cells.length) { if (lines[0]?.length) refuse(); return; }
    lay(cells, { v: v1, c: c1 }, { v: headings ? under[lines.length - 1] ?? under.at(-1) ?? v1 : v1 + lines.length - 1, c: cells.reduce((c, x) => Math.max(c, x.col), c1) });
    if (part) tellPart(lines.length, "pasted");
  };
  const copied = (): { text: string; html: string; last: number } | null => {
    const { v1, v2, c1, c2 } = range();
    if (at.current.v < 0 || !count) return null;
    // Everything taken together is taken with its headings: that is a table, and not some cells of one.
    const whole = v1 === 0 && v2 === count - 1 && c1 === 0 && c2 === nCols - 1 && count > 1, lines: string[][] = [];
    if (whole) lines.push(sheet.columns.map((c) => c.name));
    const last = Math.min(v2, v1 + Math.floor(COPY_MAX / (c2 - c1 + 1)));
    for (let v = v1; v <= last; v++) { const row = rows[v] ?? 0, line: string[] = []; if (row < 0) continue; for (let c = c1; c <= c2; c++) line.push(sheet.text(row, c)); lines.push(line); }
    return { ...forms(lines, whole), last };
  };
  /** Copies what is selected. Says which row was the last of it. */
  const copyTo = (to: DataTransfer | null, ev: Event): number | null => {
    const out = typing.current || naming.current ? null : copied();
    if (!out || !to) return null;
    ev.preventDefault(); to.setData("text/plain", out.text); to.setData("text/html", out.html);
    const { v1, v2 } = range();
    if (out.last < v2) tellPart(out.last - v1 + 1, "copied");
    return out.last;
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

  const past = useRef({ rows, sort: sorted, view: live?.view, which: props.which });
  /** The row being typed in is gone, and how many rows came above what is in sight. */
  const lost = useRef(false), shift = useRef(0);
  if (live && past.current.rows !== rows && past.current.view === live.view && past.current.sort?.column === sorted?.column && past.current.sort?.down === sorted?.down) {
    // Others change the rows. The person stays on the row they are on, not at its place.
    const was = past.current.rows, places = new Map(rows.map((row, v) => [row, v]));
    const moved = (v: number): number => { for (let i = Math.max(0, v); i < was.length; i++) { const to = places.get(was[i] ?? -1); if (to !== undefined) return to; } return rows.length - 1; };
    const top = Math.floor((tall.current.top + tall.current.off) / rowH), e = typing.current;
    if (top > 0 && was.length) shift.current += moved(top) - top;
    if (at.current.v >= 0) at.current = legal({ v: moved(at.current.v), c: at.current.c });
    if (anchor.current.v >= 0) anchor.current = legal({ v: moved(anchor.current.v), c: anchor.current.c });
    if (e) { const v = places.get(e.row); if (v === undefined) lost.current = true; else { typing.current = { ...e, v }; at.current = anchor.current = { v, c: e.c }; } }
    past.current = { rows, sort: sorted, view: live.view, which: props.which };
  }
  if (past.current.rows !== rows || past.current.sort !== sorted) {
    const was = past.current, n = was.rows.length, row = was.rows[at.current.v];
    const alike = !live && was.sort?.column === sorted?.column && was.sort?.down === sorted?.down, asked = alike && props.which !== undefined && props.which === was.which;
    const near = asked || (alike && Math.abs(count - n) <= 1 && (rows[0] === was.rows[0] || rows[count - 1] === was.rows[n - 1]));
    past.current = { rows, sort: sorted, view: live?.view, which: props.which };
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
      fit: () => fitting.current(),
      name: (col) => { if (now.current.onRename && col >= 0 && col < nCols) startName(col); },
    };
    return () => { ref.current = null; };
  });

  // ------------------------------------------------------------------ keys
  const nextSort = (c: number): RowSort | null => (sort?.column !== c || sort.also?.length ? { column: c, down: sort?.column === c ? !sort.down : false } : sort.down ? null : { column: c, down: true });
  /** Carries a column to another place. The person goes with it. */
  const move = (from: number, to: number) => {
    if (!now.current.onMove || to === from || to === from + 1 || to < 0 || to > nCols) return;
    at.current = anchor.current = { v: at.current.v, c: from };
    now.current.onMove(from, to);
    const at1 = to > from ? to : to + 1;
    widthSaid.current = `${sheet.columns[from]?.name || `Column ${from + 1}`} is now column ${at1} of ${nCols}`;
    paint(0);
  };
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
  const pressHead = (c: number, also = false) => {
    // There is nothing to put in order by a column that waits for its name.
    if (sheet.columns[c]?.unnamed && now.current.onRename) { startName(c); return; } endEdit(true); if (also) now.current.onAlso(c); else now.current.onSort(nextSort(c)); };
  /** The rows a menu is about: those selected with `v`, or that one alone. */
  const openRows = (v: number, x: number, y: number) => {
    if (!now.current.onRows || (rows[v] ?? -1) < 0) return;
    endEdit(true);
    const { v1, v2 } = range(), inside = touched.current && v >= v1 && v <= v2;
    if (!inside) { anchor.current = { v, c: nCols - 1 }; at.current = { v, c: 0 }; touched.current = true; }
    root.current?.focus({ preventScroll: true });
    paint(0);
    const { c1, c2 } = range();
    now.current.onRows(rows.slice(inside ? v1 : v, (inside ? v2 : v) + 1).filter((r) => r >= 0), rows[v] ?? 0, { x, y }, { columns: c2 - c1 + 1, ...(inside && v2 > v1 && now.current.onEdits ? { onDown: down } : {}) });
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
    const mod = e.metaKey || e.ctrlKey, k = e.key, e0 = typing.current;
    if (e0) {
      if (e.isComposing || e.keyCode === 229) return;
      if (k === "Escape") { e.preventDefault(); e.stopPropagation(); endEdit(false, e0); }
      else if (k === "Enter" && (e.altKey || mod)) { e.preventDefault(); const el = area.current; if (el) { el.setRangeText("\n", el.selectionStart, el.selectionEnd, "end"); grow(); } }
      else if (k === "Enter") { e.preventDefault(); const c = run.current ?? e0.c; run.current = null; endEdit(true, { v: beside(e0.v, e.shiftKey ? -1 : 1), c }); }
      else if (k === "Tab") { e.preventDefault(); run.current ??= e0.c; endEdit(true, step(e0, e.shiftKey) ?? e0); }
      else if (e0.quick && !mod && !e.shiftKey && !e.altKey && k.startsWith("Arrow")) { e.preventDefault(); run.current = null; endEdit(true, { v: beside(e0.v, k === "ArrowUp" ? -1 : k === "ArrowDown" ? 1 : 0), c: e0.c + (k === "ArrowLeft" ? -1 : k === "ArrowRight" ? 1 : 0) }); }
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
    else if (e.altKey && e.shiftKey && !mod && (k === "ArrowLeft" || k === "ArrowRight") && now.current.onMove) { hold(); move(p.c, k === "ArrowLeft" ? p.c - 1 : p.c + 2); }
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
    else if (mod && !e.altKey && !e.shiftKey && k.toLowerCase() === "d" && now.current.onEdits && p.v >= 0) { hold(); down(); }
    else if (k === "ContextMenu" || (k === "F10" && e.shiftKey)) {
      hold();
      const el = p.v >= 0 && now.current.onRows ? root.current?.querySelector(`[data-v="${p.v}"] [data-c="${p.c}"]`)?.getBoundingClientRect() : null;
      if (el) openRows(p.v, el.left + 4, el.bottom + 2); else openColumn(p.c);
    }
    else if (mod) return;
    else if (k === "Escape") {
      if (isCarry(drag.current)) { hold(); drag.current = null; paint(0); return; }
      if (anchor.current.v !== p.v || anchor.current.c !== p.c) { hold(); go(p); }
      else if (reading.current) { hold(); reading.current = false; paint(0); }
      leaving.current = true;
    }
    else if (p.v < 0) {
      if (k === "Enter" || k === " ") { hold(); pressHead(p.c, e.shiftKey); }
      else if (now.current.onRename && (k === "F2" || (k.length === 1 && !e.altKey))) { hold(); startName(p.c, k === "F2" ? "" : k); }
    }
    else if ((rows[p.v] ?? 0) < 0 && k === "+" && now.current.onAddUnder) { hold(); addUnder(rows[p.v] ?? 0); }
    else if ((rows[p.v] ?? 0) < 0 && (k === " " || k === "Enter")) { hold(); shut(rows[p.v] ?? 0); }
    else if (k === " ") { hold(); reading.current = !reading.current; touched.current = true; paint(0); }
    else if (k === "Enter" && run.current !== null) { hold(); const c = run.current; run.current = null; go({ v: beside(p.v, 1), c }); }
    else if ((k === "Enter" && !e.shiftKey) || k === "F2") { hold(); if (now.current.onEdit) startEdit(false); else { reading.current = !reading.current; paint(0); } }
    else if (!now.current.onEdit) return;
    else if (k === "Delete" || k === "Backspace") { hold(); clear(); }
    // Not held back: the key goes on into the field that now has the focus.
    else if ((k.length === 1 && !e.altKey) || (k.length === 1 && e.getModifierState?.("AltGraph")) || k === "Process" || k === "Dead" || e.keyCode === 229) { leaving.current = false; startEdit(true, k.length === 1 ? k : undefined); if (!typing.current) e.preventDefault(); }
  };
  const step = (p: Place, back: boolean): Place | null => {
    const inside = (rows[p.v] ?? 0) >= 0;
    if (inside && (back ? p.c > 0 : p.c < nCols - 1)) return { v: p.v, c: p.c + (back ? -1 : 1) };
    const v = beside(p.v, back ? -1 : 1);
    return v === p.v ? null : { v, c: back ? nCols - 1 : 0 };
  };
  /** The next row up or down for somebody who fills cells in: the headings of groups are stepped over, for nothing can be typed there. The same row where there is no other. */
  const beside = (v: number, by: number): number => { let to = v + by; while (by && (rows[to] ?? 0) < 0) to += by; return to < 0 || to >= count ? v : to; };

  // ------------------------------------------------------------------ the pointer
  const resize = (c: number, w: number) => { hand.current = [...hand.current]; hand.current[c] = Math.round(clamp(w, MIN_W, 1_200)); now.current.onWidths?.(hand.current); paint(0); };
  const fitAll = () => { const pen = penFor(root.current), some = sampleRows(sheet.rows, 600, 300); hand.current = sheet.columns.map((_, c) => clamp(wantWidth(sheet, c, pen, some), MIN_W, 640)); now.current.onWidths?.(hand.current); paint(0); };
  fitting.current = fitAll;
  const fitTo = (c: number) => resize(c, clamp(wantWidth(sheet, c, penFor(root.current), sampleRows(sheet.rows, 3_000, 2_000)), MIN_W, 640));
  const hit = (x: number, y: number): Place => {
    const el = root.current, r = el?.getBoundingClientRect();
    if (!el || !r) return at.current;
    const across = x - r.left - gut, c = across < first ? colAt(edges, Math.max(0, across)) : colAt(edges, across + el.scrollLeft);
    return { v: clamp(Math.floor((y - r.top + tall.current.top + tall.current.off - HEAD) / rowH), 0, Math.max(0, count - 1)), c };
  };
  const pick = (el: Element, x: number, y: number, extend: boolean): "cells" | "rows" | false => {
    if (el.closest("[data-group]")) return false;
    if (el.closest(".tb-corner")) { take({ v: 0, c: 0 }, { v: count - 1, c: nCols - 1 }); return false; }
    if (!el.closest("[data-v]")) return false;
    const p = hit(x, y);
    if (el.closest(".tb-num")) { const from = extend ? anchor.current.v : p.v; take({ v: p.v, c: 0 }, { v: from, c: nCols - 1 }); return "rows"; }
    if (!el.closest("[data-c]")) return false;
    go(p, extend);
    return "cells";
  };
  const onDown = (e: PointerEvent) => {
    const el = e.target as Element;
    if (el === area.current || el === nameField.current) return;
    const grip = el.closest(".tb-grip");
    if (grip && e.button === 0) {
      e.preventDefault();
      const c = Number(grip.getAttribute("data-grip"));
      drag.current = { c, x: e.clientX, w: (edges[c + 1] ?? 0) - (edges[c] ?? 0) };
      root.current?.setPointerCapture?.(e.pointerId);
      return;
    }
    const name = el.closest(".tb-head [data-c]");
    carried.current = false;
    if (name && el.closest("[data-head]") && now.current.onMove && nCols > 1 && e.pointerType !== "touch" && e.button === 0) { drag.current = { carry: Number(name.getAttribute("data-c")), x: e.clientX, to: null }; return; }
    if (el.closest("button") || e.pointerType === "touch" || e.button !== 0) return; // a finger may be scrolling: its tap is a click
    endEdit(true);
    run.current = null;
    drag.current = pick(el, e.clientX, e.clientY, e.shiftKey) || null;
  };
  const letDrop = () => {
    const d = drag.current;
    drag.current = null; letGo();
    if (!isCarry(d) || d.to === null) return;
    carried.current = true;
    move(d.carry, d.to);
    paint(0);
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
  onwards.current = () => { if (drag.current === "cells" || drag.current === "rows") reach(beyond.current.x, beyond.current.y); else letGo(); };
  const onMove = (e: PointerEvent) => {
    const d = drag.current;
    if (!d) return;
    if (!e.buttons) { drag.current = null; letGo(); return; }
    if (isCarry(d)) {
      const el = root.current, r = el?.getBoundingClientRect();
      if (!el || !r || (d.to === null && Math.abs(e.clientX - d.x) < 6)) return;
      if (d.to === null) { endEdit(true); el.setPointerCapture?.(e.pointerId); }
      // Held near an edge, the table goes on under it.
      if (e.clientX > r.left + el.clientWidth - 28) el.scrollLeft += 18; else if (e.clientX < r.left + gut + first + 28) el.scrollLeft -= 18;
      const c = hit(e.clientX, r.top).c, x = e.clientX - r.left - gut + (c < frozen ? 0 : el.scrollLeft), to = x > ((edges[c] ?? 0) + (edges[c + 1] ?? 0)) / 2 ? c + 1 : c;
      if (to !== d.to) { drag.current = { ...d, to }; paint(0); }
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
    if (head) { if (carried.current) { carried.current = false; return; } pressHead(Number(head.getAttribute("data-head")), e.shiftKey); root.current?.focus({ preventScroll: true }); return; }
    if (menu) { openColumn(Number(menu.getAttribute("data-menu"))); return; }
    if (carried.current) { carried.current = false; return; }
    const group = el.closest("[data-group]");
    if (group) { const row = Number(group.getAttribute("data-group")), v = rows.indexOf(row); endEdit(true); if (el.closest("[data-add-under]")) { addUnder(row); return; } if (v >= 0) { at.current = anchor.current = { v, c: at.current.c }; touched.current = true; } shut(row); root.current?.focus({ preventScroll: true }); return; }
    const foot = el.closest<HTMLElement>("button[data-foot]");
    if (foot) { endEdit(true); now.current.onFoot(Number(foot.getAttribute("data-foot")), foot); return; }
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
    if (el.closest("[data-group]")) return;
    if (grip) { fitTo(Number(grip.getAttribute("data-grip"))); return; }
    if (el.closest("[data-v] [data-c]") && !el.closest("textarea")) { if (now.current.onEdit) startEdit(false); else { reading.current = true; paint(0); } }
  };

  // ------------------------------------------------------------------ drawing
  const spanOf = () => {
    const { h, w, left } = box.current, top = tall.current.top + tall.current.off, high = h || 600, broad = w || 1200;
    const v1 = Math.max(0, Math.floor((top / rowH - OVER) / STEP) * STEP), slots = Math.ceil((high / rowH + 2 * OVER) / STEP + 1) * STEP, v2 = Math.min(count, v1 + slots);
    const c1 = clamp(colAt(edges, left + first) - 1, frozen, Math.max(0, nCols - 1)), c2 = nCols ? Math.min(nCols - 1, colAt(edges, left + broad - gut) + 1) : -1;
    return { v1: Math.min(v1, Math.max(0, count - 1)), v2, c1, c2, slots };
  };
  const keyOf = (): string => { const s = spanOf(); return `${s.v1} ${s.v2} ${s.c1} ${s.c2} ${tall.current.off === 0 ? 0 : tall.current.off} ${box.current.left > 0} ${stuck().join()}`; };
  /** The headings of the groups that what is at the top belongs to: they stay there while it is read. */
  const stuck = (): number[] => {
    if (!headings?.length || !count) return [];
    const v = Math.floor((tall.current.top + tall.current.off) / rowH), here = overAt(headings, places, v), next = levels > 1 ? overAt(headings, places, v + 1) : here;
    return next[0] === here[0] ? next : here;
  };
  windowKey.current = keyOf();
  // `slots`: as many places as are drawn. A row that scrolls out hands its elements to the one that scrolls in.
  const { v1, v2, c1, c2, slots } = spanOf(), across = `${c1} ${c2}`;
  const cols = useMemo(() => Array.from({ length: Math.max(0, c2 - c1 + 1) }, (_, i) => c1 + i), [across]);
  const pattern = useMemo(() => wordsPattern(words), [words]);
  const off = tall.current.off, before = (edges[c1] ?? 0) - first, full = gut + wide + (props.onAddColumn ? PLUS + 6 : 14);
  const a = at.current, sel = range(), several = sel.v2 > sel.v1 || sel.c2 > sel.c1, e = typing.current;

  const peersAt = new Map<number, GridPeer[]>();
  for (const p of live?.peers ?? []) { const l = peersAt.get(p.row); if (l) l.push(p); else peersAt.set(p.row, [p]); }
  /** The words at the head of a group take this much; a figure under them is said beside them. */
  const wordsW = Math.min(Math.max(first, 260), Math.max(180, (box.current.w || 900) - gut - 24));
  const groupRow = (g: RowGroup, v: number, stands: boolean) => {
    const own = props.figures(g), inWords: { c: number; f: Figure }[] = [], drawn: { c: number; f: Figure }[] = [];
    own?.forEach((f, c) => { if (f && !f.none) (c < frozen || (edges[c] ?? 0) < wordsW ? inWords : drawn).push({ c, f }); });
    const col = sheet.columns, name = props.nameOf(g.column), n = `${digits.format(g.rows.length)} ${g.rows.length === 1 ? "row" : "rows"}`;
    return <>
      <span id={stands ? undefined : `${id}-${v}-g`} role="gridcell" aria-colindex={1} aria-colspan={nCols + 1} class="tb-group-in" style={{ maxWidth: Math.min(box.current.w || 900, drawn[0] ? gut + (edges[drawn[0].c] ?? 0) : Number.POSITIVE_INFINITY) }}>
        <span class="tb-group-open"><Icon name={g.shut ? "right" : "down"} size={13} /></span>
        <span class="tb-group-name" title={`${name}: ${g.label}`}>{g.label}</span><span class="tb-group-n">{n}</span>
        {props.onAddUnder && <button type="button" class="tb-group-add" data-add-under tabIndex={-1} aria-label={`Add a row to ${g.label}`} title={`Add a row to ${g.label} (+)`}><Icon name="plus" size={13} /></button>}
        {inWords.map(({ c, f }) => <span key={c} class="tb-group-f"><span class="tb-foot-dim">{col[c]?.name} {FIGURE_WORDS[f.of]}</span> {f.shown}</span>)}
      </span>
      {drawn.filter(({ c }) => c >= c1 && c <= c2).map(({ c, f }) => <span key={c} role="presentation" class={`tb-group-at${col[c]?.kind === "number" ? " n" : ""}`} style={{ left: gut + (edges[c] ?? 0), width: (edges[c + 1] ?? 0) - (edges[c] ?? 0) }}><span class="tb-foot-dim">{FIGURE_WORDS[f.of]}</span> {f.shown}</span>)}
    </>;
  };
  const old = held.current, next = new Map<number, Held>();
  for (let v = v1; v < v2; v++) {
    const row = rows[v];
    if (row === undefined) continue;
    if (row < 0) {
      const g = headings?.[headingAt(row)], slot = v % slots;
      if (!g) continue;
      const on = touched.current && a.v === v, inside = touched.current && several && v >= sel.v1 && v <= sel.v2;
      next.set(slot, { sig: [g, v], node: <div key={slot} class={`tb-row tb-group${g.level ? " in" : ""}${on ? " on" : ""}${inside ? " picked" : ""}`} role="row" aria-rowindex={v + 2} aria-expanded={!g.shut} aria-level={g.level + 1} data-v={v} data-group={row} style={{ top: HEAD + v * rowH - off, height: rowH, width: full }}>{groupRow(g, v, false)}</div> as VNode });
      continue;
    }
    const inSel = touched.current && several && v >= sel.v1 && v <= sel.v2, on = touched.current && a.v === v ? a.c : -1, isLit = !!lit?.has(row), menu = !!props.onRows && on >= 0, top = HEAD + v * rowH - off, no = noOf(row), peers = peersAt.get(row);
    const sig = [sheet, row, v, cols, pins, colours, tallRows, before, edges, top, on, inSel, inSel ? sel.c1 : 0, inSel ? sel.c2 : 0, isLit, pattern, rowH, full, flash.current === v, no, peers ? peers.map((p) => `${p.col} ${p.hue} ${p.typing ? 1 : 0} ${p.name}`).join("\u0001") : "", props.cell];
    const slot = v % slots, kept = old.get(slot);
    const keep = kept && same(kept.sig, sig) ? kept : { sig, node: (
      <div key={slot} class={`tb-row${isLit ? " lit" : ""}${flash.current === v ? " found" : ""}`} role="row" aria-rowindex={v + 2} data-v={v} data-row={row} style={{ top, height: rowH, width: full }}>
        <Row id={id} sheet={sheet} row={row} v={v} cols={cols} pins={pins} before={before} tall={tallRows} paint={colours} order={order} edges={edges} on={on} sel={inSel ? [sel.c1, sel.c2] : null} lit={isLit} pattern={pattern} menu={menu} no={no} peers={peers} draw={props.cell} />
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
  const inSight = [...pins, ...cols];
  useGridMotion(root, { rows, sort: sortsOf(sort).map((s) => `${order[s.column]}${s.down ? " down" : ""}`).join(), from: v1, to: v2, rowH, says: (row) => row < 0 ? `\u0002${headings?.[headingAt(row)]?.key}` : inSight.map((c) => sheet.text(row, c)).join("\u0001") });

  const sorts = sortsOf(sort);
  const heading = (c: number) => {
    const col = sheet.columns[c], turn = sorts.findIndex((x) => x.column === c), s = turn < 0 ? 0 : sorts[turn]?.down ? -1 : 1, d = drag.current, held = isCarry(d) && d.to !== null && d.carry === c, to = nextSort(c), on = touched.current && a.v < 0 && a.c === c;
    const inside = touched.current && several && c >= sel.c1 && c <= sel.c2;
    return (
      <span key={c} id={`${id}--1-${c}`} role="columnheader" aria-colindex={c + 2} aria-sort={turn > 0 || !s ? "none" : s === 1 ? "ascending" : "descending"} data-c={c}
        class={`tb-cell${col?.kind === "number" ? " n" : ""}${c < frozen ? " pin" : ""}${on ? " on" : ""}${s ? " sorted" : ""}${inside || (touched.current && a.c === c) ? " in" : ""}${held ? " carried" : ""}`} style={{ width: (edges[c + 1] ?? 0) - (edges[c] ?? 0), ...(c > 0 && c < frozen ? { left: pinLeft(edges, c) } : {}) }}>
        {naming.current?.c === c ? <input ref={nameField} class="tb-name" type="text" aria-label="Name of the column" placeholder={col?.unnamed ? "Name" : undefined} maxLength={200} spellcheck={false} autoComplete="off" onKeyDown={onName} onBlur={() => { /* A field that is taken off the page for the next heading says so too. */ if (naming.current?.c === c) endName(true); }} /> : <>
        <button type="button" class={`tb-sort${col?.unnamed ? " tb-unnamed" : ""}`} tabIndex={-1} data-head={c} title={col?.unnamed ? "Give this column a name" : `${col?.name ?? ""}\n${to ? sortWords(col, to.down) : "Back to the order of the file"}${sort && turn < 0 && !col?.unnamed ? "\nWith Shift: sort by this too" : ""}`}>
          <span class="tb-tx">{col?.name}</span>
          {s !== 0 && <Icon name={s === 1 ? "up" : "down"} size={12} />}
          {s !== 0 && sorts.length > 1 && <span class="tb-turn"><span class="sr-only">, {s === 1 ? "ascending" : "descending"}, sorts </span>{turn + 1}</span>}
        </button>
        {props.onColumn && <button type="button" class="tb-menu" tabIndex={-1} data-menu={c} aria-haspopup="menu" aria-label={`More for ${col?.name ?? "this column"}`} title={`More for ${col?.name ?? "this column"}`}><Icon name="more" size={14} /></button>}</>}
        <span class="tb-grip" data-grip={c} aria-hidden="true" />
      </span>
    );
  };
  const edgeOf = (c: number) => (c < frozen ? box.current.left : 0) + gut + (edges[c] ?? 0);
  const activeDrawn = a.v < 0 ? (a.c >= c1 && a.c <= c2) || a.c < frozen : a.v >= v1 && a.v < v2 && ((a.c >= c1 && a.c <= c2) || a.c < frozen);
  const bubble = tip.current, onGroup = a.v >= 0 && (rows[a.v] ?? 0) < 0, carry = drag.current, drop = isCarry(carry) && carry.to !== null ? carry.to : null, top = stuck();

  return (
    <div class={`tb-grid${lit && lit.size >= count ? " all-lit" : ""}${tallRows ? " tall" : ""}${drop !== null ? " carrying" : ""}`} style={{ "--tb-gut": `${gut}px`, "--tb-row": `${rowH}px`, "--tb-head": `${HEAD}px`, "--tb-foot": `${FOOT}px` }}>
      <span ref={probe} class="tb-probe" aria-hidden="true" />
      <div ref={root} class={`tb-scroll${box.current.left > 0 ? " slid" : ""}`} role="grid" tabIndex={0} aria-label={name} aria-describedby={`${id}-how`} aria-multiselectable="true" aria-readonly={props.onEdit ? undefined : true}
        aria-rowcount={count + 1 + (onAddRow ? 1 : 0) + (feet && count ? 1 : 0)} aria-colcount={nCols + 1} aria-activedescendant={!e && touched.current && activeDrawn ? `${id}-${a.v}-${onGroup ? "g" : a.c}` : undefined}
        onKeyDown={onKey} onScroll={onScroll} onPointerDown={onDown} onPointerMove={onMove} onPointerUp={letDrop} onPointerCancel={() => { drag.current = null; letGo(); }} onClick={onClick} onDblClick={onDouble}
        onFocus={(ev) => { if (ev.target === root.current && !touched.current) { touched.current = true; if (count && a.v < 0) at.current = anchor.current = { v: 0, c: 0 }; paint(0); } }}
        onContextMenu={(ev) => { const el = ev.target as Element, h = el.closest(".tb-head [data-c]"), r = el.closest("[data-v]"); if (r && props.onRows && !el.closest("textarea")) { ev.preventDefault(); openRows(Number(r.getAttribute("data-v")), ev.clientX, ev.clientY); return; } if (h && props.onColumn) { ev.preventDefault(); openColumn(Number(h.getAttribute("data-c"))); } }}
        onCopy={(ev) => { copyTo(ev.clipboardData, ev); }}
        onCut={(ev) => { const last = copyTo(ev.clipboardData, ev); if (last !== null && now.current.onEdit) clear(last); }}
        onPaste={(ev) => { if (e || naming.current || !props.onEdit || !ev.clipboardData || at.current.v < 0) return; ev.preventDefault(); paste(ev.clipboardData.getData("text/plain")); }}>
        <div class="tb-in" role="presentation" style={{ width: full, height: Math.min(real, 15_000_000) }}>
          <div class="tb-head" role="row" aria-rowindex={1} style={{ width: full }}>
            <span class="tb-corner" role="columnheader" aria-colindex={1} aria-label="Row number" title="Select everything" />
            {pins.map(heading)}
            <span role="presentation" class="tb-gap" style={{ width: before }} />
            {cols.map(heading)}
            {props.onAddColumn && c2 >= nCols - 1 && <span role="presentation" class="tb-addcol" style={{ width: PLUS }}><button ref={plus} type="button" tabIndex={-1} aria-label="Add a column" title="Add a column" onKeyDown={(ev) => { if (ev.key === "ArrowLeft") { ev.preventDefault(); root.current?.focus({ preventScroll: true }); go({ v: -1, c: nCols - 1 }); } }} onClick={(ev) => { endEdit(true); now.current.onAddColumn?.(ev.currentTarget); }}><Icon name="plus" size={14} /></button></span>}
          </div>
          {drop !== null && <span class="tb-drop-at" aria-hidden="true" style={{ left: (drop < frozen || (drop === frozen && frozen > 0 && box.current.left > 0) ? box.current.left : 0) + gut + (edges[drop] ?? 0), height: Math.min(real, box.current.h || real) }} />}
          {top.length > 0 && <div class="tb-stuck" aria-hidden="true" style={{ width: full }}>{top.map((i) => { const g = headings?.[i]; return g && <div key={i} class={`tb-row tb-group${g.level ? " in" : ""}`} data-group={-1 - i} style={{ top: g.level * rowH, height: rowH, width: full }}>{groupRow(g, places[i] ?? 0, true)}</div>; })}</div>}
          <div role="rowgroup" class="tb-body">{drawn}</div>
          {onAddRow && (
            <div class="tb-add" role="row" aria-rowindex={count + 2} style={{ top: HEAD + count * rowH - off }}>
              <span role="gridcell" aria-colindex={1}>
                <button ref={more} type="button" onClick={addRow} onKeyDown={(ev) => { if (ev.key === "ArrowUp" && count) { ev.preventDefault(); root.current?.focus({ preventScroll: true }); go({ v: count - 1, c: a.c }); } }}><span class="tb-plus"><Icon name="plus" size={13} /></span>Add a row</button>
              </span>
            </div>
          )}
          {props.onEdit && <textarea ref={area} class={`tb-field${e ? " open" : ""}${sheet.columns[a.c]?.kind === "number" ? " n" : ""}`} rows={1} tabIndex={-1} aria-hidden={e ? undefined : "true"} aria-label={`${sheet.columns[a.c]?.name ?? ""}, row ${noOf(rows[a.v] ?? 0)}`} spellcheck={false} autocomplete="off"
            style={{ left: edgeOf(a.c), top: HEAD + Math.max(0, a.v) * rowH - off }} onInput={grow} onBlur={() => endEdit(true)} />}
          {bubble && <span class={`tb-tip${bubble.v * rowH + HEAD * 2 + rowH > tall.current.top + off + box.current.h ? " up" : ""}`} aria-hidden="true" style={{ left: clamp(edgeOf(bubble.c), box.current.left + gut, Math.max(gut, box.current.left + (box.current.w || 900) - 268)), top: HEAD + bubble.v * rowH - off }}>{bubble.text}</span>}
        </div>
        {feet && count > 0 && <TotalsRow sheet={sheet} feet={feet} pins={pins} cols={cols} before={before} edges={edges} full={full} rowIndex={count + 2 + (onAddRow ? 1 : 0)} left={(c) => pinLeft(edges, c)} />}
        {!count && <p class="tb-none">{words?.trim() ? `No row holds “${words.trim().slice(0, 60)}”.` : (live?.total ?? sheet.rows) ? "No rows to show." : "No rows yet."}</p>}
      </div>
      <CellReader sheet={sheet} rows={rows} shown={total} end={props.end} total={live?.total ?? sheet.rows} no={noOf(rows[a.v] ?? 0)} at={touched.current && a.v >= 0 && count && !onGroup ? a : null} range={several && touched.current ? sel : null} open={reading.current} link={!several && touched.current && a.v >= 0 && (rows[a.v] ?? -1) >= 0 ? props.rowLink?.(rows[a.v] ?? 0) : undefined}
        formula={a.v >= 0 && rows[a.v] !== undefined ? formulaAt(sheet, rows[a.v] ?? 0, a.c) : null} onOpen={(open) => { reading.current = open; paint(0); root.current?.focus({ preventScroll: true }); }} />
      <span id={`${id}-how`} class="sr-only">{props.onEdit ? "Arrow keys move. Enter changes a cell, Space reads all of it, Shift and F10 open a menu. Press Escape and then Tab to leave the table." : "Arrow keys move, and Space reads all of a cell."}{` ${keyWord("Alt")} with the left or right arrow changes the width of a column${props.onMove ? ", and with Shift as well it moves the column" : ""}.`}</span>
      <span class="sr-only" role="status">{bubble?.text ?? widthSaid.current}</span>
    </div>
  );
}

const NO_WIDTHS: readonly (number | undefined)[] = [];
/**
 * The table as the person lays it out. The columns of the sheet go in by their place on screen and come out by their place in the
 * sheet, so the app and the file never hear of a column that was moved or hidden. EVERY prop that speaks of a column is turned
 * round here: a new one needs its line below, or it is wrong as soon as a column is moved.
 */
export function Grid({ layout, onLayout, ...props }: GridProps) {
  const { sheet, rows, sort, live, widths, name } = props, wide = sheet.columns.length, now = useRef({ props, layout, onLayout }); now.current = { props, layout, onLayout };
  const picked = shownOf(wide, layout?.shown), by = picked?.join() ?? "", some = useMemo(() => picked, [by, wide]);
  const order = useMemo(() => some ?? Array.from({ length: wide }, (_, c) => c), [some, wide]);
  const view = seenAs(sheet, some), at = (col: number): number => (some ? order.indexOf(col) : col);
  /** The sheet's column at a place on screen. What lies past the last one is a new column of the sheet. */
  const to = (c: number): number => (some ? order[c] ?? wide + c - order.length : c);
  const seenSort = useMemo(() => (some && sort ? sortFrom(sortsOf(sort).map((s) => ({ ...s, column: order.indexOf(s.column) }))) : sort), [sort, order, some]);
  const feet = useFeet(sheet, rows, layout?.totals), groups = useGroups(sheet, rows, layout?.groups, layout?.shut, layout?.totals), paint = usePaint(sheet, layout?.rules);
  const seenFeet = useMemo(() => feet && order.map((c) => feet[c]), [feet, order]), seenPaint = useMemo(() => paint && ((row: number, c: number) => paint(sheet, row, order[c] ?? -1)), [paint, sheet, order]);
  const seenWidths = useMemo(() => (some && widths ? order.map((c) => widths[c]) : widths), [widths, order, some]);
  const [menu, setMenu] = useState<{ page: TablePage | "total"; col: number; anchor: HTMLElement; key: number } | null>(null);
  const open = (page: TablePage | "total", anchor: HTMLElement, col = -1) => setMenu({ page, anchor, col, key: performance.now() });
  useEffect(() => { setMenu(null); }, [name, wide]);

  // The table's own handle, turned round for the app. A row in a closed group is brought to light first.
  const inner = useRef<InnerHandle | null>(null), waits = useRef<{ row: number; col?: number } | null>(null);
  const reveal = (row: number, col?: number) => {
    const g = groups?.under(row) ?? [];
    if (g.length && now.current.onLayout) { waits.current = { row, col }; const gone = new Set(g); now.current.onLayout({ shut: (now.current.layout?.shut ?? []).filter((k) => !gone.has(k)) }); return; }
    const c = col === undefined ? -1 : at(col);
    inner.current?.reveal(row, c < 0 ? undefined : c);
  };
  useLayoutEffect(() => { const w = waits.current; if (w && !groups?.under(w.row).length) { waits.current = null; reveal(w.row, w.col); } });
  useLayoutEffect(() => {
    const ref = props.gridRef;
    if (!ref) return;
    ref.current = { reveal, show: (col) => { const c = at(col); if (c >= 0) inner.current?.show(c); }, name: (col) => { const c = at(col); if (c >= 0) inner.current?.name(c); }, focus: () => inner.current?.focus() };
    return () => { ref.current = null; };
  });

  const { cell, onOpenCell, onSort, onEdit, onEdits, onRename, onColumn, onWidths } = props, back = () => inner.current?.focus();
  const seenLive = useMemo(() => (some && live ? { ...live, peers: live.peers.map((p) => ({ ...p, col: order.indexOf(p.col) })), ...(live.onAt ? { onAt: (p: { row: number; col: number; typing: boolean } | null) => live.onAt?.(p && { ...p, col: order[p.col] ?? p.col }) } : {}) } : live), [live, order, some]);
  const seenCell = useMemo(() => (some && cell ? (row: number, c: number, words: ComponentChildren) => cell(row, order[c] ?? -1, words) : cell), [cell, order, some]);
  const turned: Partial<GridProps> = some ? {
    ...(onOpenCell ? { onOpenCell: (row, c, el, key) => onOpenCell(row, to(c), el, key) } : {}),
    onSort: (s) => onSort(sortFrom(sortsOf(s).map((x) => ({ ...x, column: to(x.column) })))),
    ...(onEdit ? { onEdit: (row, c, text, ...was) => onEdit(row, to(c), text, ...was) } : {}),
    ...(onEdits ? { onEdits: (cells) => onEdits(cells.map((x) => ({ ...x, col: to(x.col) }))) } : {}),
    ...(onRename ? { onRename: (c, text) => onRename(to(c), text) } : {}),
    ...(onColumn ? { onColumn: (c, anchor) => onColumn(to(c), anchor) } : {}),
    ...(onWidths ? { onWidths: (w) => { const out = [...(widths ?? NO_WIDTHS)]; w.forEach((x, c) => { out[to(c)] = x; }); onWidths(out); } } : {}),
  } : {};
  return <>
    <Table {...props} {...turned} cell={seenCell} sheet={view} rows={groups?.list ?? rows} sort={seenSort} widths={seenWidths} live={seenLive} gridRef={inner}
      wide={wide} nameOf={(c) => sheet.columns[c]?.name ?? ""} order={order} sorted={sort} frozen={layout?.freeze} height={layout?.height} feet={seenFeet} paint={seenPaint}
      headings={groups?.headings ?? null} places={groups?.places ?? NO_PLACES} figures={(g) => { const f = groups?.figures(g); return f ? order.map((c) => f[c]) : null; }}
      onShut={(g) => { const shut = layout?.shut ?? []; onLayout?.({ shut: g.shut ? shut.filter((k) => k !== g.key) : [...shut, g.key] }); }}
      onFoot={(c, anchor) => { if (onLayout) open("total", anchor, to(c)); }}
      onAlso={(c) => onSort(sortAlso(sort, to(c)))}
      {...(onLayout ? { onMove: (from: number, before: number) => onLayout({ shown: movedTo(listOf(wide, layout), from, before) }) } : {})}
      end={onLayout && wide ? <FootEnd hidden={wide - order.length} onOpen={open} open={menu?.page} /> : null} />
    {menu && onLayout && (menu.page === "total" ? <TotalMenu key={menu.key} sheet={sheet} rows={rows} column={menu.col} anchor={menu.anchor} layout={layout ?? NO_LAYOUT} onLayout={onLayout} onClose={() => setMenu(null)} />
      : <TableMenu key={menu.key} sheet={sheet} rows={rows} page={menu.page} anchor={menu.anchor} layout={layout ?? NO_LAYOUT} onLayout={onLayout} groups={groups?.keys} onFit={() => { inner.current?.fit(); back(); }} onClose={() => setMenu(null)} />)}
  </>;
}
const NO_LAYOUT: GridLayout = {}, NO_PLACES: readonly number[] = [];
