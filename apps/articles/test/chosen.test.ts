// The person's words in the worker: what comes first, what is left out, what each word caught, and everything that shows New agreeing.
import type { WorkerCtx } from "@mini/sdk/worker";
import { checkWidgetData } from "@mini/sdk";
import type { WidgetData } from "@mini/types";
import type { LauncherAnswer } from "@mini/types/launcher";
import { afterEach, describe, expect, it, vi } from "vitest";
import { WORD_DAYS } from "../src/core/chosen";
import { writeSiteList } from "../src/core/siteList";
import { KEYS, LIMITS, type Word, type WordKind } from "../src/core/types";
import { fake, YOU } from "./fake";

interface Item { n: string; title?: string; text?: string; daysAgo?: number; labels?: string[] }
const DAY = 86_400_000;
const feed = (host: string, posts: Item[]) => `<rss version="2.0"><channel><title>${host}</title><link>https://${host}.example/</link>${posts.map((p) => `<item><title>${p.title ?? p.n}</title><link>https://${host}.example/${p.n}</link><guid isPermaLink="false">${host}-${p.n}</guid><pubDate>${new Date(Date.now() - (p.daysAgo ?? 0.1) * DAY).toUTCString()}</pubDate><description><![CDATA[<p>${p.text ?? "Nothing much."}</p>]]></description>${(p.labels ?? []).map((l) => `<category>${l}</category>`).join("")}</item>`).join("")}</channel></rss>`;
const url = (host: string) => `https://${host}.example/feed`;

async function setUp(sites: Record<string, Item[]>, o: { deadlineAt?: number } = {}) {
  const f = fake({ web: Object.fromEntries(Object.entries(sites).map(([h, posts]) => [url(h), feed(h, posts)])), ...o }), ctx: WorkerCtx = f.ctx, ids: Record<string, string> = {};
  for (const h of Object.keys(sites)) ids[h] = (await f.worker["articles.site.follow.v1"]({ feed: url(h) }, ctx)).site.id;
  const news = () => f.worker["articles.posts.list.v1"]({ scope: "new" }, ctx);
  const titles = async () => (await news()).posts.map((p) => p.title).sort();
  const left = async () => ((await news()).left ?? []).map((p) => [p.title, ...(p.left ?? [])]);
  const add = async (kind: WordKind, text: string, host?: string) => (await f.worker["articles.words.add.v1"]({ kind, text, ...(host ? { siteId: ids[host] ?? "" } : {}) }, ctx));
  const remove = (w: Pick<Word, "id">) => f.worker["articles.words.remove.v1"]({ id: w.id }, ctx);
  const words = async () => (await f.worker["articles.words.list.v1"]({}, ctx)).words;
  const send = async (host: string, posts: Item[]) => { f.web[url(host)] = feed(host, posts); return f.worker["articles.refresh.v1"]({ id: ids[host] ?? "" }, ctx); };
  const widget = async () => (await f.worker["articles.widget.new.v1"]({}, ctx)) as WidgetData & { items?: { title: string; subtitle?: string }[] };
  const launcher = async () => (await f.worker["articles.launcher.new.v1"]({}, ctx)) as LauncherAnswer & { sections: { title: string; items: { title: string; subtitle?: string }[] }[] };
  return { f, ctx, ids, news, titles, left, add, remove, words, send, widget, launcher };
}
const TWO = { river: [{ n: "a", title: "Football tonight" }, { n: "b", title: "Water is high", text: "Even the football field is wet." }, { n: "c", title: "Trout", labels: ["Sport"] }], hill: [{ n: "d", title: "Football on a slope" }, { n: "e", title: "Sheep" }] };
afterEach(() => { vi.useRealTimers(); });

