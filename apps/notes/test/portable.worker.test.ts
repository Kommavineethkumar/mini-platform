// `notes.export.v1` and `notes.import.v1` through the worker, against the in-memory `storage.kv`.
import { describe, expect, it } from "vitest";
import { MAX_TEXT, type Note } from "../src/core";
import worker from "../src/worker";
import { fakeCtx } from "./fake-ctx";

const stored = (store: Map<string, unknown>) => [...store.entries()].filter(([k]) => k.startsWith("note:")).map(([, v]) => v as Note);

describe("notes.export.v1", () => {
  it("exports a note as Markdown with its title and tags", async () => {
    const { ctx, calls } = fakeCtx();
    const { id } = await worker["notes.create.v1"]({ text: "# Trip plan\n\nFlights #travel" }, ctx);
    const writes = calls.filter((c) => c.op === "set").length;
    const out = await worker["notes.export.v1"]({ id }, ctx);
    expect(out).toMatchObject({ fileName: "Trip plan.md", mime: "text/markdown;charset=utf-8", title: "Trip plan" });
    expect(out.text).toMatch(/^---\ntitle: "Trip plan"\ntags: \[travel\]\ncreated: \d{4}-.*Z\nupdated: \d{4}-.*Z\n---\n\n# Trip plan\n\nFlights #travel\n$/);
    // Reading only: nothing is written.
    expect(calls.filter((c) => c.op === "set")).toHaveLength(writes);
  });

  it("exports a note as a standalone HTML file with text escaped", async () => {
    const { ctx } = fakeCtx();
    const { id } = await worker["notes.create.v1"]({ text: "<script>alert(1)</script>\n\n<b>hi</b> & bye" }, ctx);
    const out = await worker["notes.export.v1"]({ id, format: "html" }, ctx);
    expect(out).toMatchObject({ fileName: "scriptalert(1)script.html", mime: "text/html;charset=utf-8" });
    expect(out.text).toContain("<p>&lt;script&gt;alert(1)&lt;/script&gt;</p>");
    expect(out.text).toContain("&lt;b&gt;hi&lt;/b&gt; &amp; bye");
    expect(out.text).not.toMatch(/<script|<b>/);
  });

  it("says what is wrong with a bad id, a missing note or an unknown format", async () => {
    const { ctx } = fakeCtx();
    await expect(worker["notes.export.v1"]({ id: "nope" }, ctx)).rejects.toThrow(/"id" must be a note id/);
    await expect(worker["notes.export.v1"]({ id: "n_missing" }, ctx)).rejects.toThrow("No note with id n_missing");
    const { id } = await worker["notes.create.v1"]({ text: "x" }, ctx);
    await expect(worker["notes.export.v1"]({ id, format: "pdf" as never }, ctx)).rejects.toThrow('"format" must be markdown or html');
  });
});

describe("notes.import.v1", () => {
  it("imports .md files as notes, title from the first heading or the file name", async () => {
    const { ctx, store } = fakeCtx();
    const out = await worker["notes.import.v1"]({ files: [
      { name: "a.md", text: "# Launch plan\n\nShip it." },
      { name: "Shopping list.md", text: "- milk\n- eggs" },
    ] }, ctx);
    expect(out.skipped).toEqual([]);
    expect(out.imported).toEqual([
      { file: "a.md", id: expect.stringMatching(/^n_[a-z0-9]+$/), title: "Launch plan" },
      { file: "Shopping list.md", id: expect.stringMatching(/^n_[a-z0-9]+$/), title: "Shopping list" },
    ]);
    expect(new Set(out.imported.map((n) => n.id)).size).toBe(2);
    const notes = stored(store);
    expect(notes.map((n) => n.text).sort()).toEqual(["# Launch plan\n\nShip it.", "# Shopping list\n\n- milk\n- eggs"]);
    // Plain notes like any other: not pinned, no kind, listed and found.
    for (const n of notes) expect(n).toEqual({ id: n.id, text: n.text, pinned: false, createdAt: expect.any(Number), updatedAt: expect.any(Number) });
    expect((await worker["notes.list.v1"](undefined, ctx)).notes.map((n) => n.title).sort()).toEqual(["Launch plan", "Shopping list"]);
    expect((await worker["notes.search.v1"]({ query: "milk" }, ctx)).notes.map((n) => n.title)).toEqual(["Shopping list"]);
  });

  it("reports files it skipped and why", async () => {
    const { ctx, store } = fakeCtx();
    const out = await worker["notes.import.v1"]({ files: [
      { name: "good.md", text: "﻿# Good\r\n\r\nline\r\n" },
      { name: "empty.md", text: "" },
      { name: "photo.png", text: "\u0089PNG" },
      { name: "huge.md", text: "x".repeat(5_000_000) },
      { name: "bin.md", text: "a\u0000b" },
      { name: "odd.md", text: 7 as never },
    ] }, ctx);
    expect(out.imported).toEqual([{ file: "good.md", id: expect.any(String), title: "Good" }]);
    expect(out.skipped).toEqual([
      { file: "empty.md", code: "empty", reason: "The file is empty" },
      { file: "photo.png", code: "not_markdown", reason: "Not a Markdown file (.md)" },
      { file: "huge.md", code: "too_long", reason: "Too long: a note holds up to 200,000 characters" },
      { file: "bin.md", code: "not_text", reason: "Not a text file" },
      { file: "odd.md", code: "unreadable", reason: "Could not be read" },
    ]);
    // Every file is either a note or in the report: nothing in between.
    expect(out.imported.length + out.skipped.length).toBe(6);
    expect(stored(store).map((n) => n.text)).toEqual(["# Good\n\nline"]);
  });

  it("importing the same file twice does not silently duplicate without saying so", async () => {
    const { ctx, store } = fakeCtx();
    const file = { name: "plan.md", text: "# Plan\n\nOne.\n" };
    const first = await worker["notes.import.v1"]({ files: [file] }, ctx);
    const again = await worker["notes.import.v1"]({ files: [file, { name: "new.md", text: "# New" }] }, ctx);
    expect(again.imported.map((n) => n.file)).toEqual(["new.md"]);
    expect(again.skipped).toEqual([{ file: "plan.md", code: "duplicate", reason: "Already in Notes as “Plan”", existing: { id: first.imported[0]?.id, title: "Plan" } }]);
    expect(stored(store)).toHaveLength(2);

    // The person may still want the copy: asked for, it is made, and nothing is written over.
    const kept = await worker["notes.import.v1"]({ files: [file], duplicates: "keep" }, ctx);
    expect(kept.skipped).toEqual([]);
    expect(kept.imported[0]?.id).toMatch(/^n_/);
    expect(kept.imported[0]?.id).not.toBe(first.imported[0]?.id);
    expect(stored(store).filter((n) => n.text === "# Plan\n\nOne.")).toHaveLength(2);
  });

  it("the same text twice in one import becomes one note, and says so", async () => {
    const { ctx, store } = fakeCtx();
    const out = await worker["notes.import.v1"]({ files: [{ name: "a.md", text: "# Same\nbody" }, { name: "copy of a.md", text: "# Same\r\nbody\r\n\r\n" }] }, ctx);
    expect(out.imported.map((n) => n.file)).toEqual(["a.md"]);
    expect(out.skipped).toEqual([{ file: "copy of a.md", code: "duplicate", reason: "Same text as a.md in this import", existing: { id: out.imported[0]?.id, title: "Same" } }]);
    expect(stored(store)).toHaveLength(1);
  });

  it("a note the person wrote by hand, or exported, counts as already here; one in Trash does not", async () => {
    const { ctx } = fakeCtx();
    const live = await worker["notes.create.v1"]({ text: "Groceries\nmilk" }, ctx);
    const gone = await worker["notes.create.v1"]({ text: "# Old\nthing" }, ctx);
    await worker["notes.delete.v1"]({ id: gone.id }, ctx);
    const exported = await worker["notes.export.v1"]({ id: live.id }, ctx);
    const out = await worker["notes.import.v1"]({ files: [{ name: exported.fileName, text: exported.text }, { name: "Old.md", text: "# Old\nthing\n" }] }, ctx);
    expect(out.skipped).toEqual([{ file: "Groceries.md", code: "duplicate", reason: "Already in Notes as “Groceries”", existing: { id: live.id, title: "Groceries" } }]);
    expect(out.imported.map((n) => n.file)).toEqual(["Old.md"]);
  });

  it("finds a note that is already here in a library larger than one read", async () => {
    const { ctx, store } = fakeCtx();
    for (let i = 0; i < 80; i++) store.set(`note:n_${String(i).padStart(3, "0")}`, { id: `n_${String(i).padStart(3, "0")}`, text: `# Note ${i}\nbody ${i}`, pinned: false, createdAt: i, updatedAt: i });
    const out = await worker["notes.import.v1"]({ files: [{ name: "n.md", text: "# Note 77\nbody 77" }, { name: "m.md", text: "# Note 80\nbody 80" }] }, ctx);
    expect(out.skipped).toMatchObject([{ file: "n.md", code: "duplicate", existing: { id: "n_077", title: "Note 77" } }]);
    expect(out.imported.map((n) => n.file)).toEqual(["m.md"]);
  });

  it("says which files were not saved when storage fails partway, and keeps the rest", async () => {
    const { ctx, store, logs } = fakeCtx();
    const cap = ctx.cap.bind(ctx);
    ctx.cap = (async (capability: string, op: string, args: { value?: { text?: string } }) => {
      if (capability === "storage.kv" && op === "set" && args.value?.text === "# Two") throw new Error("disk full: secret-path");
      return cap(capability, op, args);
    }) as typeof ctx.cap;
    const out = await worker["notes.import.v1"]({ files: [{ name: "1.md", text: "# One" }, { name: "2.md", text: "# Two" }, { name: "3.md", text: "# Three" }] }, ctx);
    expect(out.imported.map((n) => n.file)).toEqual(["1.md", "3.md"]);
    expect(out.skipped).toEqual([{ file: "2.md", code: "not_saved", reason: "Could not be saved" }]);
    expect(stored(store).map((n) => n.text).sort()).toEqual(["# One", "# Three"]);
    expect(logs.some((l) => l[0] === "import not saved")).toBe(true);
  });

  it("writes nothing when the workspace changed, or when the files are not a list it can read", async () => {
    const { ctx, calls } = fakeCtx();
    const file = { name: "a.md", text: "# A" };
    await expect(worker["notes.import.v1"]({ files: [file], expectedWorkspace: "local:ws_other" }, ctx)).rejects.toThrow("Workspace changed; return to the original workspace to save.");
    await expect(worker["notes.import.v1"]({ files: "a.md" as never }, ctx)).rejects.toThrow('"files" must be a list of files, each with its name and its text');
    await expect(worker["notes.import.v1"]({ files: [] }, ctx)).rejects.toThrow('"files" must be a list of files, each with its name and its text');
    await expect(worker["notes.import.v1"]({ files: Array.from({ length: 51 }, () => file) }, ctx)).rejects.toThrow('"files" holds more than 50 files. Import them 50 at a time.');
    await expect(worker["notes.import.v1"]({ files: [file], duplicates: "replace" as never }, ctx)).rejects.toThrow('"duplicates" must be skip or keep');
    expect(calls.filter((c) => c.op.startsWith("set"))).toHaveLength(0);
  });

  it("guards each write with the workspace it was asked in", async () => {
    const { ctx, calls } = fakeCtx();
    await worker["notes.import.v1"]({ files: [{ name: "a.md", text: "# A" }], expectedWorkspace: "local:ws_1" }, ctx);
    expect(calls.filter((c) => c.capability === "storage.kv" && c.op.startsWith("set")).map((c) => [c.op, c.args.expectedWorkspace])).toEqual([["setGuarded", "local:ws_1"]]);
  });

  it("takes a file of exactly the length a note holds", async () => {
    const { ctx } = fakeCtx();
    const text = `# T\n${"x".repeat(MAX_TEXT - 4)}`;
    const out = await worker["notes.import.v1"]({ files: [{ name: "full.md", text }] }, ctx);
    expect(out.imported).toHaveLength(1);
  });
});

it("a note in Trash is not saved as a file, by a recipe or anyone else", async () => {
  const { ctx } = fakeCtx();
  const { id } = await worker["notes.create.v1"]({ text: "Plan" }, ctx);
  await worker["notes.delete.v1"]({ id }, ctx);
  await expect(worker["notes.export.v1"]({ id }, ctx)).rejects.toThrow("That note is in Trash");
});

it("never answers with half an emoji where a preview is cut: the host would refuse the whole list", async () => {
  const { ctx } = fakeCtx();
  for (const pad of ["", "a"]) await worker["notes.create.v1"]({ text: `T\n${pad}${"😀".repeat(400)}` }, ctx);
  const half = /[\ud800-\udbff](?![\udc00-\udfff])|(?<![\ud800-\udbff])[\udc00-\udfff]/;
  const texts = (v: unknown): string[] => (typeof v === "string" ? [v] : v && typeof v === "object" ? Object.values(v).flatMap(texts) : []);
  for (const out of [await worker["notes.list.v1"]({}, ctx), await worker["notes.search.v1"]({ query: "T" } as never, ctx), await worker["notes.widget.recent.v1"]({} as never, ctx)]) {
    expect(texts(out).length).toBeGreaterThan(3);
    for (const s of texts(out)) expect(half.test(s)).toBe(false);
  }
});
