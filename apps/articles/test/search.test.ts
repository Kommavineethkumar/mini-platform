// Searching what is kept: that it is right after every change, after an update, and after a call that was cut off halfway.
import { afterEach, describe, expect, it, vi } from "vitest";
import { search, shareOf } from "../src/core/search";
import { KEYS, LIMITS, type Block, type Found, type SearchMore } from "../src/core/types";
import { fake, rss, YOU } from "./fake";

afterEach(() => { vi.useRealTimers(); vi.restoreAllMocks(); });
type F = ReturnType<typeof fake>;
const FEED = "https://river.example/feed", p = (text: string): Block => ({ t: "p", spans: [{ text }] });
const put = async (f: F, n: number | string, title: string, text: string, o: Record<string, unknown> = {}) => (await f.worker["articles.saved.put.v1"]({ url: `https://a.example/${n}`, title, blocks: text.split("\n").map(p), ...o }, f.ctx)).page;
/** Asks until all is looked through, as the view does. */
async function find(f: F, query: string): Promise<(Found & { of?: number })[]> {
  const out: Found[] = [];
  let more: SearchMore | undefined;
  for (let i = 0; i < 500; i++) {
    const r = await f.worker["articles.search.v1"]({ query, ...(more ? { more: JSON.parse(JSON.stringify(more)) } : {}) }, f.ctx);
    out.push(...r.found);
    more = r.more;
    if (!r.looking) return out.sort((a, b) => b.score - a.score);
  }
  throw new Error("it never ends");
}
const titles = async (f: F, query: string) => (await find(f, query)).map((x) => x.title);
const words = (f: F) => [...f.store.keys()].filter((k) => k.startsWith("words1:")).sort();
const marks = (f: F) => [...f.store.keys()].filter((k) => k.startsWith("reword:"));
const forget = (f: F) => { for (const k of [...f.store.keys()]) if (/^(?:words1|reword)/.test(k)) f.store.delete(k); };
const ready = async (f: F) => { for (let i = 0; i < 200; i++) if (!(await f.worker["articles.search.ready.v1"]({}, f.ctx)).left) return; throw new Error("never ready"); };
/** With the kept words, without them, and with them made anew, a search answers the same. */
async function same(f: F, query: string, want: string[]): Promise<void> {
  const now = await find(f, query);
  expect(now.map((x) => x.title), query).toEqual(want);
  const g = fake();
  for (const [k, v] of f.store) g.store.set(k, structuredClone(v));
  forget(g);
  const strip = (l: Found[]) => l.map(({ score: _score, ...x }) => x);
  expect(strip(await find(g, query)), `${query}, read anew`).toEqual(strip(now));
  await ready(g);
  expect(marks(g)).toEqual([]);
  expect(strip(await find(g, query)), `${query}, made anew`).toEqual(strip(now));
}
const river = (o: Parameters<typeof rss>[0]) => fake({ web: { [FEED]: rss(o) } });
const follow = async (f: F) => (await f.worker["articles.site.follow.v1"]({ feed: FEED }, f.ctx)).site;

