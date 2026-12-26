// A row of the table as a card, for every view that draws rows as cards of some size (the board, the cards): what it is made of, how it
// looks, its menu, and where the person says what stands on it. Which card goes where is the view's own.
import { Checkbox, Icon, Listbox, MenuItem, MenuSep, Popover } from "@mini/kit";
import type { FileSheet, Sheet } from "@mini/tables";
import type { ComponentChildren } from "preact";
import { huesOf } from "../hues";
import { sample } from "./calendar/months";
import { Chip } from "./Chip";
import { bestLanes, foldOf, type Lane, REST, sorting } from "./lanes";
import { type Choices, colOf, colsOf, refOf } from "./look";
import "./cards.css";

/** What the cards are made of: columns by their places. -1 is none. */
export interface Deck {
  sheet: FileSheet; title: number; show: readonly number[];
  /** The columns whose values come back again and again: they are drawn in their colour. */
  chips: ReadonlySet<number>;
  edge: number; figure: number;
  /** The value that colours the edge stands on top of the card, for nothing else says it there. */
  tells: boolean;
  hue(col: number, value: string): number | null;
}
export interface CardActs { open(row: number): void; menu(row: number, at: { x: number; y: number }, from: HTMLElement): void }
/** So many columns fit under a name. */
export const MOST_SHOWN = 6;

const TITLE = /\b(name|title|task|event|item|subject|what|description|project|client|customer|company|product|meeting|topic)\b/i;
export interface Found { title: number; show: number[]; chips: number[]; edge: number }
/** What names a card and what stands on it, for a table nobody has set up. `by`: the column the cards stand under, which is said there. */
export function guess(sheet: Sheet, by = -1, most = 3): Found {
  const all = sheet.columns.map((c, i) => ({ i, c, ...sample(sheet, i) })), others = all.filter((x) => x.i !== by), edge = bestLanes(sheet);
  const chips = all.filter((x) => sorting(x.c) && x.length <= 28 && (x.i === edge || (x.words <= 30 && x.filled >= x.words * 1.5))).map((x) => x.i);
  const named = others.filter((x) => x.c.kind === "text" && x.filled && !chips.includes(x.i));
  const title = (named.find((x) => TITLE.test(x.c.name) && x.filled * 2 > x.seen) ?? [...named].sort((a, b) => b.words - a.words || a.i - b.i)[0] ?? others.find((x) => x.filled && !chips.includes(x.i)) ?? others[0] ?? all[0])?.i ?? 0;
  // What colours the edge stands on top of a card already.
  const show = others.filter((x) => x.i !== title && (by >= 0 || x.i !== edge) && x.filled * 2 > x.seen && x.length <= 40).slice(0, most).map((x) => x.i);
  return { title, show, chips, edge: edge === title ? -1 : edge };
}

/** The deck of a view: what the person chose, and what was found where they chose nothing. `not`: columns that are said elsewhere. */
export function deckOf(sheet: FileSheet, set: Choices, found: Found, not: readonly number[] = []): Deck {
  const own = colOf(sheet, set.title), title = own >= 0 ? own : found.title, figure = colOf(sheet, set.figure);
  const show = (colsOf(sheet, set.show) ?? found.show).filter((c) => c !== title && c !== figure && !not.includes(c)).slice(0, MOST_SHOWN);
  const edge = set.edge === null ? -1 : colOf(sheet, set.edge) >= 0 ? colOf(sheet, set.edge) : found.edge, hues = new Map<number, ReturnType<typeof huesOf>>();
  return { sheet, title, show, chips: new Set(found.chips), edge, figure, tells: edge >= 0 && edge !== title && !show.includes(edge) && !not.includes(edge), hue: (col, value) => { let h = hues.get(col); if (!h) { h = huesOf(sheet, col); hues.set(col, h); } return h(value); } };
}
/** What was found stays while the columns are the same ones, or a card would change its name while the person works. */
export function foundFor(been: { found?: { for: string; is: Found } }, sheet: Sheet, by: number, most?: number): Found {
  const names = JSON.stringify([sheet.columns.map((c) => c.name), by]);
  if (been.found?.for !== names) been.found = { for: names, is: guess(sheet, by, most) };
  return been.found.is;
}