describe("left out", () => {
  it("applies to the posts that are here, by title, text and label, and taking it away brings them back", async () => {
    const t = await setUp(TWO), before = await t.titles();
    const { word, undo } = await t.add("left", "FOOTBALL");
    expect([await t.titles(), await t.left(), word.caught]).toEqual([["Sheep", "Trout"], expect.arrayContaining([["Football tonight", "FOOTBALL"], ["Water is high", "FOOTBALL"], ["Football on a slope", "FOOTBALL"]]), 3]);
    expect(undo).toEqual({ action: "articles.words.remove.v1", input: { id: word.id }, title: "Remove the word “FOOTBALL”" });
    const sport = await t.add("left", "sport");
    expect(await t.titles()).toEqual(["Sheep"]);
    const gone = await t.remove(word);
    expect(gone).toMatchObject({ removed: true, undo: { action: "articles.words.add.v1", input: { kind: "left", text: "FOOTBALL" } } });
    await t.remove(sport.word);
    expect([await t.titles(), await t.left()]).toEqual([before, []]);
    expect(await t.remove(word)).toEqual({ removed: false });
  });
  it("for one site, only there", async () => {
    const t = await setUp(TWO);
    await t.add("left", "football", "hill");
    expect(await t.titles()).toEqual(["Football tonight", "Sheep", "Trout", "Water is high"]);
  });
  it("new posts are looked at as they come, and wait under their site", async () => {
    const t = await setUp(TWO);
    await t.add("left", "goal");
    await t.send("hill", [{ n: "g", title: "A late goal", daysAgo: 0 }, { n: "h", title: "Lambs", daysAgo: 0 }, ...TWO.hill]);
    expect(await t.titles()).toContain("Lambs");
    expect(await t.left()).toEqual([["A late goal", "goal"]]);
    const site = (await t.f.worker["articles.posts.list.v1"]({ scope: "site", siteId: t.ids.hill ?? "" }, t.ctx)).posts;
    expect(site.find((p) => p.title === "A late goal")).toMatchObject({ left: ["goal"] });
    expect(JSON.stringify(site)).not.toContain('"hits"');
  });
  it("a post edited to mention it goes, and one whose site adds a label later too", async () => {
    const t = await setUp(TWO);
    await t.add("left", "goal");
    await t.send("hill", [{ n: "d", title: "Football on a slope", text: "The goal rolled away." }, { n: "e", title: "Sheep", labels: ["Goal"] }]);
    expect((await t.left()).map(([x]) => x).sort()).toEqual(["Football on a slope", "Sheep"]);
    expect((await t.words())[0]?.caught).toBe(2);
  });
  it("does not touch what was there before the site was followed, nor what was read", async () => {
    const t = await setUp({ river: Array.from({ length: 8 }, (_, i) => ({ n: `f${i}`, title: `Football ${i}`, daysAgo: i + 0.1 })) });
    const first = (await t.news()).posts[0];
    await t.f.worker["articles.posts.mark.v1"]({ items: [{ siteId: first?.siteId ?? "", id: first?.id ?? "" }], read: true }, t.ctx);
    const { word } = await t.add("left", "football");
    expect([word.caught, (await t.left()).length]).toEqual([3, 3]);
    await t.remove(word);
    expect((await t.titles()).length).toBe(2);
    // Read in this visit, it stays until it is left out.
    expect((await t.f.worker["articles.posts.list.v1"]({ scope: "new", keep: [first?.id ?? ""] }, t.ctx)).posts).toHaveLength(3);
    await t.add("left", "football");
    expect((await t.f.worker["articles.posts.list.v1"]({ scope: "new", keep: [first?.id ?? ""] }, t.ctx)).posts).toHaveLength(0);
  });
});

describe("only these", () => {
  it("one site comes with a few words, and the others as before", async () => {
    const t = await setUp(TWO);
    const trout = await t.add("only", "trout", "river");
    expect(await t.titles()).toEqual(["Football on a slope", "Sheep", "Trout"]);
    expect(await t.left()).toEqual(expect.arrayContaining([["Football tonight"], ["Water is high"]]));
    await t.add("only", "water", "river");
    expect(await t.titles()).toEqual(["Football on a slope", "Sheep", "Trout", "Water is high"]);
    // What is left out stays out, also when the site is followed for it.
    await t.add("left", "trout");
    expect(await t.titles()).not.toContain("Trout");
    await t.remove(trout.word);
    expect((await t.words()).map((w) => w.kind).sort()).toEqual(["left", "only"]);
  });
  it("needs a site, and a word to watch for has none", async () => {
    const t = await setUp(TWO);
    await expect(t.add("only", "trout")).rejects.toMatchObject({ code: "invalid_input" });
    await expect(t.add("watched", "trout", "river")).rejects.toMatchObject({ code: "invalid_input" });
    await expect(t.f.worker["articles.words.add.v1"]({ kind: "left", text: "x y", siteId: "s0" }, t.ctx)).rejects.toMatchObject({ code: "not_found" });
    await expect(t.add("nothing" as WordKind, "trout")).rejects.toMatchObject({ code: "invalid_input" });
  });
});

