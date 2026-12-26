// What recipes and routines may read (core/recipes.ts): only once the person turned it on, only for a run they started, and only
// titles, sites, links and highlighted words. Everybody else is refused before anything is read.
import { checkManifest } from "@mini/sdk/vite";
import type { WorkerCtx } from "@mini/sdk/worker";
import { describe, expect, it } from "vitest";
import manifest from "../manifest.json";
import { NOT_THEIRS, RECIPES_KEY, RECIPES_TITLE, TURN_ON, recipesReadSaved } from "../src/core/recipes";
import { KEYS } from "../src/core/types";
import { NO_AGENTS, NOT_THIS_APP } from "../src/worker";
import { fake, YOU } from "./fake";

const DAY = 86_400_000, NOW = Date.now();
const RECIPES = { kind: "app", appId: "dev.mini.recipes" } as const, ON = { [RECIPES_KEY]: true }, MINE = { startedBy: "person" };
const READS = ["articles.recipes.unread.v1", "articles.recipes.highlights.v1"] as const;
const page = (n: number, more: object = {}) => ({ id: `p${n}`, url: `https://a.example/${n}`, title: `Page ${n}`, site: "River Notes", excerpt: "PRIVATE first lines", savedAt: NOW - n * DAY, words: 9, bytes: 9, pictures: 0, picturesFound: 0, progress: 0.4, byline: "Ada", ...more });
const mark = (id: string, days: number, text: string, more: object = {}) => ({ id, color: "yellow", text, before: "BEFORE", after: "AFTER", place: days, at: NOW - days * DAY, ...more });
function full(settings: object = ON) {
  const f = fake();
  for (const p of [page(1), page(2, { title: "Slow [bread](x)", url: "https://a.example/b (1)" }), page(3, { finishedAt: NOW }), page(4, { auto: true }), page(9)]) f.store.set(KEYS.saved(p.id), p);
  f.store.set(KEYS.marks("p1"), { id: "p1", url: "https://a.example/1", title: "Page 1", site: "River Notes", changedAt: NOW, items: [mark("h1", 2, "Water finds\na [way](https://t.example)", { note: "for the talk" }), mark("h2", 1, "First in the text"), mark("h3", 20, "An old one"), mark("h4", 1, "Taken away", { goneAt: NOW })] });
  const read = async (id: (typeof READS)[number] | "articles.recipes.allowed.v1", actor: object = RECIPES, input: object = MINE, more: object = {}) =>
    (f.worker as unknown as Record<string, (i: object, c: WorkerCtx) => Promise<Record<string, unknown>>>)[id]?.(input, { ...f.as(actor as WorkerCtx["actor"]), settings, ...more } as WorkerCtx) as Promise<Record<string, unknown>>;
  return { ...f, read };
}

describe("the switch", () => {
  it("is Articles' own, off by default, and says what would be seen and where it can go", () => {
    expect(checkManifest(manifest)).toEqual([]);
    const s = manifest.settings.find((x) => x.key === RECIPES_KEY);
    expect(s).toMatchObject({ type: "boolean", default: false, title: RECIPES_TITLE });
    expect(s?.description).toMatch(/titles, sites and links of pages.*words you highlighted.*your notes.*Never the text of a page.*nobody watching.*note, a file or on the Board, also where your team can see it, or give it to the Agent.*Off by default/);
    for (const v of [undefined, {}, { [RECIPES_KEY]: "true" }, { [RECIPES_KEY]: 1 }]) expect(recipesReadSaved(v)).toBe(false);
  });
  it("off: nothing is read, and the refusal says what to turn on and where; Recipes can ask beforehand", async () => {
    const f = full({});
    for (const id of READS) await expect(f.read(id), id).rejects.toMatchObject({ code: "forbidden", message: TURN_ON, detail: { reason: "switch_off" } });
    expect(TURN_ON).toContain(`Turn on “${RECIPES_TITLE}” in Articles’ settings`);
    expect(await f.read("articles.recipes.allowed.v1")).toEqual({ on: false });
    expect(await full().read("articles.recipes.allowed.v1", RECIPES, {})).toEqual({ on: true });
  });
});

