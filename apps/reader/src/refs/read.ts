// The reference list of the open PDF, read once its text is in: the pages that say "References" on a line of their own are laid out
// again as lines (reading/model.ts does the same for the reading view, which keeps no places), cut into entries (entries.ts), each
// read for what it says (parse.ts) and looked for in the text (cited.ts). The web addresses the PDF put on its own entries come
// along, since a line break cannot cut those. Everything is on this device: nothing is asked of the web.
import type { PageItems, PdfDocument } from "../pdf";
import { extractPage } from "../reading/extract";
import { pageLines, runningSetOf, type PageInput, type ReadingModel } from "../reading/model";
import { breather, isPageNumber, type WorkOptions } from "../labs/units";
import { linksOf } from "../view/links";
import { firstCited, type CitedAt } from "./cited";
import { sectionsOf, type RefEntry, type RefLine, type RefSection } from "./entries";
import { pagesWithHeading } from "./heading";
import { parseEntry, type RefParts } from "./parse";

/** One entry as the list shows it. */
export interface Ref {
  id: string;
  /** "12", "Vas17", or absent. */
  label?: string;
  /** As it is printed, without its number. */
  text: string;
  parts: RefParts;
  /** Where it stands in the list, and where the PDF cites it first. */
  page: number; on: string;
  cited?: CitedAt;
}
export interface RefList { refs: Ref[]; /** The page the list starts on. */ page: number; /** Which list of the PDF each number is in, when there are several: a number may be in two. */ lists: number }

/** Pages laid out again at most, and in one go. */
const MOST_PAGES = 160, BATCH = 6;
/** Entries kept at most: no list is this long, and the panel draws them all. */
export const MOST_REFS = 1500;

