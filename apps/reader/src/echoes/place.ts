// Where your notes quote this PDF (Labs: `labsEchoes`): from a passage to its bracket, and from the bracket to the slip that
// opens there. Reads the DOM as it is and writes nothing to it.
import { joinLines, locatePassage, type UnitBox } from "../labs/passage";
import type { PageItems } from "../pdf";
import { rectsFor } from "../view/MarksLayer";
import type { Mark } from "./model";
import { PENCIL_W } from "./pencil";

/** Text as a drawn page's text layer gives it. */
export interface PageText { items: PageItems; divs: readonly HTMLElement[] }
export interface Size { w: number; h: number }

/** A margin narrower than this has no room for a bracket: a tick on the page's edge stands for it. */
export const MARGIN_MIN = 28;
/** The white space between two columns is enough from here: the bracket and air on both sides of it. */
const GUTTER_MIN = 16;
/** Between the bracket and the words, and where Study's round marks stand between the two (view/dotPlace.ts). */
const GAP = 5, GAP_DOTS = 24;
/** The margin that has room for both. */
const MARGIN_DOTS = 44;
/** The least a bracket is high, and the least two are apart for each to have its own press. */
const HIGH = 14, APART = 22;
/** Where the bracket of a whole page stands, from its top. */
const TOP = 12, TOP_HIGH = 22;
/** The press reaches this far from the words into the margin. */
const REACH = 26;

/** One bracket, or a tick on the page's edge, in px of the page. */
export interface Bracket { marks: Mark[]; top: number; height: number; /** The pencil's right side. */ right: number;
  /** What takes the press: this wide, up to this place, which is before the words. */ reach: number; press: number; tick: boolean }

/** The passage's lines, as fractions of the page box. Empty when it is not there. */
export const linesOf = (text: PageText, words: string, page: HTMLElement): UnitBox[] => joinLines(rectsFor(text.divs, locatePassage(text.items, { text: words }).text, page));

/** Text boxes of a page looked at to know its margins. A page with more is a drawing, and has none to speak of. */
const BOXES_MAX = 4000;
/** Every word's box, as fractions of the page; null for a page too full to look at. */
export function wordBoxes(text: PageText, page: HTMLElement): UnitBox[] | null {
  if (text.divs.length > BOXES_MAX) return null;
  const box = page.getBoundingClientRect(), out: UnitBox[] = [];
  if (!(box.width > 0) || !(box.height > 0)) return out;
  for (const d of text.divs) {
    if (!d.textContent?.trim()) continue;
    const b = d.getBoundingClientRect();
    if (b.width > 0 && b.height > 0) out.push({ x: (b.left - box.left) / box.width, y: (b.top - box.top) / box.height, w: b.width / box.width, h: b.height / box.height });
  }
  return out;
}

/** What stands in a page of the reading view and is not the PDF's words. */
const NOT_WORDS = ".pagemark, .note-side, .pass-side, .tbl-under";
/** The words of a page of the reading view, as `linesOf` takes them: `rectsFor` measures the text node a span holds, and here the
 *  node is the paragraph's own. */
export function readingText(section: HTMLElement): PageText {
  const walk = section.ownerDocument.createTreeWalker(section, 4 /* text */), divs: HTMLElement[] = [], strs: string[] = [];
  for (let t = walk.nextNode(); t; t = walk.nextNode()) {
    if (t.parentElement?.closest(NOT_WORDS)) continue;
    divs.push({ isConnected: true, firstChild: t, ownerDocument: section.ownerDocument } as unknown as HTMLElement);
    strs.push((t as Text).data);
  }
  return { items: { strs, eol: [] }, divs };
}

/** The white space left of a band of the page, from `edge` (its right end) leftward. `lines` null: the band is no passage's. */
function whiteBeside(top: number, bottom: number, lines: readonly UnitBox[] | null, words: readonly UnitBox[], page: Size): { edge: number; room: number; column: boolean } {
  // The page's own bracket stands where its text begins, whatever is in the middle of its first lines.
  if (!lines) { const edge = (words.length ? Math.min(...words.map((w) => w.x)) : 0) * page.w; return { edge, room: edge, column: false }; }
  const rows = joinLines(words.filter((w) => w.y < bottom && w.y + w.h > top));
  // The rows the passage is part of say where its column begins; it may itself begin in the middle of a line.
  const own = rows.filter((r) => lines.some((l) => l.x < r.x + r.w && l.x + l.w > r.x && l.y + l.h / 2 > r.y && l.y + l.h / 2 < r.y + r.h));
  const edge = Math.min(...lines.map((l) => l.x), ...own.map((r) => r.x)), beside = rows.filter((r) => !own.includes(r) && r.x + r.w <= edge);
  if (beside.length) {
    const room = (edge - Math.max(...beside.map((r) => r.x + r.w))) * page.w;
    if (room >= GUTTER_MIN) return { edge: edge * page.w, room, column: true };
  } else return { edge: edge * page.w, room: edge * page.w, column: false };
  const first = Math.min(...rows.map((r) => r.x), ...lines.map((l) => l.x));
  return { edge: first * page.w, room: first * page.w, column: false };
}

/**
 * The brackets of one page. `words`: every word's box, or null when the margin is not known. `outer`: how much white space there
 * is left of the page's own box (the reading view, whose text begins at it). `turned`: lines run up or down the page, so nothing
 * stands beside them; the tick does for that too. `dots`: Study marks its excerpts in this margin as well, right beside the words.
 */
