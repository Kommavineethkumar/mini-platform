// Copies of the pages a note quotes: who may ask, what is kept and what stands in the way, and looking for quotes on the page as it is
// now and in the copy.
import { describe, expect, it } from "vitest";
import { blocksText } from "../src/core/cleanBlocks";
import { bare, hasQuote } from "../src/core/copies";
import { KEYS, LIMITS, type SavedPage } from "../src/core/types";
import { savedWhere } from "../src/ui/words";
import { BROWSER, fake, hostError, type Page } from "./fake";

const NOTES = { kind: "app", appId: "dev.mini.notes" } as const, URL = "https://harbour.example/tides";
const FILL = "Most of the walls along the river were built by hand, by people who had watched the water for years and wrote down what they saw. ".repeat(6);
const html = (body: string, title = "Tides and walls") => `<!doctype html><html><head><title>${title}</title><style>.x{color:red}</style><script>var secret = "never kept 5.5";</script></head><body><nav><a href="/a">Home</a></nav><article><h1>${title}</h1><p>${FILL}</p>${body}</article><aside class="sidebar">Opening hours are nine to five.</aside></body></html>`;
const TIDE = "<p>The spring tide reached <b>6.4&nbsp;metres</b>,<sup>[12]</sup> the \u201chighest\u201d of the year.</p>";
const QUOTE = "The spring tide reached 6.4 metres, the \"highest\" of the year.";
const page = (body: string, type = "text/html; charset=utf-8", status = 200): Page => ({ status, headers: { "content-type": type }, body });
const start = (web: Record<string, Page>, actor: Parameters<ReturnType<typeof fake>["as"]>[0] = NOTES) => { const f = fake({ web }); return { ...f, notes: f.as(actor) }; };

describe("the words of a quote", () => {
  it("are found whatever marks, breaks and note numbers stand between them, and a figure stays that figure", () => {
    const text = bare("The tide\n reached 6.4\u00a0metres,[12] \u201cthe highest\u201d.");
    expect(hasQuote(text, "tide reached 6.4 metres, 'the highest'")).toBe(true);
    expect(hasQuote(text, "The tide … the highest")).toBe(true);
    expect(hasQuote(text, "the highest … The tide")).toBe(false);
    expect(hasQuote(text, "reached 64 metres")).toBe(false);
    expect(hasQuote(text, "…")).toBe(false);
    expect(hasQuote(bare("पानी का स्तर ऊँचा था"), "का स्तर ऊँचा")).toBe(true);
  });
});

