// Draw on the pages: the saved copy. The marks become part of the pages: ink and shapes as lines, a note as real words on its paper.
// Everything is written after the end of the file as it was (fill/pdf), and the copy is read back before anyone gets it.
import type { PageRead } from "../fill/read";
import { PdfFile, PdfProblem } from "../fill/pdf/file";
import { dict, name, num, type Ref } from "../fill/pdf/objects";
import { fontsFor, pageDrawer, pathOps, textOps, type Drawing } from "../fill/pdf/write";
import { COLOURS, boundsOf, card, pathOf, wordsOf, type Mark, type Marks, type NoteMark } from "./marks";

/** "0.84 0.19 0.23" for "#d6303a". */
export const tone = (hex: string): string => [1, 3, 5].map((i) => num(Math.round((Number.parseInt(hex.slice(i, i + 2), 16) / 255) * 1000) / 1000)).join(" ");
const mix = (hex: string, part: number): string => `#${[1, 3, 5].map((i) => Math.round(Number.parseInt(hex.slice(i, i + 2), 16) * part + 255 * (1 - part)).toString(16).padStart(2, "0")).join("")}`;
/** A note's paper and its edge, as on a light page on screen (draw.css). */
export const paperOf = (m: NoteMark): { fill: string; edge: string } => ({ fill: mix(COLOURS[m.colour].wash, 0.38), edge: COLOURS[m.colour].wash });
const WORDS = "0.1 0.1 0.1";

export interface CopyInput { bytes: Uint8Array; password?: string; marks: Marks; pages: number; page(n: number): Promise<PageRead>; draw: Drawing }
export async function markedCopy({ bytes, password = "", marks, pages, page, draw }: CopyInput): Promise<Uint8Array> {
  const file = await PdfFile.open(bytes, password), fonts = fontsFor(file, draw), drawOn = pageDrawer(file);
  let wash: Ref | null = null;
  const one = async (m: Mark, use: { font(r: Ref): string; look(r: Ref): string }): Promise<string> => {
    const { ink, wash: light } = COLOURS[m.colour];
    if (m.kind === "note") {
      const b = boundsOf(m, draw.measure), paper = paperOf(m), shape = card(b.x, b.y, b.w, b.h);
      return `${tone(paper.fill)} rg ${pathOps(shape, 0, 0, 1)}${tone(paper.edge)} RG 0.8 w ${pathOps(shape, 0, 0, 1, "S")}${await textOps(wordsOf(m), fonts, draw, use.font, WORDS)}`;
    }
    if (m.kind === "pen") return `${tone(ink)} rg ${pathOps(pathOf(m), 0, 0, 1)}`;
    // The highlighter goes over the words as ink on paper does: they stay as dark as they were.
    if (m.kind === "marker") { wash ??= file.add(dict({ Type: name("ExtGState"), BM: name("Multiply"), CA: 0.85, ca: 0.85 })); return `q /${use.look(wash)} gs ${tone(light)} RG ${num(m.width)} w 1 J 1 j ${pathOps(pathOf(m), 0, 0, 1, "S")}Q\n`; }
    return `${tone(ink)} RG ${num(m.width)} w 1 J 1 j ${pathOps(pathOf(m), 0, 0, 1, "S")}`;
  };
  for (const n of [...new Set(marks.map((m) => m.page))].filter((n) => n >= 1 && n <= pages).sort((a, b) => a - b)) {
    const read = await page(n), here = marks.filter((m) => m.page === n);
    await drawOn({ ref: read.ref, view: read.view, page: n }, async (res) => {
      const font = res.use("Font"), look = res.use("ExtGState");
      let ops = "";
      // As on screen: the highlighter lies under everything else that was drawn.
      for (const m of [...here.filter((m) => m.kind === "marker"), ...here.filter((m) => m.kind !== "marker")]) ops += await one(m, { font, look });
      return ops;
    });
  }
  await fonts.finish();
  const out = await file.save();
  if (!(await (await PdfFile.open(out, password)).pages()).length) throw new PdfProblem("damaged");
  return out;
}
/** "Paper.pdf" as "Paper (marked).pdf"; a copy of a copy is not "(marked) (marked)". */
export function markedName(name: string): string {
  const base = name.replace(/\.pdf$/i, "").replace(/ \(marked\)( \d+)?$/i, "").trim() || "PDF";
  return `${base} (marked).pdf`;
}
