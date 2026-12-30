// Pages saved to read later, and the page and picture the view asks for.
import { describe, expect, it } from "vitest";
import { KEYS, LIMITS, type Block, type SavedPage } from "../src/core/types";
import { BROWSER, fake, hostError, rss, type Page } from "./fake";

const PNG = `data:image/png;base64,${Buffer.from([0x89, 0x50, 0x4e, 0x47, 13, 10, 26, 10, ...new Array(40).fill(1)]).toString("base64")}`;
const p = (text: string): Block => ({ t: "p", spans: [{ text }] });
const img = (pic: number, w = 800): Block => ({ t: "img", src: `https://a.example/${pic}.png`, alt: "", w, h: 600, pic });
const page = (o: Record<string, unknown> = {}) => ({ url: "https://www.a.example/story?utm_source=x#part", title: "The story", blocks: [p("It began with a door."), p("Then it closed.")], ...o });
type F = ReturnType<typeof fake>;
const put = (f: F, o = {}) => f.worker["articles.saved.put.v1"](page(o), f.ctx);

describe("saving a page", () => {
  it("keeps the text, then the pictures, then closes", async () => {
    const f = fake();
    const { page: made, replaced } = await put(f, { blocks: [img(1, 60), p("It began with a door."), img(2), img(3)], picturesFound: 5, byline: " By Mara  Lind " });
    expect(replaced).toBe(false);
    expect(made).toMatchObject({ url: "https://www.a.example/story#part", site: "a.example", byline: "Mara Lind", excerpt: "It began with a door.", words: 5, pending: true, pictures: 0, picturesFound: 5 });
    const pic = (n: number, src = PNG) => f.worker["articles.saved.picture.v1"]({ id: made.id, n, src }, f.ctx);
    expect(await Promise.all([pic(1), pic(2)])).toEqual([{ kept: true }, { kept: true }]);
    expect(await pic(9)).toEqual({ kept: false });
    expect(await pic(3, "data:image/svg+xml;base64,AAAA")).toEqual({ kept: false });
    const { page: done } = await f.worker["articles.saved.done.v1"]({ id: made.id }, f.ctx);
    expect(done).toMatchObject({ pictures: 2, picturesFound: 5, cover: 2 });
    expect(done).not.toHaveProperty("pending");
    expect(Object.keys(done)).not.toEqual(expect.arrayContaining(["want", "sizes", "from"]));
    expect(done.bytes).toBeGreaterThan(2 * PNG.length);
    const { body } = await f.worker["articles.saved.get.v1"]({ id: made.id }, f.ctx);
    // The third one never came, so its block no longer says that it is kept.
    expect(body.blocks.filter((b) => b.t === "img").map((b) => (b.t === "img" ? b.pic : 0))).toEqual([1, 2, undefined]);
    expect(f.store.get(KEYS.savedPic(made.id, 2))).toBe(PNG);
    expect(await pic(2)).toEqual({ kept: false }); // closed
    expect((await f.worker["articles.saved.done.v1"]({ id: made.id }, f.ctx)).page).toEqual(done);
  });

  it("replaces the copy of the same address, and keeps how far it was read", async () => {
    const f = fake();
    const { page: one } = await put(f, { blocks: [p("Old"), img(1)] });
    await f.worker["articles.saved.picture.v1"]({ id: one.id, n: 1, src: PNG }, f.ctx);
    await f.worker["articles.saved.progress.v1"]({ id: one.id, progress: 0.4 }, f.ctx);
    const { page: two, replaced } = await put(f, { url: "http://a.example/story/", title: "The story, again" });
    expect([two.id, replaced, two.progress, two.title, two.pending]).toEqual([one.id, true, 0.4, "The story, again", undefined]);
    expect(f.store.has(KEYS.savedPic(one.id, 1))).toBe(false);
    expect((await f.worker["articles.saved.list.v1"]({}, f.ctx)).pages).toHaveLength(1);
  });

  it("leaves the copy there is whole when a newer one cannot be written", async () => {
    const f = fake();
    const { page: one } = await put(f, { blocks: [p("Old"), img(1)] });
    await f.worker["articles.saved.picture.v1"]({ id: one.id, n: 1, src: PNG }, f.ctx);
    await f.worker["articles.saved.done.v1"]({ id: one.id }, f.ctx);
    const before = new Map(f.store);
    f.hooks.before = (_op, key) => { if (key === KEYS.savedBody(one.id)) throw hostError("internal", "the disk is full"); };
    await expect(put(f, { blocks: [p("New")] })).rejects.toThrow("the disk is full");
    for (const key of [KEYS.saved(one.id), KEYS.savedBody(one.id), KEYS.savedPic(one.id, 1)]) expect(f.store.get(key), key).toEqual(before.get(key));
  });

  it("refuses what is not a page to read", async () => {
    const f = fake();
    for (const bad of [{ url: "javascript:alert(1)" }, { url: "file:///etc/passwd" }, { blocks: [] }, { blocks: "x" }, { blocks: [{ t: "rule" }] }]) await expect(put(f, bad), JSON.stringify(bad)).rejects.toMatchObject({ code: "invalid_input" });
    expect(f.store.size).toBe(0);
    expect((await put(f, { title: "" })).page.title).toBe("a.example");
  });

  it("stops at the most it keeps, but still replaces", async () => {
    const f = fake();
    const { page: one } = await put(f);
    for (let i = 1; i < LIMITS.savedPages; i++) f.store.set(KEYS.saved(`p${i}`), { ...one, id: `p${i}` });
    await expect(put(f, { url: "https://b.example/" })).rejects.toMatchObject({ code: "conflict" });
    expect((await put(f)).replaced).toBe(true);
  });

  it("says on the post that there is a saved copy, unless the Browser claims so", async () => {
    const f = fake({ web: { "https://river.example/feed": rss([{ n: 1, daysAgo: 1 }]) } });
    await f.worker["articles.site.follow.v1"]({ feed: "https://river.example/feed" }, f.ctx);
    const post = async () => (await f.worker["articles.posts.list.v1"]({ scope: "new" }, f.ctx)).posts[0];
    const it1 = await post(), fromPost = { siteId: it1?.siteId ?? "", id: it1?.id ?? "" };
    await f.worker["articles.saved.put.v1"](page({ fromPost }), f.as(BROWSER));
    expect((await post())?.savedId).toBeUndefined();
    const { page: made } = await put(f, { fromPost });
    expect((await post())?.savedId).toBe(made.id);
    await f.worker["articles.saved.remove.v1"]({ id: made.id }, f.ctx);
    expect((await post())?.savedId).toBeUndefined();
    await f.worker["articles.saved.restore.v1"]({ id: made.id }, f.ctx);
    expect((await post())?.savedId).toBe(made.id);
    // Unfollowing leaves the saved page.
    await f.worker["articles.site.unfollow.v1"]({ id: fromPost.siteId }, f.ctx);
    expect((await f.worker["articles.saved.get.v1"]({ id: made.id }, f.ctx)).page.title).toBe("The story");
  });
});