describe("what is found", () => {
  it("is in the text of saved pages and posts, best first, with the line", async () => {
    const f = river([{ n: 1, daysAgo: 1, title: "Low water", full: "<p>Nothing here.</p><p>A limpet walks home <b>at night</b>.</p>" }, { n: 2, daysAgo: 2, title: "The limpet", full: "<p>It looks.</p>" }]);
    await follow(f);
    const page = await put(f, 1, "Rock pools", "First words.\nWhat the limpet knows about rocks.", { byline: "Mara Lind" });
    const all = await find(f, "LIMPET");
    expect(all.map((x) => [x.kind, x.title, x.line])).toEqual([["post", "The limpet", undefined], ["page", "Rock pools", "First words. What the limpet knows about rocks."], ["post", "Low water", "Nothing here. A limpet walks home at night."]]);
    expect(all[1]).toMatchObject({ id: page.id, at: page.savedAt });
    expect(all[2]).toMatchObject({ siteId: expect.any(String), id: expect.any(String) });
    await same(f, "limpet home", ["Low water"]);
    await same(f, '"home at night"', ["Low water"]);
    await same(f, '"night at home"', []);
    await same(f, "limpet river", ["The limpet", "Low water"]); // the site's name helps
    await same(f, "mara rocks", ["Rock pools"]);
    expect((await find(f, "mara"))[0]).toMatchObject({ by: "Mara Lind" });
    for (const none of ["", "  ", '"', "?!"]) expect(await find(f, none)).toEqual([]);
  });
  it("in Tamil, Hindi, Japanese, Chinese and Thai", async () => {
    const f = fake();
    for (const [i, t] of ["மாலையில் மழை வந்தது", "वह हिन्दी में लिखता है", "雨の日の本棚とガラス", "我们在北京大学学习", "น้ำท่วมกรุงเทพมหานคร"].entries()) await put(f, i, `N${i}`, t);
    for (const [q, n] of [["மழை", 0], ["हिन्दी लिख", 1], ["本棚", 2], ["日の本棚", 2], ["棚", 2], ["北京 学习", 3], ["北京大学", 3], ["กรุงเทพ", 4]] as const) await same(f, q, [`N${n}`]);
    for (const q of ["மாழை", "本日", "北学", "日の棚"]) await same(f, q, []);
  });
  it("shows a post and the page saved from it as one thing", async () => {
    const f = river([{ n: 1, daysAgo: 1, title: "Low water", full: "<p>A limpet walks home.</p>" }]);
    const site = await follow(f), post = (await f.worker["articles.posts.list.v1"]({ scope: "new" }, f.ctx)).posts[0];
    const copy = await put(f, "x", "Low water", "A limpet walks home.\nAnd more of it: barnacles.", { url: post?.url, fromPost: { siteId: site.id, id: post?.id }, auto: true });
    // A copy that Articles made is the text of its post, not a page the person saved.
    expect(await find(f, "barnacles")).toMatchObject([{ kind: "post", siteId: site.id, id: post?.id, line: "A limpet walks home. And more of it: barnacles." }]);
    expect(new Set((await find(f, "limpet")).map((x) => x.same)).size).toBe(1);
    await f.worker["articles.saved.progress.v1"]({ id: copy.id, progress: 0, keep: true }, f.ctx);
    expect(await find(f, "barnacles")).toMatchObject([{ kind: "page", id: copy.id }]);
  });
  it("says when a site sent only first lines, on the post and for the whole search", async () => {
    const f = fake();
    const at = Date.now();
    f.store.set(KEYS.site("s1"), { id: "s1", title: "Ledger", home: "", feed: "https://l.example/", addedAt: 1 });
    f.store.set(KEYS.posts("s1"), [{ id: "p1", siteId: "s1", title: "Ferry", url: "https://l.example/1", at, seenAt: at, summary: "It waits for the train.", words: 5, partial: true }]);
    for (const step of [async () => {}, () => ready(f)]) {
      await step();
      expect(await f.worker["articles.search.v1"]({ query: "train" }, f.ctx)).toMatchObject({ found: [{ title: "Ferry", short: true, line: "It waits for the train." }], short: true });
      expect(await f.worker["articles.search.v1"]({ query: "zzz" }, f.ctx)).toEqual({ found: [], short: true });
    }
  });
});

