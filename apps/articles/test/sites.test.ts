// Finding, following and refreshing sites through the worker's actions, against a small web the tests write.
import { describe, expect, it } from "vitest";
import { KEYS, LIMITS, type Post, type Site } from "../src/core/types";
import { fake, hostError, rss, YOU, type Page } from "./fake";

const FEED = "https://river.example/feed";
const HOUR = 3_600_000, DAY = 24 * HOUR;
const many = (n: number, from = 0) => Array.from({ length: n }, (_, i) => ({ n: n - i + from, daysAgo: i + 1 }));
const listed = async (f: ReturnType<typeof fake>, scope: "new" | "site" = "new", siteId?: string): Promise<Post[]> =>
  (await f.worker["articles.posts.list.v1"]({ scope, ...(siteId ? { siteId } : {}) }, f.ctx)).posts;
const titles = (posts: Post[]) => posts.map((p) => p.title);
/** A site's record as if it was last asked `ago` ms ago. */
const age = (f: ReturnType<typeof fake>, id: string, ago: number) => { const s = f.store.get(KEYS.site(id)) as Site & { nextAt?: number }; f.store.set(KEYS.site(id), { ...s, checkedAt: Date.now() - ago, ...(s.nextAt ? { nextAt: s.nextAt - ago } : {}) }); };
const setUp = async (posts = many(6), web = {}) => {
  const f = fake({ web: { [FEED]: rss(posts), ...web } });
  const { site, undo } = await f.worker["articles.site.follow.v1"]({ feed: FEED }, f.ctx);
  return { f, site, undo };
};

describe("finding", () => {
  const find = (f: ReturnType<typeof fake>, url: string) => f.worker["articles.site.find.v1"]({ url }, f.ctx);
  it("shows a feed for what it is before following it", async () => {
    const f = fake({ web: { [FEED]: rss(many(6)) } });
    const { feeds, note } = await find(f, "river.example/feed");
    expect(note).toBeUndefined();
    expect(feeds).toHaveLength(1);
    expect(feeds[0]).toMatchObject({ feed: FEED, home: "https://river.example/", title: "River Notes", latest: [{ title: "Post 6", url: "https://river.example/p/6" }, {}, {}, {}, {}] });
    expect(feeds[0]?.perWeek).toBeGreaterThan(5);
    expect(f.store.size).toBe(0);
    const { site } = await f.worker["articles.site.follow.v1"]({ feed: FEED }, f.ctx);
    expect((await find(f, "http://www.river.example/feed/")).feeds[0]?.following ?? (await find(f, "river.example/feed")).feeds[0]?.following).toBe(site.id);
  });

  it("reads what a page names, once for the same posts, without its comments", async () => {
    const head = `<head><link rel="alternate" type="application/rss+xml" title="Comments" href="/comments/feed"><link rel="alternate" type="application/rss+xml" href="/feed"><link rel="alternate" type="application/atom+xml" href="/atom"></head>`;
    const f = fake({ web: { "https://river.example/": `<html>${head}</html>`, [FEED]: rss(many(3)), "https://river.example/atom": rss(many(3)), "https://river.example/comments/feed": rss([{ n: 9 }], { title: "Comments" }) } });
    expect((await find(f, "river.example")).feeds.map((x) => x.feed)).toEqual([FEED]);
    const only = fake({ web: { "https://river.example/": `<html>${head.replace(/<link[^>]*(?:"\/feed|\/atom)">/g, "")}</html>`, "https://river.example/comments/feed": rss([{ n: 9 }], { title: "Comments" }) } });
    expect((await find(only, "river.example")).feeds.map((x) => x.title)).toEqual(["Comments"]);
  });

  it("looks in the usual places, five at most, and stops at the first", async () => {
    const f = fake({ web: { "https://river.example/blog/": "<html>no feed named</html>", "https://river.example/rss.xml": rss(many(2)) } });
    expect((await find(f, "https://river.example/blog/")).feeds.map((x) => x.feed)).toEqual(["https://river.example/rss.xml"]);
    expect(f.asked.map((a) => a.url)).toEqual(["https://river.example/blog/", "https://river.example/blog/feed", "https://river.example/feed", "https://river.example/rss.xml"]);
    const none = fake({ web: { "https://river.example/": "<html></html>" } });
    expect(await find(none, "river.example")).toEqual({ feeds: [], note: "river.example does not offer its posts to follow. You can still save single pages from it." });
    expect(none.asked).toHaveLength(6);
  });

  it("says in words why there is nothing", async () => {
    const f = fake({ web: { "https://down.example/": hostError("upstream_error", "could not reach"), "http://old.example/": rss(many(2)), "https://old.example/": hostError("upstream_error"), "https://home.example/": hostError("forbidden") } });
    expect(await find(f, "not an address")).toMatchObject({ feeds: [], note: expect.stringContaining("web address") });
    expect((await find(f, "https://down.example")).note).toBe("down.example did not answer. Check the address, or try again later.");
    expect((await find(f, "https://home.example")).note).toBe("This address is not on the public web.");
    expect((await find(f, "https://river.example/gone")).note).toBe("There is no page at that address on river.example.");
    // Typed without https, a site that only speaks http is still found.
    expect((await find(f, "old.example")).feeds[0]?.feed).toBe("http://old.example/");
  });
  it("lets a permission that was taken away show as what it is", async () => {
    const f = fake({ web: { "https://a.example/": hostError("capability_not_granted", "off") } });
    await expect(find(f, "a.example")).rejects.toMatchObject({ code: "capability_not_granted" });
  });
});