export function bracketsOf(placed: readonly { mark: Mark; lines: readonly UnitBox[] }[], words: readonly UnitBox[] | null, page: Size, o: { outer?: number; turned?: boolean; dots?: boolean } = {}): Bracket[] {
  const outer = o.outer ?? 0, out: Bracket[] = [];
  for (const { mark, lines } of placed) {
    const y0 = lines.length ? Math.min(...lines.map((l) => l.y)) * page.h : TOP, y1 = lines.length ? Math.max(...lines.map((l) => l.y + l.h)) * page.h : TOP + TOP_HIGH;
    const at = words && !o.turned ? whiteBeside(y0 / page.h, y1 / page.h, lines.length ? lines : null, words, page) : { edge: 0, room: 0, column: false };
    const room = at.column ? at.room : at.room + outer, dots = !!o.dots && !at.column, tick = !at.column && room < (dots ? MARGIN_DOTS : MARGIN_MIN);
    // The tick is as high as one line, where the passage begins. It hangs off the page rather than touch a word.
    const height = Math.max(HIGH, tick ? Math.min(y1 - y0, HIGH) : y1 - y0), top = Math.max(0, Math.min((y0 + (tick ? y0 + Math.min(y1 - y0, TOP_HIGH) : y1)) / 2 - height / 2, page.h - height));
    const right = tick ? Math.min(PENCIL_W + 2, at.edge - 2, at.edge - outer + PENCIL_W + 2) : at.edge - (dots ? GAP_DOTS : GAP);
    out.push({ marks: [mark], top, height, right, press: dots ? right + 2 : Math.max(right, at.edge - 1), reach: at.column ? Math.min(REACH, at.room - 2) : REACH, tick });
  }
  return together(out);
}

/** Notes on one passage share a bracket, and so do passages that lie over each other or too close for each to be pressed. */
function together(all: readonly Bracket[]): Bracket[] {
  const out: Bracket[] = [];
  for (const b of [...all].sort((p, q) => p.top - q.top || q.height - p.height)) {
    const to = out.find((a) => Math.abs(a.right - b.right) < 24 && (b.top < a.top + a.height - 1 || Math.abs(b.top + b.height / 2 - a.top - a.height / 2) < APART));
    if (!to) { out.push({ ...b, marks: [...b.marks] }); continue; }
    const end = Math.max(to.top + to.height, b.top + b.height);
    to.marks.push(...b.marks);
    if (!to.tick) to.height = end - to.top;
    to.right = Math.min(to.right, b.right);
    to.press = Math.min(to.press, b.press);
    to.reach = Math.min(to.reach, b.reach);
  }
  return out;
}

export interface Rect { x: number; y: number; w: number; h: number }
/** Where the slip lies: in the margin beside the bracket, over the page from the bracket on, or across the pane's foot. */
export interface SlipPlace { kind: "margin" | "page" | "foot"; x: number; y: number; w: number }

const EDGE = 8, SLIP_W = 264, SLIP_MIN = 184;
const clamp = (v: number, lo: number, hi: number): number => Math.max(lo, Math.min(v, Math.max(lo, hi)));

/** How the slip lies, and how wide, before its height is known. `area`: the part of the pane the page shows in. */
export function slipWidth(bracket: Rect, tick: boolean, area: Rect): { kind: SlipPlace["kind"]; w: number } {
  if (tick) return { kind: "foot", w: Math.min(420, area.w - 2 * EDGE) };
  const room = bracket.x - area.x - EDGE - 2;
  return room >= SLIP_MIN ? { kind: "margin", w: Math.min(SLIP_W, room) } : { kind: "page", w: Math.min(SLIP_W, area.w - 2 * EDGE) };
}

/** Its place, in the coordinates the boxes are given in. The words quoted stay in sight wherever there is room for that. */
export function slipPlace(bracket: Rect, tick: boolean, h: number, area: Rect): SlipPlace {
  const { kind, w } = slipWidth(bracket, tick, area), low = area.y + EDGE, high = area.y + area.h - h - EDGE;
  if (kind === "margin") return { kind, w, x: bracket.x - w - 2, y: clamp(bracket.y - 2, low, high) };
  if (kind === "foot") {
    const covers = bracket.y + bracket.h > high - EDGE;
    return { kind, w, x: area.x + (area.w - w) / 2, y: covers ? low : Math.max(low, high) };
  }
  const under = bracket.y + bracket.h + 4, over = bracket.y - h - 4;
  return { kind, w, x: clamp(bracket.x, area.x + EDGE, area.x + area.w - w - EDGE), y: under <= high ? under : over >= low ? over : clamp(under, low, high) };
}

/** The part of the pane the page shows in, in client coordinates: under the toolbar, beside any open panel. */
export function areaOf(root: HTMLElement, stage: HTMLElement): Rect {
  const b = root.getBoundingClientRect(), s = stage.getBoundingClientRect(), bar = root.querySelector('[role="toolbar"]:not(.away)')?.getBoundingClientRect();
  const top = Math.max(b.top, s.top, bar && bar.height > 0 ? bar.bottom : b.top);
  return { x: s.left, y: top, w: s.width, h: Math.min(b.bottom, s.bottom) - top };
}
