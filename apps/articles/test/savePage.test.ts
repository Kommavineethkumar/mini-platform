// @vitest-environment happy-dom
import { beforeEach, describe, expect, it, vi } from "vitest";

const call = vi.hoisted(() => vi.fn());
const load = vi.hoisted(() => vi.fn());
const stored = vi.hoisted(() => new Set<string>());
vi.mock("@mini/sdk", () => ({ mini: { call, kv: { get: async (k: string) => (stored.has(k) ? "data:image/webp;base64,A" : null) }, onActive: (cb: (a: boolean) => void) => { cb(true); return () => {}; } } }));
vi.mock("../src/view/pictures", () => ({ keepable: load, loadPicture: load }));

import type { Block, Post, SavedPage, Site } from "../src/core/types";
import { finishPending, fitBody, numberPictures, offlineKeeper, savePage, wholePost } from "../src/view/savePage";
import { NEWS, SHELL } from "./pages";

const p = (text: string): Block => ({ t: "p", spans: [{ text }] });
const img = (n: number | string): Block => ({ t: "img", src: `https://pics.test/${n}.jpg`, alt: "", caption: `c${n}` });
const SAVED: SavedPage = { id: "s1", url: "https://quay.test/a", title: "A", site: "Quay", excerpt: "", savedAt: 1, words: 1, bytes: 1, pictures: 0, picturesFound: 0, pending: true };

/** The worker as this file sees it. */
let log: [string, Record<string, unknown>][];
let kept: number[];
let answers: Record<string, (input: Record<string, unknown>) => unknown>;
const named = (action: string) => log.filter(([a]) => a === action).map(([, i]) => i);

beforeEach(() => {
  log = []; kept = [];
  answers = {
    "articles.saved.put.v1": (i) => ({ page: { ...SAVED, title: i.title, picturesFound: i.picturesFound }, replaced: false }),
    "articles.saved.picture.v1": (i) => { kept.push(i.n as number); return { kept: true }; },
    "articles.saved.done.v1": () => { const { pending: _, ...page } = SAVED; return { page: { ...page, pictures: kept.length } }; },
    "articles.page.fetch.v1": (i) => ({ url: i.url, html: NEWS }),
  };
  call.mockReset().mockImplementation(async (action: string, input: Record<string, unknown>) => { log.push([action, input]); const f = answers[action]; if (!f) throw new Error(`no ${action}`); return f(input); });
  load.mockReset().mockImplementation(async (src: string) => (src.includes("bad") ? null : { src: `data:image/webp;base64,${src}`, w: 10, h: 10 }));
  vi.unstubAllGlobals();
});

describe("reading a whole page", () => {
  it("answers its article", async () => {
    const a = await wholePost("https://quay.test/clock");
    expect(a).toMatchObject({ title: "Town keeps its harbour clock wrong", byline: "Ola Reed, Tam Birch", site: "The Daily Quay" });
    expect(a.blocks[0]?.t).toBe("img");
  });
  it("says in plain words when there is nothing to read", async () => {
    answers["articles.page.fetch.v1"] = () => ({ url: "https://quay.test/", html: SHELL });
    await expect(wholePost("https://quay.test/")).rejects.toThrow("There is nothing to read on that page.");
  });
});

