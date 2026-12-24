// What fits in the rows' part of a widget card (widgets.tsx, the solid pane): how many rows, and how they are drawn. Data in, a plan
// out, so a card never cuts a row, its buttons or its box, and does not leave room empty while it cuts a title.
// The heights are the ones widgets.css gives the parts, at the text size in use (`--text-scale`).

/**
 * `two`: the second line under the title. `line`: both on one line, the second at its end. `roomy`, after either: a long title may take
 * two lines. The words are the values of `data-rows` in widgets.css.
 */
export type RowForm = "line" | "line roomy" | "two" | "roomy";
/** `under`: a row's badge, time and button stand on its second line, so its title has the first one to itself. */
export interface RowPlan { max: number; form: RowForm; under: boolean; more: boolean; footer: boolean }
/** A row's words: its title, what stands at the end of the title's line (a badge, a time, a button), and its second line. */
export interface RowWords { text: string; beside?: string; sub?: string }
export interface RowAsk {
  size: "s" | "m" | "l" | "xl";
  /** Rows the widget has, and the whole count when it names a larger one. */
  rows: number; total: number;
  /** Whether the card says the whole count elsewhere, so "+1 more" may be left out where it has no room. */
  counted: boolean;
  /** Whether a row has a second line (a subtitle, a time). */
  twoLine: boolean;
  /** A timeline's rows stand a little further apart. */
  timeline?: boolean;
  /** How many of the titles need a second line, or their line to themselves, is reckoned from these. */
  titles: readonly RowWords[];
  /** The labels of the widget's own buttons, whether it has a box to type into, and whether it has a footer line. */
  buttons: readonly { label: string; icon?: string }[]; box: boolean; footer: boolean;
  /** The text size (1 is the usual one), and the pane as it was measured: a card larger than the smallest has more room. */
  scale?: number; width?: number; height?: number;
}

/** Of the Dashboard's tiles (150 px a row, the smallest place a card is drawn), without the head and the padding. */
const ROOM = { m: 128, l: 208, xl: 284 };
const WIDTH = { m: 177, l: 324, xl: 470 };
/** The narrowest place a list is drawn with no card around it: the sidebar. */
export const SIDE_WIDTH = 205;
const BOX = 36, BUTTONS = 32;
const MOST = 7;

/** The heights that grow with the words: a title is 13 px and what is under it 11.5 px, on lines of 1.35. */
function heights(scale: number) {
  const title = 17.55 * scale, sub = 15.55 * scale;
  return {
    line: Math.max(28, title + 4) + 0.5, one: Math.max(30, title + 8) + 0.5,
    two: title + sub + 9.5, agenda: Math.max(38, title + sub + 13) + 0.5,
    wrap: title, more: sub + 5.5, moreM: sub + 1.5, footer: sub + 12.5, footerM: sub + 8.5,
  };
}

/** The lines the buttons take, side by side, in `width`. */
function buttonLines(list: RowAsk["buttons"], width: number, scale: number): number {
  let lines = list.length ? 1 : 0, x = 0;
  for (const b of list) {
    const w = 20 + b.label.length * 6.4 * scale + (b.icon ? 16 : 0);
    if (x && x + w > width) { lines++; x = 0; }
    x += w + 6;
  }
  return lines;
}

/** About 6 px a letter, twice that for a Chinese, Japanese or Korean one. */
function wide(text: string, px: number): number {
  let w = 0;
  for (const c of text) w += c > "\u2e7f" ? px * 2.1 : px;
  return w;
}
/** Whether a title is longer than its line, after its mark and before what stands beside it. */
function isLong(t: RowWords, width: number, scale: number, alone = false): boolean {
  return 25 + wide(t.text, 6.2 * scale) + (t.beside && !alone ? wide(t.beside, 6 * scale) + 22 : 0) > width;
}
/** The same on a row of one line, whose second line's words keep up to 80 px at its end (widgets.css). */
const isLongInLine = (t: RowWords, width: number, scale: number): boolean => isLong(t, width - (t.sub ? Math.min(80, wide(t.sub, 5.6 * scale)) + 10 : 0), scale);

/** Whether what stands beside a title would cut it, so that every row has it on the second line instead: one rule for the whole list. */
export const crowds = (titles: readonly RowWords[], width: number, scale = 1): boolean => titles.some((t) => !!t.beside && isLong(t, width, scale));

export function planRows(a: RowAsk): RowPlan {
  const size = a.size === "s" ? "m" : a.size, scale = a.scale ?? 1;
  const width = Math.max(WIDTH[size], a.width ?? 0), h = heights(scale);
  // A medium card with buttons and a box has no room for its footer line as well: the rows say more.
  const footer = a.footer && !(size === "m" && a.box && a.buttons.length > 0);
  const lines = buttonLines(a.buttons, width, scale);
  const acts = (a.box ? BOX : 0) + (lines ? BUTTONS + (lines - 1) * 32 : 0);
  const room = Math.max(ROOM[size], a.height ?? 0) - acts - (footer ? (size === "m" ? h.footerM : h.footer) : 0);
  // "+2 more" stands at the end of the footer line when there is one, and otherwise takes a line of its own.
  const moreRow = footer ? 0 : size === "m" ? h.moreM : h.more;
  const rowsAt = (row: number): number => {
    const all = Math.min(a.rows, MOST);
    if (a.total <= all && all * row <= room) return all;
    return Math.max(1, Math.min(all, Math.floor((room - moreRow) / row)));
  };
  const done = (most: number, row: number, form: "line" | "two", under = false): RowPlan => {
    // Rows left out that nothing else counts are worth a row's room.
    const max = most > 1 && a.total > most && !a.counted && !footer && most * row + moreRow > room ? most - 1 : most;
    const more = a.total > max && max * row + moreRow <= room;
    // Room for every title to take a second line, or at least for the ones that are likely to.
    const spare = room - max * row - (more ? moreRow : 0);
    const wraps = a.titles.slice(0, max).filter((t) => (form === "line" ? isLongInLine(t, width, scale) : isLong(t, width, scale, under))).length;
    const wrap = wraps > 0 ? spare >= wraps * h.wrap : form === "two" && spare >= max * h.wrap;
    return { max, footer, more, under, form: form === "line" ? (wrap ? "line roomy" : "line") : wrap ? "roomy" : "two" };
  };
  const two = a.timeline ? h.agenda : h.two;
  // Medium: two whole rows and no "+1 more" say more than one row and "+2 more" (the count is on the card's other side).
  const fits = size === "m" ? Math.max(1, Math.min(a.rows, Math.floor(room / two))) : rowsAt(two);
  const under = crowds(a.titles.slice(0, fits), width, scale);
  if (!a.twoLine && !under) return done(rowsAt(h.one), h.one, "two");
  if (size === "m" || fits === a.rows) return done(fits, two, "two", under);
  // Many rows keep to one line each, unless that cuts a title to show one row more, or half of them to show two.
  const line = done(rowsAt(h.line), h.line, "line");
  const cuts = line.form === "line" ? a.titles.slice(0, line.max).filter((t) => isLongInLine(t, width, scale)).length : 0;
  return cuts > 0 && line.max - fits <= (cuts * 2 >= line.max ? 2 : 1) ? done(fits, two, "two", under) : line;
}