describe("it stays right", () => {
  it("over saving again, removing, putting back, and the days after", async () => {
    const f = fake();
    const a = await put(f, 1, "One", "A limpet at home."), b = await put(f, 2, "Two", "A limpet away.");
    expect([words(f).length, marks(f)]).toEqual([new Set([a, b].map((x) => shareOf(x.id))).size, []]);
    await put(f, 1, "One", "A barnacle at home.");
    await same(f, "limpet", ["Two"]);
    await same(f, "barnacle", ["One"]);
    await f.worker["articles.saved.remove.v1"]({ id: a.id }, f.ctx);
    await same(f, "barnacle", []);
    await f.worker["articles.saved.restore.v1"]({ id: a.id }, f.ctx);
    await same(f, "barnacle", ["One"]);
    await f.worker["articles.saved.remove.v1"]({ id: b.id }, f.ctx);
    await put(f, 2, "Two", "A whelk.");
    await same(f, "limpet", []);
    await same(f, "whelk", ["Two"]);
  });
  it("over new posts, edited ones, ones that fall out of reach, unfollowing and following again", async () => {
    const f = river([{ n: 1, daysAgo: 9, title: "Old", full: "<p>A limpet.</p>" }]);
    const site = await follow(f);
    const look = (posts: Parameters<typeof rss>[0]) => { f.web[FEED] = rss(posts); return f.worker["articles.refresh.v1"]({ id: site.id }, f.ctx); };
    await look([{ n: 2, daysAgo: 1, title: "New", full: "<p>A whelk.</p>" }, { n: 1, daysAgo: 9, title: "Old", full: "<p>A barnacle now.</p>" }]);
    await same(f, "limpet", []);
    await same(f, "whelk", ["New"]);
    await same(f, "barnacle", ["Old"]);
    // Sixty newer ones: only the title and first lines of the older are kept.
    const long = "word ".repeat(120);
    await look([...Array.from({ length: LIMITS.bodiesPerSite }, (_, i) => ({ n: 10 + i, daysAgo: 0.5 - i / 1000, title: `P${i}`, full: `<p>${long} seaweed${i}</p>` })), { n: 2, daysAgo: 1, title: "New", full: "<p>A whelk.</p>" }]);
    expect(f.store.has(KEYS.body(site.id, (await find(f, "whelk"))[0]?.id ?? ""))).toBe(false);
    await same(f, "whelk", ["New"]);
    await same(f, "seaweed59", ["P59"]);
    await f.worker["articles.site.unfollow.v1"]({ id: site.id }, f.ctx);
    await same(f, "whelk", []);
    await f.worker["articles.site.restore.v1"]({ id: site.id }, f.ctx);
    await same(f, "whelk", ["New"]);
    await f.worker["articles.site.unfollow.v1"]({ id: site.id }, f.ctx);
    f.web[FEED] = rss([{ n: 99, daysAgo: 0.01, title: "Since", full: "<p>A crab.</p>" }]);
    await follow(f);
    await same(f, "crab", ["Since"]);
    await same(f, "whelk", ["New"]);
    await f.worker["articles.site.update.v1"]({ id: site.id, title: "Shore Letters" }, f.ctx);
    await same(f, "crab shore", ["Since"]);
    await same(f, "crab river", []);
  });
  it("lets go of the words with a site that is gone for good", async () => {
    const f = river([{ n: 1, daysAgo: 1, full: "<p>A limpet.</p>" }]), site = await follow(f);
    await f.worker["articles.site.unfollow.v1"]({ id: site.id }, f.ctx);
    f.store.set(`keptsite:${site.id}`, { ...(f.store.get(`keptsite:${site.id}`) as object), keptAt: 1 });
    await f.worker["articles.refresh.v1"]({}, f.ctx);
    expect([...f.store.keys()].filter((k) => k.includes(site.id))).toEqual([]);
  });
  it("after an update: everything is found at once, and gets its words quietly", async () => {
    const f = river([{ n: 1, daysAgo: 1, title: "Post", full: "<p>A limpet.</p>" }]);
    await follow(f);
    for (let i = 0; i < 40; i++) await put(f, i, `Page ${i}`, `Number ${i}${i === 33 ? " limpet" : ""}`);
    forget(f);
    const before = f.store.size;
    expect(new Set(await titles(f, "limpet"))).toEqual(new Set(["Page 33", "Post"]));
    expect(f.store.size).toBe(before); // looking writes nothing
    await ready(f);
    expect(words(f).length).toBeGreaterThan(10);
    expect(new Set(await titles(f, "limpet"))).toEqual(new Set(["Page 33", "Post"]));
    const again = JSON.stringify([...f.store]);
    await ready(f);
    expect(JSON.stringify([...f.store])).toBe(again);
  });
  it("after the hourly look alone, for a person who only uses Mini's launcher", async () => {
    const f = river([{ n: 1, daysAgo: 1 }]);
    await follow(f);
    await put(f, 1, "Page", "A limpet.");
    forget(f);
    await f.worker["articles.refresh.v1"]({}, f.as({ kind: "system" } as never));
    expect(words(f).length).toBe(2);
  });

  it("wherever a call is cut off", async () => {
    // Every write is once the last one that got through.
    const changes: [string, (f: F, ids: { site: string; page: string }) => Promise<unknown>][] = [
      ["save again", (f) => put(f, 1, "Page", "A whelk and a crab.")],
      ["new posts", async (f, { site }) => { f.web[FEED] = rss([{ n: 2, daysAgo: 0.1, title: "Second", full: "<p>A whelk.</p>" }, { n: 1, daysAgo: 1, title: "First", full: "<p>A crab.</p>" }]); return f.worker["articles.refresh.v1"]({ id: site }, f.ctx); }],
      ["put back", async (f, { page }) => { await f.worker["articles.saved.remove.v1"]({ id: page }, f.ctx); await f.worker["articles.saved.restore.v1"]({ id: page }, f.ctx); }],
      ["the first time", async (f) => { forget(f); await ready(f); }],
    ];
    let tried = 0;
    for (const [what, change] of changes) {
      for (let stop = 0, cut = true; cut; stop++, tried++) {
        const f = river([{ n: 1, daysAgo: 1, title: "First", full: "<p>A limpet.</p>" }]);
        const site = (await follow(f)).id, page = (await put(f, 1, "Page", "A limpet.")).id;
        let n = 0;
        f.hooks.before = () => { if (n++ >= stop) throw new Error("cut off"); };
        await change(f, { site, page }).catch(() => {});
        cut = n > stop;
        delete f.hooks.before;
        // Whatever the texts are now, the search says the same with the words as without them, then and after the next catching up.
        for (const step of [async () => {}, () => ready(f)]) {
          await step();
          const g = fake();
          for (const [k, v] of f.store) g.store.set(k, structuredClone(v));
          forget(g);
          for (const q of ["limpet", "whelk", "crab"]) expect([what, stop, q, await titles(f, q)]).toEqual([what, stop, q, await titles(g, q)]);
        }
        expect(marks(f).filter((k) => !k.startsWith("reword:p:") || f.store.has(KEYS.saved(k.slice(9)))), `${what} ${stop}`).toEqual([]);
      }
    }
    expect(tried).toBeGreaterThan(20);
  });
  it("when a site changes while its words are being made", async () => {
    const f = river([{ n: 1, daysAgo: 1, title: "First", full: "<p>A limpet.</p>" }]), site = await follow(f);
    f.store.set(KEYS.reword(`s:${site.id}`), "older");
    f.store.delete(KEYS.words(`s:${site.id}`));
    f.hooks.before = (_op, key) => {
      if (!key.startsWith("words1:")) return;
      delete f.hooks.before;
      f.store.set(KEYS.reword(`s:${site.id}`), "newer");
      const posts = f.store.get(KEYS.posts(site.id)) as { id: string; stamp: string }[];
      f.store.set(KEYS.posts(site.id), posts.map((x) => ({ ...x, stamp: "other" })));
      f.store.set(KEYS.body(site.id, posts[0]?.id ?? ""), { html: "<p>A whelk.</p>" });
    };
    await f.worker["articles.search.ready.v1"]({}, f.ctx);
    expect(f.store.get(KEYS.reword(`s:${site.id}`))).toBe("newer");
    expect(await titles(f, "whelk")).toEqual(["First"]);
    await ready(f);
    expect([marks(f), await titles(f, "whelk"), await titles(f, "limpet")]).toEqual([[], ["First"], []]);
  });
  it("shows nothing that the text does not have, whatever the words say", async () => {
    const f = fake(), a = await put(f, 1, "One", "A limpet.");
    f.store.set(KEYS.savedBody(a.id), { blocks: [p("Something else.")] });
    expect(await find(f, "limpet")).toEqual([]);
  });
});