const textOn = (d: Deck, row: number, col: number): string => (col < 0 ? "" : d.sheet.text(row, col).trim());
/** The name of a row. One without goes by the first thing it does say, or by its number. */
export function titleOf(d: Deck, row: number): { text: string; bare: boolean } {
  const name = textOn(d, row, d.title);
  return name ? { text: name, bare: false } : { text: d.show.map((c) => textOn(d, row, c)).find(Boolean) || `Row ${row + 1}`, bare: true };
}
export const shortTitle = (d: Deck, row: number): string => titleOf(d, row).text.slice(0, 80);

export function RowCard({ deck, row, acts, held, movable, extra, even, coloured }: {
  deck: Deck; row: number; acts: CardActs; /** It has just been moved or made. */ held?: boolean; movable: boolean;
  /** A column whose value is said on this card too: its place does not say it. */ extra?: number;
  /** Every field has its line, also an empty one, so that cards beside each other line up. */ even?: boolean;
  /** Its edge is in the colour of the edge column. */ coloured?: boolean;
}) {
  const t = titleOf(deck, row), { columns } = deck.sheet, cols = extra === undefined || extra < 0 || deck.show.includes(extra) ? deck.show : [extra, ...deck.show];
  const fields = cols.map((c) => ({ c, name: columns[c].name, text: textOn(deck, row, c) })).filter((f) => even || f.text);
  const edge = coloured ? textOn(deck, row, deck.edge) : "", hue = edge ? deck.hue(deck.edge, edge) : null, figure = textOn(deck, row, deck.figure);
  // The colour of the edge is said in words as well.
  const said = coloured && deck.tells;
  return (
    <div class="rc" data-lift="" data-held={held || undefined} data-edge={coloured && deck.edge >= 0 ? "" : undefined} data-even={even || undefined} style={hue === null ? undefined : { "--h": `var(--peer-${hue})` }}>
      <button type="button" class="rc-card" data-row={row} data-stop="" tabIndex={-1} data-movable={movable || undefined} aria-describedby={movable ? "rc-keys" : undefined}
        aria-label={[t.text.slice(0, 200), ...(figure ? [`${columns[deck.figure].name} ${figure}`] : []), ...(said && edge ? [`${columns[deck.edge].name} ${edge}`] : []), ...fields.filter((f) => f.text).map((f) => `${f.name} ${f.text.slice(0, 200)}`)].join(", ")}
        onClick={() => acts.open(row)} onContextMenu={(e) => { e.preventDefault(); acts.menu(row, { x: e.clientX, y: e.clientY }, e.currentTarget); }}>
        {said && (edge || even) && <span class="rc-sort">{edge ? <Chip hue={hue}>{edge}</Chip> : <span class="rc-n">No {columns[deck.edge].name}</span>}</span>}
        <span class="rc-t" data-bare={t.bare || undefined} data-cut-tip="">{t.text.slice(0, 600)}</span>
        {deck.figure >= 0 && (figure || even) && <span class="rc-fig"><b data-cut-tip="">{figure || "–"}</b><span class="rc-n" data-cut-tip="">{columns[deck.figure].name}</span></span>}
        {fields.length > 0 && <span class="rc-fields">{fields.map((f) => (
          <span key={f.c} class="rc-f"><span class="rc-n" data-cut-tip="">{f.name}</span>
            {f.text && deck.chips.has(f.c) ? <span class="rc-v"><Chip hue={deck.hue(f.c, f.text)}>{f.text}</Chip></span> : <span class="rc-v" data-none={!f.text || undefined} data-cut-tip="">{f.text.slice(0, 400) || "–"}</span>}</span>
        ))}</span>}
      </button>
      <button type="button" class="rc-dots" tabIndex={-1} aria-label={`More for ${t.text.slice(0, 80)}`} aria-haspopup="menu" onClick={(e) => { const r = e.currentTarget.getBoundingClientRect(); acts.menu(row, { x: r.left, y: r.bottom + 4 }, e.currentTarget); }}><Icon name="more" size={14} /></button>
    </div>
  );
}

