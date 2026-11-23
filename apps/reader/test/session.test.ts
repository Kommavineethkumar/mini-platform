import { beforeEach, describe, expect, it, vi } from "vitest";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { openFixture } from "./pdf-node";

const h = vi.hoisted(() => ({
  files: new Map<string, string>(),
  saved: [] as unknown[],
  library: [] as { path: string; page: number; pages: number; rotation?: number }[],
  libraryFails: false,
  openPdf: vi.fn(),
  cap: vi.fn(),
  stat: undefined as number | undefined,
}));
vi.mock("@mini/sdk", () => ({ mini: { cap: (...a: unknown[]) => h.cap(...a), fs: {
  stat: async (p: string) => ({ kind: "file", size: h.stat ?? Math.floor((h.files.get(p)?.length ?? 0) * 0.75), mtime: 1 }),
  read: async (p: string) => { if (!h.files.has(p)) throw Object.assign(new Error("file not found"), { code: "not_found" }); return h.files.get(p)!; },
}, typed: () => ({ call: async (name: string, a: unknown) => {
  if (name === "reader.library.list.v1") { if (h.libraryFails) throw new Error("library down"); return { documents: h.library }; }
  if (name === "reader.progress.save.v1") { h.saved.push(a); return { saved: a }; }
  throw new Error(name);
} }) } }));
vi.mock("../src/pdf", () => {
  class PdfPasswordError extends Error { constructor(readonly retry: boolean) { super("password"); } }
  return { openPdf: h.openPdf, PdfPasswordError, decodeBase64: (b: string) => Uint8Array.from(Buffer.from(b, "base64")) };
});
import { ReaderSession } from "../src/session";
import { PdfPasswordError } from "../src/pdf";

const fixture = (name: string) => readFileSync(resolve(import.meta.dirname, "fixtures", name)).toString("base64");
const tick = () => new Promise((r) => setTimeout(r, 0));

beforeEach(() => { h.cap.mockReset(); h.stat = undefined; h.files.clear(); h.saved.length = 0; h.library.length = 0; h.libraryFails = false; h.openPdf.mockReset(); });

