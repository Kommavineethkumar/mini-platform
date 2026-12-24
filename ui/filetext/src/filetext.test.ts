// The PDFs are the Reader's own test files, read by the real pdf.js (in this thread: Node has no Worker of the browser's kind).
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { pathToFileURL } from "node:url";
import { describe, expect, it } from "vitest";
import * as pdfjsModule from "../../../apps/reader/vendor/pdfjs/pdf.min.mjs";
import { FILE_ERRORS, FILE_WORDS, readFileWords } from "./index";
import { OFFICE_ERRORS } from "./office";
import { type OpenPdf, PDF_ERRORS, PDF_MAX_BYTES, PDF_OPTIONS, type PdfJs, readPdf, workerScript } from "./pdf";

const at = (p: string) => resolve(import.meta.dirname, "../../../apps/reader", p);
const pdfjs = pdfjsModule as unknown as PdfJs & { GlobalWorkerOptions: { workerSrc: string } };
pdfjs.GlobalWorkerOptions.workerSrc = pathToFileURL(at("vendor/pdfjs/pdf.worker.min.mjs")).href;
let ended = 0;
const here: OpenPdf = async (data) => { const t = pdfjs.getDocument({ ...PDF_OPTIONS, data }); return { doc: t.promise, end: () => { ended++; void t.destroy(); } }; };
const fixture = (n: string) => new Uint8Array(readFileSync(at(`test/fixtures/${n}`)));
const file = (b: Uint8Array | string, name = "a") => new File([b as BlobPart], name);
const fails = (p: Promise<unknown>) => p.then(() => "read", (e: Error) => e.message);
/** A PDF whose one page draws nothing. */
const blankPdf = () => {
  const objs = ["<</Type/Catalog/Pages 2 0 R>>", "<</Type/Pages/Kids[3 0 R]/Count 1>>", "<</Type/Page/Parent 2 0 R/MediaBox[0 0 99 99]>>"];
  let s = "%PDF-1.4\n"; const off: number[] = [];
  objs.forEach((o, i) => { off.push(s.length); s += `${i + 1} 0 obj${o}endobj\n`; });
  const x = s.length;
  return new TextEncoder().encode(`${s}xref\n0 4\n0000000000 65535 f \n${off.map((n) => `${String(n).padStart(10, "0")} 00000 n \n`).join("")}trailer<</Size 4/Root 1 0 R>>\nstartxref\n${x}\n%%EOF`);
};

describe("a PDF", () => {
  it("gives its words page by page, and the reader is ended", async () => {
    ended = 0;
    const r = await readFileWords(file(fixture("structured-fixture.pdf")), 40_000, here);
    expect(r).toMatchObject({ kind: "pdf", cut: false });
    expect(r.upTo).toBe(r.pages);
    expect(r.text).toMatch(/^\[Page 1\]\n\S/);
    expect(r.text).toContain(`[Page ${r.pages}]`);
    expect(ended).toBe(1);
  });
  it("a long one stops between two pages and says where, within the limit", async () => {
    const r = await readPdf(fixture("long-fixture.pdf"), 3000, { open: here });
    expect(r.cut).toBe(true);
    expect(r.upTo).toBeLessThan(r.pages);
    expect(r.text.length).toBeLessThanOrEqual(3000);
    expect(r.text.endsWith(`[cut: the PDF goes on, and the text stops on page ${r.upTo} of ${r.pages}]`)).toBe(true);
    const tiny = await readPdf(fixture("long-fixture.pdf"), 110, { open: here });
    expect(tiny).toMatchObject({ upTo: 1, cut: true });
    expect(tiny.text.length).toBeLessThanOrEqual(110);
  });
  it("one without words, a damaged one and one that never answers are refused in plain words", async () => {
    expect(await fails(readPdf(blankPdf(), 1000, { open: here }))).toBe(PDF_ERRORS.none);
    expect(await fails(readPdf(new TextEncoder().encode("%PDF-1.7 and nothing else"), 1000, { open: here }))).toBe(PDF_ERRORS.damaged);
    ended = 0;
    const never: OpenPdf = async () => ({ doc: new Promise(() => undefined), end: () => { ended++; } });
    expect(await fails(readPdf(blankPdf(), 1000, { open: never, timeMs: 10 }))).toBe(PDF_ERRORS.slow);
    expect(ended).toBe(1);
    expect(await fails(readPdf(blankPdf(), 1000, { open: async () => ({ doc: Promise.reject(Object.assign(new Error("No password given"), { name: "PasswordException" })), end: () => undefined }) }))).toBe(PDF_ERRORS.password);
    expect(await fails(readPdf(new Uint8Array(PDF_MAX_BYTES + 1), 1000, { open: here }))).toBe(PDF_ERRORS.tooBig);
  });
  it("the bundled worker still has the end the classic script is made from", () => {
    expect(workerScript(readFileSync(at("vendor/pdfjs/pdf.worker.min.mjs"), "utf8"))).toMatch(/globalThis\.pdfjsWorker=\{WorkerMessageHandler:[\w$]+\};\}\)\(\);\n$/);
  });
});

describe("text and other files, told by their bytes", () => {
  it("reads UTF-8, UTF-16 and the older Windows letters", async () => {
    expect(await readFileWords(file("día 🌊"), 100)).toEqual({ kind: "text", text: "día 🌊", cut: false });
    expect((await readFileWords(file(new Uint8Array([0xff, 0xfe, 0x48, 0, 0x69, 0])), 100)).text).toBe("Hi");
    expect((await readFileWords(file(new Uint8Array([0x63, 0x61, 0x66, 0xe9])), 100)).text).toBe("café");
  });
  it("cuts a long one between whole characters", async () => {
    expect(await readFileWords(file("abc🌊d"), 4)).toEqual({ kind: "text", text: "abc", cut: true });
    const big = await readFileWords(file("é".repeat(600_000)), 1000);
    expect([big.text.length, big.cut]).toEqual([1000, true]);
  });
  it("says why for the rest, and every reason is a sentence for the person", async () => {
    const why = async (b: Uint8Array | string, name?: string) => { const m = await fails(readFileWords(file(b, name), 100, here)); expect(FILE_WORDS.has(m)).toBe(true); return m; };
    expect(await why("")).toBe(FILE_ERRORS.empty);
    expect(await why(" \n ")).toBe(FILE_ERRORS.blank);
    expect(await why(new Uint8Array([0x49, 0x44, 0x33, 4, 0, 0, 1]), "song.mp3")).toBe(FILE_ERRORS.kind);
    expect(await why(new Uint8Array([0xd0, 0xcf, 0x11, 0xe0, 0xa1, 0xb1, 0x1a, 0xe1, 0]), "old.doc")).toBe(OFFICE_ERRORS.old);
    // An empty zip is no Office file.
    expect(await why(new Uint8Array([0x50, 0x4b, 5, 6, ...new Array<number>(18).fill(0)]), "a.zip")).toBe(FILE_ERRORS.kind);
    const gone = { size: 5, slice: () => ({ arrayBuffer: () => Promise.reject(new Error("NotFoundError")) }) } as unknown as Blob;
    expect(await fails(readFileWords(gone, 100))).toBe(FILE_ERRORS.unreadable);
  });
});
