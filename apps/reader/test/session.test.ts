import { beforeEach, describe, expect, it, vi } from "vitest";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { openFixture } from "./pdf-node";

const h = vi.hoisted(() => ({
  files: new Map<string, string>(),
  saved: [] as unknown[],
  library: [] as { path: string; page: number; pages: number; rotation?: number }[],
  libraryFails: false,
  /** The Reader's own storage; undefined is a host without any. */
  kv: undefined as { get(key: string): Promise<unknown> } | undefined,
  openPdf: vi.fn(),
  cap: vi.fn(),
  stat: undefined as number | undefined,
  mtime: 1,
  /** What `mini.context` answers; undefined is a harness that names no workspace, which is what most of these tests run in. */
  context: undefined as { workspace: string } | undefined,
  /** Every action call as it was made: its input, the options beside it, and how many arguments it had. */
  calls: [] as { name: string; input: unknown; opts: unknown; args: number }[],
  onRead: undefined as (() => void) | undefined,
  /** Runs before a save is stored: return a promise to keep it on its way, or throw to refuse it. */
  onSave: undefined as ((input: { path: string; page: number }) => Promise<void> | void) | undefined,
}));
vi.mock("@mini/sdk", () => ({ mini: { get context() { return h.context; }, get kv() { return h.kv; }, cap: (...a: unknown[]) => h.cap(...a), fs: {
  stat: async (p: string) => ({ kind: "file", size: h.stat ?? Math.floor((h.files.get(p)?.length ?? 0) * 0.75), mtime: h.mtime }),
  read: async (p: string) => { h.onRead?.(); if (!h.files.has(p)) throw Object.assign(new Error("file not found"), { code: "not_found" }); return h.files.get(p)!; },
}, typed: () => ({ call: async (name: string, a: unknown, ...rest: unknown[]) => {
  h.calls.push({ name, input: a, opts: rest[0], args: 2 + rest.length });
  if (name === "reader.library.list.v1") { if (h.libraryFails) throw new Error("library down"); return { documents: h.library }; }
  if (name === "reader.progress.save.v1") { if (h.onSave) await h.onSave(a as { path: string; page: number }); h.saved.push(a); return { saved: a }; }
  throw new Error(name);
} }) } }));
vi.mock("../src/pdf", async (importOriginal) => {
  const { pageItemsOf } = await importOriginal<typeof import("../src/pdf")>();
  class PdfPasswordError extends Error { constructor(readonly retry: boolean) { super("password"); } }
  return { openPdf: h.openPdf, PdfPasswordError, decodeBase64: (b: string) => Uint8Array.from(Buffer.from(b, "base64")), pageItemsOf };
});
// The real find, wrapped so a test can count how many page scans a search costs.
vi.mock("../src/view/find", async (importOriginal) => {
  const real = await importOriginal<typeof import("../src/view/find")>();
  return { ...real, findInItems: vi.fn(real.findInItems) };
});
// The real opener, wrapped so a test can hand the session a fake range source.
vi.mock("../src/ranged", async (importOriginal) => {
  const real = await importOriginal<typeof import("../src/ranged")>();
  return { ...real, openWorkspaceBytes: vi.fn(real.openWorkspaceBytes) };
});
import { MAX_PAGE_HITS, ReaderSession } from "../src/session";
import { PdfPasswordError } from "../src/pdf";
import { openWorkspaceBytes, SLICE_BYTES, type RangeSource } from "../src/ranged";
import { findInItems } from "../src/view/find";
import { docKey } from "../src/core";
import { hostPath, WORKSPACE } from "../src/policy";
import { makeHandlers } from "../src/handlers";

const must = <T,>(v: T | undefined | null, what = "value"): T => {
  if (v == null) throw new Error(`missing ${what}`);
  return v;
};

const fixture = (name: string) => readFileSync(resolve(import.meta.dirname, "fixtures", name)).toString("base64");
const tick = () => new Promise((r) => setTimeout(r, 0));

beforeEach(() => { h.cap.mockReset(); h.stat = undefined; h.mtime = 1; h.files.clear(); h.saved.length = 0; h.library.length = 0; h.libraryFails = false; h.openPdf.mockReset(); h.context = undefined; h.calls.length = 0; h.onRead = undefined; h.onSave = undefined; h.kv = undefined; });

