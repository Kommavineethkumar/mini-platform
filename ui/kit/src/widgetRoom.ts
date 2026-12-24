// What fits in the rows' part of a widget card (widgets.tsx, the solid pane): how many rows, and how they are drawn. Data in, a plan
// out, so a card never cuts a row, its buttons or its box, and does not leave room empty while it cuts a title.
// The heights are the ones widgets.css gives the parts at the usual text size; at a larger one the rows scroll, as they always have.

/** `two`: the second line under the title. `roomy`: and a long title may take two lines. `line`: both on one line, the second at its end. */
export type RowForm = "line" | "two" | "roomy";
export interface RowPlan { max: number; form: RowForm; more: boolean; footer: boolean }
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
  /** The titles, each with what stands beside it on the row: how many of them need a second line is reckoned from these. */
  titles: readonly { text: string; beside?: string }[];
  /** The labels of the widget's own buttons, whether it has a box to type into, and whether it has a footer line. */
  buttons: readonly { label: string; icon?: string }[]; box: boolean; footer: boolean;
}

/** Of the Dashboard's tiles (150 px a row, the smallest place a card is drawn), without the head and the padding. */
const ROOM = { m: 128, l: 208, xl: 284 };
const WIDTH = { m: 177, l: 324, xl: 470 };
const LINE = 28.5, ONE = 30.5, TWO = 42, AGENDA = 46, WRAP = 18, MORE = 21, MORE_M = 17;
const BOX = 36, BUTTONS = 32, FOOTER = 28;
const MOST = 7;

/** The lines the buttons take, side by side, in `width`. */
function buttonLines(list: RowAsk["buttons"], width: number): number {
  let lines = list.length ? 1 : 0, x = 0;
  for (const b of list) {
    const w = 20 + b.label.length * 6.4 + (b.icon ? 16 : 0);
    if (x && x + w > width) { lines++; x = 0; }
    x += w + 6;
  }
  return lines;
}

/** Whether a title is longer than its line, at about 6 px a letter (twice that for a Chinese, Japanese or Korean one). */
function isLong(t: RowAsk["titles"][number], width: number): boolean {
  let w = 24 + (t.beside ? t.beside.length * 6 + 10 : 0);
  for (const c of t.text) w += c > "\u2e7f" ? 13 : 6.1;
  return w > width;
}

export function planRows(a: RowAsk): RowPlan {
  const size = a.size === "s" ? "m" : a.size;
  // A medium card with buttons and a box has no room for its footer line as well: the rows say more.
  const footer = a.footer && !(size === "m" && a.box && a.buttons.length > 0);
  const lines = buttonLines(a.buttons, WIDTH[size]);
  const acts = (a.box ? BOX : 0) + (lines ? BUTTONS + (lines - 1) * 32 : 0);
  const room = ROOM[size] - acts - (footer ? FOOTER : 0);
  // "+2 more" stands at the end of the footer line when there is one, and otherwise takes a line of its own.
  const moreRow = footer ? 0 : size === "m" ? MORE_M : MORE;
  const rowsAt = (h: number): number => {
    const all = Math.min(a.rows, MOST);
    if (a.total <= all && all * h <= room) return all;
    return Math.max(1, Math.min(all, Math.floor((room - moreRow) / h)));
  };
  const done = (most: number, h: number, line = false): RowPlan => {
    // Rows left out that nothing else counts are worth a row's room.
    const max = most > 1 && a.total > most && !a.counted && !footer && most * h + moreRow > room ? most - 1 : most;
    const more = a.total > max && max * h + moreRow <= room;
    // Room for every title to take a second line, or at least for the ones that are likely to.
    const spare = room - max * h - (more ? moreRow : 0);
    const wraps = a.titles.slice(0, max).filter((t) => isLong(t, WIDTH[size])).length;
    return { max, footer, more, form: line ? "line" : spare >= max * WRAP || (wraps > 0 && spare >= wraps * WRAP) ? "roomy" : "two" };
  };
  const two = a.timeline ? AGENDA : TWO;
  if (!a.twoLine) return done(rowsAt(ONE), ONE);
  // Medium: two whole rows and no "+1 more" say more than one row and "+2 more" (the count is on the card's other side).
  if (size === "m") return done(Math.max(1, Math.min(a.rows, Math.floor(room / two))), two);
  const max = rowsAt(two);
  return max === a.rows ? done(max, two) : done(rowsAt(LINE), LINE, true);
}
