// Test helper for the reference list: pages with words at places, as pdf.js gives them, and the whole reading of them.
import { buildModel, type PageInput } from "../src/reading/model";
import { extractPage } from "../src/reading/extract";
import { pageItemsOf, type PageItems, type PdfDocument } from "../src/pdf";
import { readRefs } from "../src/refs/read";

export interface Word { x: number; y: number; text: string; h?: number; font?: string }
export interface Sheet { words: Word[]; links?: { rect: [number, number, number, number]; url: string }[] }
export const W = 600, H = 800, LETTER = 4.5;

/** Lines set under one another from (x, y), each `step` below the last; `>` hangs a line in by `inset`, an empty one leaves a gap. */
export function column(lines: string[], x: number, y: number, { step = 12, inset = 14, h = 10 } = {}): Word[] {
  let at = y;
  return lines.flatMap((l) => {
    const here = at;
    at -= l ? step : step * 0.7;
    if (!l) return [];
    const heading = l.startsWith("# ");
    return [{ x: l.startsWith(">") ? x + inset : x, y: here, text: heading ? l.slice(2) : l.replace(/^>/, ""), h: heading ? h * 1.4 : h, font: heading ? "Times-Bold" : "Times-Roman" }];
  });
}

export function docOf(sheets: Sheet[]): PdfDocument {
  const getPage = async (n: number) => ({
    pageNumber: n, rotate: 0, getViewport: () => ({ width: W, height: H }),
    getTextContent: async () => ({ items: (sheets[n - 1]?.words ?? []).map((w) => ({ str: w.text, transform: [w.h ?? 10, 0, 0, w.h ?? 10, w.x, w.y], width: w.text.length * LETTER * ((w.h ?? 10) / 10), dir: "ltr", fontName: w.font ?? "Times-Roman", hasEOL: true })), styles: {} }),
    getAnnotations: async () => (sheets[n - 1]?.links ?? []).map((l) => ({ subtype: "Link", rect: l.rect, url: l.url })),
    getOperatorList: async () => ({}), commonObjs: { has: () => true, get: (id: string) => ({ name: id }) }, cleanup() {},
  });
  return { numPages: sheets.length, getPage } as unknown as PdfDocument;
}
export async function opened(sheets: Sheet[]) {
  const doc = docOf(sheets), inputs: PageInput[] = [], items = new Map<number, PageItems>();
  for (let n = 1; n <= sheets.length; n++) { inputs.push(await extractPage(doc, n, null)); items.set(n, pageItemsOf(await (await doc.getPage(n)).getTextContent())); }
  return { doc, model: buildModel(inputs), items: (n: number) => items.get(n) };
}
export async function listOf(sheets: Sheet[]) {
  const o = await opened(sheets);
  return readRefs(o.doc, o.model, o.items, { thisYear: 2026 });
}
