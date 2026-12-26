// Draw on the pages: the copy with the marks in its pages. It is made with the real writer and read back with the real pdf.js.
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { describe, expect, it } from "vitest";
import * as pdfjsModule from "../vendor/pdfjs/pdf.min.mjs";
import "./pdf-node"; // starts pdf.js's own worker in this thread
import type { PdfDocument, PdfPage } from "../src/pdf";
import { markedCopy, markedName, tone } from "../src/draw/copy";
import { noteAt, shapeOf, type Mark, type NoteMark, type StrokeMark } from "../src/draw/marks";
import { drawnOn, type Matrix, type Operators } from "../src/fill/drawn";
import type { Drawing } from "../src/fill/pdf/write";
import { pageRead } from "../src/fill/read";
import { synthPdf } from "./synth-pdf";

const { OPS } = pdfjsModule as unknown as { OPS: Record<string, number> };
const fixture = (name: string) => new Uint8Array(readFileSync(resolve(import.meta.dirname, "fixtures", name)));
const open = (data: Uint8Array): Promise<PdfDocument> => (pdfjsModule as unknown as { getDocument(o: object): { promise: Promise<PdfDocument> } }).getDocument({ data: data.slice(), isEvalSupported: false, verbosity: 0, useWorkerFetch: false, disableFontFace: true }).promise;
const draw: Drawing = {
  measure: (s) => [...s].length * 0.6,
  letters: (l) => [...new Intl.Segmenter().segment(l)].map((s) => ({ text: s.segment, advance: 0.6, x: 0.05, y: 0, w: 0.5, h: 0.7, width: 8, height: 8, bits: new Uint8Array(8).fill(0x7e) })),
  ink: async () => { throw new Error("no pictures here"); },
};
const make = async (bytes: Uint8Array, marks: Mark[]) => { const doc = await open(bytes); return markedCopy({ bytes, marks, pages: doc.numPages, page: (n) => pageRead(doc, n), draw }); };
type Page = Omit<PdfPage, "getOperatorList" | "getTextContent"> & { getOperatorList(): Promise<Operators>; getTextContent(): Promise<{ items: { str: string; transform: number[] }[] }> };
const steps = async (bytes: Uint8Array, n = 1) => { const page = await (await open(bytes)).getPage(n) as unknown as Page; return { page, ops: await page.getOperatorList() }; };
const red = { colour: "red", width: 2 } as const;
const box = shapeOf("box", 1, red, { x: 100, y: 60 }, { x: 260, y: 150 });
const note = (o: Partial<NoteMark> = {}): NoteMark => ({ ...noteAt(300, 200, 1, { colour: "yellow", width: 11 }, { width: 612, height: 792 }), text: "Zoë, look here", ...o });

describe("a marked copy", () => {
  it.each([0, 90, 180, 270] as const)("has each mark where it was drawn, on a page the file itself turns by %i", async (rotate) => {
    const before = synthPdf([{ rotate, lines: ["The words of the page"] }]), words = note(), out = await make(before, [box, words]);
    expect(out.subarray(0, before.length)).toEqual(before); // the file as it was, and more after it
    const { page, ops } = await steps(out), vp = page.getViewport({ scale: 1 }) as unknown as { width: number; height: number; transform: number[]; convertToViewportPoint(x: number, y: number): [number, number] };
    const { h, v } = drawnOn(ops, vp.transform as unknown as Matrix, vp);
    for (const y of [60, 150]) expect(h.some((l) => Math.abs(l.y - y) < 0.1 && Math.abs(l.x0 - 100) < 0.1 && Math.abs(l.x1 - 260) < 0.1), `line at ${y}`).toBe(true);
    for (const x of [100, 260]) expect(v.some((l) => Math.abs(l.x - x) < 0.1 && Math.abs(l.y0 - 60) < 0.1 && Math.abs(l.y1 - 150) < 0.1), `line at ${x}`).toBe(true);
    const items = (await page.getTextContent()).items, it = items.find((i) => i.str.startsWith("Zoë")), [x, y] = vp.convertToViewportPoint(it?.transform?.[4] ?? 0, it?.transform?.[5] ?? 0);
    expect([x, y]).toEqual([expect.closeTo(words.x + 6, 1), expect.closeTo(words.y + 6 + 0.92 * 11, 1)]);
    expect(items.map((i) => i.str).join(" ")).toContain("The words of the page");
  });
  it("lays the highlighter over the words as ink on paper, under the rest", async () => {
    const wash: StrokeMark = { id: "w", kind: "marker", page: 1, colour: "yellow", width: 13, points: [80, 100, 1, 300, 100, 1] }, pen: StrokeMark = { id: "p", kind: "pen", page: 1, colour: "blue", width: 2, points: [80, 100, 1, 200, 140, 1.2, 300, 100, 0.6] };
    const { ops } = await steps(await make(synthPdf(1), [pen, wash])), seen = Array.from(ops.fnArray), at = (n: string, from = 0) => seen.indexOf(OPS[n] as number, from);
    const look = seen.flatMap((f, i) => (f === OPS.setGState ? [JSON.stringify(ops.argsArray[i])] : [])).join();
    expect(look).toContain("multiply"); expect(look).toContain('["ca",0.85]');
    const stroked = at("stroke"), filled = at("fill", stroked);
    expect(at("setGState")).toBeLessThan(stroked); expect(stroked).toBeGreaterThan(0); expect(filled).toBeGreaterThan(stroked);
  });
  it("keeps every kind on its own page, and leaves out a page that is not there", async () => {
    const marks = [box, { ...shapeOf("circle", 3, red, { x: 10, y: 10 }, { x: 50, y: 30 }) }, shapeOf("arrow", 3, red, { x: 10, y: 60 }, { x: 90, y: 60 }), shapeOf("line", 9, red, { x: 0, y: 0 }, { x: 9, y: 9 }), note({ id: "k", page: 2, text: "日本 தமிழ்" })];
    const out = await make(synthPdf(3), marks), plain = synthPdf(3), count = async (b: Uint8Array, n: number) => Array.from((await steps(b, n)).ops.fnArray).filter((f) => f === OPS.stroke).length;
    expect(await Promise.all([1, 2, 3].map(async (n) => await count(out, n) - await count(plain, n)))).toEqual([1, 1, 2]);
    expect((await (await steps(out, 2)).page.getTextContent()).items.map((i) => i.str).join("").replace(/ /g, "")).toContain("日本தமிழ்");
  });
  it.each(["rc4", "aes128", "aes256"])("of a protected file is protected the same way (%s)", async (how) => {
    const out = await make(fixture(`form-lease-${how}.pdf`), [box, note()]);
    expect(Buffer.from(out).toString("latin1")).toContain("/Encrypt");
    expect((await (await (await open(out)).getPage(1)).getTextContent()).items.map((i) => i.str).join(" ")).toContain("Zoë, look here");
  });
  it("of a copy takes more marks, and is named once", async () => {
    const twice = await make(await make(synthPdf(1), [note()]), [note({ id: "2", y: 400, text: "And here" })]), words = (await (await steps(twice)).page.getTextContent()).items.map((i) => i.str).join(" ");
    expect(words).toContain("look here"); expect(words).toContain("And here");
    expect([markedName("Paper.pdf"), markedName("Paper (marked).pdf"), markedName("Paper (marked) 2.PDF"), markedName(".pdf")]).toEqual(["Paper (marked).pdf", "Paper (marked).pdf", "Paper (marked).pdf", "PDF (marked).pdf"]);
    expect(tone("#ff0080")).toBe("1 0 0.502");
  });
});
