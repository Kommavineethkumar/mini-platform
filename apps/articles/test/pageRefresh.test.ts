// Following a site that offers no feed, through the worker's actions and over many checks: only what is new is new.
import { describe, expect, it } from "vitest";
import type { StoredSite } from "../src/core/store";
import { KEYS, LIMITS, type Post } from "../src/core/types";
import { fake, hostError, rss, type Page } from "./fake";

const HOME = "https://mill.example/", HOUR = 3_600_000, DAY = 24 * HOUR;
type Entry = { slug: string; title: string; daysAgo?: number; text?: string };
const NAMES = ["Ten years of rain", "Who owns the well?", "A roof in two days", "How to oil a gate", "The north wall, again", "Five hinges compared", "What the cellar kept", "Stairs that turn twice", "A lock without a key", "The miller's other hat"];
const entries = (n: number, from = 0): Entry[] => Array.from({ length: n }, (_, i) => ({ slug: `p/story-no-${from + i}`, title: NAMES[from + i] ?? `A story with the number ${from + i}` }));
const page = (list: Entry[], o: { shape?: "new"; more?: string } = {}) => {
  const time = (e: Entry) => (e.daysAgo === undefined ? "" : `<time datetime="${new Date(Date.now() - e.daysAgo * DAY).toISOString()}"></time>`);
  const items = list.map((e) => (o.shape ? `<a class="tile" href="/${e.slug}"><div class="tile-title">${e.title}</div>${time(e)}</a>` : `<article><h2><a href="/${e.slug}">${e.title}</a></h2>${time(e)}${e.text ? `<p>${e.text}</p>` : ""}</article>`)).join("");
  return `<html><head><title>The Mill</title></head><body><nav><a href="/about-the-mill">About the mill and us</a></nav><main class="${o.shape ? "stories tiles" : "posts"}">${items}</main>${o.more ?? ""}</body></html>`;
};
const setUp = async (list: Entry[] = entries(5)) => {
  const f = fake({ web: { [HOME]: page(list) } });
  const { site } = await f.worker["articles.site.follow.v1"]({ feed: HOME }, f.ctx);
  const stored = () => f.store.get(KEYS.site(site.id)) as StoredSite;
  const check = async (to: Page) => { f.web[HOME] = to; return f.worker["articles.refresh.v1"]({ id: site.id }, f.ctx); };
  const posts = async (scope: "new" | "site" = "site"): Promise<Post[]> => (await f.worker["articles.posts.list.v1"]({ scope, siteId: site.id }, f.ctx)).posts;
  const titles = async (scope: "new" | "site" = "site") => (await posts(scope)).map((p) => p.title);
  const readAll = async () => { await f.worker["articles.posts.mark.v1"]({ items: (await posts("new")).map((p) => ({ siteId: site.id, id: p.id })), read: true }, f.ctx); };
  return { f, site, stored, check, posts, titles, readAll };
};

describe("finding and following", () => {
  const find = (f: ReturnType<typeof fake>, url: string) => f.worker["articles.site.find.v1"]({ url }, f.ctx);

  it("shows what is on the page when the site offers nothing else, and changes nothing", async () => {
    const f = fake({ web: { [HOME]: page(entries(6).map((e, i) => ({ ...e, daysAgo: 7 * i + 1 }))) } });
    const { feeds, note } = await find(f, "mill.example");
    expect(note).toBeUndefined();
    expect(feeds).toMatchObject([{ feed: HOME, home: HOME, via: "page", title: "The Mill", latest: NAMES.slice(0, 5).map((title, i) => ({ title, url: `${HOME}p/story-no-${i}` })) }]);
    expect(feeds[0]?.perWeek).toBeCloseTo(1.07, 1);
    expect(f.store.size).toBe(0);
    expect(f.schedules.size).toBe(0);
  });

  it("takes a real feed before the page, named or in a usual place", async () => {
    const named = fake({ web: { [HOME]: page(entries(6)).replace("<title>", `<link rel="alternate" type="application/rss+xml" href="/posts.xml"><title>`), [`${HOME}posts.xml`]: rss([{ n: 1, daysAgo: 1 }]) } });
    expect((await find(named, HOME)).feeds).toMatchObject([{ feed: `${HOME}posts.xml` }]);
    const usual = fake({ web: { [HOME]: page(entries(6)), [`${HOME}atom.xml`]: rss([{ n: 1, daysAgo: 1 }]) } });
    const { feeds } = await find(usual, HOME);
    expect(feeds.map((x) => [x.feed, x.via])).toEqual([[`${HOME}atom.xml`, undefined]]);
  });

  it("follows it with the three first under New, every post a headline without its text", async () => {
    const { f, site, posts, titles } = await setUp([{ ...(entries(1)[0] as Entry), text: "It rained on two hundred and eleven days in the first of them." }, ...entries(4, 1)]);
    expect(site).toMatchObject({ title: "The Mill", via: "page", feed: HOME, home: HOME });
    expect(Object.keys(site)).not.toEqual(expect.arrayContaining(["place", "lost", "newAt", "nextAt"]));
    expect(await titles("new")).toEqual(NAMES.slice(0, 3));
    const all = await posts();
    expect(all.map((p) => [p.bare, p.partial, !!p.old])).toEqual([[true, true, false], [true, true, false], [true, true, false], [true, true, true], [true, true, true]]);
    const get = (i: number) => f.worker["articles.post.get.v1"]({ siteId: site.id, id: all[i]?.id ?? "" }, f.ctx);
    expect((await get(0)).body).toEqual({ html: "<p>It rained on two hundred and eleven days in the first of them.</p>" });
    expect((await get(1)).body).toBeNull();
    expect((await find(f, HOME)).feeds[0]).toMatchObject({ following: site.id, via: "page" });
    expect(f.schedules.size).toBe(1);
  });

  it("refuses a page that lists no posts", async () => {
    const f = fake({ web: { [HOME]: "<html><body><h1>Hello</h1><p>One page, nothing more.</p><a href='/x'>x</a></body></html>" } });
    await expect(f.worker["articles.site.follow.v1"]({ feed: HOME }, f.ctx)).rejects.toMatchObject({ code: "invalid_input", message: "There are no posts to follow at this address." });
    expect((await find(f, HOME)).note).toBe("mill.example does not offer its posts to follow. You can still save single pages from it.");
  });

  it("puts a site back as it was after unfollowing", async () => {
    const { f, site, check, readAll, titles, stored } = await setUp();
    await readAll();
    await f.worker["articles.site.unfollow.v1"]({ id: site.id }, f.ctx);
    f.web[HOME] = page([...entries(1, 5), ...entries(5)]);
    expect((await f.worker["articles.site.follow.v1"]({ feed: HOME }, f.ctx)).site.id).toBe(site.id);
    expect(await titles("new")).toEqual([NAMES[5]]);
    expect(stored().via).toBe("page");
    expect(await check(page([...entries(1, 5), ...entries(5)]))).toMatchObject({ added: 0 });
  });
});

