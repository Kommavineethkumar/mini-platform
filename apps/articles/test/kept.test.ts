// Saved articles and highlights as Notes lists them (`kept.items`, core/kept.ts): what is told and to whom, how it is found by its
// words, and the way back. Every answer goes through Notes' own boundary.
import { describe, expect, it } from "vitest";
import { parseKeptAbout, parseKeptDetail, parseKeptList, type KeptItem } from "@mini/sdk/kept";
import type { WorkerCtx } from "@mini/sdk/worker";
import { placeOf } from "../src/ui/params";
import { BROWSER, fake, YOU } from "./fake";

const NOTES = { kind: "app", appId: "dev.mini.notes" } as const, URL = "https://river.example/p/1";
const LONG = `${"The harbour sleeps in winter and nobody walks there. ".repeat(12)}Only the limestone wall is awake.`;
const same = <T,>(parse: (v: unknown) => unknown, raw: T): T => { expect(parse(JSON.parse(JSON.stringify(raw)))).toEqual(raw); return raw; };
async function start(actor: WorkerCtx["actor"] = NOTES, task?: string) {
  const f = fake(), w = f.worker, ctx = { ...f.as(actor), ...(task ? { task } : {}) } as WorkerCtx;
  const save = async (url: string, title: string, text: string, auto = false) => (await w["articles.saved.put.v1"]({ url, title, site: "River Notes", blocks: [{ t: "p", spans: [{ text }] }], ...(auto ? { auto } : {}) }, f.ctx)).page;
  const mark = (text: string, place: number, note?: string) => w["articles.highlight.add.v1"]({ url: URL, title: "The quay", site: "River Notes", highlight: { text, before: "", after: "", place, ...(note ? { note } : {}) } }, f.ctx);
  const page = await save(URL, "The quay", `${LONG} A basalt column stood in the bay.`);
  await save("https://auto.example/", "Kept by itself", "basalt too", true);
  const { id } = await mark("Boats lie still.", 90, "Ask Mira about the granite"); await mark(LONG, 3);
  return {
    f, page, markId: `${page.id}-${id}`, save, mark, w, ctx,
    list: async (input: unknown = {}) => same(parseKeptList, await w["articles.kept.list.v1"](input as never, ctx)),
    about: async (subject: unknown) => same(parseKeptAbout, await w["articles.kept.about.v1"]({ subject } as never, ctx)),
    item: async (input: unknown) => same(parseKeptDetail, await w["articles.kept.item.v1"](input as never, ctx)),
  };
}
const said = (items: KeptItem[]) => items.map((i) => [i.source, i.title.slice(0, 16), i.match]);

describe("what Notes is told", () => {
  it("the pages the person saved and their highlights, in reading order, each with its address and its way back; not a copy Articles made by itself", async () => {
    const s = await start(), out = await s.list();
    expect(out.sources).toEqual([{ id: "articles", label: "Saved articles", icon: "bookmark", private: true, count: 1 }, { id: "highlights", label: "Article highlights", icon: "reader", private: true, count: 2 }]);
    expect(out.items.map((i) => i.title.slice(0, 11)).sort()).toEqual(["Boats lie s", "The harbour", "The quay"]);
    const marks = out.items.filter((i) => i.source === "highlights");
    expect(marks.map((i) => i.title.slice(0, 5))).toEqual(["The h", "Boats"]);
    expect(marks[1]).toMatchObject({ id: s.markId, snippet: "The quay", open: { view: "main", params: { article: s.page.id, url: URL, quote: "Boats lie still." } } });
    expect(placeOf(marks[1]?.open.params)).toEqual({ tab: "saved", marks: true, mark: { article: s.page.id, id: s.markId.split("-")[1] } });
    const saved = out.items.find((i) => i.source === "articles");
    expect(placeOf(saved?.open.params)).toEqual({ tab: "saved", reading: { kind: "page", id: s.page.id } });
    // Notes opens a passage it found in the saved copy with the words it found there.
    expect(placeOf({ ...saved?.open.params, quote: "the tide" })).toEqual({ tab: "saved", reading: { kind: "page", id: s.page.id, find: "the tide" } });
    expect(JSON.stringify(out)).not.toMatch(/Mira|basalt|Kept by itself/);
  });
  it("nothing kept is no source", async () => {
    const f = fake();
    expect(await f.worker["articles.kept.list.v1"]({}, f.as(NOTES))).toEqual({ sources: [], items: [], total: 0 });
  });
  it("goes on from a cursor, by source, and checks what it is asked", async () => {
    const s = await start(), all = (await s.list()).items.map((i) => i.id), first = await s.list({ limit: 2 });
    expect([...first.items.map((i) => i.id), ...(await s.list({ limit: 2, cursor: first.nextCursor })).items.map((i) => i.id)]).toEqual(all);
    expect((await s.list({ source: "articles" })).items).toHaveLength(1);
    expect((await s.list({ source: "other" })).items).toEqual([]);
    for (const bad of [{ limit: 0 }, { limit: 101 }, { cursor: "x" }, { source: 1 }, { query: [] }]) await expect(s.w["articles.kept.list.v1"](bad as never, s.ctx)).rejects.toMatchObject({ code: "invalid_input" });
  });
  it("only the person, Articles and Notes with no agent run behind it are answered", async () => {
    for (const actor of [YOU, { kind: "app", appId: "dev.mini.articles" } as const]) expect((await (await start(actor)).list()).items).toHaveLength(3);
    for (const [actor, task] of [[NOTES, "run_1"], [BROWSER], [{ kind: "agent", runId: "r", appId: "dev.mini.notes" }], [{ kind: "external", agentId: "a", name: "x" }]] as [WorkerCtx["actor"], string?][]) {
      const s = await start(actor, task);
      for (const call of [() => s.list(), () => s.about({ kind: "page", url: URL }), () => s.item({ source: "highlights", id: s.markId })]) await expect(call(), JSON.stringify(actor)).rejects.toMatchObject({ code: "forbidden" });
    }
  });
});

