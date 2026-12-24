// "Read what a file says" (files.text.read.v1): real small documents through Files' worker, what is said when there are no words,
// who may ask, and that a hostile file ends.
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { describe, expect, it } from "vitest";
import { findFacts } from "@mini/filetext/facts";
import manifest from "../manifest.json";
import { PdfProblem } from "../src/pdfpages/pdf/objects";
import { pdfWords } from "../src/words/pdfWords";
import { NOT_YOU, putBase64, WHY, WORDS } from "../src/words/readWords";
import worker from "../src/worker";
import { fakeCtx } from "./fake-ctx";
import { book, deck, office, shape, word } from "./office-files";
import { INVOICE, line, pdfOf } from "./words-files";

type Ctx = ReturnType<typeof fakeCtx>;
const put = (f: Ctx, path: string, raw: Uint8Array | string) => { const b = Buffer.from(raw as Uint8Array); f.files.set(path, { content: "", raw: b, kind: "file", mtime: 100 }); };
const holding = (path: string, raw: Uint8Array | string) => { const f = fakeCtx(); put(f, path, raw); return f; };
const read = (f: Ctx, path: string, more: Record<string, unknown> = {}) => worker["files.text.read.v1"]({ path, ...more } as never, f.ctx);
const reader = (n: string) => new Uint8Array(readFileSync(resolve(import.meta.dirname, "../../reader/test/fixtures", n)));
const limits = (o: Partial<Parameters<typeof pdfWords>[1]> = {}) => ({ maxChars: 40_000, pages: 30, until: Date.now() + 10_000, bytes: WORDS.unpacked, ...o });
const W = (t: string) => `<w:p><w:r><w:t>${t}</w:t></w:r></w:p>`;

describe("a PDF with words", () => {
  it("gives them as the lines of the page, wide gaps kept, whatever order they are drawn in", async () => {
    const r = await read(holding("Invoices/scan 3.pdf", INVOICE()), "Invoices/scan 3.pdf");
    expect(r).toMatchObject({ path: "Invoices/scan 3.pdf", name: "scan 3.pdf", kind: "pdf", pages: 1, truncated: false });
    expect(r.note).toBeUndefined();
    expect(r.text.split("\n").filter(Boolean)).toEqual(expect.arrayContaining(["Acme Supplies Ltd\tINVOICE", "Total due\t£120.00"]));
    expect(findFacts(r.text)).toMatchObject({ date: "2026-12-24", sender: "Acme Supplies", total: "120.00 GBP", complete: true });
  });
  it("reads without drawing, writing or counting as an opened file", async () => {
    const f = holding("a.pdf", INVOICE());
    await read(f, "a.pdf");
    expect(new Set(f.calls.map((c) => `${c.capability} ${c.op}`))).toEqual(new Set(["host.fs stat", "host.fs read"]));
  });
  it("reads the Reader's own test files, their columns side by side", () => {
    for (const n of ["structured-fixture.pdf", "two-column-fixture.pdf", "viewer-fixture.pdf", "form-lease.pdf", "form-tenancy.pdf"]) {
      const r = pdfWords(reader(n), limits());
      expect(r.text.trim().length, n).toBeGreaterThan(20); expect(r.lost, n).toBe(0);
    }
  });
  it("a long one stops at the pages or the letters asked for, and says so", async () => {
    const f = holding("long.pdf", reader("long-fixture.pdf")), r = await read(f, "long.pdf", { maxChars: 500 });
    expect(r.truncated).toBe(true); expect(r.text.length).toBeLessThanOrEqual(500); expect(r.note).toBeTruthy();
    const two = pdfWords(pdfOf([[line(700, "one")], [line(700, "two")], [line(700, "three")]]), limits({ pages: 2 }));
    expect(two).toMatchObject({ pages: 3, read: 2, cut: true }); expect(two.text).not.toContain("three");
  });
  it("one page of pictures among pages of words is told", async () => {
    const r = await read(holding("a.pdf", pdfOf([[line(700, "Words")], []])), "a.pdf");
    expect(r.text).toContain("Words"); expect(r.note).toBe("1 of the 2 pages has no text and may be a scan.");
  });
});