describe("following", () => {
  it("brings the three newest posts into New, and the rest under the site", async () => {
    const { f, site, undo } = await setUp();
    expect(site).toMatchObject({ title: "River Notes", home: "https://river.example/", feed: FEED });
    expect(Object.keys(site)).not.toEqual(expect.arrayContaining(["body", "nextAt", "moved"]));
    expect(titles(await listed(f))).toEqual(["Post 6", "Post 5", "Post 4"]);
    const all = await listed(f, "site", site.id);
    expect(all.map((p) => !!p.old)).toEqual([false, false, false, true, true, true]);
    expect(all[0]).not.toHaveProperty("stamp");
    expect(await f.worker["articles.post.get.v1"]({ siteId: site.id, id: all[5]?.id ?? "" }, f.ctx)).toMatchObject({ post: { title: "Post 1", partial: true }, body: { html: "About 1." } });
    expect(undo).toEqual({ action: "articles.site.unfollow.v1", input: { id: site.id }, title: "Unfollow “River Notes”" });
    expect([...f.schedules.values()]).toEqual([expect.objectContaining({ id: "refresh", action: "articles.refresh.v1", every: "1h", input: {} })]);
  });

  it("brings many sites quietly: one new post of each at most, and none that is not fresh", async () => {
    const web: Record<string, string> = { "https://today.example/f": rss([{ n: 3, daysAgo: 0.2 }, { n: 2, daysAgo: 0.5 }, { n: 1, daysAgo: 1 }]), "https://week.example/f": rss(many(4).map((p) => ({ ...p, daysAgo: p.daysAgo + 3 }))), "https://undated.example/f": rss([{ n: 1 }, { n: 2 }]) };
    const f = fake({ web });
    for (const feed of Object.keys(web)) await f.worker["articles.site.follow.v1"]({ feed, quiet: true }, f.ctx);
    const sites = (await f.worker["articles.sites.list.v1"]({}, f.ctx)).sites;
    const today = sites.find((s) => s.feed === "https://today.example/f");
    expect((await listed(f)).map((p) => [p.siteId, p.title])).toEqual([[today?.id, "Post 3"]]);
    expect(await listed(f, "site", today?.id)).toHaveLength(3);
    // What it publishes from now on comes in as new, like that of any other site.
    web["https://week.example/f"] = rss([{ n: 9, daysAgo: 0 }, ...many(4).map((p) => ({ ...p, daysAgo: p.daysAgo + 3 }))]);
    f.web["https://week.example/f"] = web["https://week.example/f"];
    await f.worker["articles.refresh.v1"]({ force: true }, f.ctx);
    expect(titles(await listed(f)).sort()).toEqual(["Post 3", "Post 9"]);
  });

  it("follows a site once, by any spelling of its address", async () => {
    const { f, site } = await setUp();
    const again = await f.worker["articles.site.follow.v1"]({ feed: "http://www.river.example/feed/" }, f.ctx);
    expect(again.site.id).toBe(site.id);
    expect(again.undo).toBeUndefined();
    expect((await f.worker["articles.sites.list.v1"]({}, f.ctx)).sites).toHaveLength(1);
  });

  it("takes the name a person gives, and refuses what has no posts", async () => {
    const f = fake({ web: { [FEED]: rss(many(1)), "https://a.example/": "<html></html>" } });
    expect((await f.worker["articles.site.follow.v1"]({ feed: FEED, title: " My  river " }, f.ctx)).site.title).toBe("My river");
    await expect(f.worker["articles.site.follow.v1"]({ feed: "https://a.example/" }, f.ctx)).rejects.toMatchObject({ code: "invalid_input", message: "There are no posts to follow at this address." });
    await expect(f.worker["articles.site.follow.v1"]({ feed: "https://b.example/" }, f.ctx)).rejects.toMatchObject({ code: "upstream_error" });
    await expect(f.worker["articles.site.follow.v1"]({ feed: "javascript:x" }, f.ctx)).rejects.toMatchObject({ code: "invalid_input" });
  });

  it("stops at the most it keeps", async () => {
    const f = fake({ web: { [FEED]: rss(many(1)) } });
    for (let i = 0; i < LIMITS.sites; i++) f.store.set(KEYS.site(`s${i}`), { id: `s${i}`, title: "x", home: "", feed: `https://x${i}.example/`, addedAt: 1 });
    await expect(f.worker["articles.site.follow.v1"]({ feed: FEED }, f.ctx)).rejects.toMatchObject({ code: "conflict", message: expect.stringContaining("Unfollow one first") });
  });

  it("still follows when the hourly check cannot be set", async () => {
    const f = fake({ web: { [FEED]: rss(many(1)) } });
    const cap = f.ctx.cap;
    f.ctx.cap = (async (c: string, op: string, a: unknown) => { if (c === "schedule") throw hostError("capability_not_granted"); return cap(c, op, a); }) as typeof cap;
    expect((await f.worker["articles.site.follow.v1"]({ feed: FEED }, f.ctx)).site.title).toBe("River Notes");
  });
});