describe("saving a page", () => {
  it("keeps the words first, then the pictures in order, then says it is done", async () => {
    const steps: string[] = [];
    const page = await savePage({ url: "https://quay.test/a", title: "A", blocks: [p("x"), img(1), img("bad"), img(1), img(2)] }, (s) => steps.push(`${s.pictures}/${s.of}`));
    expect(log.map(([a, i]) => `${a.split(".")[2]}${i.n ?? ""}`)).toEqual(["put", "picture1", "picture3", "done"]);
    const put = named("articles.saved.put.v1")[0] as { blocks: Block[]; picturesFound: number };
    expect(put.blocks.map((b) => (b.t === "img" ? b.pic : b.t))).toEqual(["p", 1, 2, 1, 3]);
    expect(put.blocks[2]).toMatchObject({ caption: "cbad" });
    expect(put.picturesFound).toBe(3);
    expect(steps).toEqual(["0/3", "1/3", "2/3", "3/3"]);
    expect(page).toMatchObject({ pictures: 2 });
    expect(page.pending).toBeUndefined();
  });

  it("fetches the page when it is given only an address, and does so once for two presses", async () => {
    const [a, b] = await Promise.all([savePage({ url: "https://quay.test/clock" }), savePage({ url: "https://quay.test/clock" })]);
    expect(a).toBe(b);
    expect(named("articles.page.fetch.v1")).toHaveLength(1);
    expect(named("articles.saved.put.v1")[0]).toMatchObject({ title: "Town keeps its harbour clock wrong", site: "The Daily Quay", byline: "Ola Reed, Tam Birch", picturesFound: 1 });
  });

  it("goes on when a picture cannot be written, and stops when the page is gone or nothing can be", async () => {
    const many = Array.from({ length: 8 }, (_, i) => img(i));
    answers["articles.saved.picture.v1"] = (i) => { if (i.n === 2) throw new Error("busy"); kept.push(i.n as number); return { kept: true }; };
    expect(await savePage({ url: "https://quay.test/b", title: "B", blocks: many })).toMatchObject({ pictures: 7 });
    log = [];
    answers["articles.saved.picture.v1"] = () => { throw new Error("full"); };
    await savePage({ url: "https://quay.test/b", title: "B", blocks: many });
    expect(named("articles.saved.picture.v1")).toHaveLength(3);
    answers["articles.saved.picture.v1"] = () => { throw Object.assign(new Error("x"), { code: "not_found" }); };
    await expect(savePage({ url: "https://quay.test/b", title: "B", blocks: many })).rejects.toThrow("no longer saved");
  });

  it("stays unfinished when the connection goes, and only gets what is missing later", async () => {
    const blocks = [img(1), img(2), img(3), img(4)];
    vi.stubGlobal("navigator", { onLine: false });
    load.mockImplementation(async (src: string) => (/[12]\.jpg/.test(src) ? { src: "data:image/webp;base64,A", w: 1, h: 1 } : null));
    const page = await savePage({ url: "https://quay.test/c", title: "C", blocks });
    expect(page).toMatchObject({ pending: true, pictures: 2 });
    expect(named("articles.saved.done.v1")).toHaveLength(0);

    vi.stubGlobal("navigator", { onLine: true });
    load.mockReset().mockResolvedValue({ src: "data:image/webp;base64,A", w: 1, h: 1 });
    log = [];
    stored.add("savedpic:s1:1").add("savedpic:s1:2");
    const steps: number[] = [];
    const done = await finishPending(page, { blocks: numberPictures(blocks).blocks }, (s) => steps.push(s.pictures));
    expect(named("articles.saved.picture.v1").map((i) => i.n)).toEqual([3, 4]);
    expect(steps).toEqual([2, 3, 4]);
    expect(done.pending).toBeUndefined();
    log = [];
    expect(await finishPending(done, { blocks })).toBe(done);
    expect(log).toEqual([]);
  });

  it("keeps at most sixty pictures and as much text as one stored value holds", () => {
    const n = numberPictures(Array.from({ length: 70 }, (_, i) => ({ ...img(i), pic: 999 }) as Block));
    expect([n.found, n.pictures.length, n.blocks.filter((b) => b.t === "img" && b.pic).length]).toEqual([70, 60, 60]);
    const long = fitBody(Array.from({ length: 500 }, () => p("字".repeat(1000))));
    expect(new TextEncoder().encode(JSON.stringify(long)).length).toBeLessThan(910_000);
    expect(JSON.stringify(long.at(-1))).toContain("too long to keep whole");
    expect(fitBody([p("a")])).toEqual([p("a")]);
  });
});