describe("ReaderSession", () => {
  it("opens a workspace PDF, builds the reading model in the background and saves the position", async () => {
    h.files.set("${workspace}/docs/a.pdf", fixture("structured-fixture.pdf"));
    h.openPdf.mockImplementation(() => openFixture("structured-fixture.pdf"));
    const s = new ReaderSession();
    const first = await s.openPath("docs/a.pdf");
    expect(first).toMatchObject({ status: "ready", path: "docs/a.pdf", pages: 1, page: 1, title: "a" });
    const model = await s.ensureModel();
    expect(model?.pages).toHaveLength(1);
    expect(s.state).toMatchObject({ extracted: 1, textless: false });
    expect(s.state.title).toBe("Structured Reflow Fixture"); // metadata title is "untitled": the first heading wins
    expect(s.state.outline[0]).toMatchObject({ title: "Structured Reflow Fixture", source: "inferred" });
    await new Promise((r) => setTimeout(r, 20)); // the debounce-free first save
    expect(h.saved[0]).toMatchObject({ path: "docs/a.pdf", page: 1, pages: 1 });
  });

  it("resumes at the saved page when the page count still matches, and a requested page wins", async () => {
    h.files.set("${workspace}/docs/a.pdf", fixture("two-column-fixture.pdf"));
    h.openPdf.mockImplementation(() => openFixture("two-column-fixture.pdf"));
    h.library.push({ path: "docs/a.pdf", page: 1, pages: 1 }, { path: "docs/other.pdf", page: 9, pages: 20 });
    const s = new ReaderSession();
    expect((await s.openPath("docs/a.pdf")).page).toBe(1);
    h.library.splice(0, 1, { path: "docs/a.pdf", page: 7, pages: 30 }); // a different edition of the file: do not trust the old page
    expect((await new ReaderSession().openPath("docs/a.pdf")).page).toBe(1);
  });

  it("refuses to open a path outside the workspace or a non-PDF before reading anything", async () => {
    const s = new ReaderSession();
    await expect(s.openPath("../a.pdf")).rejects.toThrow(/leaves the active workspace/);
    await expect(s.openPath("a.txt")).rejects.toThrow(/not a PDF/);
    expect(h.openPdf).not.toHaveBeenCalled();
    expect(s.state.status).toBe("idle");
  });

  it("explains a file that is too big for host.fs and a file that is not there", async () => {
    h.files.set("${workspace}/big.pdf", "A".repeat(14_000_000)); // 10.5 MB once decoded
    const s = new ReaderSession();
    expect((await s.openPath("big.pdf")).status).toBe("error");
    expect(s.state.error).toMatch(/larger than 10 MB/);
    expect((await s.openPath("missing.pdf")).status).toBe("error");
    expect(s.state.error).toMatch(/not in the workspace any more/);
  });

  it("opens a big workspace PDF through host.fs range reads: pdf.js is handed a range source, never the whole file", async () => {
    const MIB = 1024 * 1024;
    h.files.set("${workspace}/books/grokking.pdf", "x"); // exists, but the whole-file read must not be used
    h.stat = 28 * MIB;
    h.cap.mockImplementation(async (_c: string, _op: string, a: { offset: number; length: number }) => ({ content: Buffer.alloc(a.length, 1).toString("base64") }));
    h.openPdf.mockImplementation(() => openFixture("structured-fixture.pdf"));
    const s = new ReaderSession();
    const st = await s.openPath("books/grokking.pdf");
    expect(st).toMatchObject({ status: "ready", transfer: "ranged" });
    const given = h.openPdf.mock.calls[0]![0] as { length: number; initial: Uint8Array; read: unknown };
    expect(given).not.toBeInstanceOf(Uint8Array);
    expect(given.length).toBe(28 * MIB);
    expect(given.initial.length).toBe(2 * MIB);
    expect(h.cap).toHaveBeenCalledTimes(1);
  });

  it("a read error after the document opened turns into a plain error, not an endless spinner", async () => {
    const MIB = 1024 * 1024;
    h.stat = 28 * MIB;
    h.cap.mockImplementation(async (_c: string, _op: string, a: { length: number }) => ({ content: Buffer.alloc(a.length, 1).toString("base64") }));
    let report: ((e: unknown) => void) | undefined;
    h.openPdf.mockImplementation((_src: unknown, _pw: unknown, onErr: (e: unknown) => void) => { report = onErr; return openFixture("structured-fixture.pdf"); });
    const s = new ReaderSession();
    await s.openPath("books/grokking.pdf");
    report!(Object.assign(new Error("no such file"), { code: "not_found" }));
    expect(s.state).toMatchObject({ status: "error" });
    expect(s.state.error).toMatch(/not in the workspace any more/);
  });

  it("asks for a password, accepts a retry, and reports a wrong one as a retry", async () => {
    h.files.set("${workspace}/locked.pdf", fixture("structured-fixture.pdf"));
    h.openPdf.mockRejectedValueOnce(new PdfPasswordError(false));
    const s = new ReaderSession();
    expect((await s.openPath("locked.pdf")).status).toBe("password");
    h.openPdf.mockRejectedValueOnce(new PdfPasswordError(true));
    expect(await s.submitPassword("nope")).toMatchObject({ status: "password", passwordRetry: true });
    h.openPdf.mockImplementationOnce(() => openFixture("structured-fixture.pdf"));
    expect((await s.submitPassword("right")).status).toBe("ready");
    expect(h.openPdf).toHaveBeenLastCalledWith(expect.any(Uint8Array), "right", expect.any(Function));
  });

  it("a damaged file is an error in plain words", async () => {
    h.files.set("${workspace}/bad.pdf", Buffer.from("not a pdf").toString("base64"));
    h.openPdf.mockRejectedValueOnce(new Error("Invalid PDF structure."));
    const s = new ReaderSession();
    expect((await s.openPath("bad.pdf")).status).toBe("error");
    expect(s.state.error).toMatch(/could not be opened as a PDF/);
    await expect(s.ensureModel()).resolves.toBeNull();
  });

  it("opening another document drops the first one's work: waiters get null, and no stale state lands", async () => {
    h.files.set("${workspace}/a.pdf", fixture("structured-fixture.pdf"));
    h.files.set("${workspace}/b.pdf", fixture("two-column-fixture.pdf"));
    h.openPdf.mockImplementationOnce(() => openFixture("structured-fixture.pdf")).mockImplementationOnce(() => openFixture("two-column-fixture.pdf"));
    const s = new ReaderSession();
    await s.openPath("a.pdf");
    const waiting = s.ensureModel();
    await s.openPath("b.pdf");
    expect(await waiting).toBeNull();
    const model = await s.ensureModel();
    expect(s.state.path).toBe("b.pdf");
    expect(model?.text).toMatch(/Left column sentence 1/);
    expect(model?.text).not.toMatch(/Structured Reflow/);
  });

  it("goto clamps, observe does not ask the view to scroll, and a path-less file is never saved", async () => {
    h.files.set("${workspace}/a.pdf", fixture("structured-fixture.pdf"));
    h.openPdf.mockImplementation(() => openFixture("structured-fixture.pdf"));
    const s = new ReaderSession();
    await s.openPath("a.pdf");
    const seq = s.gotoSeq;
    s.goto(99); expect(s.state.page).toBe(1); expect(s.gotoSeq).toBe(seq + 1); // clamped to the last page, and the view is told to scroll
    s.observe(1); expect(s.gotoSeq).toBe(seq + 1);
    const file = { name: "local.pdf", arrayBuffer: async () => Uint8Array.from(Buffer.from(fixture("structured-fixture.pdf"), "base64")).buffer } as unknown as File;
    await s.openFile(file);
    await tick(); await new Promise((r) => setTimeout(r, 1500));
    expect(s.state).toMatchObject({ status: "ready", path: "", name: "local.pdf" });
    // (timers of earlier sessions in this file may still fire: look only for this document)
    expect((h.saved as { path: string }[]).filter((x) => x.path === "" || x.path === "local.pdf")).toEqual([]);
  }, 10_000);

  it("remembers a rotation per document: restored on open, saved after the delay, reset by a different document", async () => {
    h.files.set("${workspace}/a.pdf", fixture("structured-fixture.pdf"));
    h.files.set("${workspace}/b.pdf", fixture("two-column-fixture.pdf"));
    h.openPdf.mockImplementationOnce(() => openFixture("structured-fixture.pdf")).mockImplementationOnce(() => openFixture("two-column-fixture.pdf"));
    h.library.push({ path: "a.pdf", page: 1, pages: 1, rotation: 90 });
    const s = new ReaderSession();
    await s.openPath("a.pdf");
    expect(s.state.rotation).toBe(90);
    h.saved.length = 0;
    s.setRotation(180);
    expect(s.state.rotation).toBe(180);
    await new Promise((r) => setTimeout(r, 1500));
    expect(h.saved.at(-1)).toMatchObject({ path: "a.pdf", rotation: 180 });
    await s.openPath("b.pdf"); // b has its own (absent) rotation
    expect(s.state.rotation).toBe(0);
  }, 10_000);

  it("does not send a rotation it does not know: a failed library lookup leaves the stored one alone until the person rotates", async () => {
    h.files.set("${workspace}/a.pdf", fixture("two-column-fixture.pdf"));
    h.openPdf.mockImplementation(() => openFixture("two-column-fixture.pdf"));
    h.libraryFails = true;
    const s = new ReaderSession();
    await s.openPath("a.pdf");
    await new Promise((r) => setTimeout(r, 20)); // the first save after opening
    expect(h.saved.at(-1)).toBeDefined();
    expect(h.saved.at(-1)).not.toHaveProperty("rotation");
    h.saved.length = 0;
    s.setRotation(90);
    await new Promise((r) => setTimeout(r, 1500));
    expect(h.saved.at(-1)).toMatchObject({ path: "a.pdf", rotation: 90 });
  }, 10_000);
});