describe("saved pages", () => {
  const three = async () => {
    const f = fake();
    const made: SavedPage[] = [];
    for (const [url, title, site] of [["https://a.example/1", "Café life", "Paris Notes"], ["https://b.example/2", "Bread at home", "Kitchen"], ["https://c.example/3", "Life of bees", "Garden"]]) made.push((await put(f, { url, title, site })).page);
    for (const [i, m] of made.entries()) f.store.set(KEYS.saved(m.id), { ...(f.store.get(KEYS.saved(m.id)) as SavedPage), savedAt: 1000 + i });
    return { f, made };
  };
  it("lists them newest first, and says what they take", async () => {
    const { f, made } = await three();
    const { pages, bytes } = await f.worker["articles.saved.list.v1"]({}, f.ctx);
    expect(pages.map((x) => x.title)).toEqual(["Life of bees", "Bread at home", "Café life"]);
    expect(bytes).toBe(made.reduce((n, m) => n + m.bytes, 0));
  });

  it("remembers the place", async () => {
    const { f, made } = await three(), id = made[0]?.id ?? "";
    const at = async (progress: number, finished?: boolean) => (await f.worker["articles.saved.progress.v1"]({ id, progress, ...(finished === undefined ? {} : { finished }) }, f.ctx)).page;
    expect(await at(0.51234)).toMatchObject({ progress: 0.512, openedAt: expect.any(Number) });
    const end = await at(7, true);
    expect(end).toMatchObject({ progress: 1, finishedAt: expect.any(Number) });
    expect((await at(0.2)).finishedAt).toBe(end.finishedAt);
    expect((await at(0.2, false)).finishedAt).toBeUndefined();
    await expect(at(Number.NaN)).rejects.toMatchObject({ code: "invalid_input" });
  });

  it("removes one, puts it back whole, and lets go of it after 30 days", async () => {
    const { f, made } = await three(), id = made[0]?.id ?? "";
    expect(await f.worker["articles.saved.remove.v1"]({ id }, f.ctx)).toEqual({ removed: true, undo: { action: "articles.saved.restore.v1", input: { id }, title: "Put “Café life” back" } });
    await expect(f.worker["articles.saved.get.v1"]({ id }, f.ctx)).rejects.toMatchObject({ code: "not_found", message: "This page is not saved any more." });
    expect(await f.worker["articles.saved.remove.v1"]({ id }, f.ctx)).toEqual({ removed: false });
    await f.worker["articles.saved.restore.v1"]({ id }, f.ctx);
    expect((await f.worker["articles.saved.get.v1"]({ id }, f.ctx)).body.blocks).toHaveLength(2);
    await f.worker["articles.saved.remove.v1"]({ id }, f.ctx);
    f.store.set(`keptpage:${id}`, { ...(f.store.get(`keptpage:${id}`) as object), keptAt: 1 });
    await expect(f.worker["articles.saved.restore.v1"]({ id }, f.ctx)).rejects.toMatchObject({ code: "not_found" });
    f.store.set(KEYS.savedPic(id, 1), PNG);
    await f.worker["articles.refresh.v1"]({}, f.ctx);
    expect([...f.store.keys()].filter((k) => k.includes(id))).toEqual([]);
    expect((await f.worker["articles.saved.list.v1"]({}, f.ctx)).pages).toHaveLength(2);
  });
});