describe("found by its words", () => {
  it("a highlight further on than its row shows, the person's note on it, and the text of a saved page, with the line where they stand", async () => {
    const s = await start();
    const wall = (await s.list({ query: "limestone wall" })).items;
    expect(wall.find((i) => i.source === "highlights")?.match).toMatch(/^….*limestone wall is awake/);
    expect(wall.find((i) => i.source === "articles")?.match).toContain("limestone wall");
    expect(said((await s.list({ query: "granite mira" })).items)).toEqual([["highlights", "Boats lie still.", "Your note: Ask Mira about the granite"]]);
    const [page, ...none] = (await s.list({ query: "basalt" })).items;
    expect([page?.id, none]).toEqual([s.page.id, []]);
    expect(page?.match).toContain("A basalt column stood in the bay.");
  });
  it("by its title it needs no line, and what is nowhere finds nothing", async () => {
    const s = await start();
    expect((await s.list({ query: "quay", source: "articles" })).items.map((i) => i.match)).toEqual([undefined]);
    expect((await s.list({ query: "obsidian" })).items).toEqual([]);
  });
});

describe("about a page, and one in full", () => {
  it("answers the saved copy and the highlights of that page, however its address is written", async () => {
    const s = await start();
    expect((await s.about({ kind: "page", url: "http://www.river.example/p/1/?utm_source=x" })).sections.map((x) => [x.id, x.total])).toEqual([["saved", 1], ["highlights", 2]]);
    for (const other of [{ kind: "page", url: "https://river.example/p/2" }, { kind: "document", path: "a.pdf" }, { kind: "chat", chatId: "c" }, null]) expect(await s.about(other)).toEqual({ sections: [] });
  });
  it("gives a highlight's whole words with its article and note, and a saved page as its row alone", async () => {
    const s = await start(), long = (await s.list({ query: "limestone", source: "highlights" })).items[0];
    expect(await s.item({ source: "highlights", id: long?.id })).toMatchObject({ text: LONG, facts: [{ label: "Article", value: "The quay" }] });
    expect(await s.item({ source: "highlights", id: s.markId })).toMatchObject({ text: "Boats lie still.", facts: [{ label: "Article", value: "The quay" }, { label: "Your note", value: "Ask Mira about the granite" }] });
    expect(Object.keys(await s.item({ source: "articles", id: s.page.id }))).toEqual(["item"]);
    for (const bad of [undefined, {}, { source: "articles", id: "nope" }, { source: "highlights", id: s.page.id }, { source: "x", id: "y" }]) expect(await s.item(bad)).toEqual({ item: null });
  });
  it("an address with no room for its words is not listed cut in two", async () => {
    const s = await start(), url = `https://river.example/${"x".repeat(1100)}`;
    await s.save(url, "Too long an address", "words");
    expect(JSON.stringify(await s.list())).not.toContain("Too long an address");
  });
});