// ---- its menu ----------------------------------------------------------------------------------------------------------
type At = { x: number; y: number };
export function CardMenu({ at, from, onMove, onOpen, onTable, onDuplicate, onRemove, onClose }: { at: At; from?: HTMLElement; onMove?: () => void; onOpen?: () => void; onTable: () => void; onDuplicate?: () => void; onRemove?: () => void; onClose: () => void }) {
  const row = (act: () => void) => () => { onClose(); act(); };
  return (
    <Popover x={at.x} y={at.y} width={220} label="Row" from={from} onClose={onClose}>
      {onMove && <><MenuItem icon="right" onClick={row(onMove)}>Move to…</MenuItem><MenuSep /></>}
      {onOpen && <MenuItem icon="popout" onClick={row(onOpen)}>Open</MenuItem>}
      <MenuItem icon="grid" onClick={row(onTable)}>Show in the table</MenuItem>
      {onDuplicate && <MenuItem icon="copy" onClick={row(onDuplicate)}>Duplicate</MenuItem>}
      {onRemove && <><MenuSep /><MenuItem icon="trash" danger onClick={row(onRemove)}>Remove</MenuItem></>}
    </Popover>
  );
}
/** Where a row can go, each value in its colour. */
export function MoveMenu({ at, lanes, now, hue, onMove, onClose }: { at: At; lanes: readonly Lane[]; now: string; hue: (value: string) => number | null; onMove: (key: string) => void; onClose: () => void }) {
  return (
    <Popover x={at.x} y={at.y} width={240} label="Move to" onClose={onClose}>
      {lanes.filter((l) => l.key !== REST).map((l) => <MenuItem key={l.key} check={l.key === now} onClick={() => { onClose(); if (l.key !== now) onMove(l.key); }}>{l.key ? <Chip hue={hue(l.label)}>{l.label}</Chip> : l.name}</MenuItem>)}
    </Popover>
  );
}

// ---- what stands on it ---------------------------------------------------------------------------------------------------
const NONE = "-1";
/** One column of a few, or none of them. */
export function ColumnPick({ sheet, label, value, from, none = "None", onPick }: { sheet: Sheet; label: string; value: number; from: readonly number[]; /** "" leaves out the way to choose nothing. */ none?: string; onPick: (col: number) => void }) {
  return <Listbox label={label} value={String(value)} options={[...(none ? [{ value: NONE, label: none }] : []), ...from.map((c) => ({ value: String(c), label: sheet.columns[c].name }))]} onChange={(v) => onPick(Number(v))} />;
}
export function CardChoices({ deck, label, at, not = [], onSet, onClose, children }: { deck: Deck; label: string; at: At; not?: readonly number[]; onSet: (change: Record<string, unknown>) => void; onClose: () => void; children?: ComponentChildren }) {
  const { sheet } = deck, every = sheet.columns.map((_, i) => i), free = every.filter((c) => c !== deck.title && c !== deck.figure && !not.includes(c)), full = deck.show.length >= MOST_SHOWN;
  return (
    <Popover x={at.x} y={at.y} width={288} role="dialog" label={label} onClose={onClose}>
      <div class="rc-choices">
        <ColumnPick sheet={sheet} label="Name of a card" value={deck.title} from={every} none="" onPick={(c) => onSet({ title: refOf(sheet, c) })} />
        {children}
        {free.length > 0 && <fieldset class="rc-shows">
          <legend class="lbl">Under the name{full ? ` (up to ${MOST_SHOWN})` : ""}</legend>
          <div class="rc-shows-list">{free.map((c) => { const on = deck.show.includes(c); return <Checkbox key={c} size="sm" checked={on} disabled={full && !on} label={sheet.columns[c].name} onChange={(now) => onSet({ show: (now ? [...deck.show, c] : deck.show.filter((x) => x !== c)).sort((a, b) => a - b).map((x) => refOf(sheet, x)) })} />; })}</div>
        </fieldset>}
      </div>
    </Popover>
  );
}
/** The place a button's own list opens at, on screen also when the button is at the far side. */
export const under = (el: HTMLElement, width: number): At => { const r = el.getBoundingClientRect(); return { x: Math.max(8, Math.min(r.left, window.innerWidth - width - 8)), y: r.bottom + 4 }; };
export const laneOfRow = (d: Pick<Deck, "sheet">, by: number, row: number): string => foldOf(d.sheet.text(row, by));
