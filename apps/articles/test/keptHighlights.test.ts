// Where highlights are kept: by the article's address, whatever becomes of the article itself, until the person removes them.
import { describe, expect, it } from "vitest";
import { articleId, HIGHLIGHTS, wordsOf } from "../src/core/highlights";
import { KEYS } from "../src/core/types";
import { fake, rss } from "./fake";

const DAY = 86_400_000, URL = "https://river.example/p/1";
const words = (text: string, place = 0) => ({ text, before: "", after: "", place });
const start = (web?: Record<string, string>) => {
  const f = fake(web ? { web } : {}), w = f.worker;
  return {
    ...f,
    add: (text: string, o: { place?: number; url?: string; instead?: string[]; note?: string; color?: "blue"; fromPost?: { siteId: string; id: string } } = {}) => {
      const { place = 0, url = URL, instead, fromPost, ...h } = o;
      return w["articles.highlight.add.v1"]({ url, title: "Post 1", site: "River Notes", highlight: { ...words(text, place), ...h }, ...(instead ? { instead } : {}), ...(fromPost ? { fromPost } : {}) }, f.ctx);
    },
    list: async () => (await w["articles.highlights.list.v1"]({}, f.ctx)).articles,
  };
};

describe("one article, one record", () => {
  it("has the id its saved copy has, so both show the same highlights", async () => {
    const f = start();
    const { article } = await f.add("the water rose");
    const { page } = await f.worker["articles.saved.put.v1"]({ url: "http://www.river.example/p/1/?utm_source=feed", title: "x", blocks: [{ t: "p", spans: [{ text: "the water rose" }] }] }, f.ctx);
    expect(page.id).toBe(article.id);
    expect(articleId(page.url)).toBe(article.id);
    // Saved again, removed from Saved: the highlights are not the page's.
    await f.worker["articles.saved.put.v1"]({ url: URL, title: "x", blocks: [{ t: "p", spans: [{ text: "other" }] }] }, f.ctx);
    await f.worker["articles.saved.remove.v1"]({ id: page.id }, f.ctx);
    expect((await f.list())[0]?.items.map((h) => h.text)).toEqual(["the water rose"]);
  });
  it("lists them in the article's order, the article marked last first", async () => {
    const f = start();
    await f.add("second", { place: 90 }); await f.add("first", { place: 3 });
    await new Promise((r) => setTimeout(r, 3));
    await f.add("elsewhere", { url: "https://a.example/" });
    expect((await f.list()).map((a) => a.items.map((h) => h.text))).toEqual([["elsewhere"], ["first", "second"]]);
  });
  it("knows its post, also when it was marked in the saved copy", async () => {
    const f = start({ "https://river.example/feed": rss([{ n: 1, daysAgo: 1 }]) });
    const { site } = await f.worker["articles.site.follow.v1"]({ feed: "https://river.example/feed" }, f.ctx);
    const post = (await f.worker["articles.posts.list.v1"]({ scope: "new" }, f.ctx)).posts[0];
    if (!post) throw new Error("no post");
    const from = { siteId: site.id, id: post.id };
    await f.worker["articles.saved.put.v1"]({ url: post.url, title: post.title, blocks: [{ t: "p", spans: [{ text: "x" }] }], fromPost: from }, f.ctx);
    expect((await f.add("x")).article.post).toEqual(from);
  });
});

describe("what becomes of the article", () => {
  it("a post that made room for newer ones, and a site unfollowed for good, leave the words, title, site and address", async () => {
    const f = start({ "https://river.example/feed": rss([{ n: 1, daysAgo: 1 }]) });
    const { site } = await f.worker["articles.site.follow.v1"]({ feed: "https://river.example/feed" }, f.ctx);
    const post = (await f.worker["articles.posts.list.v1"]({ scope: "new" }, f.ctx)).posts[0];
    await f.add("kept", { fromPost: { siteId: site.id, id: post?.id ?? "" }, note: "why" });
    f.web["https://river.example/feed"] = rss(Array.from({ length: 200 }, (_, n) => ({ n: n + 10, daysAgo: n / 500 })));
    await f.worker["articles.refresh.v1"]({ id: site.id, force: true }, f.ctx);
    await expect(f.worker["articles.post.get.v1"]({ siteId: site.id, id: post?.id ?? "" }, f.ctx)).rejects.toThrow("no longer kept");
    await f.worker["articles.site.unfollow.v1"]({ id: site.id }, f.ctx);
    const key = `keptsite:${site.id}`, gone = f.store.get(key) as { keptAt: number };
    f.store.set(key, { ...gone, keptAt: Date.now() - 40 * DAY });
    await f.worker["articles.refresh.v1"]({}, f.ctx);
    expect([...f.store.keys()].some((k) => k.startsWith("posts:"))).toBe(false);
    expect((await f.list())[0]).toMatchObject({ url: URL, title: "Post 1", site: "River Notes", items: [{ text: "kept", note: "why" }] });
  });
});

