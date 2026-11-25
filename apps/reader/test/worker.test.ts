import { describe, expect, it } from "vitest";
import manifest from "../manifest.json";
import worker, { docKey } from "../src/worker";
import { fakeCtx } from "./fake-ctx";
import { MAX_RECENT } from "../src/core";
import { makeHandlers } from "../src/handlers";

describe("manifest and code agree", () => {
  it("the worker implements every worker action and nothing undeclared", () => {
    const declared = manifest.actions.filter((a) => a.handler === "worker").map((a) => a.id).sort();
    expect(Object.keys(worker).sort()).toEqual(declared);
  });
  it("the view handles every ui action", () => {
    const declared = manifest.actions.filter((a) => a.handler === "ui").map((a) => a.id).sort();
    const handlers = makeHandlers({} as never, {} as never);
    expect(Object.keys(handlers).sort()).toEqual(declared);
  });
  it("is read-only on files and asks for nothing else but the optional Portal reach for reviews", () => {
    expect(manifest.capabilities.map((c) => c.id)).toEqual(["host.fs", "storage.kv", "portal.api"]);
    expect(manifest.capabilities[2]!.reason).toMatch(/reading PDFs works without it/);
    expect(manifest.capabilities[0]).toMatchObject({ roots: ["${workspace}"], mode: "r" });
  });
  it("only writes through actions that say so, and never destroys", () => {
    const se = Object.fromEntries(manifest.actions.map((a) => [a.id, a.sideEffect]));
    expect(se["reader.progress.save.v1"]).toBe("local");
    expect(se["reader.prefs.save.v1"]).toBe("local");
    expect(se["reader.forget.v1"]).toBe("local");
    for (const id of ["reader.text.v1", "reader.search.v1", "reader.cite.v1", "reader.outline.v1", "reader.info.v1", "reader.selection.v1", "reader.library.list.v1"]) expect(se[id]).toBe("none");
    expect(Object.values(se)).not.toContain("destructive");
    expect(Object.values(se)).not.toContain("external");
  });
  it("declares open.file (the standard hand-off), open.pdf (its alias) and open.review (a review link) for the same view, and a widget that opens its own view", () => {
    expect(manifest.intents).toEqual([
      { intent: "open.file", title: "Open in Reader", view: "main", types: ["application/pdf"], extensions: ["pdf"] },
      { intent: "open.pdf", title: "Open in Reader", view: "main" },
      { intent: "open.review", title: "Open review in Reader", view: "main" },
    ]);
    expect(manifest.widgets[0]!.action).toBe("reader.widget.continue.v1");
  });
  it("keeps what you read private: a private widget whose preview marks the file name", () => {
    expect((manifest.widgets[0] as { privacy?: string }).privacy).toBe("private");
    expect(manifest.widgets[0]!.preview.items[0]).toMatchObject({ private: true });
  });
});