describe("keeping a site's new posts", () => {
  const site: Site = { id: "q", title: "Quay", home: "https://quay.test/", feed: "https://quay.test/feed", addedAt: 0, offline: true };
  const post = (id: string, over: Partial<Post> = {}): Post => ({ id, siteId: "q", title: id, url: `https://quay.test/${id}`, at: 1, seenAt: 1, summary: "", words: 5, ...over });
  beforeEach(() => { answers["articles.post.get.v1"] = (i) => ({ post: post(i.id as string), body: { html: `<p>Body of ${String(i.id)}</p><img src="/${String(i.id)}.jpg">` } }); });

  it("saves the new ones one after another, and passes by the rest", async () => {
    const saved: string[] = [];
    const k = offlineKeeper({ pause: 0, onSaved: (_, x) => saved.push(x.id) });
    k.add(site, [post("a"), post("read", { readAt: 1 }), post("old", { old: true }), post("kept", { savedId: "s" }), post("other", { siteId: "z" }), post("odd", { url: "mailto:x" }), post("b")]);
    k.add(site, [post("a")]);
    k.add({ ...site, offline: false }, [post("c")]);
    await k.idle();
    expect(saved).toEqual(["a", "b"]);
    expect(named("articles.saved.put.v1")[0]).toMatchObject({ url: "https://quay.test/a", site: "Quay", fromPost: { siteId: "q", id: "a" } });
    expect(kept).toEqual([1, 1]);
    k.stop();
  });

  it("reads the whole post when the site sends a part, and keeps the part when that fails", async () => {
    const k = offlineKeeper({ pause: 0 });
    k.add(site, [post("a", { partial: true })]);
    await k.idle();
    expect(JSON.stringify(named("articles.saved.put.v1")[0]?.blocks)).toContain("tide clock");
    log = [];
    answers["articles.page.fetch.v1"] = () => { throw new Error("gone"); };
    k.add(site, [post("b", { partial: true })]);
    await k.idle();
    expect(JSON.stringify(named("articles.saved.put.v1")[0]?.blocks)).toContain("Body of b");
  });

  it("reads the page of a post that was only a headline, and keeps nothing when that fails", async () => {
    answers["articles.post.get.v1"] = (i) => ({ post: post(i.id as string), body: { html: "<p>Its first lines, as they stand on the site's page.</p>" } });
    const k = offlineKeeper({ pause: 0 });
    k.add({ ...site, via: "page" }, [post("a", { partial: true, bare: true })]);
    await k.idle();
    expect(JSON.stringify(named("articles.saved.put.v1")[0]?.blocks)).toContain("tide clock");
    log = [];
    answers["articles.page.fetch.v1"] = () => { throw new Error("gone"); };
    k.add(site, [post("b", { partial: true, bare: true })]);
    await k.idle();
    expect(named("articles.saved.put.v1")).toEqual([]);
  });

  it("stands still while nobody is looking, and gives up when the connection is gone", async () => {
    let see: (a: boolean) => void = () => {};
    const k = offlineKeeper({ pause: 0, watch: (cb) => { see = cb; cb(false); return () => {}; } });
    k.add(site, [post("a")]);
    await new Promise((r) => setTimeout(r, 10));
    expect(log).toEqual([]);
    see(true);
    await k.idle();
    expect(named("articles.saved.done.v1")).toHaveLength(1);

    log = [];
    answers["articles.post.get.v1"] = () => { throw new Error("no connection"); };
    k.add(site, Array.from({ length: 8 }, (_, i) => post(`n${i}`)));
    await k.idle();
    expect(named("articles.post.get.v1")).toHaveLength(3);

    see(false);
    k.add(site, [post("z")]);
    k.stop();
    await k.idle();
    expect(named("articles.post.get.v1")).toHaveLength(3);
  });
});
