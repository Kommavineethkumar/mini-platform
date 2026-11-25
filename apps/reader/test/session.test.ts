import { beforeEach, describe, expect, it, vi } from "vitest";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { openFixture } from "./pdf-node";

const h = vi.hoisted(() => ({
  files: new Map<string, string>(),
  saved: [] as unknown[],
  library: [] as { path: string; page: number; pages: number }[],
  openPdf: vi.fn(),
  cap: vi.fn(),
  stat: undefined as number | undefined,
}));
vi.mock("@mini/sdk", () => ({ mini: { cap: (...a: unknown[]) => h.cap(...a), fs: {
  stat: async (p: string) => ({ kind: "file", size: h.stat ?? Math.floor((h.files.get(p)?.length ?? 0) * 0.75), mtime: 1 }),
  read: async (p: string) => { if (!h.files.has(p)) throw Object.assign(new Error("file not found"), { code: "not_found" }); return h.files.get(p)!; },
}, typed: () => ({ call: async (name: string, a: unknown) => {
  if (name === "reader.library.list.v1") return { documents: h.library };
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

beforeEach(() => { h.cap.mockReset(); h.stat = undefined; h.files.clear(); h.saved.length = 0; h.library.length = 0; h.openPdf.mockReset(); });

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
    let destroys = 0;
    h.openPdf.mockImplementation(async (_src: unknown, _pw: unknown, onErr: (e: unknown) => void) => {
      report = onErr; const doc = await openFixture("structured-fixture.pdf");
      return Object.assign(Object.create(doc), { destroy: async () => { destroys++; } });
    });
    const s = new ReaderSession();
    await s.openPath("books/grokking.pdf");
    report!(Object.assign(new Error("no such file"), { code: "not_found" }));
    await new Promise((r) => setTimeout(r, 0));
    expect(destroys).toBe(1); // released once when the read failed
    expect(s.state).toMatchObject({ status: "error" });
    expect(s.state.error).toMatch(/not in the workspace any more/);
    await s.openPath("books/grokking.pdf"); // would destroy the failed document a second time if it were still held
    await new Promise((r) => setTimeout(r, 0));
    expect(destroys).toBe(1);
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
});

describe("ReaderSession: a document opened over one that is still closing", () => {
  it("waits for the old document to finish closing, so opening a shared revision from the open file works (Task 15)", async () => {
    // pdf.js refuses a new document while its worker is still being destroyed ("PDFWorker.fromPort - the worker is being destroyed").
    let closing = 0;
    h.openPdf.mockImplementation(async () => {
      if (closing > 0) throw new Error("PDFWorker.fromPort - the worker is being destroyed.");
      const doc = await openFixture("structured-fixture.pdf");
      return Object.assign(Object.create(doc), { destroy: async () => { closing++; await new Promise((r) => setTimeout(r, 15)); closing--; } });
    });
    const s = new ReaderSession();
    await s.openBytes(Uint8Array.from(Buffer.from(fixture("structured-fixture.pdf"), "base64")), "mine.pdf");
    expect(s.state.status).toBe("ready");
    // What sharing does: the Portal's copy of the same file is opened straight away.
    await s.openBytes(Uint8Array.from(Buffer.from(fixture("structured-fixture.pdf"), "base64")), "mine.pdf", 1);
    expect(s.state).toMatchObject({ status: "ready", pages: 1 });
  });
});

describe("ReaderSession: closing documents never overlaps the next open", () => {
  const bytes = () => Uint8Array.from(Buffer.from(fixture("structured-fixture.pdf"), "base64"));
  /** pdf.js refuses to open a document while a worker is still being destroyed. */
  function strictEngine(destroyMs: number, opts: { hang?: boolean; hangFirstOnly?: boolean } = {}) {
    const state = { closing: 0, opens: 0, refused: 0, destroyed: 0 };
    h.openPdf.mockImplementation(async () => {
      state.opens++;
      if (state.closing > 0) { state.refused++; throw new Error("PDFWorker.fromPort - the worker is being destroyed."); }
      const doc = await openFixture("structured-fixture.pdf");
      if (state.closing > 0) { state.refused++; throw new Error("PDFWorker.fromPort - the worker is being destroyed."); } // a worker destroyed while this one was being made
      return Object.assign(Object.create(doc), { destroy: async () => {
        state.destroyed++;
        if (opts.hang && (!opts.hangFirstOnly || state.destroyed === 1)) return new Promise<void>(() => {}); // never answers
        state.closing++;
        await new Promise((r) => setTimeout(r, destroyMs)); state.closing--;
      } });
    });
    return state;
  }

  it("three opens in a row: only the last is opened, and nothing is refused", async () => {
    const e = strictEngine(15);
    const s = new ReaderSession();
    await s.openBytes(bytes(), "first.pdf");
    const [a, b, c] = [s.openBytes(bytes(), "a.pdf"), s.openBytes(bytes(), "b.pdf"), s.openBytes(bytes(), "c.pdf")];
    await Promise.all([a, b, c]);
    expect(e.refused).toBe(0);
    expect(s.state).toMatchObject({ status: "ready", name: "c.pdf" });
  });

  it("an open while a stale load is being discarded waits for that discard", async () => {
    const e = strictEngine(15);
    const s = new ReaderSession();
    let release!: () => void;
    const slow = h.openPdf.getMockImplementation() as typeof h.openPdf;
    h.openPdf.mockImplementationOnce(async (...a: Parameters<typeof h.openPdf>) => { const doc = await slow(...a); await new Promise<void>((r) => { release = r; }); return doc; }); // made, then held back
    const first = s.openBytes(bytes(), "slow.pdf");
    await tick();
    const second = s.openBytes(bytes(), "second.pdf"); // the first load is now stale and still being read
    release();
    await Promise.all([first, second]);
    expect(e.refused).toBe(0);
    expect(e.destroyed).toBeGreaterThanOrEqual(1); // the stale document was destroyed
    expect(s.state).toMatchObject({ status: "ready", name: "second.pdf" });
  });

  it("a destroy that never finishes holds the next open for a few seconds, then it goes ahead and says so", async () => {
    vi.useFakeTimers();
    const warn = vi.spyOn(console, "warn").mockImplementation(() => undefined);
    try {
      strictEngine(0, { hang: true });
      const s = new ReaderSession();
      await s.openBytes(bytes(), "first.pdf");
      const next = s.openBytes(bytes(), "next.pdf");
      await vi.advanceTimersByTimeAsync(100);
      expect(s.state.status).toBe("loading"); // still waiting for the old document
      await vi.advanceTimersByTimeAsync(6000);
      await next;
      expect(warn).toHaveBeenCalledWith(expect.stringMatching(/did not close/));
    } finally { warn.mockRestore(); vi.useRealTimers(); }
  });

  it("after a destroy that never finishes, later opens do not wait for it again", async () => {
    vi.useFakeTimers();
    const warn = vi.spyOn(console, "warn").mockImplementation(() => undefined);
    try {
      strictEngine(0, { hang: true, hangFirstOnly: true }); // only the first document's destroy hangs
      const s = new ReaderSession();
      await s.openBytes(bytes(), "first.pdf");
      const second = s.openBytes(bytes(), "second.pdf");
      await vi.advanceTimersByTimeAsync(6000); // gives up on the hung destroy once
      await second;
      const third = s.openBytes(bytes(), "third.pdf");
      await vi.advanceTimersByTimeAsync(50);
      await third;
      expect(s.state).toMatchObject({ status: "ready", name: "third.pdf" }); // no second 4 s wait
      const fourth = s.openBytes(bytes(), "fourth.pdf");
      await vi.advanceTimersByTimeAsync(50);
      await fourth;
      expect(s.state).toMatchObject({ status: "ready", name: "fourth.pdf" });
    } finally { warn.mockRestore(); vi.useRealTimers(); }
  });
});