describe("watched", () => {
  it("wins over what is left out and over only these, and says which word it was", async () => {
    const t = await setUp(TWO);
    await t.add("left", "football");
    await t.add("only", "sheep", "hill");
    await t.add("watched", "Slope");
    const { posts } = await t.news();
    expect(posts.find((p) => p.title === "Football on a slope")).toMatchObject({ watched: ["Slope"] });
    expect(await t.titles()).toEqual(["Football on a slope", "Sheep", "Trout"]);
  });
  it("is first in the widget and in the launcher, also when its site is a busy one", async () => {
    const busy = Array.from({ length: 30 }, (_, i) => ({ n: `p${i}`, title: `Post ${i}`, daysAgo: i * 0.05 }));
    const t = await setUp({ busy: busy.slice(20), slow: [{ n: "s", title: "A slow one", daysAgo: 1 }, { n: "t", title: "Another", daysAgo: 20 }] });
    await t.add("watched", "Kaveri");
    await t.send("busy", [...busy.slice(0, 20).map((p) => (p.n === "p15" ? { ...p, text: "The Kaveri is rising." } : p)), ...busy.slice(20)]);
    const w = await t.widget();
    expect(checkWidgetData(w)).toBeNull();
    expect(w.items?.[0]).toMatchObject({ title: "Post 15", subtitle: "busy · You watch for: Kaveri" });
    expect(w.items?.filter((i) => i.title === "Post 15")).toHaveLength(1);
    const l = await t.launcher();
    expect([l.sections[0]?.title, l.sections[0]?.items.map((i) => [i.title, i.subtitle])]).toEqual(["Watched", [["Post 15", "busy · You watch for: Kaveri"]]]);
    expect(l.sections.slice(1).flatMap((s) => s.items).some((i) => i.title === "Post 15")).toBe(false);
  });
  it("the widget and the launcher show nothing that is left out", async () => {
    const t = await setUp(TWO), pushed = () => JSON.stringify(t.f.widgets.at(-1));
    const { word } = await t.add("left", "football");
    expect([JSON.stringify(await t.widget()), JSON.stringify(await t.launcher()), pushed()].filter((s) => /football/i.test(s))).toEqual([]);
    await t.remove(word);
    expect([JSON.stringify(await t.widget()), pushed()].every((s) => /football/i.test(s))).toBe(true);
  });
});

describe("what a word caught", () => {
  it("counts two weeks, also of a site that sends more than is kept", async () => {
    const t = await setUp({ river: [{ n: "x", title: "First" }, { n: "y", title: "Second" }] });
    await t.add("left", "goal");
    for (let round = 0; round < 3; round++) await t.send("river", Array.from({ length: 100 }, (_, i) => ({ n: `r${round}-${i}`, title: `Goal ${round} ${i}`, daysAgo: 0.02 - round * 0.005 - i * 0.00001 })));
    expect((await t.f.worker["articles.posts.list.v1"]({ scope: "site", siteId: t.ids.river ?? "" }, t.ctx)).posts).toHaveLength(LIMITS.postsPerSite);
    expect((await t.words())[0]?.caught).toBe(300);
    vi.useFakeTimers({ now: Date.now() + (WORD_DAYS + 1) * DAY, toFake: ["Date"] });
    expect((await t.words())[0]?.caught).toBe(0);
  });
  it("is the same after it was taken away and put back", async () => {
    const t = await setUp(TWO), { word } = await t.add("left", "football");
    await t.remove(word);
    expect((await t.add("left", "football")).word.caught).toBe(3);
  });
});