describe("ReaderSession", () => {
  it("keeps the PDF's own title when the file is called the same, whatever its first heading says", async () => {
    for (const [file, title] of [["form-lease.pdf", "Lease"], ["form-trip.pdf", "School trip form"]] as const) {
      h.files.set(`\${workspace}/${title}.pdf`, fixture(file));
      h.openPdf.mockImplementation(() => openFixture(file));
      const s = new ReaderSession();
      await s.openPath(`${title}.pdf`);
      const model = await s.ensureModel();
      expect([s.state.title, model?.headings.length !== 0]).toEqual([title, true]);
      await new Promise((r) => setTimeout(r, 20)); // its save is over before the next one starts
    }
  });
  it("opens a workspace PDF, builds the reading model in the background and saves the position", async () => {
    h.files.set(`${WORKSPACE}/docs/a.pdf`, fixture("structured-fixture.pdf"));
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

  it("keeps bookmarks from the current PDF when the old outline resolves during current text extraction", async () => {
    type Node = { title: string; dest: [number, { name: string }]; items: Node[] };
    const outline = (title: string): Node[] => [{ title, dest: [0, { name: "Fit" }], items: [] }];
    let finishOldOutline: (rows: Node[]) => void = () => { throw new Error("Old outline was not held"); };
    const oldOutline = new Promise<Node[]>(resolve => { finishOldOutline = resolve; });
    let releaseCurrentText: () => void = () => { throw new Error("Current text was not held"); };
    const currentText = new Promise<void>(resolve => { releaseCurrentText = resolve; });
    const oldDoc = await openFixture("structured-fixture.pdf");
    const currentDoc = await openFixture("structured-fixture.pdf");
    const oldLookup = vi.fn(() => oldOutline);
    const currentLookup = vi.fn(async (n: number) => { await currentText; return currentDoc.getPage(n); });
    h.openPdf.mockResolvedValueOnce(Object.assign(Object.create(oldDoc), { getOutline: oldLookup, destroy: () => oldDoc.destroy() }));
    h.openPdf.mockResolvedValueOnce(Object.assign(Object.create(currentDoc), {
      getOutline: async () => outline("Current PDF bookmark"), getPage: currentLookup, destroy: () => currentDoc.destroy(),
    }));
    const session = new ReaderSession();
    try {
      await session.openBytes(new Uint8Array([1]), "old.pdf");
      expect(oldLookup).toHaveBeenCalledOnce();
      await session.openBytes(new Uint8Array([2]), "current.pdf");
      await vi.waitFor(() => expect(currentLookup).toHaveBeenCalledOnce());
      finishOldOutline(outline("Previous PDF bookmark"));
      await tick();
      releaseCurrentText();
      await session.ensureModel();
      expect(session.state.outline).toEqual([expect.objectContaining({ title: "Current PDF bookmark", page: 1, source: "pdf" })]);
    } finally {
      session.close();
    }
  });

  it.each(["still loading", "failed"])("offers the embedded PDF outline when text extraction is %s", async state => {
    const pdf = textDoc([["Text on first page"], ["Text on second page"]]).doc;
    const { promise, resolve } = deferred<void>();
    const getPage = vi.fn(async (n: number) => {
      await promise;
      throw new Error(`Synthetic text extraction failure on page ${n}`);
    });
    const getOutline = async () => [
      { title: "Chapter on page two", dest: [1, { name: "Fit" }], items: [] },
    ];
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    const session = await openDoc({ ...pdf, getPage, getOutline });
    try {
      await vi.waitFor(() => expect(getPage).toHaveBeenCalledOnce());
      await vi.waitFor(() => expect(session.state.outline).toEqual([
        expect.objectContaining({ title: "Chapter on page two", page: 2, source: "pdf" }),
      ]));
      if (state === "failed") {
        resolve();
        await expect(session.ensureModel()).resolves.toBeNull();
      } else expect(session.state.extracted).toBe(0);
      expect(session.state.status).toBe("ready");
      expect(session.state.outline).toEqual([expect.objectContaining({ title: "Chapter on page two", page: 2, source: "pdf" })]);
      session.goto(2);
      expect(session.state.page).toBe(2);
    } finally {
      session.close();
      resolve();
      await tick();
      warn.mockRestore();
    }
  });

  it("keeps Find and Reflow usable while a bookmark destination is still loading", async () => {
    const pdf = textDoc([["A detailed paragraph with a searchable needle on the first page"], ["A second page with enough text to reflow"]]).doc;
    const destination = deferred<[number, { name: string }]>();
    const getDestination = vi.fn(() => destination.promise);
    const getOutline = async () => [{ title: "Second chapter", dest: "chapter-two", items: [] }];
    const session = await openDoc({ ...pdf, getOutline, getDestination });
    try {
      await vi.waitFor(() => expect(getDestination).toHaveBeenCalledWith("chapter-two"));
      await vi.waitFor(() => expect(session.state.extracted).toBe(2), { timeout: 300 });
      await expect(session.ensureModel()).resolves.toMatchObject({ pages: expect.any(Array) });
      expect(session.findInPages("needle", { matchCase: false, wholeWord: false })).toMatchObject({ searched: 2, hits: [expect.objectContaining({ page: 1 })] });
      expect(session.state.outline).not.toContainEqual(expect.objectContaining({ title: "Second chapter" }));
      destination.resolve([1, { name: "Fit" }]);
      await vi.waitFor(() => expect(session.state.outline).toEqual([
        expect.objectContaining({ title: "Second chapter", page: 2, source: "pdf" }),
      ]));
    } finally {
      destination.resolve([1, { name: "Fit" }]);
      session.close();
    }
  });

  it("marks a partial reading preview terminal when extraction stops", async () => {
    const pdf = textDoc(needlePages(24, 2)).doc;
    const bad = deferred<never>();
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    const session = await openDoc({ ...pdf, getPage: (n: number) => n === 11 ? bad.promise : pdf.getPage(n) });
    try {
      await vi.waitFor(() => expect(session.state.preview?.partial).toBe(true));
      const preview = session.state.preview;
      bad.reject(new Error("Synthetic unreadable page"));
      await expect(session.ensureModel()).resolves.toBeNull();
      expect(session.state).toMatchObject({ status: "ready", textFailed: true });
      expect(session.state.preview).toBe(preview);
      expect(session.findInPages("needle", any).searched).toBe(10);
      session.close();
      expect(session.state).toMatchObject({ status: "idle", textFailed: false, preview: null });
    } finally {
      session.close();
      warn.mockRestore();
    }
  });

  it("resumes at the saved page when the page count still matches, and a requested page wins", async () => {
    h.files.set(`${WORKSPACE}/docs/a.pdf`, fixture("two-column-fixture.pdf"));
    h.openPdf.mockImplementation(() => openFixture("two-column-fixture.pdf"));
    h.library.push({ path: "docs/a.pdf", page: 1, pages: 1 }, { path: "docs/other.pdf", page: 9, pages: 20 });
    const s = new ReaderSession();
    expect((await s.openPath("docs/a.pdf")).page).toBe(1);
    h.library.splice(0, 1, { path: "docs/a.pdf", page: 7, pages: 30 }); // a different edition of the file: do not trust the old page
    expect((await new ReaderSession().openPath("docs/a.pdf")).page).toBe(1);
  });

  it("reopens a loading workspace PDF at the last requested page, without opening it twice", async () => {
    h.files.set(hostPath("docs/a.pdf"), fixture("viewer-fixture.pdf"));
    const doc = await openFixture("viewer-fixture.pdf");
    let finishLoading: () => void = () => { throw new Error("PDF loading was not held"); };
    h.openPdf.mockImplementationOnce(() => new Promise(resolve => { finishLoading = () => { resolve(doc); }; }));
    const s = new ReaderSession();
    try {
      const opening = s.openPath("docs/a.pdf", 2);
      await vi.waitFor(() => expect(h.openPdf).toHaveBeenCalledOnce());
      await s.openPath("docs/a.pdf", 3);
      await s.openPath("docs/a.pdf", 5);
      await s.openPath("docs/a.pdf");
      finishLoading();
      expect(await opening).toMatchObject({ status: "ready", page: 5 });
      expect(h.openPdf).toHaveBeenCalledOnce();
    } finally { s.close(); }
  });

  it("says when another program has replaced the open PDF, and opens it as it is now where the person was", async () => {
    const at = hostPath("docs/a.pdf");
    h.files.set(at, fixture("viewer-fixture.pdf"));
    h.openPdf.mockImplementation(() => openFixture("viewer-fixture.pdf"));
    h.cap.mockImplementation(async (_c: string, _o: string, a: { offset: number; length: number }) => ({ content: Buffer.from(h.files.get(at) ?? "", "base64").subarray(a.offset, a.offset + a.length).toString("base64") }));
    h.context = { workspace: "ws" };
    h.stat = Buffer.from(must(h.files.get(at)), "base64").length;
    const s = new ReaderSession();
    try {
      await s.openPath("docs/a.pdf", 3);
      const { generation } = s.state;
      expect(await s.lookForChange()).toBe(false);
      // Only touched: the same bytes with another time on them.
      h.mtime = 9;
      expect(await s.lookForChange()).toBe(false);
      // Another file of the same length.
      const other = Buffer.from(must(h.files.get(at)), "base64"); other[other.length - 8] = 0x20;
      h.files.set(at, other.toString("base64"));
      const told = vi.fn(); s.subscribe(told);
      await s.openPath("docs/a.pdf"); // pressed in Files again
      await vi.waitFor(() => expect(s.changedOutside).toBe(true));
      expect(told).toHaveBeenCalled(); expect(s.state).toMatchObject({ generation, status: "ready", page: 3 });
      expect(await s.reopen()).toMatchObject({ generation: generation + 1, status: "ready", page: 3 });
      expect([s.changedOutside, await s.lookForChange(), s.replaced?.size]).toEqual([false, false, other.length]);
      // Being written just now, or not there: nothing is said of it.
      h.stat = 0; expect(await s.lookForChange()).toBe(false);
      h.stat = 77; expect(await s.lookForChange()).toBe(true);
    } finally { s.close(); }
  });
  it("answers an agent from the PDF as it is now, and two of its calls while one PDF opens", async () => {
    const at = hostPath("docs/a.pdf");
    h.files.set(at, fixture("long-fixture.pdf"));
    h.openPdf.mockImplementation(() => openFixture("long-fixture.pdf"));
    h.context = { workspace: "ws" };
    const s = new ReaderSession(), ui = { pickFile() {}, focusFind() {}, toggleReflow() {}, selectionText: () => "", gotoBlock: () => true, view: () => "page" as const, mode: () => "light" }, a = makeHandlers(s, ui);
    try {
      const [info, text] = await Promise.all([a["reader.info.v1"]({ path: "docs/a.pdf" }), a["reader.text.v1"]({ path: "docs/a.pdf" })]);
      expect([info.pageCount, text.pageCount]).toEqual([s.state.pages, s.state.pages]);
      s.goto(2);
      h.files.set(at, fixture("structured-fixture.pdf"));
      h.openPdf.mockImplementation(() => openFixture("structured-fixture.pdf"));
      const now = await a["reader.text.v1"]({ path: "docs/a.pdf" });
      expect(now.pageCount).not.toBe(info.pageCount);
      h.stat = 123;
      await expect(makeHandlers(s, { ...ui, filling: () => true })["reader.info.v1"]({})).rejects.toThrow("while the person fills it in");
    } finally { s.close(); }
  });

  it("keeps the requested workspace PDF page after entering its password", async () => {
    h.files.set(hostPath("docs/a.pdf"), fixture("viewer-fixture.pdf"));
    h.openPdf.mockRejectedValueOnce(new PdfPasswordError(false)).mockImplementationOnce(() => openFixture("viewer-fixture.pdf"));
    const s = new ReaderSession();
    try {
      expect(await s.openPath("docs/a.pdf", 4)).toMatchObject({ status: "password" });
      expect(await s.submitPassword("fixture")).toMatchObject({ status: "ready", page: 4 });
    } finally { s.close(); }
  });

  it("refuses to open a path outside the workspace or a non-PDF before reading anything", async () => {
    const s = new ReaderSession();
    await expect(s.openPath("../a.pdf")).rejects.toThrow(/leaves the active workspace/);
    await expect(s.openPath("a.txt")).rejects.toThrow(/not a PDF/);
    expect(h.openPdf).not.toHaveBeenCalled();
    expect(s.state.status).toBe("idle");
  });

  it.each(["workspace read fails", "file picker read fails", "file picker read succeeds"] as const)(
    "keeps the current PDF when an older open finishes: %s", async (outcome) => {
      let finish!: () => void;
      const currentBytes = Uint8Array.from(Buffer.from(fixture("structured-fixture.pdf"), "base64"));
      h.openPdf.mockImplementation(() => openFixture("structured-fixture.pdf"));
      const session = new ReaderSession();
      let old: ReturnType<ReaderSession["openPath"]>;
      if (outcome === "workspace read fails") {
        const read = vi.mocked(openWorkspaceBytes).mockImplementationOnce(() => new Promise((_resolve, reject) => {
          finish = () => reject(new Error("The original workspace PDF could not be read."));
        }));
        old = session.openPath("old.pdf");
        await vi.waitFor(() => expect(read).toHaveBeenCalled());
      } else {
        const read = new Promise<ArrayBuffer>((resolve, reject) => {
          finish = () => outcome === "file picker read succeeds" ? resolve(new Uint8Array([1, 2, 3]).buffer) : reject(new Error("Old file unavailable"));
        });
        old = session.openFile({ name: "old.pdf", arrayBuffer: () => read } as File);
      }
      await session.openBytes(currentBytes, "current.pdf");
      expect(session.state).toMatchObject({ name: "current.pdf", status: "ready" });
      const reopened = h.openPdf.mock.calls.length;
      finish();
      await old;
      expect(session.state).toMatchObject({ name: "current.pdf", status: "ready", error: "" });
      expect(session.wholeBytes()).toBe(currentBytes);
      expect(h.openPdf).toHaveBeenCalledTimes(reopened);
      session.close();
    },
  );

  it("does not read a different sibling PDF by trimming an incoming path", async () => {
    const requested = " report.pdf";
    const sibling = "report.pdf";
    h.files.set(hostPath(requested), Buffer.from([1]).toString("base64"));
    h.files.set(hostPath(sibling), Buffer.from([2]).toString("base64"));
    h.openPdf.mockResolvedValue(textDoc([["Synthetic document"]]).doc);
    const didRead = vi.fn();
    h.onRead = didRead;
    const s = new ReaderSession();
    try {
      await expect(s.openPath(requested)).rejects.toThrow(/starts or ends with whitespace/);
      expect(didRead).not.toHaveBeenCalled();
      expect(h.openPdf).not.toHaveBeenCalled();
      // A canonical host path preserves the leading space inside the actual PDF name.
      await expect(s.openPath(hostPath(requested))).resolves.toMatchObject({ status: "ready", path: requested });
      expect(h.openPdf).toHaveBeenCalledExactlyOnceWith(new Uint8Array([1]), undefined, expect.any(Function));
    } finally { s.close(); }
  });

  it("explains a file that is too big for host.fs and a file that is not there", async () => {
    h.files.set(`${WORKSPACE}/big.pdf`, "A".repeat(14_000_000)); // 10.5 MB once decoded
    h.cap.mockRejectedValueOnce(Object.assign(new Error("file is larger than 10 MB"), { code: "invalid_input" }));
    const s = new ReaderSession();
    expect((await s.openPath("big.pdf")).status).toBe("error");
    expect(s.state.error).toMatch(/larger than 10 MB/);
    expect((await s.openPath("missing.pdf")).status).toBe("error");
    expect(s.state.error).toMatch(/not in the workspace any more/);
  });

  it("opens a big workspace PDF through host.fs range reads: pdf.js is handed a range source, never the whole file", async () => {
    const MIB = 1024 * 1024;
    h.files.set(`${WORKSPACE}/books/grokking.pdf`, "x"); // exists, but the whole-file read must not be used
    h.stat = 28 * MIB;
    h.cap.mockImplementation(async (_c: string, _op: string, a: { offset: number; length: number }) => ({ content: Buffer.alloc(a.length, 1).toString("base64") }));
    h.openPdf.mockImplementation(() => openFixture("structured-fixture.pdf"));
    const s = new ReaderSession();
    const st = await s.openPath("books/grokking.pdf");
    expect(st).toMatchObject({ status: "ready", transfer: "ranged" });
    const given = h.openPdf.mock.calls[0][0] as { length: number; initial: Uint8Array; read: unknown };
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

  it("a big PDF that stops being readable part of the way says so plainly, keeps the page, and opens again there", async () => {
    h.stat = 28 * 1024 * 1024;
    h.cap.mockImplementation(async (_c: string, _op: string, a: { length: number }) => ({ content: Buffer.alloc(a.length, 1).toString("base64") }));
    const report: ((e: unknown) => void)[] = [];
    h.openPdf.mockImplementation(async (_src: unknown, _pw: unknown, onErr: (e: unknown) => void) => { report.push(onErr); return openFixture("viewer-fixture.pdf"); });
    const s = new ReaderSession();
    await s.openPath("books/grokking.pdf");
    s.observe(3);
    // Another program saved a shorter file in its place: a slice comes back too short (ranged.ts).
    must(report[0])(new Error("short read at 8388608: 0 of 2097152 bytes"));
    expect(s.state).toMatchObject({ status: "error", error: "Part of grokking.pdf could not be read. Another program may have changed it. Open it again to go on at page 3." });
    expect([s.canRetryWorkspaceRead(s.state.generation), s.fileMissing()]).toEqual([true, false]);
    await vi.waitFor(() => expect(h.saved.at(-1)).toMatchObject({ path: "books/grokking.pdf", page: 3 }));
    await s.retryWorkspaceRead(s.state.generation);
    expect(s.state).toMatchObject({ status: "ready", page: 3 });
    // Deleted meanwhile: it can be looked for.
    must(report[1])(Object.assign(new Error("no such file"), { code: "not_found" }));
    expect([s.state.status, s.fileMissing()]).toEqual(["error", true]);
  });

  it("asks for a password, accepts a retry, and reports a wrong one as a retry", async () => {
    h.files.set(`${WORKSPACE}/locked.pdf`, fixture("structured-fixture.pdf"));
    h.openPdf.mockRejectedValueOnce(new PdfPasswordError(false));
    const s = new ReaderSession();
    expect((await s.openPath("locked.pdf")).status).toBe("password");
    h.openPdf.mockRejectedValueOnce(new PdfPasswordError(true));
    expect(await s.submitPassword("nope")).toMatchObject({ status: "password", passwordRetry: true });
    h.openPdf.mockImplementationOnce(() => openFixture("structured-fixture.pdf"));
    expect((await s.submitPassword("right")).status).toBe("ready");
    expect(h.openPdf).toHaveBeenLastCalledWith(expect.any(Uint8Array), "right", expect.any(Function));
  });

  it("keeps what a PDF with a password says of itself behind it: it goes by its file's name", async () => {
    h.files.set(`${WORKSPACE}/locked.pdf`, fixture("structured-fixture.pdf"));
    const s = new ReaderSession();
    h.openPdf.mockRejectedValueOnce(new PdfPasswordError(false));
    await s.openPath("locked.pdf");
    h.openPdf.mockImplementationOnce(() => openFixture("structured-fixture.pdf"));
    await s.submitPassword("right"); await s.ensureModel(); await s.flushSave();
    expect(s.locked).toBe(true);
    expect(s.state.title).toBe("locked");
    expect(h.saved.at(-1)).toMatchObject({ path: "locked.pdf", title: "locked" });
    // The same file without a password has its own title.
    h.files.set(`${WORKSPACE}/open.pdf`, fixture("structured-fixture.pdf"));
    h.openPdf.mockImplementationOnce(() => openFixture("structured-fixture.pdf"));
    await s.openPath("open.pdf"); await s.ensureModel();
    expect([s.locked, s.state.title]).toEqual([false, "Structured Reflow Fixture"]);
  });

  it("a damaged file is an error in plain words", async () => {
    h.files.set(`${WORKSPACE}/bad.pdf`, Buffer.from("not a pdf").toString("base64"));
    h.openPdf.mockRejectedValueOnce(new Error("Invalid PDF structure."));
    const s = new ReaderSession();
    expect((await s.openPath("bad.pdf")).status).toBe("error");
    expect(s.state.error).toMatch(/could not be opened as a PDF/);
    await expect(s.ensureModel()).resolves.toBeNull();
  });

  it.each([
    ["", "This file is empty."],
    ["<!DOCTYPE html><html>Sign in</html>", "This file is a web page, not a PDF."],
    ["%PDF-1.7\nhalf of it", "This PDF could not be opened."],
  ])("says what a file that is no PDF is (%j), and opens it again once a good copy is in its place", async (content, said) => {
    h.files.set(`${WORKSPACE}/bad.pdf`, Buffer.from(content).toString("base64"));
    h.openPdf.mockRejectedValueOnce(new Error("Invalid PDF structure."));
    const s = new ReaderSession();
    await s.openPath("bad.pdf");
    expect(s.state.error.startsWith(said)).toBe(true);
    expect(s.state.error).toContain("Get bad.pdf again, then open it.");
    expect(s.fileMissing()).toBe(false);
    h.files.set(`${WORKSPACE}/bad.pdf`, fixture("structured-fixture.pdf"));
    h.openPdf.mockImplementationOnce(() => openFixture("structured-fixture.pdf"));
    expect((await s.retryWorkspaceRead(s.state.generation))?.status).toBe("ready");
  });

  it("opening another document drops the first one's work: waiters get null, and no stale state lands", async () => {
    h.files.set(`${WORKSPACE}/a.pdf`, fixture("structured-fixture.pdf"));
    h.files.set(`${WORKSPACE}/b.pdf`, fixture("two-column-fixture.pdf"));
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
    h.files.set(`${WORKSPACE}/a.pdf`, fixture("structured-fixture.pdf"));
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
    h.files.set(`${WORKSPACE}/a.pdf`, fixture("structured-fixture.pdf"));
    h.files.set(`${WORKSPACE}/b.pdf`, fixture("two-column-fixture.pdf"));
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

  it("does not send a rotation it does not know: an explicit page open leaves stored rotation alone until the person rotates", async () => {
    h.files.set(`${WORKSPACE}/a.pdf`, fixture("two-column-fixture.pdf"));
    h.openPdf.mockImplementation(() => openFixture("two-column-fixture.pdf"));
    h.libraryFails = true;
    const s = new ReaderSession();
    await s.openPath("a.pdf", 1);
    await new Promise((r) => setTimeout(r, 20)); // the first save after opening
    expect(h.saved.at(-1)).toBeDefined();
    expect(h.saved.at(-1)).not.toHaveProperty("rotation");
    h.saved.length = 0;
    s.setRotation(90);
    await new Promise((r) => setTimeout(r, 1500));
    expect(h.saved.at(-1)).toMatchObject({ path: "a.pdf", rotation: 90 });
  }, 10_000);
});

/**
 * A fake document whose page n has the lines `pages[n - 1]`. Until `release(n)` is called, page n's text read waits,
 * so a test decides how far extraction has got. Every page is let through from the start unless `held`.
 */
function textDoc(pages: string[][], opts: { held?: boolean } = {}) {
  const open = new Set<number>(opts.held ? [] : pages.map((_, i) => i + 1));
  const waiting = new Map<number, () => void>();
  const reads: number[] = [];
  const page = (n: number) => ({
    pageNumber: n, rotate: 0,
    commonObjs: { has: () => false, get: () => ({}) },
    getViewport: () => ({ width: 612, height: 792, scale: 1, rotation: 0 }),
    getTextContent: async () => {
      if (!open.has(n)) await new Promise<void>((r) => waiting.set(n, r));
      reads.push(n);
      return { items: pages[n - 1].map((str, i) => ({ str, transform: [12, 0, 0, 12, 72, 700 - 14 * i], width: 6 * str.length, fontName: "f", hasEOL: true })), styles: {} };
    },
    cleanup: () => {},
  });
  const doc = { numPages: pages.length, getPage: async (n: number) => page(n), getPageLabels: async () => null, getOutline: async () => null, getMetadata: async () => ({ info: {} }), destroy: async () => {} };
  const release = (...ns: number[]) => { for (const n of ns) { open.add(n); waiting.get(n)?.(); waiting.delete(n); } };
  return { doc, reads, release };
}
const any: { matchCase: boolean; wholeWord: boolean } = { matchCase: false, wholeWord: false };
const openDoc = async (doc: unknown, name = "doc.pdf") => {
  h.openPdf.mockImplementationOnce(async () => doc);
  const s = new ReaderSession();
  await s.openFile({ name, arrayBuffer: async () => new ArrayBuffer(8) } as unknown as File);
  return s;
};
/** Waits (bounded) until `n` pages have their text recorded; the empty query reads `searched` without scanning. */
const untilSearched = async (s: ReaderSession, n: number) => {
  for (let i = 0; i < 200 && s.findInPages("", any).searched < n; i++) await tick();
  expect(s.findInPages("", any).searched).toBe(n);
};
/** `count` pages of `per` matches of "needle" each: one line per match, so a page's matches are its lines. */
const needlePages = (count: number, per: number) => Array.from({ length: count }, (_, p) => Array.from({ length: per }, (_, i) => `needle ${p + 1}.${i}`));
const scans = () => vi.mocked(findInItems).mock.calls.length;

describe("ReaderSession.findInPages", () => {
  beforeEach(() => vi.mocked(findInItems).mockClear());

  it("finds a query in the pages read, in page order then match order, and says how many pages were searched", async () => {
    const { doc } = textDoc([["Alpha needle one"], ["nothing here"], ["needle two", "and a Needle again"]]);
    const s = await openDoc(doc);
    await s.ensureModel();
    const r = s.findInPages("needle", any);
    expect(r).toMatchObject({ searched: 3, total: 3, truncated: false });
    expect(r.hits.map((x) => [x.page, x.ordinal])).toEqual([[1, 0], [3, 0], [3, 1]]);
    expect(must(r.hits[0]).snippet).toContain("needle");
  });

  it("passes match case and whole word on to the page search", async () => {
    const { doc } = textDoc([["needles and a Needle"]]);
    const s = await openDoc(doc);
    await s.ensureModel();
    expect(s.findInPages("needle", any).hits).toHaveLength(2);
    expect(s.findInPages("needle", { matchCase: true, wholeWord: false }).hits).toHaveLength(1);
    expect(s.findInPages("needle", { matchCase: false, wholeWord: true }).hits).toHaveLength(1);
    expect(s.findInPages("Needle", { matchCase: true, wholeWord: true }).hits.map((x) => x.ordinal)).toEqual([0]);
  });

  it("answers with nothing when no document is open, and nothing once the document is closed", async () => {
    expect(new ReaderSession().findInPages("needle", any)).toEqual({ hits: [], searched: 0, total: 0, truncated: false });
    const { doc } = textDoc([["needle"]]);
    const s = await openDoc(doc);
    await s.ensureModel();
    expect(s.findInPages("needle", any).hits).toHaveLength(1);
    s.close();
    expect(s.findInPages("needle", any)).toEqual({ hits: [], searched: 0, total: 0, truncated: false });
  });

  it("reports the pages searched while the book is still being read", async () => {
    const { doc, release } = textDoc([["needle"], ["needle"], ["needle"]], { held: true });
    const s = await openDoc(doc);
    release(1);
    await untilSearched(s, 1);
    expect(s.findInPages("needle", any)).toMatchObject({ searched: 1, total: 3, hits: [{ page: 1, ordinal: 0 }] });
    release(2, 3);
    await s.ensureModel();
    expect(s.findInPages("needle", any).hits.map((x) => x.page)).toEqual([1, 2, 3]);
  });

  it("returns 500 hits untruncated for 500 matches, and 500 truncated for 501", async () => {
    expect(MAX_PAGE_HITS).toBe(500);
    const exact = await openDoc(textDoc(needlePages(5, 100)).doc);
    await exact.ensureModel();
    const r500 = exact.findInPages("needle", any);
    expect(r500.hits).toHaveLength(500);
    expect(r500.truncated).toBe(false);
    const over = await openDoc(textDoc([...needlePages(5, 100), ["needle"]]).doc);
    await over.ensureModel();
    const r501 = over.findInPages("needle", any);
    expect(r501.hits).toHaveLength(500);
    expect(r501.truncated).toBe(true);
    expect(r501.hits.at(-1)).toMatchObject({ page: 5, ordinal: 99 });
  });

  it("finds nothing for an empty or all-space query but still says how far reading got, and never throws", async () => {
    const s = await openDoc(textDoc([["needle"], ["needle"]]).doc);
    await s.ensureModel();
    for (const q of ["", " ", "\t\n  "]) expect(s.findInPages(q, any)).toEqual({ hits: [], searched: 2, total: 2, truncated: false });
    expect(scans()).toBe(0);
    for (const [q, o] of [[null, any], [undefined, any], [42, any], ["needle", null], ["needle", undefined], ["needle", { matchCase: "yes" }]] as const) {
      expect(() => s.findInPages(q as unknown as string, o as unknown as typeof any)).not.toThrow();
    }
    expect(s.findInPages("needle", null as unknown as typeof any).hits).toHaveLength(2);
  });

  it("gives hits in page order when pages are read out of order", async () => {
    // Saved at page 4 of 5, so extraction does not read 1..5 (it starts at 4).
    h.files.set(`${WORKSPACE}/b.pdf`, Buffer.from("%PDF-").toString("base64"));
    h.library.push({ path: "b.pdf", page: 4, pages: 5 });
    const { doc, reads } = textDoc(needlePages(5, 2));
    h.openPdf.mockImplementationOnce(async () => doc);
    const s = new ReaderSession();
    await s.openPath("b.pdf");
    await s.ensureModel();
    expect(reads).not.toEqual([1, 2, 3, 4, 5]);
    expect(s.findInPages("needle", any).hits.map((x) => `${x.page}.${x.ordinal}`)).toEqual(["1.0", "1.1", "2.0", "2.1", "3.0", "3.1", "4.0", "4.1", "5.0", "5.1"]);
  });

  it("asked again with the same query, scans only the pages recorded since, and their hits take their place in page order", async () => {
    h.files.set(`${WORKSPACE}/c.pdf`, Buffer.from("%PDF-").toString("base64"));
    h.library.push({ path: "c.pdf", page: 3, pages: 4 }); // reads 3, 2, 4, 1
    const { doc, release } = textDoc(needlePages(4, 1), { held: true });
    h.openPdf.mockImplementationOnce(async () => doc);
    const s = new ReaderSession();
    await s.openPath("c.pdf");
    release(3, 2);
    await untilSearched(s, 2);
    expect(s.findInPages("needle", any).hits.map((x) => x.page)).toEqual([2, 3]);
    expect(scans()).toBe(2);
    expect(s.findInPages("needle", any).hits.map((x) => x.page)).toEqual([2, 3]);
    expect(scans()).toBe(2); // nothing new: nothing scanned
    release(4, 1);
    await s.ensureModel();
    expect(s.findInPages("needle", any).hits.map((x) => x.page)).toEqual([1, 2, 3, 4]);
    expect(scans()).toBe(4); // only pages 4 and 1
  });

  it("starts again for a different query or different options", async () => {
    const s = await openDoc(textDoc(needlePages(3, 1)).doc);
    await s.ensureModel();
    s.findInPages("needle", any);
    expect(scans()).toBe(3);
    s.findInPages("needle", { matchCase: true, wholeWord: false });
    expect(scans()).toBe(6);
    s.findInPages("needle", { matchCase: true, wholeWord: true });
    expect(scans()).toBe(9);
    s.findInPages("needl", { matchCase: true, wholeWord: true });
    expect(scans()).toBe(12);
    s.findInPages("needl", { matchCase: true, wholeWord: true });
    expect(scans()).toBe(12);
  });

  it("stops scanning once the cap is passed, and keeps only what could still be returned", async () => {
    // 10 pages of 100 matches: 600 matches are known after page 6, so pages 7 to 10 are never scanned.
    const s = await openDoc(textDoc(needlePages(10, 100)).doc);
    await s.ensureModel();
    const r = s.findInPages("needle", any);
    expect(r).toMatchObject({ searched: 10, total: 10, truncated: true });
    expect(r.hits).toHaveLength(500);
    expect(scans()).toBe(6);
    expect(s.findInPages("needle", any).hits).toEqual(r.hits);
    expect(scans()).toBe(6);
    const kept = (s as unknown as { findMemo: { pages: Map<number, { count: number; hits: unknown[] }> } }).findMemo.pages;
    expect([...kept.keys()]).toEqual([1, 2, 3, 4, 5, 6]);
    expect([...kept.values()].reduce((n, p) => n + p.hits.length, 0)).toBe(500);
    expect(kept.get(6)!.hits).toHaveLength(0);
  });

  it("drops what it kept of pages beyond the stop page when an earlier page arrives and passes the cap", async () => {
    // Saved at page 3 of 4, so pages are read 3, 2, 4, 1. Page 1 holds 400 matches, the others 100 each.
    h.files.set(`${WORKSPACE}/k.pdf`, Buffer.from("%PDF-").toString("base64"));
    h.library.push({ path: "k.pdf", page: 3, pages: 4 });
    const { doc, release } = textDoc([...needlePages(1, 400), ...needlePages(4, 100).slice(1)], { held: true });
    h.openPdf.mockImplementationOnce(async () => doc);
    const s = new ReaderSession();
    await s.openPath("k.pdf");
    release(3, 2, 4);
    await untilSearched(s, 3);
    expect(s.findInPages("needle", any).truncated).toBe(false);
    const memo = () => (s as unknown as { findMemo: { pages: Map<number, unknown> } }).findMemo.pages;
    expect([...memo().keys()]).toEqual([2, 3, 4]);
    release(1);
    await s.ensureModel();
    expect(s.findInPages("needle", any)).toMatchObject({ truncated: true });
    // 400 + 100 + 100 passes 500 at page 3: page 4 can never be returned, so what was kept of it goes.
    expect([...memo().keys()]).toEqual([1, 2, 3]);
  });

  it("does not hold every match of a one-letter query on a long book", async () => {
    // Pages of 600 lines "needle p.i": "e" matches 3 times a line, 1 800 times a page, so page 1 alone passes the cap.
    const s = await openDoc(textDoc(needlePages(3, 600)).doc);
    await s.ensureModel();
    const r = s.findInPages("e", any);
    expect(r.truncated).toBe(true);
    expect(r.hits).toHaveLength(500);
    const kept = (s as unknown as { findMemo: { pages: Map<number, { hits: unknown[] }> } }).findMemo.pages;
    expect([...kept.values()].reduce((n, p) => n + p.hits.length, 0)).toBe(500);
    expect(scans()).toBe(1);
  });

  it("never shows a first document's hits for a second one, even while the first is still being read", async () => {
    const first = textDoc([["needle from the first"], ["alpha needle from the first"]], { held: true });
    const second = textDoc([["needle from the second"]]);
    h.openPdf.mockImplementationOnce(async () => first.doc).mockImplementationOnce(async () => second.doc);
    const s = new ReaderSession();
    await s.openFile({ name: "one.pdf", arrayBuffer: async () => new ArrayBuffer(8) } as unknown as File);
    first.release(1);
    await untilSearched(s, 1);
    expect(s.findInPages("needle", any).hits[0].snippet).toContain("first");
    await s.openFile({ name: "two.pdf", arrayBuffer: async () => new ArrayBuffer(8) } as unknown as File);
    first.release(2); // the first document's extraction resumes after the second opened
    await s.ensureModel();
    for (let i = 0; i < 5; i++) await tick();
    expect(s.findInPages("alpha", any)).toEqual({ hits: [], searched: 1, total: 1, truncated: false });
    const r = s.findInPages("needle", any);
    expect(r.hits).toHaveLength(1);
    expect(r.hits[0].snippet).toContain("second");
  });
});

/** A promise the test settles. */
function deferred<T>() {
  let resolve!: (v: T) => void, reject!: (e: unknown) => void;
  const promise = new Promise<T>((res, rej) => { resolve = res; reject = rej; });
  return { promise, resolve, reject };
}
/** A fake document whose metadata and pages answer as the test says; `textDoc`'s otherwise. */
function propsDoc(over: { getMetadata?: () => Promise<{ info?: Record<string, unknown> }>; getPage?: (n: number) => Promise<unknown> } = {}) {
  const { doc } = textDoc([["one"], ["two"]]);
  return { ...doc, ...over };
}
const rejection = async (p: Promise<unknown>) => { try { await p; } catch (e) { return e; } throw new Error("expected a rejection"); };

describe("ReaderSession: what the Properties sheet reads", () => {
  it("size() is the whole file's length, a ranged file's length, and null with no document open", async () => {
    const s = await openDoc(textDoc([["one"]]).doc);
    expect(s.size()).toBe(8);
    s.close();
    expect(s.size()).toBeNull();
    expect(new ReaderSession().size()).toBeNull();

    const MIB = 1024 * 1024;
    h.stat = 28 * MIB;
    h.cap.mockImplementation(async (_c: string, _op: string, a: { length: number }) => ({ content: Buffer.alloc(a.length, 1).toString("base64") }));
    h.openPdf.mockImplementation(() => openFixture("structured-fixture.pdf"));
    const r = new ReaderSession();
    await r.openPath("books/big.pdf");
    expect(r.state.transfer).toBe("ranged");
    expect(r.size()).toBe(28 * MIB);
  });

  it("properties() reads the info dictionary", async () => {
    const s = await openDoc(propsDoc({ getMetadata: async () => ({ info: { Title: "  On\u0000Reading ", Author: "Ann", PDFFormatVersion: "1.7", CreationDate: "D:2024" } }) }));
    expect(await s.properties()).toEqual({ title: "On Reading", author: "Ann", subject: "", keywords: "", creator: "", producer: "", created: new Date(Date.UTC(2024, 0, 1)), modified: null, pdfVersion: "1.7", createdCalendar: "2024" });
  });

  it("properties() distinguishes absent metadata from a failed read without closing the PDF", async () => {
    const empty = await openDoc(propsDoc({ getMetadata: async () => ({}) }));
    expect(await empty.properties()).toEqual({ title: "", author: "", subject: "", keywords: "", creator: "", producer: "", created: null, modified: null, pdfVersion: "" });
    const broken = await openDoc(propsDoc({ getMetadata: async () => { throw new Error("broken trailer"); } }));
    await expect(broken.properties()).rejects.toThrow("broken trailer");
    expect(broken.state.status).toBe("ready");
  });

  it("properties() rejects with an AbortError when another document opened before the answer, and rejects with none open", async () => {
    const late = deferred<{ info?: Record<string, unknown> }>();
    let calls = 0;
    const s = await openDoc(propsDoc({ getMetadata: () => (++calls === 1 ? Promise.resolve({ info: {} }) : late.promise) })); // the first call is the title read at open
    const asked = s.properties();
    h.openPdf.mockImplementationOnce(async () => propsDoc());
    await s.openFile({ name: "two.pdf", arrayBuffer: async () => new ArrayBuffer(8) } as unknown as File);
    late.resolve({ info: { Title: "the first document's" } });
    expect(await rejection(asked)).toMatchObject({ name: "AbortError" });

    const closed = deferred<{ info?: Record<string, unknown> }>();
    calls = 0;
    const t = await openDoc(propsDoc({ getMetadata: () => (++calls === 1 ? Promise.resolve({ info: {} }) : closed.promise) }));
    const asked2 = t.properties();
    t.close();
    closed.resolve({ info: {} });
    expect(await rejection(asked2)).toMatchObject({ name: "AbortError" });

    expect(await rejection(new ReaderSession().properties())).toBeInstanceOf(Error);
  });

  it("pageSize() is the page's size in points with its own /Rotate applied", async () => {
    h.openPdf.mockImplementationOnce(() => openFixture("viewer-fixture.pdf"));
    const s = new ReaderSession();
    await s.openFile({ name: "viewer.pdf", arrayBuffer: async () => new ArrayBuffer(8) } as unknown as File);
    expect(await s.pageSize(1)).toEqual({ w: 612, h: 792 });
    expect(await s.pageSize(2)).toEqual({ w: 792, h: 612 });
    expect(await s.pageSize(3)).toEqual({ w: 792, h: 612 }); // a 612 × 792 page with /Rotate 90
    s.setRotation(90); // the reader's turn is a view setting, not the page's size
    expect(await s.pageSize(1)).toEqual({ w: 612, h: 792 });
  });

  it("pageSize() is null for a page that cannot be read, and with no document open", async () => {
    const s = await openDoc(propsDoc({ getPage: async () => { throw new Error("bad page"); } }));
    expect(await s.pageSize(1)).toBeNull();
    expect(await new ReaderSession().pageSize(1)).toBeNull();
  });

  it("pageSize() rejects with an AbortError when another document opened before the answer", async () => {
    const late = deferred<unknown>();
    const s = await openDoc(propsDoc({ getPage: () => late.promise }));
    const asked = s.pageSize(1);
    h.openPdf.mockImplementationOnce(async () => propsDoc());
    await s.openFile({ name: "two.pdf", arrayBuffer: async () => new ArrayBuffer(8) } as unknown as File);
    late.resolve(await propsDoc().getPage(1)); // a whole page, so the first document's background read can finish too
    expect(await rejection(asked)).toMatchObject({ name: "AbortError" });
  });
});

/**
 * A range source over known bytes whose reads wait until the test settles them (or settle at once with `auto`). `fail`
 * makes the reads reject with that error; `short` drops that many bytes from the end of the last slice.
 */
function fakeSource(length: number) {
  const data = new Uint8Array(length);
  for (let i = 0; i < length; i++) data[i] = (i * 31 + 7) & 255;
  const asks: { begin: number; end: number; settle: () => void }[] = [];
  const f = { data, asks, auto: false, fail: null as unknown, short: 0, inFlight: 0, maxInFlight: 0, source: null as unknown as RangeSource };
  f.source = {
    length, initial: data.subarray(0, SLICE_BYTES), reads: 0,
    read(begin: number, end: number) {
      const e = Math.min(end, length);
      f.inFlight++; f.maxInFlight = Math.max(f.maxInFlight, f.inFlight);
      return new Promise<Uint8Array>((resolve, reject) => {
        const settle = () => {
          f.inFlight--;
          if (f.fail) reject(f.fail); else resolve(data.slice(begin, e === length ? e - f.short : e));
        };
        asks.push({ begin, end: e, settle });
        if (f.auto) settle();
      });
    },
  };
  return f;
}
const openRanged = async (f: ReturnType<typeof fakeSource>) => {
  vi.mocked(openWorkspaceBytes).mockResolvedValueOnce({ kind: "ranged", source: f.source });
  h.stat = f.source.length;
  h.context = { workspace: "local:fixture" };
  h.openPdf.mockImplementationOnce(async () => propsDoc());
  const s = new ReaderSession();
  await s.openPath("books/big.pdf");
  expect(s.state.transfer).toBe("ranged");
  return s;
};
/** Settles the pending read and lets the session go on to its next step. */
const settle = async (f: ReturnType<typeof fakeSource>, i: number) => { f.asks[i].settle(); await tick(); };

describe("ReaderSession.bytes: every byte of the open file", () => {
  const TOTAL = Math.floor(2.5 * SLICE_BYTES);

  it("a file read whole resolves with the bytes it holds and one onProgress(total, total); none open rejects", async () => {
    const held = Uint8Array.from([37, 80, 68, 70, 45, 49, 46, 55, 10]);
    h.openPdf.mockImplementationOnce(async () => propsDoc());
    const s = new ReaderSession();
    await s.openBytes(held, "held.pdf");
    const progress: [number, number][] = [];
    expect(await s.bytes({ onProgress: (d, t) => progress.push([d, t]) })).toBe(held);
    expect(progress).toEqual([[9, 9]]);
    expect(await rejection(new ReaderSession().bytes())).toBeInstanceOf(Error);
    s.close();
    expect(await rejection(s.bytes())).toBeInstanceOf(Error);
  });

  it("a file read whole with an already-aborted signal rejects with an AbortError and calls no onProgress", async () => {
    h.openPdf.mockImplementationOnce(async () => propsDoc());
    const s = new ReaderSession();
    await s.openBytes(Uint8Array.from([37, 80, 68, 70]), "held.pdf");
    const progress = vi.fn();
    expect(await rejection(s.bytes({ signal: AbortSignal.abort(), onProgress: progress }))).toMatchObject({ name: "AbortError" });
    expect(progress).not.toHaveBeenCalled();
  });

  it("a ranged file is read one slice at a time, in order, with progress from (0, total) to (total, total)", async () => {
    const f = fakeSource(TOTAL);
    const s = await openRanged(f);
    const progress: [number, number][] = [];
    const all = s.bytes({ onProgress: (d, t) => progress.push([d, t]) });
    await tick();
    expect(f.asks.map((a) => [a.begin, a.end])).toEqual([[0, SLICE_BYTES]]); // the second is not asked for yet
    expect(progress).toEqual([[0, TOTAL]]);
    await settle(f, 0);
    expect(f.asks).toHaveLength(2);
    await settle(f, 1);
    expect(f.asks).toHaveLength(3);
    await settle(f, 2);
    const out = await all;
    expect(f.asks.map((a) => [a.begin, a.end])).toEqual([[0, SLICE_BYTES], [SLICE_BYTES, 2 * SLICE_BYTES], [2 * SLICE_BYTES, TOTAL]]);
    expect(f.maxInFlight).toBe(1);
    expect(out.length).toBe(TOTAL);
    expect(Buffer.compare(Buffer.from(out), Buffer.from(f.data))).toBe(0);
    expect(progress).toEqual([[0, TOTAL], [SLICE_BYTES, TOTAL], [2 * SLICE_BYTES, TOTAL], [TOTAL, TOTAL]]);
  });

  it("an already-aborted signal rejects with an AbortError and makes no read", async () => {
    const f = fakeSource(TOTAL);
    const s = await openRanged(f);
    const progress = vi.fn();
    expect(await rejection(s.bytes({ signal: AbortSignal.abort(), onProgress: progress }))).toMatchObject({ name: "AbortError" });
    expect(f.asks).toHaveLength(0);
    expect(progress).not.toHaveBeenCalled();
  });

  it("an abort during the second read rejects with an AbortError, with no third read and no later progress", async () => {
    const f = fakeSource(TOTAL);
    const s = await openRanged(f);
    const ctrl = new AbortController();
    const progress: [number, number][] = [];
    const stopped = rejection(s.bytes({ signal: ctrl.signal, onProgress: (d, t) => progress.push([d, t]) }));
    await tick();
    await settle(f, 0);
    expect(f.asks).toHaveLength(2);
    ctrl.abort();
    await settle(f, 1);
    expect(await stopped).toMatchObject({ name: "AbortError" });
    expect(f.asks).toHaveLength(2);
    expect(progress).toEqual([[0, TOTAL], [SLICE_BYTES, TOTAL]]);
  });

  it("another document opened, or the PDF closed, during a read rejects with an AbortError and reads no further", async () => {
    const f = fakeSource(TOTAL);
    const s = await openRanged(f);
    const stopped = rejection(s.bytes());
    await tick();
    h.openPdf.mockImplementationOnce(async () => propsDoc());
    await s.openFile({ name: "two.pdf", arrayBuffer: async () => new ArrayBuffer(8) } as unknown as File);
    await settle(f, 0);
    expect(await stopped).toMatchObject({ name: "AbortError" });
    expect(f.asks).toHaveLength(1);

    const g = fakeSource(TOTAL);
    const t = await openRanged(g);
    const stopped2 = rejection(t.bytes());
    await tick();
    t.close();
    await settle(g, 0);
    expect(await stopped2).toMatchObject({ name: "AbortError" });
    expect(g.asks).toHaveLength(1);
  });

  it("a slice that cannot be read rejects with its error, and a later call succeeds once the source reads again", async () => {
    const f = fakeSource(TOTAL);
    const s = await openRanged(f);
    f.auto = true;
    const broken = new Error("host.fs read failed");
    f.fail = broken;
    expect(await rejection(s.bytes())).toBe(broken);
    f.fail = null;
    const out = await s.bytes();
    expect(Buffer.compare(Buffer.from(out), Buffer.from(f.data))).toBe(0);
  });

  it("a source whose bytes come out short of its length rejects", async () => {
    const f = fakeSource(TOTAL);
    const s = await openRanged(f);
    f.auto = true;
    f.short = 1;
    expect(await rejection(s.bytes())).toBeInstanceOf(Error);
  });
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
    expect(e.opens).toBe(2); // One initial document and only the final replacement.
    expect(e.refused).toBe(0);
    expect(s.state).toMatchObject({ status: "ready", name: "c.pdf" });
  });

  it("keeps an unlocked PDF open when two password submissions arrive before repaint", async () => {
    const s = new ReaderSession();
    h.openPdf.mockImplementation(async (_source, password) => {
      if (password !== "correct-fixture") throw new PdfPasswordError(password !== undefined);
      return openFixture("structured-fixture.pdf");
    });
    try {
      expect((await s.openBytes(bytes(), "locked.pdf")).status).toBe("password");
      const first = s.submitPassword("correct-fixture");
      const duplicate = s.submitPassword("stale-fixture");
      await Promise.all([first, duplicate]);
      expect(s.state).toMatchObject({ status: "ready", name: "locked.pdf" });
      expect(h.openPdf.mock.calls.map(([, password]) => password)).toEqual([undefined, "correct-fixture"]);
    } finally {
      h.openPdf.mockReset();
      s.close();
    }
  });

  it("does not give a queued Reader password to a replacement PDF", async () => {
    const s = new ReaderSession();
    h.openPdf.mockRejectedValueOnce(new PdfPasswordError(false));
    h.openPdf.mockImplementation(() => openFixture("structured-fixture.pdf"));
    const locked = bytes(), replacement = bytes();
    expect((await s.openBytes(locked, "locked.pdf")).status).toBe("password");
    const old = s.submitPassword("synthetic-old-password");
    const next = s.openBytes(replacement, "replacement.pdf");
    await Promise.all([old, next]);
    expect(h.openPdf.mock.calls.map(([, password]) => password)).toEqual([undefined, undefined]);
    expect(h.openPdf.mock.calls[1]?.[0]).toBe(replacement);
    expect(s.state).toMatchObject({ status: "ready", name: "replacement.pdf" });
    s.close();
  });

  it("does not start parsing a queued PDF after it closes", async () => {
    const s = new ReaderSession();
    h.openPdf.mockImplementation(() => openFixture("structured-fixture.pdf"));
    const queued = s.openBytes(bytes(), "closed.pdf");
    s.close();
    await queued;
    expect(h.openPdf).not.toHaveBeenCalled();
    expect(s.state.status).toBe("idle");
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

describe("ReaderSession: the position is saved when a document is left", () => {
  const PAGED = "viewer-fixture.pdf"; // five pages
  const A = { workspace: "local:ws_a" };
  const put = (path: string, name: string) => h.files.set(`\${workspace}/${path}`, fixture(name));
  const saves = () => h.calls.filter((c) => c.name === "reader.progress.save.v1");
  /** A five-page workspace PDF, open and settled: read through, and the save that follows opening has landed and is forgotten. */
  const settled = async (path = "docs/a.pdf") => {
    put(path, PAGED);
    h.openPdf.mockImplementationOnce(() => openFixture(PAGED));
    const s = new ReaderSession();
    expect(await s.openPath(path)).toMatchObject({ status: "ready", path, pages: 5, page: 1 });
    await s.ensureModel();
    await vi.waitFor(() => expect(h.saved).toHaveLength(1));
    h.saved.length = 0; h.calls.length = 0;
    return s;
  };
  /** Runs `p` to its end under fake timers, a few milliseconds at a time. */
  const through = async <T>(p: Promise<T>) => {
    let done = false;
    void p.then(() => { done = true; }, () => { done = true; });
    for (let i = 0; i < 100 && !done; i++) await vi.advanceTimersByTimeAsync(5);
    return p;
  };

  it("does not overwrite a saved reading place when opening during a library lookup failure", async () => {
    const path = "docs/a.pdf";
    put(path, PAGED);
    h.openPdf.mockImplementation(() => openFixture(PAGED));
    h.library.push({ path, page: 4, pages: 5, rotation: 90 });
    h.onSave = record => { h.library[0].page = record.page; };
    h.libraryFails = true;
    const s = new ReaderSession();
    try {
      expect(await s.openPath(path)).toMatchObject({ status: "ready", page: 1 });
      s.close();
      await Promise.resolve();
      expect(h.library[0]?.page).toBe(4);
      expect(saves()).toEqual([]);
      h.libraryFails = false;
      expect(await s.openPath(path)).toMatchObject({ status: "ready", page: 4, rotation: 90 });
    } finally { s.close(); }
  });

  it("goes on in a project's PDF that is out of the recents, and does not write over its page when that can't be read", async () => {
    const path = "docs/a.pdf";
    put(path, PAGED);
    h.openPdf.mockImplementation(() => openFixture(PAGED));
    h.context = { workspace: "ws-a" };
    let busy = true;
    h.kv = { get: async (key) => { if (busy) throw new Error("busy"); return key === docKey(path) ? { path, title: "A", page: 4, pages: 5, progress: 0.8, updatedAt: 1, rotation: 90 } : undefined; } };
    const s = new ReaderSession();
    try {
      expect(await s.openPath(path)).toMatchObject({ status: "ready", page: 1 });
      s.close();
      await Promise.resolve();
      expect(saves()).toEqual([]);
      busy = false;
      expect(await s.openPath(path)).toMatchObject({ status: "ready", page: 4, rotation: 90 });
    } finally { s.close(); }
  });

  it.each([{ page:0, pages:5 }, { page:2.5, pages:5 }, { page:1, pages:0 }])("does not save a fallback over a malformed Reader resume record (%j)", async invalid => {
    const path = "docs/a.pdf";
    put(path, PAGED);
    h.openPdf.mockImplementation(() => openFixture(PAGED));
    h.library.push({ path, ...invalid });
    const s = new ReaderSession();
    try {
      const result = await s.openPath(path);
      s.close();
      await Promise.resolve();
      expect(saves()).toEqual([]);
      expect(result).toMatchObject({ status:"ready", page:1 });
      h.library.splice(0, 1, { path, page:4, pages:5, rotation:90 });
      expect(await s.openPath(path)).toMatchObject({ status:"ready", page:4, rotation:90 });
    } finally { s.close(); }
  });

  it.each(["invalid new document", "valid new document", "invalid current document"] as const)("does not save a provisional page for a Reader open request (%s)", async route => {
    const path = "docs/a.pdf";
    put(path, PAGED);
    h.openPdf.mockImplementation(() => openFixture(PAGED));
    h.library.push({ path, page:4, pages:5 });
    const s = new ReaderSession();
    const handlers = makeHandlers(s, {
      pickFile: () => {}, focusFind: () => {}, toggleReflow: () => {},
      selectionText: () => "", gotoBlock: () => false, view: () => "page", mode: () => "day",
    });
    try {
      if (route === "invalid current document") {
        await s.openPath(path);
        await tick();
        h.saved.length = 0;
      }
      const valid = route === "valid new document";
      const opening = handlers["reader.open.v1"]({ path, page:valid ? 2 : 6 });
      if (valid) await expect(opening).resolves.toMatchObject({ path, page:2 });
      else await expect(opening).rejects.toThrow("page 6 is not one of them");
      const page = s.state.page;
      await tick();
      s.close();
      await Promise.resolve();
      const writes = h.saved.map(record => (record as { page: number }).page);
      expect(writes).toEqual(valid ? [2] : route === "invalid current document" ? [] : [4]);
      expect(page).toBe(valid ? 2 : 4);
    } finally { s.close(); }
  });

  it("Close PDF saves a waiting page turn once, as the closed document's own place", async () => {
    const s = await settled();
    const title = s.state.title;
    vi.useFakeTimers();
    try {
      s.goto(3);
      s.close();
      expect(s.state).toMatchObject({ status: "idle", path: "" });
      await vi.advanceTimersByTimeAsync(5000);
      expect(h.saved).toEqual([{ path: "docs/a.pdf", page: 3, pages: 5, title, rotation: 0 }]); // the library was read, so "not turned" is known
      expect(saves()).toHaveLength(1);
    } finally { vi.useRealTimers(); }
  });

  it("several turns and scrolls before closing are one save, of the last place", async () => {
    const s = await settled();
    vi.useFakeTimers();
    try {
      s.goto(2);
      await vi.advanceTimersByTimeAsync(400);
      s.observe(4);
      await vi.advanceTimersByTimeAsync(400);
      s.goto(5);
      s.goto(5); // the same page again asks for nothing
      await vi.advanceTimersByTimeAsync(400);
      expect(saves()).toHaveLength(0); // still inside the wait
      s.close();
      await vi.advanceTimersByTimeAsync(5000);
      expect(h.saved).toMatchObject([{ path: "docs/a.pdf", page: 5, pages: 5 }]);
      expect(saves()).toHaveLength(1);
    } finally { vi.useRealTimers(); }
  });

  it("a place the timer already saved is not saved again by closing", async () => {
    const s = await settled();
    vi.useFakeTimers();
    try {
      s.goto(2);
      await vi.advanceTimersByTimeAsync(1200);
      expect(h.saved).toMatchObject([{ path: "docs/a.pdf", page: 2 }]);
      s.close();
      s.close(); // closing nothing
      await vi.advanceTimersByTimeAsync(5000);
      expect(saves()).toHaveLength(1);
    } finally { vi.useRealTimers(); }
  });

  it("opening another document saves the one being left, with its turn, and its timer never sees the new one", async () => {
    const s = await settled();
    const title = s.state.title;
    put("docs/b.pdf", "two-column-fixture.pdf");
    const b = await openFixture("two-column-fixture.pdf"); // loaded before the clock is faked
    h.openPdf.mockImplementationOnce(async () => b);
    vi.useFakeTimers();
    try {
      s.setRotation(90);
      s.goto(4);
      expect(await through(s.openPath("docs/b.pdf"))).toMatchObject({ status: "ready", path: "docs/b.pdf", pages: 1, page: 1 });
      await vi.advanceTimersByTimeAsync(5000);
      expect(h.saved.filter((x) => (x as { path: string }).path === "docs/a.pdf")).toEqual([{ path: "docs/a.pdf", page: 4, pages: 5, title, rotation: 90 }]);
      // b's own save after opening: its page and page count, and not the turn a was given
      const forB = h.saved.filter((x) => (x as { path: string }).path === "docs/b.pdf");
      expect(forB).toMatchObject([{ path: "docs/b.pdf", page: 1, pages: 1, rotation: 0 }]);
      expect(saves()).toHaveLength(2);
      expect(h.saved[0]).toMatchObject({ path: "docs/a.pdf" }); // the document left is saved first
    } finally { vi.useRealTimers(); }
  });

  it("a file picked from the computer is never saved: not when turned, closed, or replaced by a workspace PDF", async () => {
    h.openPdf.mockImplementationOnce(() => openFixture(PAGED));
    const s = new ReaderSession();
    expect(await s.openBytes(new Uint8Array(Buffer.from(fixture(PAGED), "base64")), "Local.pdf")).toMatchObject({ status: "ready", path: "", pages: 5 });
    await s.ensureModel();
    vi.useFakeTimers();
    try {
      s.goto(3);
      s.setRotation(180);
      s.close();
      await vi.advanceTimersByTimeAsync(5000);
      expect(h.calls).toEqual([]);
    } finally { vi.useRealTimers(); }
    h.openPdf.mockImplementationOnce(() => openFixture(PAGED));
    await s.openBytes(new Uint8Array(Buffer.from(fixture(PAGED), "base64")), "Local.pdf");
    s.goto(2);
    put("docs/a.pdf", "structured-fixture.pdf");
    h.openPdf.mockImplementationOnce(() => openFixture("structured-fixture.pdf"));
    await s.openPath("docs/a.pdf");
    await vi.waitFor(() => expect(h.saved).toHaveLength(1));
    expect(saves().map((c) => (c.input as { path: string }).path)).toEqual(["docs/a.pdf"]); // only the workspace PDF's own first save
  });

  it("closing a document that never became ready writes nothing", async () => {
    put("docs/a.pdf", PAGED);
    let arrive: (d: Awaited<ReturnType<typeof openFixture>>) => void = () => {};
    h.openPdf.mockImplementationOnce(() => new Promise((r) => { arrive = r; }));
    const s = new ReaderSession();
    const opening = s.openPath("docs/a.pdf");
    await vi.waitFor(() => expect(h.openPdf).toHaveBeenCalled());
    s.goto(3); // nothing is open to turn
    s.close();
    arrive(await openFixture(PAGED));
    await opening;
    await new Promise((r) => setTimeout(r, 30));
    expect(s.state).toMatchObject({ status: "idle", path: "" });
    expect(saves()).toHaveLength(0);
  });

  it("reads and saves in the workspace the document was opened in, wherever the person is by then", async () => {
    h.context = { ...A };
    h.library.push({ path: "docs/a.pdf", page: 2, pages: 5 });
    put("docs/a.pdf", PAGED);
    h.openPdf.mockImplementationOnce(() => openFixture(PAGED));
    const s = new ReaderSession();
    expect(await s.openPath("docs/a.pdf")).toMatchObject({ status: "ready", page: 2 });
    await s.ensureModel();
    await vi.waitFor(() => expect(h.saved).toHaveLength(1));
    expect(h.calls.map((c) => [c.name, c.opts])).toEqual([["reader.library.list.v1", { context: A }], ["reader.progress.save.v1", { context: A }]]);
    h.calls.length = 0; h.saved.length = 0;
    vi.useFakeTimers();
    try {
      s.goto(4);
      h.context.workspace = "local:ws_b"; // the person moves on; the session kept its own copy
      s.close();
      await vi.advanceTimersByTimeAsync(5000);
      expect(h.calls.map((c) => [c.name, c.input, c.opts])).toEqual([["reader.progress.save.v1", expect.objectContaining({ path: "docs/a.pdf", page: 4 }), { context: A }]]);
    } finally { vi.useRealTimers(); }
  });

  it("the same path in another workspace is another document: the one left is saved where it was opened, the new one where it is", async () => {
    h.context = { ...A };
    const s = await settled();
    put("docs/a.pdf", "structured-fixture.pdf");
    h.openPdf.mockImplementationOnce(() => openFixture("structured-fixture.pdf"));
    s.goto(5);
    h.context = { workspace: "local:ws_b" };
    expect(await s.openPath("docs/a.pdf")).toMatchObject({ status: "ready", pages: 1, page: 1 });
    await vi.waitFor(() => expect(h.saved).toHaveLength(2));
    expect(h.calls.map((c) => [c.name, (c.input as { page?: number }).page, c.opts])).toEqual([
      ["reader.progress.save.v1", 5, { context: A }],
      ["reader.library.list.v1", undefined, { context: { workspace: "local:ws_b" } }],
      ["reader.progress.save.v1", 1, { context: { workspace: "local:ws_b" } }],
    ]);
  });

  it("a harness that names no workspace is called as before: an action and its input, nothing beside them", async () => {
    const s = await settled();
    s.goto(2);
    s.close();
    await vi.waitFor(() => expect(h.saved).toHaveLength(1));
    expect(h.calls.map((c) => [c.name, c.args, c.opts])).toEqual([["reader.progress.save.v1", 2, undefined]]);
  });

  it("keeps no position for a document read while the workspace changed: no resume, no save", async () => {
    h.context = { ...A };
    h.library.push({ path: "docs/a.pdf", page: 3, pages: 5, rotation: 90 });
    put("docs/a.pdf", PAGED);
    h.openPdf.mockImplementationOnce(() => openFixture(PAGED));
    h.onRead = () => { h.context = { workspace: "local:ws_b" }; };
    const s = new ReaderSession();
    expect(await s.openPath("docs/a.pdf")).toMatchObject({ status: "ready", path: "docs/a.pdf", page: 1, rotation: 0 });
    await s.ensureModel();
    vi.useFakeTimers();
    try {
      s.goto(4);
      s.setRotation(180);
      await vi.advanceTimersByTimeAsync(5000);
      s.goto(2);
      s.close();
      await vi.advanceTimersByTimeAsync(5000);
      expect(h.calls).toEqual([]);
    } finally { vi.useRealTimers(); }
  });

  it.each([
    { situation: "same PDF", requested: undefined, newWorkspace: false, stampChanged: false, page: 4, rotation: 90 },
    { situation: "an explicit jump", requested: 2, newWorkspace: false, stampChanged: false, page: 2, rotation: 90 },
    { situation: "a different workspace", requested: undefined, newWorkspace: true, stampChanged: false, page: 1, rotation: 0 },
    { situation: "a changed file", requested: undefined, newWorkspace: false, stampChanged: true, page: 1, rotation: 0 },
  ])("reopens during a delayed save: $situation", async ({ requested, newWorkspace, stampChanged, page, rotation }) => {
    h.context = { ...A };
    const path = "docs/a.pdf";
    const s = await settled(path);
    let release: () => void = () => {};
    const held = new Promise<void>(resolve => { release = resolve; });
    h.onSave = (record) => saves().length === 1 && record.page === 4 ? held : undefined;
    h.library.push({ path, pages: 5, page: 1, rotation: 0 });
    try {
      s.goto(4);
      s.setRotation(90);
      s.close();
      await vi.waitFor(() => expect(saves()).toHaveLength(1));
      if (newWorkspace) h.context = { workspace: "local:ws_b" };
      if (stampChanged) h.stat = 12345;
      h.openPdf.mockImplementationOnce(() => openFixture(PAGED));
      expect(await s.openPath(path, requested)).toMatchObject({ status: "ready", page, rotation });
      expect(h.saved).toHaveLength(0); // reopening never waited for the acknowledgment
      release();
      await vi.waitFor(() => expect(h.saved).toHaveLength(2));
      expect(h.saved).toMatchObject([{ page: 4, rotation: 90 }, { page, rotation }]);
    } finally { release(); s.close(); }
  });

  it("a save still on its way is not overtaken by the one taken after it", async () => {
    const s = await settled();
    let land: () => void = () => {};
    h.onSave = (input) => (input.page === 2 ? new Promise<void>((r) => { land = r; }) : undefined);
    vi.useFakeTimers();
    try {
      s.goto(2);
      await vi.advanceTimersByTimeAsync(1200); // the timer's save leaves, and is held
      s.goto(3);
      s.close();
      await vi.advanceTimersByTimeAsync(5000);
      expect(saves().map((c) => (c.input as { page: number }).page)).toEqual([2]); // the later one waits its turn
      expect(h.saved).toEqual([]);
      land();
      await vi.advanceTimersByTimeAsync(10);
      expect(h.saved.map((x) => (x as { page: number }).page)).toEqual([2, 3]);
    } finally { vi.useRealTimers(); }
  });

  it("a save the host refuses is dropped: not sent again, not sent elsewhere, and the next document still saves", async () => {
    h.context = { ...A };
    const s = await settled();
    put("docs/b.pdf", "structured-fixture.pdf");
    h.openPdf.mockImplementationOnce(() => openFixture("structured-fixture.pdf"));
    h.onSave = (input) => { if (input.path === "docs/a.pdf") throw Object.assign(new Error("That action's workspace or project is no longer available."), { code: "forbidden" }); };
    s.goto(3);
    h.context = { workspace: "local:ws_b" };
    expect(await s.openPath("docs/b.pdf")).toMatchObject({ status: "ready", path: "docs/b.pdf" });
    await vi.waitFor(() => expect(h.saved).toHaveLength(1));
    await new Promise((r) => setTimeout(r, 30));
    expect(saves().map((c) => [(c.input as { path: string }).path, c.opts])).toEqual([
      ["docs/a.pdf", { context: A }],
      ["docs/b.pdf", { context: { workspace: "local:ws_b" } }],
    ]);
    expect(h.saved).toMatchObject([{ path: "docs/b.pdf", page: 1 }]);
  });
});