describe("a little at a time", () => {
  const many = async (n: number, text = (i: number) => `Number ${i} limpet`) => { const f = fake(); for (let i = 0; i < n; i++) await put(f, i, `Page ${i}`, text(i)); return f; };
  it("gives the best first and the rest when asked", async () => {
    const f = await many(75);
    const until = () => ({ until: Date.now() + 60_000 });
    const one = await search(f.ctx, { query: "limpet" }, until());
    expect(one.found.length).toBeGreaterThanOrEqual(30);
    expect(one.looking).toBeUndefined();
    const two = await search(f.ctx, { query: "limpet", more: one.more as SearchMore }, until()), three = await search(f.ctx, { query: "limpet", more: two.more as SearchMore }, until());
    expect(three.more).toBeUndefined();
    expect(new Set([...one.found, ...two.found, ...three.found].map((x) => x.id)).size).toBe(75);
  });
  it("answers after each step when there is no time, and finds the same", async () => {
    const f = await many(60, (i) => (i % 7 ? "Nothing" : "A limpet at home")), g = river([{ n: 1, daysAgo: 1 }]);
    for (const h of [f, g]) for (const words of [true, false]) {
      if (!words) forget(h);
      const found: string[] = [];
      let more: SearchMore | undefined, calls = 0, before = "";
      do {
        const r = await search(h.ctx, { query: '"limpet at"', ...(more ? { more } : {}) }, { until: 0 });
        found.push(...r.found.map((x) => x.title));
        more = r.more;
        expect(JSON.stringify(more)).not.toBe(before); // each call gets further
        before = JSON.stringify(more);
      } while (more && ++calls < 400);
      expect(found.sort()).toEqual(h === f ? Array.from({ length: 9 }, (_, i) => `Page ${i * 7}`).sort() : []);
    }
  });
  it("makes the words in small pieces too, and each piece counts", async () => {
    const f = await many(50);
    forget(f);
    let t = 1_800_000_000_000, calls = 0;
    vi.spyOn(Date, "now").mockImplementation(() => (t += 60));
    while ((await f.worker["articles.search.ready.v1"]({}, f.ctx)).left) expect(++calls).toBeLessThan(200);
    expect(calls).toBeGreaterThan(3);
    vi.restoreAllMocks();
    expect((await find(f, "limpet")).length).toBeGreaterThanOrEqual(30);
  });
  it("gets through a site that takes longer than one call has", async () => {
    const f = river(Array.from({ length: 50 }, (_, i) => ({ n: i, daysAgo: i + 1, title: `P${i}`, full: `<p>A limpet ${i}.</p>` })));
    let t = 1_800_000_000_000;
    vi.spyOn(Date, "now").mockImplementation(() => (t += 200));
    const site = await follow(f);
    expect(marks(f)).toEqual([`reword:s:${site.id}`]);
    await ready(f);
    vi.restoreAllMocks();
    expect([marks(f), (await find(f, "limpet 49")).map((x) => x.title)]).toEqual([[], ["P49"]]);
  });
  it("does not let one page that cannot be read hold up the rest", async () => {
    const f = await many(20);
    forget(f);
    f.store.set(KEYS.savedBody((await find(f, "page 3"))[0]?.id ?? ""), { blocks: [{ t: "p" }, null] });
    await ready(f);
    expect(words(f).length).toBeGreaterThan(8);
  });
  it("takes back only what it said itself", async () => {
    const f = await many(1), bad = (more: unknown) => f.worker["articles.search.v1"]({ query: "limpet", more: more as SearchMore }, f.as(YOU));
    for (const more of [5, {}, { packs: ["x"], texts: [], read: [], shown: 0 }, { packs: [], texts: ["p:../a"], read: [], shown: 0 }, { packs: [], texts: ["s:a:b:c"], read: [], shown: 0 }, { packs: [], texts: [], read: [["kv", 1]], shown: 0 }, { packs: [], texts: [], read: [null], shown: 0 }]) await expect(bad(more), JSON.stringify(more)).rejects.toMatchObject({ code: "invalid_input" });
    expect(await bad({ packs: [], texts: ["p:zz", "s:zz@0", "s:zz:pp"], read: [["p:yy", 1]], shown: 0 })).toEqual({ found: [] });
    await expect(f.worker["articles.search.v1"](undefined as never, f.ctx)).resolves.toEqual({ found: [] });
  });
});