describe("fetching for the view", () => {
  const got = (web: { web: Record<string, Page> }) => { const f = fake(web); return async (url: string) => f.worker["articles.page.fetch.v1"]({ url }, f.ctx); };
  it("gets a page, and says where it ended up", async () => {
    const get = got({ web: { "https://a.example/": { url: "https://a.example/home", headers: { "content-type": "text/html; charset=utf-8" }, body: "<p>hi" }, "https://a.example/big": "x".repeat(1_600_000), "https://a.example/t": { headers: { "content-type": "text/plain" }, body: "1 < 2 &" }, "https://a.example/old": { headers: { "content-type": "text/html" }, bodyBase64: Buffer.from("caf\xe9", "latin1").toString("base64") } } });
    expect(await get("a.example")).toEqual({ url: "https://a.example/home", html: "<p>hi" });
    const big = await get("https://a.example/big");
    expect([big.html.length, big.cut]).toEqual([1_500_000, true]);
    expect((await get("https://a.example/t")).html).toBe("<pre>1 &lt; 2 &amp;</pre>");
    expect((await get("https://a.example/old")).html).toBe("café");
  });
  it("says in words what is not a page", async () => {
    const get = got({ web: { "https://a.example/f": { headers: { "content-type": "application/pdf" }, bodyBase64: "JVBERi0x" }, "https://a.example/no": { status: 403 }, "https://a.example/bad": { status: 502 }, "https://a.example/slow": hostError("timeout"), "https://a.example/in": hostError("forbidden"), "https://a.example/e": " ", "https://a.example/jis": { headers: { "content-type": "text/html; charset=Shift_JIS" }, bodyBase64: "gqA=" } } });
    const why = async (path: string) => get(`https://a.example/${path}`).then(() => "", (e: Error) => e.message);
    expect(await why("f")).toBe("This address is a file, not a page to read.");
    expect(await why("missing")).toBe("There is no page at this address.");
    expect(await why("no")).toBe("The site did not let Mini read this page. You can still open it in the Browser.");
    expect(await why("bad")).toBe("The site is not working right now. Try again later.");
    expect(await why("slow")).toBe("The site did not answer. Try again later.");
    expect(await why("in")).toBe("This address is not on the public web.");
    expect(await why("e")).toBe("The page is empty.");
    expect(await why("jis")).toBe("Articles cannot read the letters this site uses.");
    await expect(get("nope")).rejects.toMatchObject({ code: "invalid_input" });
  });
  it("gets a picture by what it is, and refuses an SVG and one that is too large", async () => {
    const data = PNG.split(",")[1] ?? "";
    const f = fake({ web: { "https://a.example/1": { headers: { "content-type": "text/plain" }, bodyBase64: data }, "https://a.example/2.svg": { headers: { "content-type": "image/svg+xml" }, body: "<svg/>" }, "https://a.example/3.png": { headers: { "content-type": "image/png" }, bodyBase64: "AAAAAAAAAAAAAAAA" }, "https://a.example/4": { bodyBase64: data + "A".repeat(7_200_000) } } });
    const get = (url: string) => f.worker["articles.picture.fetch.v1"]({ url }, f.ctx);
    expect((await get("https://a.example/1")).src).toBe(PNG);
    for (const [url, code] of [["https://a.example/2.svg", "invalid_input"], ["https://a.example/3.png", "invalid_input"], ["https://a.example/4", "invalid_input"], ["https://a.example/none", "not_found"], ["data:image/png;base64,AA", "invalid_input"]] as const) await expect(get(url), url).rejects.toMatchObject({ code });
  });
});

