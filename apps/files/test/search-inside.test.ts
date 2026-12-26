// "Search inside documents" (files.search.inside.v1): real small documents through Files' worker, what is said of those not read.
import { afterEach, describe, expect, it, vi } from "vitest";
import { bestPart, INSIDE } from "../src/words/searchWords";
import worker from "../src/worker";
import { fakeCtx } from "./fake-ctx";
import { book, deck, office, shape, word } from "./office-files";
import { INVOICE, line, pdfOf } from "./words-files";

type Ctx = ReturnType<typeof fakeCtx>;
const docx = (body: string) => office(word(body));
const word0 = (t: string) => docx(W(t));
const W = (t: string) => `<w:p><w:r><w:t>${t}</w:t></w:r></w:p>`;
const holding = (files: Record<string, Uint8Array | string>) => {
  const f = fakeCtx();
  Object.entries(files).forEach(([path, raw], i) => { f.files.set(path, { content: "", raw: Buffer.from(raw as Uint8Array), kind: "file", mtime: 100 + i }); });
  return f;
};
const look = (f: Ctx, words: string[], more: Record<string, unknown> = {}) => worker["files.search.inside.v1"]({ words, ...more } as never, f.ctx);
afterEach(() => { vi.useRealTimers(); });

describe("search inside documents", () => {
  it("finds words in a PDF, a Word file and slides, the ones with more of the words first", async () => {
    const f = holding({
      "Bills/scan 3.pdf": INVOICE(), "Home/lease.docx": docx(W("The lease ends in March.") + W("Two months of notice.")), "Talks/kickoff.pptx": office(deck([{ shapes: shape("title", ["Notice of the kickoff"]) }])),
    });
    const r = await look(f, ["LEASE", "notice"]);
    expect(r.results.map((x) => [x.path, x.words])).toEqual([["Home/lease.docx", ["lease", "notice"]], ["Talks/kickoff.pptx", ["notice"]]]);
    expect(r.results[0]?.snippet).toBe("The lease ends in March. Two months of notice.");
    expect(r).toMatchObject({ read: 3, missed: [], missedMore: 0, stopped: false });
    expect((await look(f, ["quay street"])).results).toMatchObject([{ path: "Bills/scan 3.pdf", mtime: 100 }]);
  });
  it("names what was not read and why, and never looks into a table, a picture, a closed file or Trash", async () => {
    const f = holding({
      "scan.pdf": pdfOf([[]]), "broken.docx": new Uint8Array([0x50, 0x4b, 3, 4, 1, 2, 3]), "old.doc": "Lease", "sums.xlsx": office(book([{ name: "Lease", rows: '<row r="1"><c r="A1"><v>1</v></c></row>' }])), "a.csv": "lease", "lease.png": "x",
      ".mini-trash/x/lease.docx": docx(W("lease")), "~$lease.docx": "x", "node_modules/p/lease.docx": docx(W("lease")), "ok.docx": docx(W("lease")),
    });
    const r = await look(f, ["lease"]);
    expect(r.results.map((x) => x.path)).toEqual(["ok.docx"]);
    expect(Object.fromEntries(r.missed.map((m) => [m.path, m.why]))).toEqual({
      "old.doc": expect.stringContaining("can't read this kind"), "scan.pdf": expect.stringContaining("may be a scan"), "broken.docx": expect.stringContaining("damaged"),
    });
  });
  it("stops at its time, with the newest read and the rest named", async () => {
    const f = holding(Object.fromEntries(Array.from({ length: 60 }, (_, i) => [`${i}.docx`, docx(W("lease"))])));
    vi.useFakeTimers({ toFake: ["Date"] });
    const cap = f.ctx.cap.bind(f.ctx);
    f.ctx.cap = (async (c: string, op: string, args: never) => { if (op === "read") vi.setSystemTime(Date.now() + 500); return cap(c as never, op as never, args); }) as never;
    const r = await look(f, ["lease"]);
    expect(r.read).toBeGreaterThan(0); expect(r.read).toBeLessThan(10);
    expect(r.results[0]?.path).toBe("59.docx");
    expect(r.missed).toHaveLength(INSIDE.missed); expect(r.missed[0]?.why).toMatch(/no time left/);
    expect(r.read + r.missed.length + r.missedMore).toBe(60);
  });
  it("reads small ones before large ones, whatever their age", async () => {
    const f = holding({ "small.docx": word0("lease"), "large.docx": office({ ...word(W("lease")), "word/media/a.bin": Array.from({ length: 90_000 }, (_, i) => (i * 2654435761) >>> 0).join() }) });
    await look(f, ["lease"]);
    expect(f.files.get("large.docx")?.raw?.length).toBeGreaterThan(INSIDE.small);
    expect([...new Set(f.calls.filter((c) => c.op === "read").map((c) => c.args.path.split("/").pop()))]).toEqual(["small.docx", "large.docx"]);
  });
  it("leaves a file that is too large, and says a long one was read in part", async () => {
    const big = holding({ "big.pdf": new Uint8Array(INSIDE.one.pdfBytes + 1).fill(32).map((c, i) => "%PDF-1.5\n".charCodeAt(i) || c) });
    expect((await look(big, ["lease"])).missed).toEqual([{ path: "big.pdf", why: expect.stringContaining("larger than") }]);
    const long = holding({ "long.pdf": pdfOf(Array.from({ length: INSIDE.one.pages + 2 }, (_, i) => [line(700, `lease ${i}`)])) });
    expect(await look(long, ["lease"])).toMatchObject({ read: 1, results: [{ path: "long.pdf" }], missed: [{ path: "long.pdf", why: "Only the first 60 of 62 pages were read." }] });
  });
  it("only in the folder asked for; no words, a closed folder or one that is gone is an error", async () => {
    const f = holding({ "A/x.docx": docx(W("lease")), "B/y.docx": docx(W("lease")) });
    expect((await look(f, ["lease"], { path: "B" })).results.map((x) => x.path)).toEqual(["B/y.docx"]);
    await expect(look(f, [" "])).rejects.toThrow(/which words/);
    await expect(look(f, ["lease"], { path: ".mini-trash" })).rejects.toThrow();
    await expect(look(f, ["lease"], { path: "../up" })).rejects.toThrow();
  });
  it("shows the part with the most of the words", () => {
    const text = `lease ${"x ".repeat(300)}the notice of the lease is here`;
    expect(bestPart(text, text, ["lease", "notice"])).toContain("the notice of the lease is here");
  });
});
