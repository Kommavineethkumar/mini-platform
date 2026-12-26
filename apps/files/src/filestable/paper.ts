// Make a table from these files (Labs): a file's words with where they stand, the same for a PDF and for plain text, so one set of rules
// reads both. Words that stand close together are one cell; a wide gap, a tab or a bar starts another. Pure.

/** A piece of text on a page as it is drawn, in the page's own units, from the top left. `base` is the line it stands on. */
export interface Run { text: string; x: number; base: number; w: number; h: number }
export interface Cell { text: string; x: number; end: number; h: number; runs: { at: number; n: number; x: number; w: number }[] }
export interface Line { page: number; /** The line in the file, from 0, for text. */ n: number; base: number; h: number; cells: Cell[]; text: string }
export interface Paper { flat: boolean; pages: { w: number; h: number }[]; lines: Line[] }

/** Where a value stands. In a PDF: its page from 0, and a box in shares of that page. In text: its line from 0, and the letters. */
export type Place = { page: number; box: [x: number, y: number, w: number, h: number] } | { line: number; from: number; to: number };

const round = (n: number) => Math.round(n * 1e4) / 1e4;
const joined = (cells: readonly Cell[]) => cells.map((c) => c.text).join("  ");

/** Marks nobody sees, and direction marks, are taken out; every kind of space is one. Same length as far as the rules care. */
// biome-ignore lint/suspicious/noControlCharactersInRegex: these are the marks themselves
const HIDDEN = /[\u0000-\u0008\u000b-\u001f\u007f-\u009f\u00ad\u200b-\u200f\u202a-\u202e\u2060-\u206f\ufeff\u{e0000}-\u{e007f}]/gu;
export const seen = (text: string): string => text.replace(HIDDEN, "");

/** The runs of one page as lines, from top to bottom, each cut into cells. */
export function linesOf(runs: readonly Run[], page: number): Line[] {
  const all = runs.map((r) => ({ ...r, text: seen(r.text) })).filter((r) => r.text.trim() && r.h > 0 && Number.isFinite(r.x + r.base + r.w)).sort((a, b) => a.base - b.base || a.x - b.x);
  const rows: (typeof all)[] = [];
  for (const run of all) {
    // The last few rows: a small word may stand a hair above a large one.
    const row = rows.slice(-3).reverse().find((r) => Math.abs((r[0]?.base ?? 0) - run.base) < 0.35 * Math.min(run.h, r[0]?.h ?? run.h));
    if (row) row.push(run); else rows.push([run]);
  }
  return rows.map((row) => {
    row.sort((a, b) => a.x - b.x);
    const cells: Cell[] = [];
    for (const r of row) {
      const last = cells.at(-1), gap = last ? r.x - last.end : 0, size = last ? Math.min(last.h, r.h) : r.h, text = r.text.replace(/\s/g, " ");
      if (!last || gap > size * 0.95) { const lead = text.length - text.trimStart().length; cells.push({ text: text.trim(), x: r.x, end: r.x + r.w, h: r.h, runs: [{ at: -lead, n: text.length, x: r.x, w: r.w }] }); continue; }
      // The same word drawn twice, a hair apart, to look bold.
      if (gap < -0.5 * r.w && last.text.endsWith(text.trim())) continue;
      if (gap > size * 0.12 && !last.text.endsWith(" ") && !text.startsWith(" ")) last.text += " ";
      last.runs.push({ at: last.text.length, n: text.length, x: r.x, w: r.w });
      last.text += text; last.end = Math.max(last.end, r.x + r.w); last.h = Math.max(last.h, r.h);
    }
    for (const c of cells) c.text = c.text.trimEnd();
    const first = row[0];
    return { page, n: 0, base: first?.base ?? 0, h: Math.max(...row.map((r) => r.h)), cells, text: joined(cells) };
  }).sort((a, b) => a.base - b.base);
}
export const paperOf = (pages: readonly { w: number; h: number; runs: readonly Run[] }[]): Paper =>
  ({ flat: false, pages: pages.map(({ w, h }) => ({ w, h })), lines: pages.flatMap((p, i) => linesOf(p.runs, i)) });

