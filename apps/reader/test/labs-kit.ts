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