describe("unfollowing", () => {
  it("takes the site away and puts it back as it was", async () => {
    const { f, site } = await setUp();
    const [first] = await listed(f);
    await f.worker["articles.posts.mark.v1"]({ items: [{ siteId: site.id, id: first?.id ?? "" }], read: true }, f.ctx);
    const gone = await f.worker["articles.site.unfollow.v1"]({ id: site.id }, f.ctx);
    expect(gone).toEqual({ removed: true, undo: { action: "articles.site.restore.v1", input: { id: site.id }, title: "Follow “River Notes” again" } });
    expect(await listed(f)).toEqual([]);
    expect(f.schedules.size).toBe(0);
    expect(await f.worker["articles.site.unfollow.v1"]({ id: site.id }, f.ctx)).toEqual({ removed: false });
    await f.worker["articles.site.restore.v1"]({ id: site.id }, f.ctx);
    expect(titles(await listed(f))).toEqual(["Post 5", "Post 4"]);
    expect(f.schedules.size).toBe(1);
    // Twice is no harm.
    expect((await f.worker["articles.site.restore.v1"]({ id: site.id }, f.ctx)).site.id).toBe(site.id);
  });

  it("remembers what was read when the site is followed again by hand", async () => {
    const { f, site } = await setUp();
    await f.worker["articles.posts.mark.v1"]({ items: (await listed(f)).map((p) => ({ siteId: p.siteId, id: p.id })), read: true }, f.ctx);
    await f.worker["articles.site.unfollow.v1"]({ id: site.id }, f.ctx);
    f.web[FEED] = rss([{ n: 7, daysAgo: 0.1 }, ...many(6)]);
    expect((await f.worker["articles.site.follow.v1"]({ feed: FEED }, f.ctx)).site.id).toBe(site.id);
    expect(titles(await listed(f))).toEqual(["Post 7"]);
    expect([...f.store.keys()].filter((k) => k.startsWith("kept"))).toEqual([]);
  });

  it("lets go for good after 30 days", async () => {
    const { f, site } = await setUp();
    await f.worker["articles.site.unfollow.v1"]({ id: site.id }, f.ctx);
    const kept = f.store.get(`keptsite:${site.id}`) as { it: Site; keptAt: number };
    f.store.set(`keptsite:${site.id}`, { ...kept, keptAt: Date.now() - 31 * DAY });
    await expect(f.worker["articles.site.restore.v1"]({ id: site.id }, f.ctx)).rejects.toMatchObject({ code: "not_found" });
    await f.worker["articles.refresh.v1"]({}, f.ctx);
    expect([...f.store.keys()].filter((k) => !k.startsWith("words1"))).toEqual(["fresh"]);
    expect([...f.store.keys()].filter((k) => k.startsWith("words1:s:"))).toEqual([]);
  });
});

