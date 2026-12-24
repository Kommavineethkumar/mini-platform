// "Cut out a figure" (Labs, `labsCutOut`): which parts of a page are probably a figure, from where its words stand. A caption
// ("Figure 3: …", "Table 2") says there is one, and the space beside it that holds no running text is where it is. A large space
// between paragraphs is one too, when something is drawn there. This only guesses where to look: `settle` holds each guess against
// the drawn page, which knows what is ink. A guess is an offer, so a wrong one costs a glance. Pure: no DOM, no pdf.js.
import { linesOf, type FoundTable, type Piece } from "../labs/tables";
import { shared, type Box, type Size } from "./box";

export interface Guess {
  /** The caption's words, or "" for a space that has none. */
  caption: string;
  /** Where the figure may be, the likeliest first. */
  sides: Box[];
}
export interface Figure { id: string; page: number; box: Box; caption: string }

/** Words that stand together on one line. `base`: the line they stand on; `h`: their height; in points from the top left. */
interface Run { x0: number; x1: number; base: number; h: number; text: string; bold: boolean }
interface Caption { runs: Run[]; text: string; below: boolean; table: boolean; x0: number; x1: number; top: number; end: number }

/** The words a caption opens with. English as in references.ts, and the ones other languages print most. */
const ABOVE_IT = "figure|fig|chart|graph|diagram|scheme|image|photo|photograph|plate|map|exhibit|illustration|abbildung|abb|figura|figur|imagen|gráfico|grafico|schéma|schema";
const UNDER_IT = "table|box|tabelle|tab|tabla|tabela|tableau|tabella|cuadro";
const LABEL = new RegExp(`^(?:(${ABOVE_IT})|(${UNDER_IT}))\\.?(\\s*)([A-Z]?\\.?\\d{1,3}(?:[.-]\\d{1,3})*[a-z]?|[IVXLC]{1,5}|[A-Z](?:\\.\\d{1,3})*)(?![\\p{L}\\p{N}])`, "iu");
/** A label that is a letter stands apart and is a capital: "Tables" is not Table S, nor "map a" Map A. */
const labelled = (text: string) => { const m = LABEL.exec(text); return m && (/^\d/.test(m[4] as string) || (m[3] && /^\p{Lu}/u.test(m[4] as string))) ? m : null; };
/** After its number a caption has a mark, a name, or nothing. Running text ("Figure 3 shows …") goes on in small letters. */
const NAMED = /^\s*(?:$|[:.–—|-]\s*(?:\S|$)|[\p{Lu}“"(])/u;
/** A line of a list of figures: dots up to a page number. */
const LISTED = /(?:\.\s?){4,}|…{2,}|_{4,}/u, ENDS_IN_PAGE = /\s\d{1,4}$/;
const HEADING = /^\d{1,2}(?:\.\d{1,2})*\.?\s+\p{Lu}/u;

const MAX_RUNS = 1500, MAX_CAPTION = 300, MAX_LINES = 8;
/** The least a figure measures, in points, and the least of a space that has no caption to vouch for it. */
const LEAST_W = 40, LEAST_H = 28, LEAST_SPACE = 60;
/** The top and bottom of a page, where its running heads stand. */
const EDGE = 0.07;

const words = (t: string) => t.split(/\s+/).filter(Boolean).length;
const width = (r: { x0: number; x1: number }) => r.x1 - r.x0;
const meet = (a: { x0: number; x1: number }, b: { x0: number; x1: number }) => Math.min(a.x1, b.x1) - Math.max(a.x0, b.x0);
const topOf = (r: Run) => r.base - r.h, endOf = (r: Run) => r.base + 0.3 * r.h;
const alike = (a: Run, b: Run) => Math.abs(a.h - b.h) <= 0.15 * Math.max(a.h, b.h);
/** `next` stands on the line under `r`, set as part of the same text. */
const follows = (r: Run, next: Run, pitch: number) => next.base > r.base + 0.5 * r.h && next.base - r.base <= pitch * r.h && alike(r, next) && meet(r, next) > 0.5 * Math.min(width(r), width(next));

/** The page's words as runs: words closer than about a letter and a half are one. */
function runsOf(pieces: readonly Piece[]): Run[] {
  return linesOf(pieces).flatMap((line) => {
    const out: Run[] = [];
    for (const c of line.chunks) {
      const last = out.at(-1);
      if (last && c.x0 - last.x1 < 1.2 * line.h) { last.x1 = Math.max(last.x1, c.x1); last.text = `${last.text} ${c.text}`; last.bold &&= c.bold; }
      else out.push({ x0: c.x0, x1: c.x1, base: line.y, h: line.h, text: c.text, bold: c.bold });
    }
    return out;
  });
}

/** Running text: lines about as wide as the page's columns, and the short lines that end their paragraphs. */
function proseOf(runs: readonly Run[]): Set<Run> {
  const long = runs.filter((r) => words(r.text) >= 6).map(width).sort((a, b) => a - b), column = long[Math.floor(long.length / 2)] ?? 0;
  const out = new Set(column > 0 ? runs.filter((r) => words(r.text) >= 5 && width(r) >= 0.7 * column) : []);
  for (const r of runs) if (!out.has(r) && [...out].some((p) => follows(p, r, 1.8) && Math.abs(p.x0 - r.x0) <= 3)) out.add(r);
  return out;
}

function captionsOf(runs: readonly Run[], prose: ReadonlySet<Run>): Caption[] {
  const found = runs.flatMap((r) => {
    const m = labelled(r.text);
    return m && NAMED.test(r.text.slice(m[0].length)) && !LISTED.test(r.text) ? [{ r, m }] : [];
  });
  // A list of figures names them all once more.
  if (found.filter(({ r }) => ENDS_IN_PAGE.test(r.text)).length >= 3) return [];
  return found.flatMap(({ r, m }): Caption[] => {
    // In the middle of a paragraph it is a sentence about the figure: "… as in / Figure 3. The rest …".
    if (runs.some((p) => p !== r && prose.has(p) && follows(p, r, 1.5))) return [];
    const own = [r];
    for (let last = r; own.length < MAX_LINES; ) {
      const next = runs.find((n) => !own.includes(n) && follows(last, n, 1.5) && width(n) <= 1.15 * width(r) + 4 && !labelled(n.text)
        // Several short runs on one line are the first row of a table, not more of its caption.
        && !runs.some((o) => o !== n && !prose.has(o) && Math.abs(o.base - n.base) < 0.3 * n.h));
      // After a line that ended early, words set as wide as before are the next paragraph.
      if (!next || (own.length > 1 && width(last) < 0.8 * width(r))) break;
      own.push(next);
      last = next;
    }
    const last = own.at(-1) as Run;
    return [{ runs: own, text: own.map((o) => o.text).join(" ").replace(/\s+/g, " ").trim().slice(0, MAX_CAPTION), below: !!m[2], table: !!m[2], x0: Math.min(...own.map((o) => o.x0)), x1: Math.max(...own.map((o) => o.x1)), top: topOf(r), end: endOf(last) }];
  });
}

interface Span { x0: number; x1: number }
interface Area extends Span { y0: number; y1: number }

/** The space over (`up`) or under a caption that holds no running text and no other caption, as large as it gets. */
function space(c: Caption, walls: readonly Run[], runs: readonly Run[], page: Size, up: boolean): Area | null {
  const across = (r: Run) => topOf(r) < c.end && endOf(r) > c.top;
  const others = walls.filter((w) => !c.runs.includes(w)), beside = others.filter(across), whole = { x0: 0.04 * page.w, x1: 0.96 * page.w };
  // As far as the caption's neighbours on its own lines: halfway to another caption, up to the edge of running text.
  const left = Math.max(whole.x0, ...beside.filter((b) => b.x1 <= c.x0).map((b) => (labelled(b.text) ? (b.x1 + c.x0) / 2 : b.x1 + 4)));
  const right = Math.min(whole.x1, ...beside.filter((b) => b.x0 >= c.x1).map((b) => (labelled(b.text) ? (b.x0 + c.x1) / 2 : b.x0 - 4)));
  const spans: Span[] = [whole, { x0: left, x1: right }, ...others.filter((w) => meet(w, c) > 0).map((w) => ({ x0: Math.min(w.x0, c.x0) - 6, x1: Math.max(w.x1, c.x1) + 6 }))];
  let best: Area | null = null;
  for (const s of spans) {
    const x0 = Math.max(whole.x0, s.x0), x1 = Math.min(whole.x1, s.x1), over = others.filter((w) => meet(w, { x0, x1 }) > 2);
    if (over.some(across)) continue;
    let y0 = up ? Math.max(0.03 * page.h, ...over.filter((w) => endOf(w) <= c.top + 1).map(endOf)) : c.end;
    let y1 = up ? c.top : Math.min(0.97 * page.h, ...over.filter((w) => topOf(w) >= c.end - 1).map(topOf));
    // A heading at the far end of it is not in the figure.
    const inside = runs.filter((r) => !c.runs.includes(r) && meet(r, { x0, x1 }) > 0 && topOf(r) >= y0 - 1 && endOf(r) <= y1 + 1), far = up ? inside[0] : inside.at(-1);
    if (far && inside.filter((r) => Math.abs(r.base - far.base) < 0.5 * far.h).length === 1 && (far.bold || HEADING.test(far.text)) && over.some((w) => Math.abs(w.x0 - far.x0) <= 4)) { if (up) y0 = endOf(far); else y1 = topOf(far); }
    if (x1 - x0 >= LEAST_W && y1 - y0 >= LEAST_H && (!best || (x1 - x0) * (y1 - y0) > (best.x1 - best.x0) * (best.y1 - best.y0) * 1.02)) best = { x0, x1, y0, y1 };
  }
  return best;
}

/** Large spaces between running text, with few words in them: a picture may stand there without a caption. */
function gaps(walls: readonly Run[], prose: ReadonlySet<Run>, runs: readonly Run[], page: Size): Area[] {
  const spans = new Map<string, Span>();
  for (const p of prose) spans.set(`${Math.round(p.x0 / 8)}:${Math.round(p.x1 / 8)}`, { x0: p.x0 - 6, x1: p.x1 + 6 });
  const out: Area[] = [], least = Math.max(LEAST_SPACE, 0.09 * page.h);
  for (const s of [{ x0: 0.04 * page.w, x1: 0.96 * page.w }, ...spans.values()].slice(0, 12)) {
    let from = EDGE * page.h;
    for (const w of [...walls.filter((r) => meet(r, s) > 2), null]) {
      const y1 = w ? topOf(w) : (1 - EDGE) * page.h, inside = new Set(runs.filter((r) => meet(r, s) > 0 && topOf(r) >= from && endOf(r) <= y1).map((r) => Math.round(r.base / 4)));
      if (y1 - from >= least && inside.size * 14 < 0.4 * (y1 - from)) out.push({ x0: Math.max(0, s.x0), x1: Math.min(page.w, s.x1), y0: from, y1 });
      if (w) from = Math.max(from, endOf(w));
    }
  }
  return out;
}

/** Where a page's figures may be, those with a caption first. `tables`: what the table tool finds on the page (labs/tables.ts). */
export function guessFigures(pieces: readonly Piece[], page: Size, tables: readonly Pick<FoundTable, "box">[] = []): Guess[] {
  const runs = runsOf(pieces);
  if (!runs.length || runs.length > MAX_RUNS || !(page.w > 0 && page.h > 0)) return [];
  const prose = proseOf(runs), captions = captionsOf(runs, prose), own = new Set(captions.flatMap((c) => c.runs));
  const walls = runs.filter((r) => prose.has(r) || own.has(r) || r.base < EDGE * page.h || topOf(r) > (1 - EDGE) * page.h);
  const box = (a: Area): Box => ({ x: a.x0 / page.w, y: a.y0 / page.h, w: (a.x1 - a.x0) / page.w, h: (a.y1 - a.y0) / page.h });
  const out: Guess[] = captions.map((c) => {
    const sides = (c.below ? [false, true] : [true, false]).flatMap((up) => {
      const free = space(c, walls, runs, page, up);
      // A table whose cells hold whole sentences looks like running text: the table tool knows it.
      const t = c.table ? tables.find(({ box: b }) => {
        const gap = up ? c.top - (b.y + b.h) * page.h : b.y * page.h - c.end;
        return gap > -6 && gap < 60 && meet({ x0: b.x * page.w, x1: (b.x + b.w) * page.w }, c) > 0;
      })?.box : undefined;
      const grid = t && { x0: t.x * page.w - 4, x1: (t.x + t.w) * page.w + 4, y0: t.y * page.h - 4, y1: (t.y + t.h) * page.h + 4 };
      const area = free && grid ? { x0: Math.min(free.x0, grid.x0), x1: Math.max(free.x1, grid.x1), y0: Math.min(free.y0, grid.y0), y1: Math.max(free.y1, grid.y1) } : free ?? grid;
      return area ? [box({ x0: Math.max(0, area.x0), x1: Math.min(page.w, area.x1), y0: Math.max(up ? 0 : c.end, area.y0), y1: Math.min(up ? c.top : page.h, area.y1) })] : [];
    });
    return { caption: c.text, sides };
  }).filter((g) => g.sides.length > 0);
  if (prose.size) for (const a of gaps(walls, prose, runs, page)) out.push({ caption: "", sides: [box(a)] });
  return out;
}

/** What is drawn in a part of the page: the smallest box round its ink, null for a blank part, undefined where that cannot be told. */
export type Ink = (box: Box) => Box | null | undefined;
const MAX_FIGURES = 12, AIR = 5;

/** The figures of a page, in the order they are read: each guess drawn in to its ink. A space with no caption needs ink to count,
 *  and one with a caption is taken as guessed where the page's picture cannot be looked at. */
export function settle(guesses: readonly Guess[], page: number, size: Size, ink: Ink): Figure[] {
  const out: { box: Box; caption: string }[] = [], least = { w: LEAST_W / size.w, h: LEAST_H / size.h }, air = { w: AIR / size.w, h: AIR / size.h };
  for (const g of guesses) {
    for (const side of g.sides) {
      const seen = ink(side);
      if (seen === null || (seen === undefined && !g.caption)) continue;
      const tight = seen ?? side, needed = g.caption ? least : { w: least.w, h: LEAST_SPACE / 1.25 / size.h };
      if (tight.w < needed.w || tight.h < needed.h) continue;
      const x = Math.max(side.x, tight.x - air.w), y = Math.max(side.y, tight.y - air.h);
      const box = { x, y, w: Math.min(side.x + side.w, tight.x + tight.w + air.w) - x, h: Math.min(side.y + side.h, tight.y + tight.h + air.h) - y };
      if (!out.some((o) => shared(o.box, box) > (g.caption && o.caption ? 0.6 : 0.3))) { out.push({ box, caption: g.caption }); break; }
    }
    if (out.length >= MAX_FIGURES) break;
  }
  return out.sort((a, b) => (Math.abs(a.box.y - b.box.y) > 0.02 ? a.box.y - b.box.y : a.box.x - b.box.x)).map((f, i) => ({ id: `${page}:${i + 1}`, page, ...f }));
}

/** The box round everything in a small picture that is not `paper` (its RGB), 0 to 1; null when there is nothing. RGBA, row by row. */
export function inkBox(data: ArrayLike<number>, w: number, h: number, paper: readonly [number, number, number]): Box | null {
  let x0 = w, x1 = -1, y0 = h, y1 = -1;
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
    const k = (y * w + x) * 4;
    if (![0, 1, 2].some((c) => Math.abs((data[k + c] ?? 0) - (paper[c] ?? 0)) > 16)) continue;
    if (x < x0) x0 = x;
    if (x > x1) x1 = x;
    if (y < y0) y0 = y;
    y1 = y;
  }
  return x1 < 0 ? null : { x: x0 / w, y: y0 / h, w: (x1 - x0 + 1) / w, h: (y1 - y0 + 1) / h };
}