describe("library and progress", () => {
  it("remembers position, newest first, and builds a resume widget", async () => {
    const { ctx } = fakeCtx();
    await worker["reader.progress.save.v1"]({ path: "a/one.pdf", title: "One", page: 3, pages: 11 }, ctx);
    await worker["reader.progress.save.v1"]({ path: "b/two.pdf", page: 1, pages: 2 }, ctx);
    const list = await worker["reader.library.list.v1"](undefined, ctx);
    expect(list.documents.map((d) => [d.path, d.title, d.page, d.progress])).toEqual([["b/two.pdf", "two.pdf", 1, 0], ["a/one.pdf", "One", 3, 0.2]]);
    const widget = await worker["reader.widget.continue.v1"](undefined, ctx);
    expect(widget.items![0]).toMatchObject({ title: "two.pdf", open: { app: "dev.mini.reader", view: "main", params: { path: "b/two.pdf", page: 1 } } });
  });
  it("re-saving moves a PDF to the top without duplicating it and keeps its title", async () => {
    const { ctx } = fakeCtx();
    await worker["reader.progress.save.v1"]({ path: "a.pdf", title: "Named", page: 2, pages: 5 }, ctx);
    await worker["reader.progress.save.v1"]({ path: "b.pdf", page: 1, pages: 5 }, ctx);
    await worker["reader.progress.save.v1"]({ path: "a.pdf", page: 4, pages: 5 }, ctx);
    const docs = (await worker["reader.library.list.v1"](undefined, ctx)).documents;
    expect(docs.map((d) => d.path)).toEqual(["a.pdf", "b.pdf"]);
    expect(docs[0]).toMatchObject({ title: "Named", page: 4, progress: 0.75 });
  });
  it("stores a rotation with the position, cleans an invalid one, and keeps it when a save does not carry one", async () => {
    const { ctx, store } = fakeCtx();
    await worker["reader.progress.save.v1"]({ path: "r.pdf", page: 1, pages: 5, rotation: 270 }, ctx);
    expect((store.get(docKey("r.pdf")) as { rotation?: number }).rotation).toBe(270);
    await worker["reader.progress.save.v1"]({ path: "r.pdf", page: 2, pages: 5 }, ctx);
    expect((store.get(docKey("r.pdf")) as { rotation?: number }).rotation).toBe(270);
    await worker["reader.progress.save.v1"]({ path: "r.pdf", page: 2, pages: 5, rotation: 45 as never }, ctx);
    expect((store.get(docKey("r.pdf")) as { rotation?: number }).rotation).toBe(0);
  });
  it("clamps the page into 1..pages and bounds the library", async () => {
    const { ctx, store } = fakeCtx();
    expect((await worker["reader.progress.save.v1"]({ path: "a.pdf", page: 99, pages: 5 }, ctx)).saved.page).toBe(5);
    expect((await worker["reader.progress.save.v1"]({ path: "a.pdf", page: -3, pages: 5 }, ctx)).saved.page).toBe(1);
    for (let i = 0; i < MAX_RECENT + 5; i++) await worker["reader.progress.save.v1"]({ path: `f${i}.pdf`, page: 1, pages: 1 }, ctx);
    expect((await worker["reader.library.list.v1"]({ limit: 100 }, ctx)).documents).toHaveLength(MAX_RECENT);
    expect([...store.keys()].filter((k) => k.startsWith("reader:doc:"))).toHaveLength(MAX_RECENT);
  });
  it("forgetting removes the record and only the record", async () => {
    const { ctx, store } = fakeCtx();
    await worker["reader.progress.save.v1"]({ path: "a.pdf", page: 1, pages: 1 }, ctx);
    expect(await worker["reader.forget.v1"]({ path: "a.pdf" }, ctx)).toEqual({ forgotten: true });
    expect(await worker["reader.forget.v1"]({ path: "a.pdf" }, ctx)).toEqual({ forgotten: false });
    expect(store.has(docKey("a.pdf"))).toBe(false);
  });
  it("refuses paths outside the workspace, non-PDFs and secret locations", async () => {
    const { ctx } = fakeCtx();
    for (const path of ["../x.pdf", "/abs/x.pdf", "x.txt", ".env.pdf", "", ".aws/c.pdf"]) await expect(worker["reader.progress.save.v1"]({ path, page: 1, pages: 1 }, ctx)).rejects.toThrow();
  });
  it("an empty library renders an empty widget", async () => {
    const { ctx } = fakeCtx();
    const w = await worker["reader.widget.continue.v1"](undefined, ctx);
    expect(w.kind).toBe("empty");
    expect(w.glance?.text).toBe("Reader");
  });
  it("the continue widget shows only 'Reading · 42%' once redacted: titles are marked private, glance and subtitle carry progress only", async () => {
    const { ctx } = fakeCtx();
    await worker["reader.progress.save.v1"]({ path: "secret/Divorce Papers.pdf", title: "Divorce Papers", page: 6, pages: 15 }, ctx); // 5/14 = 36%
    await worker["reader.progress.save.v1"]({ path: "books/novel.pdf", title: "Novel", page: 43, pages: 100 }, ctx); // 42/99 = 42%
    const w = await worker["reader.widget.continue.v1"](undefined, ctx);
    expect(w.glance).toEqual({ text: "Reading · 42%", icon: "reader" });
    expect(w.subtitle).toBe("Reading · 42%");
    expect(w.glance!.text.length).toBeLessThanOrEqual(24);
    expect(w.items!.every((i) => (i as { private?: boolean }).private === true)).toBe(true);
    // Nothing a redacted audience can see (widget-level fields) names a file.
    expect(JSON.stringify({ title: w.title, subtitle: w.subtitle, glance: w.glance })).not.toMatch(/Divorce|Novel|\.pdf/);
  });
});

describe("preferences", () => {
  it("start at the defaults, merge patches and clamp bad values", async () => {
    const { ctx } = fakeCtx();
    expect((await worker["reader.prefs.get.v1"](undefined, ctx)).prefs).toMatchObject({ mode: "auto", hdr: false, fontPx: 19 });
    await worker["reader.prefs.save.v1"]({ mode: "sepia", fontPx: 22 }, ctx);
    const r = await worker["reader.prefs.save.v1"]({ hdr: true, fontPx: 9999, mode: "neon" as never, lineHeight: 0 }, ctx);
    expect(r.prefs).toMatchObject({ mode: "sepia", hdr: true, fontPx: 40, lineHeight: 1.2 });
    expect((await worker["reader.prefs.get.v1"](undefined, ctx)).prefs).toEqual(r.prefs);
  });
  it("saves and returns the page-layout prefs", async () => {
    const { ctx } = fakeCtx();
    await worker["reader.prefs.save.v1"]({ fit: "page", spread: "cover" }, ctx);
    expect((await worker["reader.prefs.get.v1"](undefined, ctx)).prefs).toMatchObject({ fit: "page", spread: "cover" });
  });
});