/** The lines of a page in reading order, a number set apart from its entry put back before it. */
export function linesOf(page: PageInput, running: Set<string>, gutter: number | null): { lines: RefLine[]; gutter: number | null } {
  const { lines } = pageLines(page, running);
  const cols = lines.filter((l) => /-(?:left|right)$/.test(l.flowGroup));
  const right = cols.filter((l) => l.flowGroup.endsWith("-right")).map((l) => l.x0);
  const split = right.length ? Math.min(...right) - 6 : null;
  // A last page with a few lines in each column says too little to show its columns: they are where the page before had them.
  const by = split === null && gutter !== null && lines.some((l) => Math.abs(l.x0 - gutter - 6) < 6) ? gutter : null;
  const over = (l: (typeof lines)[number]) => by !== null && l.x0 < by && l.x1 > by + 12;
  const sideOf = (l: (typeof lines)[number]): RefLine["side"] => (l.flowGroup.endsWith("-left") ? "left" : l.flowGroup.endsWith("-right") ? "right" : by === null || over(l) ? "one" : l.x0 >= by ? "right" : "left");
  let all = lines.map((l): RefLine => ({ page: page.pageNumber, x0: l.x0, x1: l.x1, y: l.y, h: l.h, text: l.text, side: sideOf(l), ...(l.bold ? { bold: true } : {}) }));
  if (by !== null) {
    // Down the left column and then the right one, between the lines that stand across both.
    const sorted: RefLine[] = [], band: RefLine[] = [];
    const flush = () => { sorted.push(...band.filter((l) => l.side === "left"), ...band.filter((l) => l.side === "right")); band.length = 0; };
    for (const l of all) if (l.side === "one") { flush(); sorted.push(l); } else band.push(l);
    flush();
    all = sorted;
  }
  const out: RefLine[] = [];
  for (const [i, l] of all.entries()) {
    if ((i === 0 || i === all.length - 1) && isPageNumber(l.text) && !/^\[/.test(l.text)) continue;
    const last = out[out.length - 1];
    if (last && last.side === l.side && Math.abs(last.y - l.y) <= Math.max(2, l.h * 0.35) && l.x0 >= last.x1 - 1) { last.text = `${last.text} ${l.text}`; last.x1 = l.x1; } else out.push({ ...l });
  }
  return { lines: out, gutter: split ?? gutter };
}

/** The addresses the PDF links from an entry. */
function linksOn(e: RefEntry, links: ReadonlyMap<number, { rect: number[]; url: string }[]>): string[] {
  const out = new Set<string>();
  for (const l of e.lines) for (const { rect: [x1, y1, x2, y2], url } of links.get(l.page) ?? []) {
    const x = (x1 + x2) / 2, y = (y1 + y2) / 2;
    if (x > l.x0 - 2 && x < l.x1 + 2 && y > l.y - l.h * 0.5 && y < l.y + l.h * 1.2) out.add(url);
  }
  return [...out];
}

export async function readRefs(doc: PdfDocument, model: ReadingModel, items: (page: number) => PageItems | undefined, opts: WorkOptions & { thisYear?: number } = {}): Promise<RefList | null> {
  const starts = pagesWithHeading(doc.numPages, items), breathe = breather(opts), sections: RefSection[] = [], cache = new Map<number, PageInput>();
  let done = 0;
  for (const start of starts) {
    if (start <= done) continue;
    const words = model.pages.slice(0, start - 1).map((p) => p.text).join("\n");
    for (let end = Math.min(doc.numPages, start + BATCH - 1); ; end = Math.min(doc.numPages, end + BATCH * 2)) {
      // The page before tells a running head from the text.
      for (let n = Math.max(1, start - 1); n <= end; n++) if (!cache.has(n)) { if (cache.size >= MOST_PAGES) break; cache.set(n, await extractPage(doc, n, null)); const wait = breathe(); if (wait) await wait; }
      const pages = [...cache.values()].filter((p) => p.pageNumber >= start - 1 && p.pageNumber <= end), running = runningSetOf(pages);
      let gutter: number | null = null;
      const lines = pages.filter((p) => p.pageNumber >= start).flatMap((p) => { const got = linesOf(p, running, gutter); gutter = got.gutter; return got.lines; });
      const got = sectionsOf(lines, words), last = got[got.length - 1];
      // It may run on over the pages not looked at yet.
      if (last && !last.ended && last.last >= end && end < doc.numPages && cache.size < MOST_PAGES) continue;
      sections.push(...got);
      done = Math.max(done, last?.last ?? 0);
      break;
    }
  }
  if (!sections.length) return null;
  const links = new Map<number, { rect: number[]; url: string }[]>();
  for (const n of new Set(sections.flatMap((s) => s.entries.flatMap((e) => e.lines.map((l) => l.page))))) {
    const wait = breathe(); if (wait) await wait;
    const here = await doc.getPage(n).then((p) => p.getAnnotations()).then(linksOf).catch(() => []);
    links.set(n, here.flatMap((l) => (l.target.kind === "url" ? [{ rect: l.rect, url: l.target.url }] : [])));
  }
  const parts: RefParts[][] = [];
  for (const s of sections) {
    const list: RefParts[] = [];
    for (const e of s.entries) {
      const wait = breathe(); if (wait) await wait;
      const p = parseEntry(/^[—–-]{2,}/.test(e.text) ? e.text.replace(/^[—–-]{2,}\s*[.,]?\s*/, "") : e.text, linksOn(e, links), opts.thisYear), above = list[list.length - 1];
      // A dash stands for the names of the entry above.
      list.push(/^[—–-]{2,}/.test(e.text) && above ? { ...dashed(e.text, opts.thisYear), ...pick(above) } : p);
    }
    parts.push(list);
  }
  const cited = await firstCited(model, sections, parts, opts);
  const refs = sections.flatMap((s, k) => s.entries.map((e, i): Ref => ({ id: `${k}:${i}`, ...(e.label ? { label: e.label } : {}), text: e.text, parts: parts[k][i], page: e.page, on: e.on, ...(cited[k][i] ? { cited: cited[k][i] } : {}) })));
  return { refs: refs.slice(0, MOST_REFS), page: sections[0].page, lists: sections.length };
}
const pick = (p: RefParts): RefParts => ({ ...(p.authors ? { authors: p.authors } : {}), ...(p.by ? { by: p.by } : {}) });
/** "———. 2015. Title." read with a name in the place of the dash. */
function dashed(text: string, now?: number): RefParts {
  const { authors: _a, by: _b, ...rest } = parseEntry(text.replace(/^[—–-]{2,}/, "Name, A"), [], now);
  return rest;
}