describe("changing", () => {
  it("takes the place of the ones it lies over, with their notes and colour", async () => {
    const f = start();
    const a = await f.add("the water", { note: "one", color: "blue" }), b = await f.add("rose", { place: 9, note: "two" });
    const { article } = await f.add("the water rose", { instead: [a.id, b.id, "nothere"] });
    expect(article.items).toMatchObject([{ text: "the water rose", note: "one\ntwo", color: "blue" }]);
  });
  it("changes the colour and the note, and takes an empty note away", async () => {
    const f = start(), { article, id } = await f.add("words");
    const to = async (change: { color?: "pink"; note?: string }) => (await f.worker["articles.highlight.update.v1"]({ article: article.id, id, ...change }, f.ctx)).article.items[0];
    expect(await to({ color: "pink" })).toMatchObject({ color: "pink", text: "words" });
    expect(await to({ note: "  mine \n" })).toMatchObject({ color: "pink", note: "mine" });
    expect((await to({ note: " " }))?.note).toBeUndefined();
    await expect(f.worker["articles.highlight.update.v1"]({ article: article.id, id, color: "red" as never }, f.ctx)).rejects.toThrow("color is");
    await expect(f.worker["articles.highlight.update.v1"]({ article: article.id, id: "nope" }, f.ctx)).rejects.toThrow("not here any more");
  });
  it("removes one, and its undo puts it back as it was", async () => {
    const f = start(), { article, id } = await f.add("words", { note: "mine" });
    const r = await f.worker["articles.highlight.remove.v1"]({ article: article.id, id }, f.ctx);
    expect(r).toMatchObject({ removed: true, article: { items: [] }, undo: { action: "articles.highlight.restore.v1", input: { article: article.id, id }, title: "Highlight “words” again" } });
    expect(await f.list()).toEqual([]);
    expect(await f.worker["articles.highlight.remove.v1"]({ article: article.id, id }, f.ctx)).toEqual({ removed: false });
    await f.worker["articles.highlight.restore.v1"]({ article: article.id, id }, f.ctx);
    await f.worker["articles.highlight.restore.v1"]({ article: article.id, id }, f.ctx); // twice is once
    expect(await f.list()).toMatchObject([{ items: [{ id, text: "words", note: "mine" }] }]);
    expect(JSON.stringify(await f.list())).not.toContain("goneAt");
  });
  it("lets go of removed ones after 30 days, and of nothing else", async () => {
    const f = start(), a = await f.add("stays"), b = await f.add("goes", { place: 20 }), c = await f.add("alone", { url: "https://a.example/" });
    for (const x of [b, c]) await f.worker["articles.highlight.remove.v1"]({ article: x.article.id, id: x.id }, f.ctx);
    const age = (days: number) => { for (const [k, v] of f.store) if (k.startsWith("marks:")) f.store.set(k, JSON.parse(JSON.stringify(v), (key, val) => (key === "goneAt" ? Date.now() - days * DAY : val))); };
    age(29); await f.worker["articles.refresh.v1"]({}, f.ctx);
    expect([...f.store.keys()].filter((k) => k.startsWith("marks:")).length).toBe(2);
    age(31); await f.worker["articles.refresh.v1"]({}, f.ctx);
    expect([...f.store.keys()].filter((k) => k.startsWith("marks:"))).toEqual([KEYS.marks(a.article.id)]);
    expect(JSON.stringify([...f.store])).not.toContain("goes");
    await expect(f.worker["articles.highlight.restore.v1"]({ article: b.article.id, id: b.id }, f.ctx)).rejects.toThrow("not here any more");
  });
});

describe("limits", () => {
  it("says so when an article is full, and still takes one in the place of another", async () => {
    const f = start();
    let last = "";
    for (let i = 0; i < HIGHLIGHTS.perArticle; i++) last = (await f.add(`w${i}`, { place: i })).id;
    await expect(f.add("more")).rejects.toThrow("100 highlights, which is the most");
    expect((await f.add("instead", { instead: [last] })).article.items).toHaveLength(100);
  });
  it("cuts what is too long, and refuses what is nothing or has no web address", async () => {
    const f = start();
    const { article } = await f.add("ம".repeat(5000), { note: "n".repeat(5000) });
    expect([article.items[0]?.text.length, article.items[0]?.note?.length]).toEqual([HIGHLIGHTS.text, HIGHLIGHTS.keptNote]);
    await expect(f.add("  ")).rejects.toThrow("no words");
    await expect(f.add("x", { url: "javascript:alert(1)" })).rejects.toThrow("web address");
  });
  it("keeps every one that is made at the same time", async () => {
    const f = start();
    let once = false;
    f.hooks.before = (op, key) => { if (!once && op === "compareExchange" && key.startsWith("marks:")) { once = true; f.store.set(key, { id: key.slice(6), url: URL, title: "Post 1", site: "s", changedAt: 1, items: [{ ...words("theirs"), id: "x", color: "yellow", at: 1 }] }); } };
    expect((await f.add("mine", { place: 5 })).article.items.map((h) => h.text)).toEqual(["theirs", "mine"]);
  });
});

it("as words to hand over: whole highlights in order, with whose words are whose", () => {
  const h = (text: string, place: number, note?: string) => ({ ...words(text, place), at: place, ...(note ? { note } : {}) });
  expect(wordsOf([h("b", 2), h("a", 1, "mine")])).toEqual({ text: "a\n\nMy note: mine\n\nb", count: 2, left: 0 });
  expect(wordsOf([h("a".repeat(50), 1), h("b".repeat(60), 2), h("c", 3)], 60)).toEqual({ text: `${"a".repeat(50)}\n\nc`, count: 2, left: 1 });
});
