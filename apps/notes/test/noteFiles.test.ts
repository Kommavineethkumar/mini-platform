// @vitest-environment happy-dom
// The view's side of export and import: handing a file to the frame's downloads, and reading picked files for the worker.
import { afterEach, describe, expect, it, vi } from "vitest";
import { MAX_TEXT } from "../src/core";
import { importSummary, readPicked, runImport, saveTextFile, type PickedFile } from "../src/noteFiles";
import type { ImportFile, ImportReport } from "../src/portable";

const enc = new TextEncoder();
const picked = (name: string, text: string | Uint8Array): PickedFile & { arrayBuffer: ReturnType<typeof vi.fn> } => {
  const bytes = typeof text === "string" ? enc.encode(text) : text;
  return { name, size: bytes.byteLength, arrayBuffer: vi.fn(async () => bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength) as ArrayBuffer) };
};

afterEach(() => { vi.restoreAllMocks(); });

describe("saving an exported file", () => {
  it("hands the text to the frame's downloads under the file's name", async () => {
    const blobs: Blob[] = [];
    const create = vi.spyOn(URL, "createObjectURL").mockImplementation((b) => { blobs.push(b as Blob); return "blob:notes-test"; });
    vi.spyOn(URL, "revokeObjectURL").mockImplementation(() => {});
    const clicked: { download: string; href: string }[] = [];
    vi.spyOn(HTMLAnchorElement.prototype, "click").mockImplementation(function (this: HTMLAnchorElement) { clicked.push({ download: this.download, href: this.href }); });
    expect(saveTextFile({ fileName: "Plan.md", mime: "text/markdown;charset=utf-8", text: "# Plan\n", title: "Plan" })).toBe(true);
    expect(create).toHaveBeenCalledTimes(1);
    expect(clicked).toEqual([{ download: "Plan.md", href: "blob:notes-test" }]);
    expect(blobs[0]?.type).toBe("text/markdown;charset=utf-8");
    expect(await blobs[0]?.text()).toBe("# Plan\n");
    expect(document.querySelector("a[download]")).toBeNull();
  });

  it("answers false when the frame refuses, and leaves nothing behind", () => {
    vi.spyOn(URL, "createObjectURL").mockImplementation(() => { throw new Error("refused"); });
    expect(saveTextFile({ fileName: "Plan.md", mime: "text/markdown", text: "x", title: "Plan" })).toBe(false);
    expect(document.querySelector("a[download]")).toBeNull();
  });
});

describe("reading picked files", () => {
  it("reads .md files as text, without a byte-order mark", async () => {
    const got = await readPicked([picked("a.md", "﻿# A\r\nbody"), picked("b.markdown", "# B")]);
    expect(got).toEqual({ files: [{ name: "a.md", text: "# A\r\nbody" }, { name: "b.markdown", text: "# B" }], skipped: [] });
  });

  it("reports a 50 MB file, a file of another type and an empty file without reading them", async () => {
    const huge = { name: "huge.md", size: 50 * 1024 * 1024, arrayBuffer: vi.fn(async () => { throw new Error("must not be read"); }) };
    const png = picked("photo.png", "x");
    const empty = picked("empty.md", "");
    const got = await readPicked([huge, png, empty]);
    expect(got.files).toEqual([]);
    expect(got.skipped).toEqual([
      { file: "huge.md", code: "too_long", reason: "Too long: a note holds up to 200,000 characters" },
      { file: "photo.png", code: "not_markdown", reason: "Not a Markdown file (.md)" },
      { file: "empty.md", code: "empty", reason: "The file is empty" },
    ]);
    for (const f of [huge, png, empty]) expect(f.arrayBuffer).not.toHaveBeenCalled();
  });

  it("reports a file that is not UTF-8 text, and one that could not be read", async () => {
    const latin1 = picked("café.md", new Uint8Array([0x63, 0x61, 0x66, 0xe9]));
    const gone = { name: "gone.md", size: 4, arrayBuffer: vi.fn(async () => { throw new Error("NotFoundError"); }) };
    expect((await readPicked([latin1, gone, picked("ok.md", "fine")]))).toEqual({
      files: [{ name: "ok.md", text: "fine" }],
      skipped: [
        { file: "café.md", code: "not_text", reason: "Not UTF-8 text. Save it as UTF-8 and import it again" },
        { file: "gone.md", code: "unreadable", reason: "Could not be read" },
      ],
    });
  });

  it("lets a file through that is within what a note holds in any script", async () => {
    const got = await readPicked([picked("wide.md", "日".repeat(MAX_TEXT))]);
    expect(got.skipped).toEqual([]);
    expect(got.files[0]?.text).toHaveLength(MAX_TEXT);
  });
});

