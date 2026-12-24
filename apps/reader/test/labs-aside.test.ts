// Reading another PDF beside the open one (Labs, "What changed between two PDFs"): the open document is never replaced, the
// other is always closed, the next open waits for it, and an unwanted read stops.
import { beforeEach, describe, expect, it, vi } from "vitest";
import { bytesModel, openFixture } from "./pdf-node";
import { synthPages } from "./synth-pdf";

const h = vi.hoisted(() => ({ files: new Map<string, string>(), openPdf: vi.fn(), log: [] as string[], context: undefined as { workspace: string } | undefined }));
vi.mock("@mini/sdk", () => ({ mini: { get context() { return h.context; }, fs: {
  stat: async (p: string) => ({ kind: "file", size: Math.floor((h.files.get(p)?.length ?? 0) * 0.75), mtime: 1 }),
  read: async (p: string) => { if (!h.files.has(p)) throw Object.assign(new Error("file not found"), { code: "not_found" }); return h.files.get(p); },
}, typed: () => ({ call: async (name: string) => (name === "reader.library.list.v1" ? { documents: [] } : {}) }) } }));
vi.mock("../src/pdf", async (importOriginal) => ({ ...await importOriginal<typeof import("../src/pdf")>(), openPdf: h.openPdf }));
import { PdfPasswordError } from "../src/pdf";
import { ReaderSession } from "../src/session";

const put = (path: string, pages: (string[] | null)[]) => { h.files.set(`\${workspace}/${path}`, Buffer.from(synthPages(pages)).toString("base64")); };
const opened = async (bytes: Uint8Array, name: string) => {
  const { doc } = await bytesModel(bytes);
  h.log.push(`open ${name}`);
  const destroy = doc.destroy.bind(doc);
  doc.destroy = async () => { h.log.push(`close ${name}`); await destroy(); };
  return doc;
};
let n = 0;
beforeEach(() => { h.context = undefined; h.files.clear(); h.log.length = 0; n = 0; h.openPdf.mockReset().mockImplementation((b: Uint8Array) => opened(b, String(++n))); });
const reading = async () => {
  put("a.pdf", [["The open document has these words."]]);
  const s = new ReaderSession();
  await s.openPath("a.pdf");
  await s.ensureModel();
  return s;
};

