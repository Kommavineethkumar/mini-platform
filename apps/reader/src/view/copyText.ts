// Copying from a page gives paragraphs. A PDF's text is set line by line, so a plain copy pastes with a break at the end of
// every line and words cut in half by hyphens. The reading model (src/reading/model.ts) already knows which lines belong
// together, so the selected lines are found in it, on letters and figures alone, and its words are copied instead: lines
// joined, hyphens closed, lists, code and tables kept as they are. A line the model does not hold (a running head, a page
// number) is copied as it stands, so nothing selected is ever dropped. Pure: copySelection.ts reads the page.
import { squash, type Squashed } from "../labs/passage";
import { spansText, type Block } from "../reading/model";

/** A line as it is drawn on the page: all of its words, the part of them that is selected, and where it stands. */
export interface DrawnLine { full: string; picked: string; box?: Box }
interface Box { left: number; right: number; top: number; bottom: number }
export interface DrawnPage { lines: DrawnLine[]; blocks: readonly Block[] }

const PARA = "\n\n";
const plain = (s: string): string => s.replace(/\s+/g, " ").trim();
/** A block's words to copy; a table's cells with tabs, so it pastes into a sheet as cells. */
const blockText = (b: Block): string => (b.type === "table" ? b.rows.map((r) => r.map((c) => plain(spansText(c.spans))).join("\t")).join("\n") : b.text);

const RTL = /[\u0590-\u08ff\ufb1d-\ufdff\ufe70-\ufefc]/;

/**
 * Did `a` end before it had to? The next line's first word would still have fitted, so the break was meant: an address, a
 * verse, the last line of a paragraph. The room is measured to the edge its own block's lines reach, else the one that lines
 * starting at the same place on the page do, or to the next column.
 */
export function endsShort(a: DrawnLine, next: DrawnLine, page: readonly DrawnLine[]): boolean {
  const box = a.box, after = next.box;
  if (!box || !after || !next.full.trim() || RTL.test(a.full)) return false;
  const h = box.bottom - box.top;
  if (!(h > 0)) return false;
  const sameStart = (l: DrawnLine | undefined): l is DrawnLine & { box: Box } => !!l?.box && Math.abs(l.box.left - box.left) <= 2.5 * h;
  const block = [box.right];
  for (const step of [-1, 1]) {
    let last = box;
    for (let i = page.indexOf(a) + step, l = page[i]; sameStart(l) && Math.abs(l.box.top - last.top) < 2 * h; i += step, l = page[i]) { block.push(l.box.right); last = l.box; }
  }
  const all = page.flatMap((l) => (sameStart(l) ? [l.box.right] : []));
  // An edge three lines reach is the block's or the column's; one long line of its own is not. With no such edge: the longest.
  let edge = reached(block, h) ?? reached(all, h) ?? Math.max(...all);
  for (const l of page) if (l.box && l.box.left > box.right && Math.min(l.box.bottom, box.bottom) - Math.max(l.box.top, box.top) > h / 2) edge = Math.min(edge, l.box.left - h);
  const words = next.full.trim();
  const word = (words.split(/\s/, 1)[0] ?? "").length * ((after.right - after.left) / words.length);
  return box.right + word * 1.15 + 1.5 * h < edge;
}

/**
 * Does the paragraph go on from `a` to the next line, though the model starts a new one there? It does so when lines stand far
 * apart, so in a double-spaced document every line would be a paragraph of its own. Here a line that fills its measure, with
 * the next one as far below it as lines on this page are, no further in and no larger, is the same paragraph.
 */
export function runsOn(a: DrawnLine, next: DrawnLine, page: readonly DrawnLine[]): boolean {
  const from = a.box, to = next.box;
  if (!from || !to || RTL.test(a.full)) return false;
  const h = from.bottom - from.top, step = to.top - from.top;
  if (!(h > 0) || step <= 0 || Math.abs(to.left - from.left) > h / 2 || Math.abs(to.bottom - to.top - h) > h * 0.15) return false;
  const steps = page.flatMap((l, i) => {
    const down = l.box && page[i + 1]?.box ? (page[i + 1]?.box?.top ?? 0) - l.box.top : 0;
    return l.box && down > 0 && Math.abs((page[i + 1]?.box?.left ?? 0) - l.box.left) <= h / 2 ? [down] : [];
  }).sort((x, y) => x - y);
  return step <= (steps[Math.floor(steps.length / 2)] ?? 0) * 1.15 && !endsShort(a, next, page);
}

/** The furthest right that three of the lines come within a word's end of, if any. */
function reached(rights: number[], h: number): number | undefined {
  const far = rights.sort((x, y) => y - x);
  return far.find((r, i) => (far[i + 2] ?? -Infinity) >= r - 1.5 * h);
}

