// A sheet as pages of paper: how wide each column is, where its words break and which rows stand on which page. The breaks are worked
// out here and not left to the print engine, so the pages in the dialog are the pages that are printed. Black on white in every theme,
// so none of Mini's own tokens belong here. Pure: opening the print window is print.ts, and measuring words is handed in.
import type { Work } from "@mini/tables/file";
import type { OutSheet } from "./sheets";

export interface PaperHow { wide: boolean; size: "a4" | "letter"; /** All columns on one page, in smaller type where they need it. */ fit: boolean }
/** How wide some words are at `BASE` px, in px. */
export type Measure = (text: string, bold: boolean) => number;

const MM = 96 / 25.4;
/** The type at its usual size, and the smallest that can still be read. */
export const BASE = 12, SMALLEST = 7;
/** Around the words on paper. Print engines do not all follow `@page`, so part of it is on the page itself. */
const EDGE = 14, SHEET_EDGE = 8, SPARE = 8;
/** More pages than this nobody prints by mistake, and a window that holds them still answers. */
export const MOST_PAGES = 200;
const SIZES = { a4: [210, 297], letter: [215.9, 279.4] } as const;
/** The paper people use where they write like this. */
export const paperOf = (language: string): PaperHow["size"] => (/-(?:US|CA|MX|PH|CO|CL|VE|GT|CR|PA|DO|SV|HN|NI|PR)\b/i.test(language) || language === "en" ? "letter" : "a4");

export const paperSize = ({ wide, size }: Pick<PaperHow, "wide" | "size">): { w: number; h: number } => { const [a, b] = SIZES[size]; return wide ? { w: b * MM, h: a * MM } : { w: a * MM, h: b * MM }; };
const inside = (how: PaperHow): { w: number; h: number } => { const { w, h } = paperSize(how); return { w: Math.floor(w - 2 * EDGE * MM), h: Math.floor(h - (2 * EDGE + SPARE) * MM) }; };

const PAD_X = 6, PAD_Y = 3, TITLE = 30, SUB = 22, FOOT = 26, LEAST = 44, WIDEST = 260, SAMPLE = 400;
interface Page { from: number; to: number; /** Which set of columns, where not all fit side by side. */ set: number; first: boolean }
export interface Paper {
  readonly pages: readonly Page[];
  /** How many of the rows are on them. */
  readonly rows: number;
  /** Size of the type in px. */
  readonly type: number;
  /** Pages that stand side by side for the same rows. */
  readonly sets: number;
  /** Cells that hold more than a whole page and are cut there. */
  readonly cut: number;
  readonly size: { w: number; h: number };
  html(page: number): string;
}