describe("keeping them", () => {
  it("one word once, however it is written", async () => {
    const t = await setUp(TWO), { word } = await t.add("left", "Café");
    expect(await t.add("left", "  CAFE ")).toEqual({ word, had: true });
    // Left out everywhere is left out here.
    expect((await t.add("left", "cafe", "river")).had).toBe(true);
    expect((await t.add("watched", "cafe")).had).toBeUndefined();
    expect(await t.words()).toHaveLength(2);
  });
  it("says why a word cannot be used, and how many there may be", async () => {
    const t = await setUp(TWO);
    for (const w of ["", "  ", "!", "a", "x".repeat(80)]) await expect(t.add("left", w), w).rejects.toMatchObject({ code: "invalid_input" });
    await expect(t.f.worker["articles.words.add.v1"]({ kind: "left", text: { a: 1 } as unknown as string }, t.ctx)).rejects.toMatchObject({ code: "invalid_input" });
    t.f.store.set(KEYS.chosen, Array.from({ length: LIMITS.words }, (_, i) => ({ id: `w${i}`, kind: "left", text: `word ${i}`, addedAt: 1 })));
    await expect(t.add("left", "one more")).rejects.toMatchObject({ code: "conflict", message: expect.stringContaining("Remove one first") });
  });
  it("a word added while a check brings posts misses none of them", async () => {
    const t = await setUp(TWO);
    let once = true;
    const key = KEYS.posts(t.ids.hill ?? "");
    let adding: Promise<unknown> | undefined;
    // The check has read the words already, and is about to write its posts, when the person adds one.
    t.f.hooks.before = (op, k) => { if (op === "compareExchange" && k === key && once) { once = false; adding = t.add("left", "goal"); } };
    await t.send("hill", [{ n: "g", title: "A late goal", daysAgo: 0 }, ...TWO.hill]);
    await adding;
    expect((await t.left()).map(([x]) => x)).toEqual(["A late goal"]);
  });
  it("looks at titles even when there is no time for the texts", async () => {
    const long = [{ n: "a", title: "Football" }, { n: "b", title: "Long", text: `${"Many other words. ".repeat(40)} Then football.` }];
    const t = await setUp({ river: long }), hurried = { ...t.ctx, deadlineAt: Date.now() + 3000 }, input = { kind: "left", text: "football" } as const;
    const { word } = await t.f.worker["articles.words.add.v1"](input, hurried);
    expect(word.caught).toBe(1);
    await t.remove(word);
    expect((await t.f.worker["articles.words.add.v1"](input, t.ctx)).word.caught).toBe(2);
  });
  it("goes with its site when that is let go of for good, and comes back with it before", async () => {
    const t = await setUp(TWO);
    await t.add("only", "trout", "river");
    await t.f.worker["articles.site.unfollow.v1"]({ id: t.ids.river ?? "" }, t.ctx);
    await t.f.worker["articles.site.restore.v1"]({ id: t.ids.river ?? "" }, t.ctx);
    expect(await t.titles()).toEqual(["Football on a slope", "Sheep", "Trout"]);
    // A word chosen while it was away counts for it too, whichever way it comes back.
    await t.f.worker["articles.site.unfollow.v1"]({ id: t.ids.river ?? "" }, t.ctx);
    const { word } = await t.add("left", "trout");
    await t.f.worker["articles.site.restore.v1"]({ id: t.ids.river ?? "" }, t.ctx);
    expect(await t.titles()).toEqual(["Football on a slope", "Sheep"]);
    await t.f.worker["articles.site.unfollow.v1"]({ id: t.ids.river ?? "" }, t.ctx);
    await t.remove(word);
    await t.add("left", "sheep");
    await t.add("watched", "tonight");
    await t.f.worker["articles.site.follow.v1"]({ feed: url("river") }, t.ctx);
    expect(await t.titles()).toEqual(["Football on a slope", "Football tonight", "Trout"]);
    await t.f.worker["articles.site.unfollow.v1"]({ id: t.ids.river ?? "" }, t.ctx);
    vi.useFakeTimers({ now: Date.now() + 31 * DAY, toFake: ["Date"] });
    await t.f.worker["articles.refresh.v1"]({}, t.ctx);
    expect((await t.words()).map((w) => w.text).sort()).toEqual(["sheep", "tonight"]);
  });
  it("is not in the file of sites", async () => {
    const t = await setUp(TWO);
    await t.add("only", "secretword", "river");
    await t.add("left", "secretword");
    const { sites } = await t.f.worker["articles.sites.list.v1"]({}, t.ctx);
    expect(writeSiteList(sites) + JSON.stringify(sites)).not.toContain("secretword");
  });
  it("refuses agents, and nothing of it reaches them", async () => {
    const t = await setUp(TWO);
    for (const actor of [{ kind: "agent", runId: "r", appId: "dev.mini.agent" }, { kind: "external", agentId: "a", name: "x" }, { kind: "app", appId: "dev.mini.browser" }] as WorkerCtx["actor"][]) {
      const as = t.f.as(actor);
      await expect(t.f.worker["articles.words.list.v1"]({}, as)).rejects.toMatchObject({ code: "forbidden" });
      await expect(t.f.worker["articles.words.add.v1"]({ kind: "left", text: "football" }, as)).rejects.toMatchObject({ code: "forbidden" });
      await expect(t.f.worker["articles.words.remove.v1"]({ id: "w1" }, as)).rejects.toMatchObject({ code: "forbidden" });
    }
    expect((await t.f.worker["articles.words.list.v1"]({}, t.f.as(YOU))).words).toEqual([]);
  });
});