describe("who is refused, with the switch on", () => {
  const agent = { kind: "agent", appId: "dev.mini.agent", runId: "r1" };
  it.each([
    ["an agent", agent, {}, NO_AGENTS], ["an agent outside Mini", { kind: "external", appId: "x" }, {}, NO_AGENTS],
    // The host keeps the agent's name on every call that a recipe it runs makes (caps.rs `actions_invoke`), and its run with it.
    ["a recipe that the Agent runs", { ...agent, appId: "dev.mini.recipes" }, { task: "r1" }, NO_AGENTS], ["Recipes with a run behind it", RECIPES, { task: "r1" }, NO_AGENTS],
    ["the person's name with a run behind it", YOU, { task: "r1" }, NO_AGENTS],
    ["another app", { kind: "app", appId: "dev.mini.builder" }, {}, NOT_THIS_APP], ["Notes", { kind: "app", appId: "dev.mini.notes" }, {}, NOT_THIS_APP], ["the Browser", { kind: "app", appId: "dev.mini.browser" }, {}, NOT_THIS_APP], ["the Agent's app", { kind: "app", appId: "dev.mini.agent" }, {}, NOT_THIS_APP],
  ])("%s", async (_who, actor, more, words) => {
    const f = full();
    for (const id of [...READS, "articles.recipes.allowed.v1"] as const) await expect(f.read(id, actor, MINE, more), id).rejects.toMatchObject({ code: "forbidden", message: words });
  });
  it("a run that Recipes does not say the person started", async () => {
    const f = full();
    for (const input of [{}, { startedBy: "other" }, { startedBy: true }]) for (const id of READS) await expect(f.read(id, RECIPES, input), id).rejects.toMatchObject({ code: "forbidden", message: NOT_THEIRS });
  });
  it("and every broader action still refuses Recipes", async () => {
    const f = full(), open = new Set<string>([...READS, "articles.recipes.allowed.v1"]);
    for (const a of manifest.actions.filter((x) => !open.has(x.id))) await expect((async () => (f.worker as unknown as Record<string, (i: object, c: WorkerCtx) => unknown>)[a.id]?.(MINE, { ...f.as(RECIPES), settings: ON }))(), a.id).rejects.toMatchObject({ code: "forbidden" });
  });
});

describe("what is given", () => {
  it("saved pages not finished, oldest first, with title, site and link and nothing else", async () => {
    const f = full(), all = await f.read("articles.recipes.unread.v1");
    expect(all).toEqual({
      pages: [{ title: "Page 9", site: "River Notes", url: "https://a.example/9" }, { title: "Slow [bread](x)", site: "River Notes", url: "https://a.example/b (1)" }, { title: "Page 1", site: "River Notes", url: "https://a.example/1" }],
      count: 3, left: 0, text: "- [Page 9](https://a.example/9), River Notes\n- [Slow \\[bread\\](x)](https://a.example/b%20%281%29), River Notes\n- [Page 1](https://a.example/1), River Notes",
    });
    expect(await f.read("articles.recipes.unread.v1", RECIPES, { ...MINE, limit: 1 })).toMatchObject({ count: 1, left: 2, pages: [{ title: "Page 9" }] });
    for (let n = 10; n < 60; n++) f.store.set(KEYS.saved(`p${n}`), page(n));
    expect((await f.read("articles.recipes.unread.v1")).count).toBe(5);
    expect((await f.read("articles.recipes.unread.v1", RECIPES, { ...MINE, limit: 999 })).count).toBe(20);
  });
  it("this week's highlights in reading order, with the person's notes; not the text around them, or removed and older ones", async () => {
    const f = full(), out = await f.read("articles.recipes.highlights.v1");
    expect(out).toEqual({
      articles: [{ title: "Page 1", site: "River Notes", url: "https://a.example/1", highlights: [{ text: "First in the text" }, { text: "Water finds\na [way](https://t.example)", note: "for the talk" }] }],
      count: 2, left: 0, text: "### [Page 1](https://a.example/1), River Notes\n\n> First in the text\n\n> Water finds\n> a \\[way\\](https://t.example)\n\nMy note: for the talk",
    });
    expect((await f.read("articles.recipes.highlights.v1", RECIPES, { ...MINE, days: 31 })).count).toBe(3);
  });
  it("nothing to read and nothing highlighted is an empty answer, not an error", async () => {
    const f = fake(), ctx = { ...f.as(RECIPES), settings: ON } as WorkerCtx;
    expect(await f.worker["articles.recipes.unread.v1"](MINE, ctx)).toEqual({ pages: [], count: 0, text: "", left: 0 });
    expect(await f.worker["articles.recipes.highlights.v1"](MINE, ctx)).toEqual({ articles: [], count: 0, text: "", left: 0 });
  });
  it("the person reads their own whatever the switch says", async () => {
    expect(await full({}).read("articles.recipes.unread.v1", YOU, {})).toMatchObject({ count: 3 });
  });
});