describe("check after check", () => {
  it("brings in a headline that was not there before, and only that", async () => {
    const { check, titles, stored } = await setUp();
    expect(await check(page(entries(5), { more: "<p>Seen by 41 people</p>" }))).toEqual({ checked: 1, added: 0, failed: [] });
    expect(await check(page([...entries(1, 5), ...entries(5)]))).toEqual({ checked: 1, added: 1, failed: [] });
    expect((await titles("new"))[0]).toBe(NAMES[5]);
    expect(await titles()).toHaveLength(6);
    expect(stored().newAt).toBeGreaterThan(0);
  });

  it("takes an edited headline in place, and keeps that it was read", async () => {
    const { check, posts, readAll } = await setUp();
    await readAll();
    const [first, ...rest] = entries(5);
    expect(await check(page([{ ...(first as Entry), title: "Eleven years of rain" }, ...rest]))).toMatchObject({ added: 0 });
    expect((await posts()).find((p) => p.url.endsWith("no-0"))).toMatchObject({ title: "Eleven years of rain", readAt: expect.any(Number), bare: true });
    expect(await posts("new")).toEqual([]);
  });

  it("finds nothing new in another order, or in a post that went and came back", async () => {
    const { check, readAll, posts } = await setUp();
    await readAll();
    for (const list of [[...entries(5)].reverse(), entries(5).slice(1), entries(5), entries(3), entries(5)]) expect(await check(page(list))).toMatchObject({ added: 0, failed: [] });
    expect(await posts("new")).toEqual([]);
    expect(await posts()).toHaveLength(5);
  });

  it("puts what moves up from below under the site, not under New", async () => {
    const { check, readAll, posts, titles } = await setUp();
    await readAll();
    // The site took one post down, and its list of five shows the sixth again.
    expect(await check(page(entries(5, 1)))).toMatchObject({ added: 0 });
    expect(await posts("new")).toEqual([]);
    expect(await titles()).toContain(NAMES[5]);
    // Where nothing went away, the page grows at its end, and that is where the new one is.
    const other = await setUp();
    expect(await other.check(page(entries(6)))).toMatchObject({ added: 1 });
    expect(await other.titles("new")).toContain(NAMES[5]);
  });

  it("knows its posts again after a redesign, at new addresses too", async () => {
    const { check, readAll, posts } = await setUp(entries(6));
    await readAll();
    expect(await check(page(entries(6), { shape: "new" }))).toMatchObject({ added: 0, failed: [] });
    const moved = entries(6).map((e) => ({ ...e, slug: e.slug.replace("p/", "journal/2026/") }));
    expect(await check(page(moved))).toMatchObject({ added: 0, failed: [] });
    expect(await posts("new")).toEqual([]);
    expect((await posts()).map((p) => p.url)).toEqual(moved.map((e) => HOME + e.slug));
    expect(await check(page(moved))).toMatchObject({ added: 0 });
    expect(await posts()).toHaveLength(6);
  });

  it("does not pour a wholly different list into New", async () => {
    const { check, readAll, titles } = await setUp(entries(10));
    await readAll();
    expect(await check(page(entries(20, 10)))).toMatchObject({ added: 3 });
    expect(await titles("new")).toHaveLength(3);
    expect(await titles()).toHaveLength(30);
    // With dates it can tell: what was published since the last good check is new, and the rest is not.
    const dated = await setUp(entries(6).map((e, i) => ({ ...e, daysAgo: 3 + i })));
    await dated.readAll();
    expect(await dated.check(page(entries(12, 20).map((e, i) => ({ ...e, daysAgo: i < 5 ? 0.1 : 5 + i }))))).toMatchObject({ added: 5 });
    expect(await dated.titles("new")).toHaveLength(5);
  });

  it("says after three checks that it no longer finds the posts, and keeps what was there", async () => {
    const { check, stored, titles, f } = await setUp();
    const empty = "<html><body><div id='app'></div><a href='/x'>Start</a></body></html>";
    for (let i = 0; i < 2; i++) {
      expect(await check(empty)).toEqual({ checked: 1, added: 0, failed: [] });
      expect(stored().problem).toBeUndefined();
      expect((stored().nextAt ?? 0) - Date.now()).toBeCloseTo(HOUR, -5);
    }
    expect((await check(empty)).failed).toMatchObject([{ title: "The Mill", problem: "Mini no longer finds the posts on this page" }]);
    expect(await titles()).toEqual(NAMES.slice(0, 5));
    await check(empty);
    expect((stored().nextAt ?? 0) - Date.now()).toBeCloseTo(2 * HOUR, -5);
    expect(await check(page(entries(5)))).toMatchObject({ added: 0, failed: [] });
    expect(stored()).not.toHaveProperty("problem");
    expect(stored()).not.toHaveProperty("lost");
    // One bad answer between good ones is never told.
    await check(empty); await check(page(entries(5))); await check(empty); await check(empty);
    expect((await f.worker["articles.sites.list.v1"]({}, f.ctx)).sites[0]?.problem).toBeUndefined();
  });

  it("backs off from a site that does not answer, like from any other", async () => {
    const { check, stored } = await setUp();
    expect((await check(hostError("timeout"))).failed[0]?.problem).toBe("Didn't answer");
    expect((await check({ status: 403 })).failed[0]?.problem).toBe("The site refused to answer");
    expect((stored().nextAt ?? 0) - Date.now()).toBeCloseTo(2 * HOUR, -5);
  });

  it("asks for a page, and only for what changed", async () => {
    const etag = `"m1"`, seen: Record<string, string>[] = [];
    const f = fake({ web: { [HOME]: (h) => { seen.push(h); return h["if-none-match"] === etag ? { status: 304, body: "" } : { headers: { etag }, body: page(entries(5)) }; } } });
    const { site } = await f.worker["articles.site.follow.v1"]({ feed: HOME }, f.ctx);
    expect(await f.worker["articles.refresh.v1"]({ id: site.id }, f.ctx)).toEqual({ checked: 1, added: 0, failed: [] });
    expect(seen[1]).toMatchObject({ "if-none-match": etag, accept: expect.stringMatching(/^text\/html/) });
  });

  it("looks once an hour at most by itself, and less often when little comes", async () => {
    const { f, site, check, stored } = await setUp();
    const wait = async (quietFor: number) => { f.store.set(KEYS.site(site.id), { ...stored(), addedAt: Date.now() - quietFor }); await check(page(entries(5))); return Math.round(((stored().nextAt ?? 0) - Date.now()) / HOUR); };
    expect([await wait(0), await wait(3 * DAY), await wait(20 * DAY)]).toEqual([1, 3, 6]);
    // Two hours later it is not its turn yet; a person who asks is not made to wait.
    f.store.set(KEYS.site(site.id), { ...stored(), checkedAt: Date.now() - 2 * HOUR, nextAt: Date.now() + 4 * HOUR });
    expect((await f.worker["articles.refresh.v1"]({}, f.ctx)).checked).toBe(0);
    await check(page([...entries(1, 5), ...entries(5)]));
    expect(Math.round(((stored().nextAt ?? 0) - Date.now()) / HOUR)).toBe(1);
  });

  it("does not let go of a post that still stands on the page", async () => {
    const { check, posts, titles } = await setUp(entries(8));
    const pinned = entries(1);
    for (let i = 1; i <= 25; i++) await check(page([...pinned, ...entries(7, i * 7 + 1)]));
    expect(await posts()).toHaveLength(LIMITS.postsPerSite);
    expect(await titles()).toContain(NAMES[0]);
    expect(await check(page([...pinned, ...entries(7, 25 * 7 + 1)]))).toMatchObject({ added: 0 });
  });

  it("leaves a site followed before this as what it is: a feed", async () => {
    const feed = `${HOME}feed`, f = fake({ web: { [feed]: page(entries(6)) } });
    f.store.set(KEYS.site("s1"), { id: "s1", title: "x", home: HOME, feed, addedAt: 1 });
    expect((await f.worker["articles.refresh.v1"]({ id: "s1" }, f.ctx)).failed[0]?.problem).toBe("The address no longer has posts");
    expect(await f.worker["articles.posts.list.v1"]({ scope: "site", siteId: "s1" }, f.ctx)).toEqual({ posts: [] });
  });
});