describe("a PDF without", () => {
  it("a scan", async () => { expect(await read(holding("a.pdf", pdfOf([[]])), "a.pdf")).toEqual({ path: "a.pdf", name: "a.pdf", kind: "pdf", text: "", pages: 1, truncated: false, note: WHY.scan }); });
  it.each(["form-lease-aes128.pdf", "form-lease-aes256.pdf", "form-lease-rc4.pdf", "form-lease-printonly.pdf"])("%s is locked", async (n) => {
    expect(await read(holding("a.pdf", reader(n)), "a.pdf")).toMatchObject({ kind: "pdf", text: "", note: WHY.locked });
  });
  it("damaged ones, cut off at any place, are said to be, or give what is left", async () => {
    const whole = INVOICE();
    expect(await read(holding("a.pdf", "%PDF-1.4\nnothing here"), "a.pdf")).toMatchObject({ kind: "pdf", text: "", note: WHY.damaged });
    for (let n = 20; n < whole.length; n += 97) {
      const r = await read(holding("a.pdf", whole.slice(0, n)), "a.pdf");
      expect(r.text || r.note, String(n)).toBeTruthy();
    }
  });
  it("any byte changed never throws or hangs", async () => {
    const whole = INVOICE(), at = Date.now();
    for (let i = 0; i < 250; i++) { const b = whole.slice(); for (let k = 0; k < 4; k++) b[(i * 7919 + k * 104_729) % b.length] = (i * 31 + k * 57) & 255; expect(await read(holding("a.pdf", b), "a.pdf")).toHaveProperty("text"); }
    expect(Date.now() - at).toBeLessThan(15_000);
  }, 20_000);
  it("too big, before a byte of it is read", async () => {
    const f = holding("a.pdf", INVOICE()), cap = f.ctx.cap.bind(f.ctx);
    f.ctx.cap = (async (c: string, op: string, a: unknown) => (op === "stat" ? { ...(await cap(c, op, a) as object), size: WORDS.pdfBytes + 1 } : cap(c, op, a))) as never;
    const r = await read(f, "a.pdf");
    expect(r.text).toBe(""); expect(r.note).toMatch(/^This file is larger than 20/);
    expect(f.calls.filter((c) => c.op === "read").every((c) => c.args.length <= 4096)).toBe(true);
  });
  it("one that unpacks to too much, or never ends, is given up", () => {
    const why = (b: Uint8Array, o = {}) => { try { pdfWords(b, limits(o)); return "read"; } catch (e) { return e instanceof PdfProblem ? e.kind : String(e); } };
    expect(why(pdfOf([{ raw: " ".repeat(12 * 1024 * 1024) }]))).toBe("large");
    const at = Date.now();
    expect(why(pdfOf([{ raw: "BT /F1 9 Tf (a) Tj ET\n".repeat(400_000) }]), { until: Date.now() + 200 })).toBe("slow");
    expect(Date.now() - at).toBeLessThan(5000);
  });
});

describe("other files", () => {
  it("Word, Excel, PowerPoint and plain text", async () => {
    expect(await read(holding("a.docx", office(word(W("Rechnung") + W("Gesamtbetrag 5,00 €")))), "a.docx")).toMatchObject({ kind: "word", text: expect.stringContaining("Gesamtbetrag 5,00 €"), truncated: false });
    expect(await read(holding("a.xlsx", office(book([{ name: "Bills", rows: '<row r="1"><c r="A1"><v>41.5</v></c></row>' }]))), "a.xlsx")).toMatchObject({ kind: "sheet", text: expect.stringContaining("41.5") });
    expect(await read(holding("a.pptx", office(deck([{ shapes: shape("title", ["Plans"]) }]))), "a.pptx")).toMatchObject({ kind: "slides", text: expect.stringContaining("Plans") });
    expect(await read(holding("a.txt", "Zählung 1\n"), "a.txt")).toMatchObject({ kind: "text", text: "Zählung 1\n", truncated: false });
    expect(await read(holding("a.txt", "x".repeat(50)), "a.txt", { maxChars: 10 })).toMatchObject({ text: "x".repeat(10), truncated: true, note: WHY.start });
  });
  it("say why there are no words", async () => {
    const why = async (path: string, raw: Uint8Array | string) => { const r = await read(holding(path, raw), path); expect(r.text).toBe(""); return [r.kind, r.note]; };
    expect(await why("a.txt", "")).toContain(WHY.empty);
    expect(await why("a.png", Uint8Array.from([0x89, 0x50, 0x4e, 0x47, 0, 0, 0, 13, 0, 255]))).toEqual(["other", WHY.other]);
    expect(await why("a.zip", office({ "x.txt": "hello" }))).toEqual(["other", WHY.other]);
    expect((await why("a.docx", office(word(W("x"))).slice(0, 90)))[1]).toBeTruthy();
    expect((await why("a.docx", office(word(""))))[1]).toBeTruthy();
  });
});

