// Arrange PDF pages (Labs): reading files and writing the new one. pdf.js is stood in for by something as strict as it is: it
// refuses to open a document while another is still being closed.
import { beforeEach, expect, it, vi } from "vitest";
import { writePdf } from "../src/papers/pdf";
import { arrange } from "../src/pdfpages/pdf/arrange";
import { PdfFile } from "../src/pdfpages/pdf/open";

const disk = vi.hoisted(() => ({ files: new Map<string, Uint8Array>(), short: false, reads: [] as number[] }));
const engine = vi.hoisted(() => ({ closing: 0, open: 0, pages: undefined as number | undefined }));
vi.mock("@mini/sdk", () => ({ mini: { context: { workspace: "w" }, fs: { stat: async (path: string) => { const f = disk.files.get(path.replace(/^\$\{workspace\}\//, "")); return f ? { exists: true, kind: "file", size: f.length } : { exists: false }; } } } }));
vi.mock("../../reader/src/pdf", async () => {
  const { PdfFile: Open } = await import("../src/pdfpages/pdf/open");
  return { openPdf: async (source: { length: number; read: (a: number, b: number) => Promise<Uint8Array> }) => {
    if (engine.closing) throw new Error("PDFWorker.fromPort - the worker is being destroyed.");
    const { pages } = new Open(await source.read(0, source.length));
    engine.open++;
    return { numPages: engine.pages ?? pages.length, getPage: async () => ({}), destroy: async () => { engine.closing++; await new Promise((ok) => setTimeout(ok, 5)); engine.closing--; engine.open--; } };
  } };
});
vi.mock("../src/zip/disk", () => ({ packSteps: {
  read: async (path: string, at: number, n: number) => { disk.reads.push(n); await new Promise((ok) => setTimeout(ok, at % 3)); return (disk.files.get(path) ?? new Uint8Array()).slice(at, at + n - (disk.short ? 1 : 0)); },
  names: async (folder: string) => [...disk.files.keys()].filter((p) => p.startsWith(`${folder}/`)).map((p) => p.slice(folder.length + 1)),
  create: async (path: string, bytes: Uint8Array) => { if (disk.files.has(path)) throw new Error("taken"); disk.files.set(path, bytes); },
  append: async (path: string, bytes: Uint8Array) => { const was = disk.files.get(path) ?? new Uint8Array(), out = new Uint8Array(was.length + bytes.length); out.set(was); out.set(bytes, was.length); disk.files.set(path, out); },
  rename: async (from: string, to: string) => { const f = disk.files.get(from); if (!f || disk.files.has(to)) throw new Error("taken"); disk.files.delete(from); disk.files.set(to, f); },
  drop: async (path: string) => { disk.files.delete(path); },
} }));
import { openFile, savePdf, Stopped } from "../src/pdfpages/read";

/** A PDF of `mb` megabytes: one picture that nobody will draw. */
const scan = (mb: number) => { const jpeg = new Uint8Array(mb * 1024 * 1024).map((_, i) => (i * 31) & 255); jpeg.set([0xff, 0xd8, 0xff, 0xc0, 0, 17, 8, 0x09, 0x23, 0x06, 0x76, 3, 1, 1, 1, 1, 1, 1, 1, 1, 1, 0xff, 0xda, 0, 2, 7, 0xff, 0xd9]); return writePdf([{ jpeg, width: 595, height: 842 }], "scan"); };
const go = () => true, far = () => {};
beforeEach(() => { disk.files.clear(); disk.short = false; disk.reads = []; engine.pages = undefined; });

it("reads a large file in pieces and puts them where they belong, and writes one in pieces under a free name", async () => {
  const bytes = scan(11);
  disk.files.set("Flat/scan.pdf", bytes);
  const shares: number[] = [], got = await openFile("Flat/scan.pdf", 0, go, (share) => shares.push(share));
  expect(disk.reads).toHaveLength(3);
  expect(shares.at(-1)).toBe(1);
  const { pieces } = arrange([{ file: got.file, page: 0, turn: 90 }], "x");
  expect(await savePdf("Flat", "scan.pdf", pieces, 1, go, far)).toBe("Flat/scan 2.pdf");
  expect([...disk.files.keys()].sort()).toEqual(["Flat/scan 2.pdf", "Flat/scan.pdf"]);
  expect(new PdfFile(disk.files.get("Flat/scan 2.pdf") ?? new Uint8Array()).pages[0].dict.get("Rotate")).toBe(90);
  expect(Buffer.compare(disk.files.get("Flat/scan 2.pdf") ?? new Uint8Array(), pieces.all())).toBe(0);
  got.close();
});

it("never opens one document while another is being closed", async () => {
  disk.files.set("a.pdf", scan(0.01));
  const one = await openFile("a.pdf", 0, go, far), { pieces } = arrange([{ file: one.file, page: 0, turn: 0 }], "x");
  one.close();
  // Each save opens what it is about to write, and lets go of it without waiting.
  for (let i = 0; i < 4; i++) await savePdf("", `b${i}.pdf`, pieces, 1, go, far);
  const again = await Promise.all([openFile("a.pdf", 0, go, far), openFile("b1.pdf", 0, go, far)]);
  for (const o of again) o.close();
  await vi.waitFor(() => expect(engine.open).toBe(0));
});

it("leaves nothing when it is stopped, when the new file can't be read, or when the old one changes under it", async () => {
  disk.files.set("a.pdf", scan(9));
  const one = await openFile("a.pdf", 0, go, far), { pieces } = arrange([{ file: one.file, page: 0, turn: 0 }], "x");
  let left = 2;
  await expect(savePdf("", "b.pdf", pieces, 1, () => left-- > 0, far)).rejects.toBeInstanceOf(Stopped);
  engine.pages = 7;
  await expect(savePdf("", "b.pdf", pieces, 1, go, far)).rejects.toThrow("nothing was saved");
  expect([...disk.files.keys()]).toEqual(["a.pdf"]);
  await expect(openFile("a.pdf", 0, go, far)).rejects.toThrow("could not be read");
  engine.pages = undefined; disk.short = true;
  await expect(openFile("a.pdf", 0, go, far)).rejects.toThrow("changed while it was being read");
  disk.short = false;
  await expect(openFile("a.pdf", 295 * 1024 * 1024, go, far)).rejects.toThrow("All files together");
  await expect(openFile("gone.pdf", 0, go, far)).rejects.toThrow("no longer in this folder");
  one.close();
});