/** Where `letters` stand in `s`, the nearest to `near` when they are there more than once; -1 when they are not. */
function nearest(s: string, letters: string, near: number): number {
  let best = -1;
  for (let k = s.indexOf(letters); k >= 0; k = s.indexOf(letters, k + 1)) {
    if (best >= 0 && Math.abs(k - near) >= Math.abs(best - near)) break;
    best = k;
  }
  return best;
}

/** Lines `from` to `to` as the model has them, `at` being where their letters start in it. */
function inModel(lines: readonly DrawnLine[], sizes: readonly number[], text: string, model: Squashed, at: number, page: readonly DrawnLine[], prose: (at: number) => boolean): string {
  let out = "", k = at;
  lines.forEach((l, i) => {
    const n = sizes[i] ?? 0;
    const start = model.start[k] ?? 0, end = model.end[k + n - 1] ?? start;
    out += text.slice(start, end);
    k += n;
    const next = lines[i + 1];
    if (!next) return;
    const from = model.start[k] ?? end, between = text.slice(end, from);
    if (between.includes(PARA) && prose(end - 1) && prose(from) && runsOn(l, next, page)) {
      // The model did not join these two, so a word cut between them is closed here.
      const cut = /^-\s+$/.test(between) && /\p{Ll}/u.test(text[end - 1] ?? "") && /\p{Ll}/u.test(text[from] ?? "");
      out += cut ? "" : between.replace(PARA, " ");
    } else out += !between.includes("\n") && /\s/.test(between) && endsShort(l, next, page) ? between.replace(/\s+(?=\S*$)/, "\n") : between;
  });
  // The signs round the first and last letter are not letters: they come from the selection itself.
  const first = plain(lines[0]?.picked ?? ""), last = plain(lines[lines.length - 1]?.picked ?? "");
  return (/^[^\p{L}\p{N}]*/u.exec(first)?.[0] ?? "") + out + (/[^\p{L}\p{N}]*$/u.exec(last)?.[0] ?? "");
}

function pageText({ lines, blocks }: DrawnPage): string {
  const words = blocks.map(blockText), text = words.join(PARA), model = squash(text);
  // Which parts of the text are running prose, where a paragraph may go on.
  const parts: { end: number; prose: boolean }[] = [];
  blocks.forEach((b, i) => { parts.push({ end: (parts[i - 1]?.end ?? 0) + (words[i]?.length ?? 0) + PARA.length, prose: b.type === "paragraph" || b.type === "small" }); });
  const prose = (at: number) => parts.find((p) => at < p.end)?.prose === true;
  const picked = lines.filter((l) => l.picked.trim()), letters = picked.map((l) => squash(l.picked).s);
  let near = 0;
  for (const l of lines) { if (l.picked.trim()) break; near += squash(l.full).s.length; }
  const out: string[] = [];
  for (let i = 0; i < picked.length;) {
    let run = "", at = -1, j = i;
    while (j < picked.length) {
      const longer = run + (letters[j] ?? ""), k = letters[j] ? nearest(model.s, longer, near) : -1;
      if (k < 0) break;
      run = longer; at = k; j++;
    }
    // One line alone has no break to mend, and its words may stand elsewhere in the model by chance.
    if (j - i < 2) { out.push(plain(picked[i]?.picked ?? "")); near += letters[i]?.length ?? 0; i++; continue; }
    out.push(inModel(picked.slice(i, j), letters.slice(i, j).map((s) => s.length), text, model, at, lines, prose));
    near = at + run.length;
    i = j;
  }
  return out.join("\n");
}

/** The selection over one or more pages, or null when it has no line break to mend: then the plain copy is right already. */
export function copyText(pages: readonly DrawnPage[]): string | null {
  const count = pages.reduce((n, p) => n + p.lines.filter((l) => l.picked.trim()).length, 0);
  if (count < 2) return null;
  return pages.map(pageText).filter(Boolean).reduce((all, next) => {
    // A sentence that runs on over the page.
    if (/[\p{L}\p{N},;]$/u.test(all) && /^\p{Ll}/u.test(next)) return `${all} ${next}`;
    if (/\p{Ll}-$/u.test(all) && /^\p{Ll}/u.test(next)) return all.slice(0, -1) + next;
    return all + PARA + next;
  });
}

/** The same words for an app that takes formatted text: a paragraph each, line breaks kept inside. */
export function copyHtml(text: string): string {
  const safe = text.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
  return safe.split(PARA).map((p) => `<p>${p.replace(/\n/g, "<br>")}</p>`).join("");
}