const esc = (s: string): string => s.replace(/[&<>"]/g, (c) => `&#${c.charCodeAt(0)};`);

/** Words broken into lines no wider than `room`; a word that is wider by itself is broken where it has to be. */
export function broken(text: string, room: number, width: (s: string) => number): string[] {
  const out: string[] = [];
  for (const part of text.replace(/\t/g, " ").split(/\r\n?|\n/)) {
    if (width(part) <= room) { out.push(part); continue; }
    let line = "";
    for (const word of part.split(/(?<=[\s-])/)) {
      if (width((line + word).trimEnd()) <= room) { line += word; continue; }
      if (line.trim()) out.push(line.trimEnd());
      line = word;
      while (width(line.trimEnd()) > room) {
        const letters = [...line];
        let low = 1, high = letters.length;
        while (low < high) { const mid = (low + high + 1) >> 1; if (width(letters.slice(0, mid).join("")) <= room) low = mid; else high = mid - 1; }
        if (low >= letters.length) break;
        out.push(letters.slice(0, low).join(""));
        line = letters.slice(low).join("");
      }
    }
    out.push(line.trimEnd());
  }
  return out;
}

interface Plan { sets: number[][]; widths: number[]; type: number }
/** How wide the columns are at which size of type, and which stand side by side. */
export function columnsOn(s: OutSheet, room: number, fit: boolean, measure: Measure): Plan {
  const step = Math.max(1, Math.floor(s.rows / SAMPLE)), natural: number[] = [], least: number[] = [];
  for (let c = 0; c < s.columns.length; c++) {
    let most = Math.min(measure(s.columns[c].name, true), WIDEST * 0.6);
    const steady = s.columns[c].kind !== "text";
    for (let r = 0; r < s.rows; r += step) for (const part of s.text(r, c).split("\n")) most = Math.max(most, measure(part, !!s.strong?.(r)));
    if (s.strong && s.rows) most = Math.max(most, measure(s.text(s.rows - 1, c), true));
    const w = Math.min(most * 1.02 + 2 * PAD_X + 1, steady ? WIDEST * 0.8 : WIDEST);
    natural.push(Math.max(LEAST, w));
    // A figure broken over two lines is two figures; words may break.
    least.push(steady ? Math.max(LEAST, w) : Math.max(LEAST, Math.min(w, 84)));
  }
  const all = natural.map((_, c) => c), sum = (list: number[], of: number[]): number => of.reduce((n, c) => n + list[c], 0);
  /** Widths that fill `space`: what is free goes to all, what is missing is taken from the widest. */
  const spread = (of: number[], space: number): void => {
    let over = sum(natural, of) - space;
    if (over <= 0) { const more = Math.min(1.6, space / sum(natural, of)); for (const c of of) natural[c] *= more; return; }
    for (let turn = 0; turn < 40 && over > 0.5; turn++) { const free = of.filter((c) => natural[c] > least[c] + 0.5), slack = sum(natural, free) - sum(least, free); if (!free.length) break; const part = Math.min(1, over / slack); for (const c of free) natural[c] -= (natural[c] - least[c]) * part; over = sum(natural, of) - space; }
  };
  const need = sum(least, all), scale = fit ? Math.max(SMALLEST / BASE, Math.min(1, room / need)) : 1, space = room / scale;
  if (need <= space + 0.5) { spread(all, space); return { sets: [all], widths: natural.map((w) => w * scale), type: BASE * scale }; }
  // Side by side on more pages, each with the first column again, to know the row by.
  const sets: number[][] = [], lead = least[0] <= space * 0.4 ? 0 : -1;
  let now: number[] = [];
  for (const c of all) {
    if (now.length && sum(least, now) + least[c] > space) { sets.push(now); now = lead === 0 && c !== 0 ? [0] : []; }
    now.push(c);
  }
  if (now.length) sets.push(now);
  // One width for a column that comes on every page.
  for (const c of all) natural[c] = Math.min(least[c] * Math.min(1.6, space / Math.max(...sets.filter((x) => x.includes(c)).map((x) => sum(least, x)))), space);
  return { sets, widths: natural.map((w) => w * scale), type: BASE * scale };
}

/** `date` is what stands under the title. Long tables are gone through in short turns; `work` stops it when the dialog closes. */
export async function paperPages(s: OutSheet, how: PaperHow, words: { title: string; sub: string }, measure: Measure, work: Work): Promise<Paper> {
  const room = inside(how), { sets, widths, type } = columnsOn(s, room.w, how.fit, measure), scale = type / BASE, line = Math.ceil(type * 1.36), px = PAD_X * scale, py = Math.max(2, PAD_Y * scale);
  const known = new Map<string, number>(), width = (bold: boolean) => (t: string): number => { const k = (bold ? "b" : "n") + t; let w = known.get(k); if (w === undefined) { w = measure(t, bold) * scale; if (known.size > 40_000) known.clear(); known.set(k, w); } return w; };
  const thin = width(false), thick = width(true), linesOf = (r: number, c: number): string[] => broken(r < 0 ? s.columns[c].name : s.text(r, c), widths[c] - 2 * px - 0.5, r < 0 || s.strong?.(r) ? thick : thin);
  const titles = broken(words.title, room.w / 1.6, (t) => measure(t, true)).slice(0, 3), top = titles.length * TITLE + SUB;
  const headOf = sets.map((set) => Math.max(...set.map((c) => linesOf(-1, c).length)) * line + 2 * py + 2), least = Math.max(...headOf), most = Math.max(1, Math.floor((room.h - FOOT - top - least - 2 * py - 1) / line));
  let cut = 0;
  const highOf = (r: number): number => { let n = 1; for (let c = 0; c < widths.length; c++) { const k = linesOf(r, c).length; if (k > most) cut++; n = Math.max(n, Math.min(most, k)); } return n * line + 2 * py + 1; };
  // Rows break at the same place in every set, so that the pages can be laid side by side.
  const runs: [number, number][] = [];
  let from = 0, free = room.h - FOOT - top - least, r = 0;
  for (; r < s.rows; r++) {
    if ((r & 63) === 63 && work.due()) await work.rest(r / s.rows);
    const high = highOf(r);
    if (high > free && r > from) { runs.push([from, r]); if ((runs.length + 1) * sets.length > MOST_PAGES) { from = -1; break; } from = r; free = room.h - FOOT - least; }
    free -= high;
  }
  if (from >= 0) runs.push([from, s.rows]);
  const pages = runs.flatMap(([a, b], i) => sets.map((_, set): Page => ({ from: a, to: b, set, first: i === 0 && set === 0 })));
  const align = (c: number): string => (s.columns[c].kind === "number" ? ' class="n"' : ""), put = (list: string[]): string => (list.length > most ? [...list.slice(0, most - 1), `${list[most - 1]} …`] : list).map(esc).join("<br>");
  return {
    pages, rows: from < 0 ? runs[runs.length - 1][1] : s.rows, type, sets: sets.length, cut, size: paperSize(how),
    html(i) {
      const p = pages[i], set = sets[p.set], total = set.reduce((n, c) => n + widths[c], 0), head = p.first ? `<h1>${titles.map(esc).join("<br>")}</h1><p class="sub">${esc(words.sub)}</p>` : p.from === 0 ? `<div style="height:${top}px"></div>` : "";
      const rows: string[] = [];
      for (let row = p.from; row < p.to; row++) { let high = 1; for (let c = 0; c < widths.length; c++) high = Math.max(high, Math.min(most, linesOf(row, c).length)); rows.push(`<tr${s.strong?.(row) ? ' class="b"' : ""} style="height:${high * line + 2 * py + 1}px">${set.map((c) => `<td${align(c)}>${put(linesOf(row, c))}</td>`).join("")}</tr>`); }
      return `<section style="width:${room.w}px;height:${room.h}px;font-size:${type.toFixed(2)}px;line-height:${line}px;--x:${px.toFixed(2)}px;--y:${py.toFixed(2)}px">${head}<table style="width:${total.toFixed(1)}px"><colgroup>${set.map((c) => `<col style="width:${widths[c].toFixed(2)}px">`).join("")}</colgroup><thead><tr style="height:${least}px">${set.map((c) => `<th scope="col"${align(c)}>${linesOf(-1, c).map(esc).join("<br>")}</th>`).join("")}</tr></thead><tbody>${rows.join("")}</tbody></table><footer><span class="t">${esc(words.title)}</span><span>Page ${i + 1} of ${pages.length}</span></footer></section>`;
    },
  };
}

export const FONT = '-apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, "Helvetica Neue", Arial, sans-serif';
/** The pages themselves, on the screen and on paper. */
export const PAPER_CSS = [
  `section{position:relative;box-sizing:border-box;margin:0 auto;overflow:hidden;color:#16181d;background:#fff;font-family:${FONT};font-variant-numeric:tabular-nums;font-kerning:none;letter-spacing:0;text-align:left}`, // style-ok: ink on paper
  "h1{margin:0;font-size:19.2px;line-height:30px;font-weight:700;white-space:pre}.sub{margin:0;height:22px;font-size:11px;line-height:16px;color:#5b616e}", // style-ok: ink on paper
  "table{border-collapse:separate;border-spacing:0;table-layout:fixed}th,td{box-sizing:border-box;padding:var(--y) var(--x);border:0 solid #dcdfe5;border-bottom-width:1px;font-weight:400;text-align:left;vertical-align:top;white-space:pre;overflow:hidden}", // style-ok: ink on paper
  "th{border-bottom:2px solid #6b7280;background:#f1f3f6;font-weight:700;vertical-align:bottom;-webkit-print-color-adjust:exact;print-color-adjust:exact}.n{text-align:right}.b>td{font-weight:700}", // style-ok: ink on paper
  "footer{position:absolute;inset:auto 0 0;display:flex;justify-content:space-between;gap:24px;font-size:10px;line-height:14px;color:#5b616e}footer>.t{overflow:hidden;text-overflow:ellipsis;white-space:nowrap}footer>span:last-child{flex:none}", // style-ok: ink on paper
].join("");
/** Around them in the app's own frame, while it prints. */
export const pageCss = (how: PaperHow): string => [
  "@media screen{.tables-print{display:none}}",
  `@page{size:${how.size === "a4" ? "A4" : "letter"} ${how.wide ? "landscape" : "portrait"};margin:${SHEET_EDGE}mm}`,
  "@media print{html,body{background:#fff!important;color:#111!important;color-scheme:light!important;display:block!important;position:static!important;width:auto!important;height:auto!important;min-height:0!important;margin:0!important;padding:0!important;overflow:visible!important}", // style-ok: ink on paper
  "body>:not(.tables-print){display:none!important}}",
].join("");
export const PRINT_CSS = `section{margin-top:${EDGE - SHEET_EDGE}mm}section+section{break-before:page;page-break-before:always}`;
/** On the screen the whole sheet of paper is shown, with its edges. */
export const EDGE_PX = EDGE * MM;