describe("refreshing", () => {
  it("brings in what is new, and leaves alone what was just checked", async () => {
    const { f, site } = await setUp();
    f.web[FEED] = rss([{ n: 7, daysAgo: 0.1 }, ...many(6)]);
    expect(await f.worker["articles.refresh.v1"]({}, f.ctx)).toEqual({ checked: 0, added: 0, failed: [] });
    age(f, site.id, HOUR);
    expect(await f.worker["articles.refresh.v1"]({}, f.ctx)).toEqual({ checked: 1, added: 1, failed: [] });
    expect(titles(await listed(f))).toEqual(["Post 7", "Post 6", "Post 5", "Post 4"]);
    expect(await f.worker["articles.refresh.v1"]({ id: site.id }, f.ctx)).toMatchObject({ checked: 1, added: 0 });
    expect(await f.worker["articles.refresh.v1"]({ force: true }, f.ctx)).toMatchObject({ checked: 1, added: 0 });
  });

  it("asks only for what changed", async () => {
    const etag = "W/\"a\"", seen: Record<string, string>[] = [];
    const f = fake({ web: { [FEED]: (h) => { seen.push(h); return h["if-none-match"] === etag ? { status: 304, body: "" } : { headers: { etag, "last-modified": "Mon, 01 Dec 2025 00:00:00 GMT" }, body: rss(many(2)) }; } } });
    const { site } = await f.worker["articles.site.follow.v1"]({ feed: FEED }, f.ctx);
    f.store.set(KEYS.site(site.id), { ...site, checkedAt: 0, fails: 2, problem: "Didn't answer" });
    expect(await f.worker["articles.refresh.v1"]({}, f.ctx)).toEqual({ checked: 1, added: 0, failed: [] });
    expect(seen[1]).toMatchObject({ "if-none-match": etag, "if-modified-since": "Mon, 01 Dec 2025 00:00:00 GMT" });
    const now = f.store.get(KEYS.site(site.id)) as Site;
    expect([now.problem, now.fails, now.etag]).toEqual([undefined, undefined, etag]);
    expect(now.checkedAt).toBeGreaterThan(0);
  });

  it("keeps a read mark made while it was looking", async () => {
    const { f, site } = await setUp();
    const [six] = await listed(f);
    f.web[FEED] = rss([{ n: 7, daysAgo: 0.1 }, ...many(6)]);
    // A person marks a post as read between the check's look at the list and its write.
    f.hooks.before = (op, key) => {
      if (op !== "compareExchange" || key !== KEYS.posts(site.id)) return;
      f.hooks.before = undefined;
      f.store.set(key, (f.store.get(key) as Post[]).map((p) => (p.id === six?.id ? { ...p, readAt: 5 } : p)));
    };
    await f.worker["articles.refresh.v1"]({ id: site.id }, f.ctx);
    const all = await listed(f, "site", site.id);
    expect(all.map((p) => [p.title, p.readAt])).toEqual([["Post 7", undefined], ["Post 6", 5], ["Post 5", undefined], ["Post 4", undefined], ["Post 3", undefined], ["Post 2", undefined], ["Post 1", undefined]]);
  });

  it("takes an edited post in place, and keeps that it was read", async () => {
    const { f, site } = await setUp(many(2));
    const [two] = await listed(f);
    await f.worker["articles.posts.mark.v1"]({ items: [{ siteId: site.id, id: two?.id ?? "" }], read: true }, f.ctx);
    f.web[FEED] = rss([{ n: 2, daysAgo: 1, title: "Post 2, corrected", full: "<p>All of it now.</p>" }, { n: 1, daysAgo: 2 }]);
    expect(await f.worker["articles.refresh.v1"]({ id: site.id }, f.ctx)).toMatchObject({ added: 0 });
    const got = await f.worker["articles.post.get.v1"]({ siteId: site.id, id: two?.id ?? "" }, f.ctx);
    expect(got).toMatchObject({ post: { title: "Post 2, corrected", readAt: expect.any(Number) }, body: { html: "<p>All of it now.</p>" } });
    expect(got.post.partial).toBeUndefined();
  });

  it("gives a post from before its picture, and neither makes it new nor unread by that", async () => {
    const one = (text: string) => rss([{ n: 1, daysAgo: 1, text }]), f = fake({ web: { [FEED]: one('<img src="/boat.jpg">Water') } });
    const { site } = await f.worker["articles.site.follow.v1"]({ feed: FEED }, f.ctx);
    const [post] = await listed(f);
    expect(post?.picture).toBe("https://river.example/boat.jpg");
    await f.worker["articles.posts.mark.v1"]({ items: [{ siteId: site.id, id: post?.id ?? "" }], read: true }, f.ctx);
    // As an older version kept it, with what it had no word for.
    f.store.set(KEYS.posts(site.id), (f.store.get(KEYS.posts(site.id)) as Post[]).map(({ picture: _p, ...p }) => p));
    f.store.set(KEYS.site(site.id), (({ body: _b, ...s }) => s)(f.store.get(KEYS.site(site.id)) as Site & { body?: string }));
    age(f, site.id, 2 * HOUR);
    expect(await f.worker["articles.refresh.v1"]({ force: true }, f.ctx)).toMatchObject({ added: 0 });
    expect(await listed(f, "site", site.id)).toMatchObject([{ id: post?.id, picture: "https://river.example/boat.jpg", readAt: expect.any(Number) }]);
  });

  it("says what is wrong in words, and asks less and less often", async () => {
    const { f, site } = await setUp();
    const stored = () => f.store.get(KEYS.site(site.id)) as Site & { nextAt: number };
    const check = async (page: Page) => { f.web[FEED] = page; const r = await f.worker["articles.refresh.v1"]({ id: site.id }, f.ctx); return r.failed[0]?.problem; };
    expect(await check(hostError("timeout"))).toBe("Didn't answer");
    expect(stored().nextAt - Date.now()).toBeCloseTo(HOUR, -5);
    expect(await check("<html>We moved</html>")).toBe("The address no longer has posts");
    expect(stored()).toMatchObject({ fails: 2, problem: "The address no longer has posts" });
    expect(stored().nextAt - Date.now()).toBeCloseTo(2 * HOUR, -5);
    expect(await check({ status: 404 })).toBe("The address no longer has posts");
    expect(await check({ status: 500 })).toBe("The site is not working right now");
    expect(await check({ status: 429, headers: { "retry-after": "80000" } })).toBe("The site asked to be checked less often");
    expect(stored().nextAt - Date.now()).toBeCloseTo(80_000_000, -5);
    expect(await check({ status: 410 })).toBe("The site has closed this address");
    expect(stored().nextAt - Date.now()).toBeCloseTo(DAY, -5);
    age(f, site.id, HOUR);
    expect((await f.worker["articles.refresh.v1"]({}, f.ctx)).checked).toBe(0);
    expect(titles(await listed(f))).toHaveLength(3); // nothing is lost meanwhile
    expect(await check(rss(many(6)))).toBeUndefined();
    expect(stored()).not.toHaveProperty("problem");
  });

  it("moves with a site: at once to https, and to another address it keeps sending us to", async () => {
    const plain = "http://river.example/feed", next = "https://new.example/feed";
    const f = fake({ web: { [plain]: { url: FEED, body: rss(many(2)) } } });
    const { site } = await f.worker["articles.site.follow.v1"]({ feed: plain }, f.ctx);
    let n = 0;
    const step = async (url: string) => { const posts = rss([{ n: 100 + n++, daysAgo: 0.1 }, ...many(2)]); f.web[plain] = f.web[FEED] = { url, body: posts }; f.web[next] = posts; await f.worker["articles.refresh.v1"]({ id: site.id }, f.ctx); return (f.store.get(KEYS.site(site.id)) as Site).feed; };
    expect(await step(FEED)).toBe(FEED);
    for (let i = 0; i < 4; i++) expect(await step(next)).toBe(FEED);
    expect(await step(FEED)).toBe(FEED); // it was only for a while
    for (let i = 0; i < 4; i++) expect(await step(next)).toBe(FEED);
    expect(await step(next)).toBe(next);
    expect((await f.worker["articles.sites.list.v1"]({}, f.ctx)).sites).toHaveLength(1);
  });

  it("does not pour everything it missed into New", async () => {
    const { f, site } = await setUp(many(3, 0).map((p) => ({ ...p, daysAgo: p.daysAgo + 60 })));
    f.store.set(KEYS.site(site.id), { ...(f.store.get(KEYS.site(site.id)) as Site), okAt: Date.now() - 55 * DAY });
    f.web[FEED] = rss([...Array.from({ length: 20 }, (_, i) => ({ n: 50 - i, daysAgo: 20 + i })), { n: 9, daysAgo: 400 }]);
    await f.worker["articles.refresh.v1"]({ id: site.id }, f.ctx);
    expect(titles(await listed(f)).filter((t) => /^Post (?:[3-5]\d|9)$/.test(t))).toEqual(["Post 50", "Post 49", "Post 48"]);
  });

  it("keeps the newest posts and texts only", async () => {
    const f = fake({ web: { [FEED]: rss(many(200)) } });
    const { site } = await f.worker["articles.site.follow.v1"]({ feed: FEED }, f.ctx);
    const bodies = () => [...f.store.keys()].filter((k) => k.startsWith(KEYS.body(site.id, ""))).length;
    expect([(await listed(f, "site", site.id)).length, bodies()]).toEqual([LIMITS.postsPerSite, LIMITS.bodiesPerSite]);
    f.web[FEED] = rss([{ n: 201, daysAgo: 0.1 }, ...many(200)]);
    expect(await f.worker["articles.refresh.v1"]({ id: site.id }, f.ctx)).toMatchObject({ added: 1 });
    expect([(await listed(f, "site", site.id)).length, bodies()]).toEqual([LIMITS.postsPerSite, LIMITS.bodiesPerSite]);
    f.web[FEED] = rss([{ n: 202, daysAgo: 0.05 }, { n: 201, daysAgo: 0.1 }, ...many(200)]);
    expect(await f.worker["articles.refresh.v1"]({ id: site.id }, f.ctx)).toMatchObject({ added: 1 }); // the ones that made room do not come back
  });

  it("asks a few at a time, and none when time is nearly up", async () => {
    const f = fake();
    for (let i = 0; i < 12; i++) {
      f.web[`https://x${i}.example/f`] = rss([{ n: i, daysAgo: 1 }]);
      f.store.set(KEYS.site(`s${i}`), { id: `s${i}`, title: `x${i}`, home: "", feed: `https://x${i}.example/f`, addedAt: 1, checkedAt: i });
    }
    expect(await f.worker["articles.refresh.v1"]({}, { ...f.ctx, deadlineAt: Date.now() + 5000 })).toEqual({ checked: 0, added: 0, failed: [] });
    expect(await f.worker["articles.refresh.v1"]({}, { ...f.ctx, deadlineAt: Date.now() + 300_000 })).toMatchObject({ checked: 12, added: 12 });
    expect(f.busiest()).toBeLessThanOrEqual(4);
    expect(f.asked[0]?.url).toBe("https://x0.example/f"); // the one that waited longest
  });

  it("does not bring back a site unfollowed while it was looking", async () => {
    const { f, site } = await setUp();
    f.web[FEED] = () => { f.store.delete(KEYS.site(site.id)); return rss([{ n: 7, daysAgo: 0.1 }]); };
    await f.worker["articles.refresh.v1"]({ id: site.id }, f.ctx);
    expect((await f.worker["articles.sites.list.v1"]({}, f.ctx)).sites).toEqual([]);
    expect(await listed(f)).toEqual([]);
  });
});

