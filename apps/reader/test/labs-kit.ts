// Test helper for the Reader's Labs tools: a reading model from plain lines, through the real model builder.
import { buildModel, type PageInput, type ReadingModel } from "../src/reading/model";

/** One page: each string is a paragraph (a gap before it); a string with `\n` breaks the paragraph into lines there. */
export function pageOf(paragraphs: string[], pageNumber: number, extra: PageInput["items"] = []): PageInput {
  const items: PageInput["items"] = [];
  let y = 720;
  for (const p of paragraphs) {
    for (const line of p.split("\n")) {
      const heading = line.startsWith("# ");
      const str = heading ? line.slice(2) : line, h = heading ? 24 : 12;
      items.push({ str, transform: [h, 0, 0, h, 72, y], width: str.length * h * 0.45, fontName: heading ? "Helvetica-Bold" : "Times-Roman" });
      y -= 14;
    }
    y -= 14;
  }
  return { pageNumber, width: 612, height: 1100, items: items.map((i) => ({ ...i, transform: [...i.transform.slice(0, 5), (i.transform[5] ?? 0) + 200] })).concat(extra) };
}
export const modelOf = (...pages: string[][]): ReadingModel => buildModel(pages.map((p, i) => pageOf(p, i + 1)));
export const must = <T>(v: T | null | undefined): T => { if (v === null || v === undefined) throw new Error("expected a value"); return v; };

/** A table's words as they stand on a page: `rows` of cells at `xs`, a line every `step`, each 10 high and 5 a letter. */
export interface Laid { rows: readonly (readonly string[])[]; xs: readonly number[]; top?: number; step?: number; right?: readonly number[]; bold?: boolean }
export const laid = ({ rows, xs, top = 100, step = 16, right = [], bold = false }: Laid) => rows.flatMap((r, i) => r.flatMap((text, k) => {
  if (!text) return [];
  const w = text.length * 5, at = xs[k] ?? 0, x0 = right.includes(k) ? at - w : at;
  return [{ x0, x1: x0 + w, y: top + i * step, h: 10, text, ...(bold && i === 0 ? { bold } : {}) }];
}));
/** A PDF whose pages hold these words, as pdf.js gives them. */
export function docOf(...pages: ReturnType<typeof laid>[]) {
  const reads: number[] = [];
  const getPage = async (n: number) => ({
    pageNumber: n, rotate: 0,
    getViewport: () => ({ width: 600, height: 800, scale: 1, rotation: 0, convertToViewportRectangle: ([a, b, c, d]: number[]) => [a, 800 - (b ?? 0), c, 800 - (d ?? 0)] }),
    getTextContent: async () => { reads.push(n); return { items: (pages[n - 1] ?? []).map((p) => ({ str: p.text, transform: [p.h, 0, 0, p.h, p.x0, 800 - p.y], width: p.x1 - p.x0, dir: "ltr" })), styles: {} }; },
    cleanup() {},
  });
  return { doc: { numPages: pages.length, getPage } as never, reads };
}