describe("running an import", () => {
  const report = (files: ImportFile[]): ImportReport => ({ imported: files.map((f, i) => ({ file: f.name, id: `n_${i}`, title: f.name })), skipped: [] });

  it("sends a long pick in several calls and joins what each answered", async () => {
    const files = Array.from({ length: 45 }, (_, i) => picked(`f${i}.md`, `# ${i}`));
    const send = vi.fn(async (batch: ImportFile[]) => report(batch));
    const out = await runImport([picked("x.txt", "no"), ...files], send);
    expect(send.mock.calls.map((c) => c[0].length)).toEqual([20, 20, 5]);
    expect(out.report.imported.map((n) => n.file)).toEqual(files.map((f) => f.name));
    expect(out.report.skipped).toEqual([{ file: "x.txt", code: "not_markdown", reason: "Not a Markdown file (.md)" }]);
  });

  it("keeps each call within a size the worker takes at once", async () => {
    const big = "x".repeat(150_000);
    const send = vi.fn(async (batch: ImportFile[]) => report(batch));
    await runImport(Array.from({ length: 9 }, (_, i) => picked(`b${i}.md`, `# ${i}\n${big}`)), send);
    expect(send.mock.calls.map((c) => c[0].length)).toEqual([6, 3]);
  });

  it("when a call fails, names every file it held and every later one as not saved, and keeps what was saved", async () => {
    const files = Array.from({ length: 45 }, (_, i) => picked(`f${i}.md`, `# ${i}`));
    const send = vi.fn(async (batch: ImportFile[]) => { if (send.mock.calls.length === 2) throw new Error("Workspace changed; return to the original workspace to save."); return report(batch); });
    const out = await runImport(files, send, { explain: (e) => (e as Error).message });
    expect(send).toHaveBeenCalledTimes(2);
    expect(out.report.imported).toHaveLength(20);
    expect(out.report.skipped).toHaveLength(25);
    expect(out.report.skipped[0]).toEqual({ file: "f20.md", code: "not_saved", reason: "Not saved: Workspace changed; return to the original workspace to save." });
    expect(out.report.skipped[24]?.file).toBe("f44.md");
  });

  it("does not call the worker when no file could be read, and passes on a wish to keep copies", async () => {
    const send = vi.fn(async (batch: ImportFile[]) => report(batch));
    expect((await runImport([picked("x.png", "x")], send)).report).toEqual({ imported: [], skipped: [{ file: "x.png", code: "not_markdown", reason: "Not a Markdown file (.md)" }] });
    expect(send).not.toHaveBeenCalled();
    await runImport([picked("a.md", "# A")], send, { duplicates: "keep" });
    expect(send).toHaveBeenCalledWith([{ name: "a.md", text: "# A" }], "keep");
  });

  it("keeps the text of files skipped as already here, so the person can still ask for copies", async () => {
    const send = vi.fn(async (): Promise<ImportReport> => ({ imported: [], skipped: [{ file: "a.md", code: "duplicate", reason: "Already in Notes as “A”", existing: { id: "n_1", title: "A" } }] }));
    const out = await runImport([picked("a.md", "# A"), picked("b.png", "x")], send);
    expect(out.duplicates).toEqual([{ name: "a.md", text: "# A" }]);
  });

  it("offers no copy of a name two picked files share when only one of them was already here", async () => {
    const send = vi.fn(async (): Promise<ImportReport> => ({ imported: [{ file: "a.md", id: "n_2", title: "New" }], skipped: [{ file: "a.md", code: "duplicate", reason: "Already in Notes as “A”", existing: { id: "n_1", title: "A" } }] }));
    const out = await runImport([picked("a.md", "# A"), picked("a.md", "# New")], send);
    expect(out.report.skipped).toHaveLength(1);
    expect(out.duplicates).toEqual([]);
  });
});

describe("what an import says it did", () => {
  const r = (imported: number, skipped: number): ImportReport => ({
    imported: Array.from({ length: imported }, (_, i) => ({ file: `${i}.md`, id: `n_${i}`, title: "T" })),
    skipped: Array.from({ length: skipped }, (_, i) => ({ file: `s${i}.md`, code: "empty" as const, reason: "The file is empty" })),
  });
  it("counts notes and skipped files in plain words", () => {
    expect(importSummary(r(1, 0))).toEqual({ title: "Imported 1 note", sub: undefined });
    expect(importSummary(r(3, 2))).toEqual({ title: "Imported 3 notes", sub: "2 files were skipped" });
    expect(importSummary(r(0, 1))).toEqual({ title: "No notes were imported", sub: "1 file was skipped" });
  });
});