describe("readAside", () => {
  it("reads the other PDF's text and closes it, with the open one untouched", async () => {
    const s = await reading(), before = s.state, doc = s.doc;
    put("b.pdf", [["The other version has other words."], ["Page two."]]);
    const progress: number[] = [];
    const model = await s.readAside({ path: "b.pdf" }, { onProgress: (d) => progress.push(d) });
    expect(model?.pages.map((p) => p.text)).toEqual(["The other version has other words.", "Page two."]);
    expect(progress).toEqual([1, 2]);
    expect(s.state).toBe(before);
    expect(s.doc).toBe(doc);
    expect(h.log).toEqual(["open 1", "open 2", "close 2"]);
  });
  it("reads a file from the computer, and answers null for a scan", async () => {
    const s = await reading();
    const file = (pages: (string[] | null)[]) => ({ name: "x.pdf", arrayBuffer: async () => { const b = synthPages(pages); return b.buffer.slice(b.byteOffset, b.byteOffset + b.byteLength); } }) as unknown as File;
    expect((await s.readAside({ file: file([["Words from the computer, enough of them."]]) }))?.text).toContain("from the computer");
    expect(await s.readAside({ file: file([null]) })).toBeNull();
  });
  it("says why it could not: a missing file, a damaged one, a password", async () => {
    const s = await reading();
    await expect(s.readAside({ path: "gone.pdf" })).rejects.toMatchObject({ code: "not_found" });
    await expect(s.readAside({ path: "../x.pdf" })).rejects.toThrow();
    put("b.pdf", [["x"]]);
    h.openPdf.mockRejectedValueOnce(new Error("Invalid PDF structure"));
    await expect(s.readAside({ path: "b.pdf" })).rejects.toThrow("This file could not be opened as a PDF.");
    h.openPdf.mockRejectedValueOnce(new PdfPasswordError(false));
    await expect(s.readAside({ path: "b.pdf" })).rejects.toBeInstanceOf(PdfPasswordError);
    // None of it stops the next read.
    expect(await s.readAside({ path: "a.pdf" })).not.toBeNull();
  });
  it("ends when another PDF is opened, which waits until the other one is closed", async () => {
    const s = await reading();
    put("b.pdf", Array.from({ length: 12 }, (_, i) => [`Page ${i + 1} of the other version.`]));
    put("c.pdf", [["A third document, opened meanwhile."]]);
    let next: Promise<unknown> | undefined;
    const aside = s.readAside({ path: "b.pdf" }, { onProgress: (d) => { if (d === 2) next = s.openPath("c.pdf"); } });
    await expect(aside).rejects.toMatchObject({ name: "AbortError" });
    await next;
    expect(s.state).toMatchObject({ status: "ready", path: "c.pdf" });
    // The open document closes, the other one closes, and only then the third opens.
    expect(h.log.at(-1)).toBe("open 3");
    expect(h.log.slice(0, -1)).toEqual(expect.arrayContaining(["close 1", "close 2"]));
  });
  it("ends when it is no longer wanted, and closes what it opened", async () => {
    const s = await reading();
    put("b.pdf", Array.from({ length: 12 }, (_, i) => [`Page ${i + 1} of the other version.`]));
    let stop = false;
    await expect(s.readAside({ path: "b.pdf" }, { isCancelled: () => stop, onProgress: (d) => { stop = d >= 3; } })).rejects.toMatchObject({ name: "AbortError" });
    expect(h.log).toEqual(["open 1", "open 2", "close 2"]);
    expect(s.state.status).toBe("ready");
  });
  it("ends when the person goes to another workspace, where the path is another file, unless the file came from the computer", async () => {
    h.context = { workspace: "w1" };
    const s = await reading();
    const pages = Array.from({ length: 6 }, (_, i) => [`Page ${i + 1} of the other version.`]);
    put("b.pdf", pages);
    const move = { onProgress: (d: number) => { if (d === 2) h.context = { workspace: "w2" }; } };
    await expect(s.readAside({ path: "b.pdf" }, move)).rejects.toMatchObject({ name: "AbortError" });
    expect(h.log.at(-1)).toBe("close 2");
    h.context = { workspace: "w1" };
    const bytes = synthPages(pages), file = { name: "b.pdf", arrayBuffer: async () => bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength) } as unknown as File;
    expect((await s.readAside({ file }, move))?.pages).toHaveLength(6);
  });
  it("reads nothing from the folder while the person has it taken back", async () => {
    const s = await reading();
    put("b.pdf", [["x"]]);
    s.folder.access({ lost: ["host.fs"], back: [] } as never);
    await expect(s.readAside({ path: "b.pdf" })).rejects.toThrow("b.pdf was not opened. It can be opened once access comes back.");
    expect(h.openPdf).toHaveBeenCalledTimes(1);
  });
  it("compares real PDFs set in different lines, and the fixtures clean against themselves", async () => {
    const { extractModel } = await import("../src/reading/extract");
    const { compareModels, summary } = await import("../src/labs/diff");
    const read = async (pages: string[][]) => (await bytesModel(synthPages(pages))).model;
    const older = await read([["The supplier shall deliver the goods to the", "customer within 30 days of each order it", "accepts."], ["The law of England governs this agreement."]]);
    const newer = await read([["The supplier shall deliver the goods", "to the customer within 45 days of each", "order it accepts."], ["The law of England governs this agreement."]]);
    if (!older || !newer) throw new Error("expected text");
    const c = await compareModels(older, newer);
    expect(summary(c, "newer")).toBe("1 change on 1 page");
    expect(c.changes[0]?.segments.filter((x) => x.kind !== "same")).toEqual([{ kind: "del", text: "30" }, { kind: "ins", text: "45" }]);
    for (const name of ["structured-fixture.pdf", "two-column-fixture.pdf"]) {
      const model = await extractModel(await openFixture(name));
      expect(model && (await compareModels(model, model))).toEqual({ changes: [], renumbered: 0, moved: 0 });
    }
  });
});