describe("who may ask", () => {
  const ask = (actor: unknown, task?: unknown) => { const f = holding("a.txt", "private"); (f.ctx as { actor: unknown }).actor = actor; if (task) (f.ctx as { task?: unknown }).task = task; return read(f, "a.txt"); };
  it("the person, Files itself and Recipes", async () => {
    for (const a of [{ kind: "user" }, { kind: "app", appId: "dev.mini.files" }, { kind: "app", appId: "dev.mini.recipes" }]) await expect(ask(a), JSON.stringify(a)).resolves.toMatchObject({ text: "private" });
  });
  it("no agent, nothing from outside, no other app, and no one on an agent's behalf", async () => {
    for (const a of [{ kind: "agent" }, { kind: "agent", appId: "dev.mini.files" }, { kind: "external" }, { kind: "app", appId: "dev.mini.agent" }, { kind: "app", appId: "com.example.x" }, { kind: "app" }, null, undefined]) await expect(ask(a), JSON.stringify(a)).rejects.toMatchObject({ code: "forbidden", message: NOT_YOU });
    for (const a of [{ kind: "user" }, { kind: "app", appId: "dev.mini.recipes" }]) await expect(ask(a, { id: "t1" })).rejects.toMatchObject({ code: "forbidden" });
  });
  it("nobody gets at a closed place, Trash, a folder or what is gone", async () => {
    const f = holding("dir/a.txt", "x"); put(f, ".env", "KEY=1"); put(f, ".mini-trash/x/a.txt", "x");
    for (const p of ["../a.txt", "/etc/passwd", ".mini-trash/x/a.txt", ".env", "dir", "gone.txt", ""]) await expect(read(f, p), p).rejects.toBeInstanceOf(Error);
    await expect(read(f, "dir/a.txt", { maxChars: 0 })).rejects.toMatchObject({ code: "invalid_input" });
    await expect(read(f, "dir/a.txt", { maxChars: WORDS.mostChars + 1 })).rejects.toMatchObject({ code: "invalid_input" });
  });
  it("the manifest says it reads only, in the worker", () => { expect(manifest.actions.find((a) => a.id === "files.text.read.v1")).toMatchObject({ title: "Read what a file says", sideEffect: "none", handler: "worker" }); });
});

describe("bytes from the host", () => {
  it("come in pieces and as they were", async () => {
    const raw = Uint8Array.from({ length: 1000 }, (_, i) => (i * 37) & 255), out = new Uint8Array(1000);
    let at = 0;
    for (let i = 0; i < 1000; i += 333) at += putBase64(Buffer.from(raw.slice(i, i + 333)).toString("base64"), out, at);
    expect(at).toBe(1000); expect(out).toEqual(raw);
    const f = holding("a.txt", "é".repeat(700_000)), r = await read(f, "a.txt", { maxChars: 100_000 });
    expect(r.text).toBe("é".repeat(100_000));
  });
});

describe("moving a file to its place in one step", () => {
  const move = (f: Ctx, input: Record<string, unknown>) => worker["files.move.v1"](input as never, f.ctx);
  it("names it, keeps its ending, makes the folder, and one undo puts it back as it was", async () => {
    const f = holding("Invoices/scan 3.pdf", INVOICE());
    const r = await move(f, { path: "Invoices/scan 3.pdf", to: "Invoices/Acme", name: "2026-12-24 Acme 120.00 EUR", makeFolder: true });
    expect(r).toMatchObject({ path: "Invoices/Acme/2026-12-24 Acme 120.00 EUR.pdf", from: "Invoices/scan 3.pdf", text: "Moved “scan 3.pdf” to Invoices/Acme as “2026-12-24 Acme 120.00 EUR.pdf”.", undo: { action: "files.move.v1", input: { path: "Invoices/Acme/2026-12-24 Acme 120.00 EUR.pdf", to: "Invoices", name: "scan 3.pdf" } } });
    await move(f, r.undo?.input as never);
    expect([...f.files.keys()]).toEqual(["Invoices/scan 3.pdf"]);
  });
  it("two with the same facts are both kept", async () => {
    const f = holding("In/a.pdf", INVOICE()); put(f, "In/b.pdf", INVOICE());
    for (const p of ["In/a.pdf", "In/b.pdf"]) await move(f, { path: p, to: "In/Acme", name: "2026-12-24 Acme", makeFolder: true });
    expect([...f.files.keys()].sort()).toEqual(["In/Acme/2026-12-24 Acme 2.pdf", "In/Acme/2026-12-24 Acme.pdf"]);
  });
  it("a folder that differs in capitals is the same one", async () => {
    const f = holding("In/a.pdf", INVOICE()); put(f, "In/ACME/old.pdf", "x");
    expect((await move(f, { path: "In/a.pdf", to: "In/Acme", makeFolder: true })).path).toBe("In/ACME/a.pdf");
  });
  it("without makeFolder a folder that is missing stays an error, as before", async () => {
    const f = holding("In/a.pdf", INVOICE());
    await expect(move(f, { path: "In/a.pdf", to: "In/Acme" })).rejects.toBeTruthy();
    await expect(move(f, { path: "In/a.pdf", to: "In" })).rejects.toMatchObject({ code: "invalid_input" });
  });
  it("nothing is made or moved for a name or a place that will not do", async () => {
    const f = holding("In/a.pdf", INVOICE()); put(f, "In/file", "x");
    for (const more of [{ to: "In/Acme", name: "a/b" }, { to: "In/Acme", name: ".." }, { to: "../out" }, { to: "In/file/x" }, { to: ".mini-trash/x" }, { to: "a/b/c/d/e/f/g/h" }]) await expect(move(f, { path: "In/a.pdf", makeFolder: true, ...more }), JSON.stringify(more)).rejects.toBeInstanceOf(Error);
    expect(f.files.has("In/a.pdf")).toBe(true); expect([...f.dirs]).toEqual([]);
  });
});