describe("keeping a copy", () => {
  it("saves the words of the page, once, and says when; a second press leaves it as it was", async () => {
    const f = start({ [URL]: page(html(TIDE)) });
    const { copy } = await f.worker["articles.copies.keep.v1"]({ url: `${URL}?utm_source=x`, quotes: [QUOTE] }, f.notes);
    expect(copy).toEqual({ id: expect.any(String), at: expect.any(Number), missing: 0 });
    const { page: saved, body } = await f.worker["articles.saved.get.v1"]({ id: copy?.id ?? "" }, f.ctx);
    expect(saved).toMatchObject({ url: URL, title: "Tides and walls", cited: true, pictures: 0 });
    expect(saved).not.toHaveProperty("pending");
    expect(JSON.stringify(body)).not.toMatch(/never kept|Home|Opening hours/);
    expect(savedWhere(saved)).toMatch(/^Kept for a note, on this device, /);
    f.web[URL] = page(html("<p>Nothing of it is left.</p>"));
    expect((await f.worker["articles.copies.keep.v1"]({ url: URL, quotes: [QUOTE] }, f.notes)).copy).toEqual(copy);
    expect(f.asked).toHaveLength(1);
    expect((await f.worker["articles.copies.list.v1"]({ pages: [{ url: URL, quotes: [QUOTE, "not there"] }, { url: "https://other.example/", quotes: [] }, { url: "file:///etc/passwd", quotes: [] }] }, f.notes)).copies).toEqual([{ ...copy, url: URL, missing: 1 }]);
  });
  it("a newer one is put in its place only when asked for; a page kept to read stays that", async () => {
    const f = start({ [URL]: page(html("<p>Before.</p>")) });
    const { page: mine } = await f.worker["articles.saved.put.v1"]({ url: URL, title: "Mine", blocks: [{ t: "p", spans: [{ text: "Before." }] }] }, f.ctx);
    f.web[URL] = page(html(TIDE));
    const keep = (newer?: boolean) => f.worker["articles.copies.keep.v1"]({ url: URL, quotes: [QUOTE], ...(newer ? { newer } : {}) }, f.notes);
    expect((await keep()).copy).toEqual({ id: mine.id, at: mine.savedAt, missing: 1 });
    expect((await keep(true)).copy).toMatchObject({ id: mine.id, missing: 0 });
    expect(f.store.get(KEYS.saved(mine.id))).not.toHaveProperty("cited");
  });
  it("a quote from beside the article, or from far down a very long page, is put after it with the words around it", async () => {
    const long = Array.from({ length: 9000 }, (_, i) => `<p>Paragraph <a href="/x">number ${i}</a> of a page that goes <b>on and on</b>.</p>`).join("");
    const f = start({ [URL]: page(html(TIDE)), "https://long.example/": page(html(long)) });
    const side = await f.worker["articles.copies.keep.v1"]({ url: URL, quotes: [QUOTE, "Opening hours are nine to five.", "never said"] }, f.notes);
    expect(side.copy?.missing).toBe(1);
    const { body } = await f.worker["articles.saved.get.v1"]({ id: side.copy?.id ?? "" }, f.ctx);
    expect(blocksText(body.blocks.slice(-2))).toMatch(/^Also on this page\n.*the year. Opening hours are nine to five\.$/);
    const quotes = ["Paragraph number 8999 of a page \u2026 on and on", "Paragraph number 20 of a page"], asked = { url: "https://long.example/", quotes };
    expect((await f.worker["articles.copies.keep.v1"](asked, f.notes)).copy?.missing).toBe(0);
    expect(await f.worker["articles.copies.check.v1"](asked, f.notes)).toEqual({ page: { has: [true, true] } });
  });
  it("a copy Articles made by itself is none to count on, and becomes one that stays", async () => {
    const f = start({ [URL]: page(html(TIDE)) });
    await f.worker["articles.saved.put.v1"]({ url: URL, title: "x", blocks: [{ t: "p", spans: [{ text: QUOTE }] }], auto: true }, f.ctx);
    expect((await f.worker["articles.copies.list.v1"]({ pages: [{ url: URL, quotes: [] }] }, f.notes)).copies).toEqual([]);
    const { copy } = await f.worker["articles.copies.keep.v1"]({ url: URL, quotes: [QUOTE] }, f.notes);
    expect(f.store.get(KEYS.saved(copy?.id ?? ""))).toMatchObject({ cited: true });
    expect(f.store.get(KEYS.saved(copy?.id ?? ""))).not.toHaveProperty("auto");
    expect(f.asked).toHaveLength(0);
  });
  it.each<[string, Page, string]>([
    ["a sign-in wall", page("no", "text/html", 403), "sign_in"],
    ["a sign-in form", page(`<form>${"Welcome back to the harbour office. ".repeat(6)}<input type="password"></form>`), "sign_in"],
    ["gone", page("gone", "text/html", 404), "gone"],
    ["a site in trouble", page("", "text/html", 503), "busy"],
    ["no answer", hostError("upstream_error"), "no_answer"],
    ["an address inside a network", hostError("forbidden"), "not_public"],
    ["Articles may not", hostError("capability_not_granted"), "not_allowed"],
    ["a PDF", page("%PDF-1.7", "application/pdf"), "pdf"],
    ["a file", page("x", "application/zip"), "file"],
    ["a page its script writes", page("<div id=root></div><script>go()</script>"), "empty"],
  ])("says why not: %s", async (_name, answer, stop) => {
    const f = start({ [URL]: answer });
    expect(await f.worker["articles.copies.keep.v1"]({ url: URL, quotes: [QUOTE] }, f.notes)).toEqual({ copy: null, stop });
    expect([...f.store.keys()].filter((k) => k.startsWith("saved"))).toEqual([]);
  });
  it("says that there is no room", async () => {
    const f = start({ [URL]: page(html(TIDE)) });
    for (let i = 0; i < LIMITS.savedPages; i++) f.store.set(KEYS.saved(`p${i}`), { id: `p${i}`, url: `https://x.example/${i}` } as SavedPage);
    expect(await f.worker["articles.copies.keep.v1"]({ url: URL, quotes: [] }, f.notes)).toEqual({ copy: null, stop: "full" });
  });
  it("is for the person and Notes: no agent, no run in Notes' name, no other app, and nothing that is not a page of the web", async () => {
    const f = start({ [URL]: page(html(TIDE)) });
    for (const ctx of [f.as(BROWSER), f.as({ kind: "agent", runId: "r", appId: "dev.mini.notes" }), { ...f.notes, task: "run_1" }])
      for (const id of ["articles.copies.keep.v1", "articles.copies.check.v1"] as const) await expect(f.worker[id]({ url: URL, quotes: [] }, ctx)).rejects.toMatchObject({ code: "forbidden" });
    for (const url of ["javascript:alert(1)", "file:///etc/passwd", ""]) await expect(f.worker["articles.copies.keep.v1"]({ url, quotes: [] }, f.notes)).rejects.toMatchObject({ code: "invalid_input" });
    expect(f.asked).toHaveLength(0);
  });
});

describe("checking quotes", () => {
  const check = (f: ReturnType<typeof start>, quotes: string[]) => f.worker["articles.copies.check.v1"]({ url: URL, quotes }, f.notes);
  it("looks on the page as it is now, then in the copy, and writes nothing", async () => {
    const f = start({ [URL]: page(html(TIDE)) });
    expect(await check(f, [QUOTE])).toEqual({ page: { has: [true] } });
    const { copy } = await f.worker["articles.copies.keep.v1"]({ url: URL, quotes: [QUOTE] }, f.notes), before = JSON.stringify([...f.store]);
    f.web[URL] = page(html("<p>The spring tide reached 5.9 metres.</p>"));
    expect(await check(f, [QUOTE, "The spring tide reached", "never said"])).toEqual({ page: { has: [false, true, false] }, copy: { id: copy?.id, at: copy?.at, has: [true, true, false] } });
    f.web[URL] = page("gone", "text/html", 410);
    expect(await check(f, [QUOTE])).toEqual({ page: { stop: "gone" }, copy: { id: copy?.id, at: copy?.at, has: [true] } });
    expect(JSON.stringify([...f.store])).toBe(before);
  });
  it("words of a script are not words of the page", async () => {
    expect(await check(start({ [URL]: page(html(TIDE)) }), ["never kept 5.5"])).toEqual({ page: { has: [false] } });
  });
});