/** Most letters and lines of a text that are looked at: about forty pages. */
export const MOST_TEXT = 200_000, MOST_LINES = 4000;
/** How far apart the columns of a table with tabs are set: they line up by their number, not by their letters. */
const TAB = 60;
export function paperOfText(text: string): Paper {
  const lines: Line[] = [];
  for (const [n, raw] of text.slice(0, MOST_TEXT).split(/\r\n|\r|\n/, MOST_LINES).entries()) {
    const line = raw.slice(0, 2000), tabbed = line.trim().includes("\t"), cells: Cell[] = [];
    let col = 0;
    for (const part of line.matchAll(tabbed ? /[^\t]+|\t/g : /(?:(?! {2,}| *\|)[^|])+/g)) {
      if (part[0] === "\t") { col++; continue; }
      const bare = part[0].trim();
      if (!bare || /^[\s:|_=*~#.-]+$/.test(bare)) continue;
      const at = part.index + part[0].indexOf(bare), x = tabbed ? col * TAB : at, shown = seen(bare).replace(/\s/g, " ");
      cells.push({ text: shown, x, end: x + Math.min(shown.length, tabbed ? TAB - 1 : 2000), h: 1, runs: [{ at: 0, n: bare.length, x: at, w: bare.length }] });
    }
    if (cells.length) lines.push({ page: 0, n, base: n, h: 1, cells, text: joined(cells) });
  }
  return { flat: true, pages: [{ w: 80, h: Math.max(1, lines.length) }], lines };
}

/** The place of the letters `from` to `to` of a cell. */
export function placeOf(paper: Paper, line: Line, cell: Cell, from: number, to: number): Place {
  const x = (at: number, end: boolean) => {
    const run = [...cell.runs].reverse().find((r) => (end ? r.at < at : r.at <= at)) ?? cell.runs[0];
    return run ? run.x + run.w * Math.max(0, Math.min(1, (at - run.at) / Math.max(1, run.n))) : cell.x;
  };
  if (paper.flat) { const a = cell.runs[0]?.x ?? 0; return { line: line.n, from: a + from, to: a + to }; }
  const size = paper.pages[line.page] ?? { w: 1, h: 1 }, left = x(from, false), right = Math.max(left + 1, x(to, true));
  return { page: line.page, box: [round(left / size.w), round((line.base - cell.h * 0.86) / size.h), round((right - left) / size.w), round((cell.h * 1.12) / size.h)] };
}

/** Most words of a line taken together when typed words are looked for ("14 March 2026"). */
const TOGETHER = 4;
/** Where typed words stand: the one spot whose words come to the same. Nothing when there is none, or more than one. */
export function standsAt(paper: Paper, words: number, same: (text: string) => boolean): { text: string; at: Place; line: string } | undefined {
  for (let size = 1; size <= Math.max(TOGETHER, words); size++) {
    const hits = paper.lines.flatMap((line) => line.cells.flatMap((cell) => {
      const all = [...cell.text.matchAll(/\S+/g)];
      return all.slice(0, Math.max(0, all.length - size + 1)).flatMap((first, i) => {
        const last = all[i + size - 1] ?? first, to = last.index + last[0].length, text = cell.text.slice(first.index, to);
        return same(text) ? [{ line, cell, from: first.index, to, text }] : [];
      });
    }));
    const [hit] = hits;
    if (hit) return hits.length === 1 ? { text: hit.text, at: placeOf(paper, hit.line, hit.cell, hit.from, hit.to), line: hit.line.text } : undefined;
  }
  return undefined;
}

const FOLDS: Record<string, string> = { "º": "o", "°": "o", "ª": "a", "№": "n", "ß": "s", "ø": "o", "æ": "a", "œ": "o", "ł": "l", "’": "'", "´": "'" };
const folded = new Map<string, string>();
/** Small letters without their marks, one for one, so a place found in it is the same place in the text. */
export function fold(text: string): string {
  let out = "";
  for (let i = 0; i < text.length; i++) {
    const c = text[i] ?? "", code = text.charCodeAt(i);
    if (code < 128) { out += code >= 65 && code <= 90 ? c.toLowerCase() : c; continue; }
    let f = folded.get(c);
    if (f === undefined) { f = FOLDS[c] ?? FOLDS[c.toLowerCase()] ?? (/\s/.test(c) ? " " : c.normalize("NFD").charAt(0).toLowerCase()); if (f.length !== 1) f = c; folded.set(c, f); }
    out += f;
  }
  return out;
}