describe("lists and marks", () => {
  it("reads nothing as nothing", async () => {
    const f = fake({ actor: YOU });
    expect(await f.worker["articles.sites.list.v1"]({}, f.ctx)).toEqual({ sites: [] });
    expect(await listed(f)).toEqual([]);
    expect(await listed(f, "site", "s1")).toEqual([]);
    expect(await f.worker["articles.refresh.v1"]({}, f.ctx)).toEqual({ checked: 0, added: 0, failed: [] });
    expect(await f.worker["articles.posts.mark.v1"]({ items: [{ siteId: "s1", id: "a" }], read: true }, f.ctx)).toEqual({ changed: 0 });
    await expect(f.worker["articles.post.get.v1"]({ siteId: "s1", id: "a" }, f.ctx)).rejects.toMatchObject({ code: "not_found" });
    f.store.set(KEYS.site("s1"), { id: "s1", title: "x", home: "", feed: FEED, addedAt: 1 }); // followed, with no posts record yet
    expect(await listed(f)).toEqual([]);
  });

  it("marks and unmarks, and keeps in the list what was read in this visit", async () => {
    const { f, site } = await setUp();
    const posts = await listed(f), items = posts.map((p) => ({ siteId: p.siteId, id: p.id }));
    expect(await f.worker["articles.posts.mark.v1"]({ items, read: true }, f.ctx)).toEqual({ changed: 3 });
    expect(await f.worker["articles.posts.mark.v1"]({ items, read: true }, f.ctx)).toEqual({ changed: 0 });
    expect(await listed(f)).toEqual([]);
    const kept = await f.worker["articles.posts.list.v1"]({ scope: "new", keep: [posts[1]?.id ?? ""] }, f.ctx);
    expect(kept.posts.map((p) => [p.title, typeof p.readAt])).toEqual([["Post 5", "number"]]);
    expect(await f.worker["articles.posts.mark.v1"]({ items: items.slice(0, 1), read: false }, f.ctx)).toEqual({ changed: 1 });
    expect(titles(await listed(f))).toEqual(["Post 6"]);
    expect(site.id).toBe(posts[0]?.siteId);
  });

  it("refuses an id that is not one of ours before it reaches storage", async () => {
    const f = fake();
    for (const id of ["../x", "a:b", "", 5, null, undefined, "A".repeat(50)]) await expect(f.worker["articles.site.unfollow.v1"]({ id: id as string }, f.ctx)).rejects.toMatchObject({ code: "invalid_input" });
  });

  it("renames a site and keeps the name through a check", async () => {
    const { f, site } = await setUp();
    expect((await f.worker["articles.site.update.v1"]({ id: site.id, title: "Mine", offline: true }, f.ctx)).site).toMatchObject({ title: "Mine", offline: true });
    f.web[FEED] = rss([{ n: 7, daysAgo: 0.1 }]);
    await f.worker["articles.refresh.v1"]({ id: site.id }, f.ctx);
    expect((await f.worker["articles.sites.list.v1"]({}, f.ctx)).sites[0]).toMatchObject({ title: "Mine", offline: true });
    expect((await f.worker["articles.site.update.v1"]({ id: site.id, offline: false }, f.ctx)).site.offline).toBeUndefined();
    await expect(f.worker["articles.site.update.v1"]({ id: site.id, title: "  " }, f.ctx)).rejects.toMatchObject({ code: "invalid_input" });
    await expect(f.worker["articles.site.update.v1"]({ id: "s9", title: "x" }, f.ctx)).rejects.toMatchObject({ code: "not_found" });
  });
});