describe("copies Articles makes by itself", () => {
  const AUTO = { auto: true, fromPost: { siteId: "s1", id: "a" } };
  it("become the person's when they press Save, and stay theirs", async () => {
    const f = fake();
    const { page: made } = await put(f, AUTO);
    expect(made.auto).toBe(true);
    expect((await f.worker["articles.saved.progress.v1"]({ id: made.id, progress: 0.2 }, f.ctx)).page.auto).toBe(true);
    expect((await f.worker["articles.saved.progress.v1"]({ id: made.id, progress: 0.2, keep: true }, f.ctx)).page).not.toHaveProperty("auto");
    expect((await put(f, AUTO)).page, "a newer copy does not take it back").not.toHaveProperty("auto");
  });
  it("stand in for a page the person removed, and Undo makes them theirs again as they were", async () => {
    const f = fake();
    const { page: one } = await put(f);
    await f.worker["articles.saved.progress.v1"]({ id: one.id, progress: 0.4 }, f.ctx);
    const was = (await f.worker["articles.saved.list.v1"]({}, f.ctx)).pages[0];
    await f.worker["articles.saved.remove.v1"]({ id: one.id }, f.ctx);
    await put(f, { auto: true });
    const { page: back } = await f.worker["articles.saved.restore.v1"]({ id: one.id }, f.ctx);
    expect(back).not.toHaveProperty("auto");
    expect(back).toMatchObject({ progress: 0.4, savedAt: was?.savedAt });
    expect((await f.worker["articles.saved.get.v1"]({ id: one.id }, f.ctx)).body.blocks).toHaveLength(2);
    // Once it is back there is nothing left to put back, and a copy that goes takes the way back with it.
    expect([...f.store.keys()].filter((k) => k.startsWith("keptpage:"))).toEqual([]);
  });
  it("go after their days, or with their site's offline switch; saved pages stay", async () => {
    const f = fake({ web: { "https://river.example/feed": rss([{ n: 1, daysAgo: 1 }, { n: 2, daysAgo: 9 }]) } });
    const { site } = await f.worker["articles.site.follow.v1"]({ feed: "https://river.example/feed" }, f.ctx);
    const mine = (await put(f, { url: "https://a.example/mine" })).page, from = { siteId: site.id, id: "x" };
    const copy = (await put(f, { url: "https://a.example/copy", auto: true, fromPost: from, blocks: [p("Words"), img(1)] })).page;
    await f.worker["articles.saved.picture.v1"]({ id: copy.id, n: 1, src: PNG }, f.ctx);
    await f.worker["articles.site.update.v1"]({ id: site.id, offline: false }, f.ctx);
    expect((await f.worker["articles.saved.list.v1"]({}, f.ctx)).pages.map((x) => x.id)).toEqual([mine.id]);
    expect([...f.store.keys()].filter((k) => k.includes(copy.id))).toEqual([]);
    const old = (await put(f, { url: "https://a.example/copy", auto: true, fromPost: from })).page;
    f.store.set(KEYS.saved(old.id), { ...(f.store.get(KEYS.saved(old.id)) as object), savedAt: Date.now() - (LIMITS.autoDays + 1) * 86_400_000 });
    await f.worker["articles.refresh.v1"]({}, f.ctx);
    expect((await f.worker["articles.saved.list.v1"]({}, f.ctx)).pages.map((x) => x.id)).toEqual([mine.id]);
  });
  it("cannot be made by the Browser", async () => {
    const f = fake();
    expect((await f.worker["articles.saved.put.v1"](page(AUTO) as never, f.as(BROWSER))).page).not.toHaveProperty("auto");
  });
});

describe("a page the Browser hands over", () => {
  const bytes = { bodyBase64: PNG.split(",")[1] ?? "", headers: { "content-type": "image/png" } };
  it("gets the pictures its site would not let the page draw, and waits for the ones it cannot get", async () => {
    const f = fake({ web: { "https://a.example/2.png": bytes } });
    const browser = f.as(BROWSER);
    const { page: made } = await f.worker["articles.saved.put.v1"](page({ blocks: [p("Words"), img(1), img(2), img(3)] }), browser);
    await f.worker["articles.saved.picture.v1"]({ id: made.id, n: 1, src: PNG }, browser);
    const { page: first } = await f.worker["articles.saved.done.v1"]({ id: made.id, fetch: true }, browser);
    expect(first).toMatchObject({ pending: true, pictures: 2 });
    expect(f.asked.map((a) => a.url).sort(), "the one handed over is not asked for again").toEqual(["https://a.example/2.png", "https://a.example/3.png"]);
    f.web["https://a.example/3.png"] = bytes;
    const { page: done } = await f.worker["articles.saved.done.v1"]({ id: made.id, fetch: true }, browser);
    expect(done).toMatchObject({ pictures: 3 });
    expect(done).not.toHaveProperty("pending");
  });
});
