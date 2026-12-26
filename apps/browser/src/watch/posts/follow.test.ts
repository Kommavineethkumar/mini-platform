// Following a site through the watcher's real actions: which feed is chosen, the list where there is none, what is asked of the site,
// what stays closed, and what the person is told.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { NEVER_KV_KEY } from "../../core/lookAgain";
import { HTML_SCRIPT } from "../load";
import { READ_SCRIPT } from "../core/page";
import { WATCH_KV } from "../store";
import { TICK_ACTION, watchActions, type Ctx } from "../worker";
import type { Watch, WatchEvent } from "../core/types";
import { foundWords } from "./words";

const START = new Date(2026, 11, 24, 9, 0, 0).getTime(), HOUR = 3_600_000;
let clock = START;
const HOME = "https://notes.example/blog", FEED = "https://notes.example/blog/feed.xml";
type Answer = { status?: number; body?: string; headers?: Record<string, string> };

const day = (n: number) => new Date(START - (40 - n) * 24 * HOUR).toUTCString();
const feedOf = (numbers: number[], o: { base?: string; guid?: (n: number) => string; date?: (n: number) => string } = {}) => `<?xml version="1.0"?><rss version="2.0"><channel><title>Harbour Notes</title><link>${HOME}</link>${numbers.map((n) => `<item><title>Letter ${n} from the harbour</title><link>${o.base ?? HOME}/letter-${n}</link><guid isPermaLink="false">${(o.guid ?? ((x) => `id-${x}`))(n)}</guid><pubDate>${(o.date ?? day)(n)}</pubDate></item>`).join("")}</channel></rss>`;
const listOf = (numbers: number[], o: { head?: string; base?: string; h1?: string; dates?: boolean } = {}) => `<html><head><title>Harbour Notes</title>${o.head ?? ""}</head><body><main><h1>${o.h1 ?? "Blog"}</h1>${numbers.map((n) => `<article class="post"><h2><a href="${o.base ?? "/blog"}/letter-${n}">Letter ${n} from the harbour</a></h2>${o.dates ? `<time datetime="${new Date(day(n)).toISOString()}">x</time>` : ""}<p>A few first lines of letter ${"abcdefghijklmnopqrstuvwxyz"[n % 26]}, about boats and the weather over the bay this week.</p></article>`).join("")}</main></body></html>`;
const LINK = `<link rel="alternate" type="application/rss+xml" title="Harbour Notes" href="/blog/feed.xml">`;
const down = (from: number, to: number) => Array.from({ length: from - to + 1 }, (_, i) => from - i);

function site(pages: Record<string, Answer | string>, o: { drawn?: string; kv?: Record<string, unknown> } = {}) {
  const kv = new Map<string, unknown>(Object.entries(o.kv ?? {})), asked: { url: string; headers: Record<string, string> }[] = [], toasts: { text: string; view: { params: unknown } }[] = [];
  const state = { pages, drawn: o.drawn };
  // biome-ignore lint/suspicious/noExplicitAny: a stand-in for the host's untyped wire
  const cap = async (capability: string, op: string, args: any = {}): Promise<unknown> => {
    switch (`${capability}/${op}`) {
      case "storage.kv/get": return { value: structuredClone(kv.get(args.key)) ?? null };
      case "storage.kv/set": kv.set(args.key, structuredClone(args.value)); return {};
      case "storage.kv/compareExchangeMany": for (const [k, v] of Object.entries(args.entries)) kv.set(k, structuredClone(v)); for (const k of args.deleteKeys ?? []) kv.delete(k); return { swapped: true };
      case "net.fetch/request": {
        asked.push({ url: args.url, headers: args.headers });
        const has = state.pages[args.url], a: Answer = has === undefined ? { status: 404, body: "gone" } : typeof has === "string" ? { body: has } : has;
        if (a.headers?.etag && args.headers["if-none-match"] === a.headers.etag) return { status: 304, url: args.url, headers: {}, size: 0 };
        return { status: 200, url: args.url, size: a.body?.length ?? 0, ...a, headers: { "content-type": /^<\?xml/.test(a.body ?? "") ? "application/rss+xml" : "text/html; charset=utf-8", ...a.headers } };
      }
      case "host.webview/create": if (state.drawn === undefined) throw new Error("no window"); return { id: "wv_1" };
      case "host.webview/eval": return { result: args.script === HTML_SCRIPT ? state.drawn : args.script === READ_SCRIPT ? { ready: "complete", bytes: 10, url: HOME, title: "Careers", text: "Many words stand here once the page is drawn. ".repeat(12), extra: [], data: [], password: false, check: "" } : null };
      case "schedule/list": return { schedules: [] };
      case "shell.sidebar/list": return { entries: [] };
      case "notify/dnd": return { on: false, until: null };
      case "notify/toast": toasts.push(args); return {};
      case "actions.invoke/list": return { actions: [] };
      default: return {};
    }
  };
  const ctx: Ctx = { cap, actor: { kind: "app", appId: "dev.mini.browser" }, settings: { updatesQuiet: false } };
  const run = <T,>(action: keyof typeof watchActions, input: unknown = {}) => (watchActions[action] as unknown as (i: unknown, c: Ctx) => Promise<T>)(input, ctx);
  return {
    state, asked, toasts, kv, run,
    follow: (more: Record<string, unknown> = {}) => run<{ watch: Watch; check: { result: string } }>("browser.watch.create.v1", { url: HOME, ask: "When there are new posts", ...more }),
    later: async (minutes = 61) => { clock += minutes * 60_000; asked.length = 0; return run(TICK_ACTION); },
    watch: () => (kv.get(WATCH_KV.list) as { watches: Watch[] }).watches[0] as Watch,
    news: () => ((kv.get(WATCH_KV.events) as { events: WatchEvent[] } | undefined)?.events ?? []).filter((e) => e.kind === "match"),
    said: () => ((kv.get(WATCH_KV.events) as { events: WatchEvent[] } | undefined)?.events ?? []).flatMap((e) => (e.posts ? [foundWords(e.posts, "")] : [])),
  };
}

beforeEach(() => { clock = START; vi.spyOn(Date, "now").mockImplementation(() => clock); });
afterEach(() => { vi.restoreAllMocks(); });

describe("a site with a feed", () => {
  it("is followed by its feed, asked alone from then on, and only for what is different", async () => {
    const s = site({ [HOME]: listOf(down(8, 1), { head: LINK }), [FEED]: { body: feedOf(down(8, 1)), headers: { etag: '"a"' } } });
    expect(await s.follow()).toMatchObject({ check: { result: "first" }, watch: { title: "Harbour Notes", tell: "summary", once: false, posts: { from: "feed", feed: FEED, etag: '"a"' } } });
    await s.later();
    expect(s.asked).toEqual([{ url: FEED, headers: expect.objectContaining({ "if-none-match": '"a"' }) }]);
    expect(s.news()).toEqual([]);
    s.state.pages[FEED] = { body: feedOf(down(10, 2)), headers: { etag: '"b"' } };
    await s.later();
    expect(s.news()).toMatchObject([{ quote: "Letter 10 from the harbour", added: ["Letter 10 from the harbour", "Letter 9 from the harbour"], posts: { n: 2, list: [{ url: `${HOME}/letter-10` }, { url: `${HOME}/letter-9` }] } }]);
    await s.later();
    expect(s.news()).toHaveLength(1);
    expect(s.toasts).toEqual([]); // it waits for the summary
  });
  it("is told once a day, all together, and a single post opens at its own page", async () => {
    const s = site({ [HOME]: listOf([3, 2, 1], { head: LINK }), [FEED]: feedOf([3, 2, 1]) });
    await s.follow();
    for (const n of [4, 5]) { s.state.pages[FEED] = feedOf(down(n, 1)); await s.later(120); }
    expect(s.toasts).toEqual([]);
    expect((await s.run<{ updates: unknown[] }>("browser.watch.updates.v1")).updates).toMatchObject([{ url: HOME, now: "2 new posts, the newest “Letter 5 from the harbour”", posts: { n: 2 } }]);
    clock = START + 24 * HOUR;
    await s.run("browser.watch.updates.tell.v1");
    clock += 21 * 60_000; // Mini was closed over the time of the summary: the pages are looked at first
    await s.run("browser.watch.updates.tell.v1");
    expect(s.toasts).toMatchObject([{ text: "Harbour Notes: 2 new posts, the newest “Letter 5 from the harbour”.", view: { params: { url: HOME, quote: "Letter 5 from the harbour" } } }]);
    await s.run("browser.watch.seen.v1", {});
    s.state.pages[FEED] = feedOf(down(6, 1));
    await s.later();
    expect((await s.run<{ updates: unknown[] }>("browser.watch.updates.v1")).updates).toMatchObject([{ url: `${HOME}/letter-6`, now: "New post: “Letter 6 from the harbour”" }]);
  });
  it("counts many posts and names the newest six", async () => {
    const s = site({ [HOME]: listOf(down(20, 1), { head: LINK }), [FEED]: feedOf(down(20, 1)) });
    await s.follow();
    s.state.pages[FEED] = feedOf(down(39, 5));
    await s.later();
    expect(s.news()[0]?.posts).toMatchObject({ n: 19, list: { length: 6 } });
  });
  it("does not take a site that moved, or renumbered its posts, for news", async () => {
    const s = site({ [HOME]: listOf(down(8, 1), { head: LINK }), [FEED]: feedOf(down(8, 1)) });
    await s.follow();
    s.state.pages[FEED] = feedOf(down(9, 1), { base: "https://new.example/letters", guid: (n) => `x${n}` });
    await s.later();
    expect(s.news().map((e) => e.added)).toEqual([["Letter 9 from the harbour"]]);
  });
  it("looks for the posts anew when the feed is gone, and waits when the site is only down", async () => {
    const s = site({ [HOME]: listOf(down(5, 1), { head: LINK }), [FEED]: feedOf(down(5, 1)) });
    await s.follow();
    s.state.pages[FEED] = { status: 503 };
    await s.later();
    expect(s.watch()).toMatchObject({ problem: { code: "site_error" }, posts: { from: "feed" } });
    delete s.state.pages[FEED];
    s.state.pages[HOME] = listOf(down(6, 1));
    await s.later();
    expect(s.watch().problem).toBeUndefined();
    expect(s.watch().posts?.from).toBe("page");
    expect(s.news().map((e) => e.added)).toEqual([["Letter 6 from the harbour"]]);
  });
  it("can be given the address of the feed itself, and opens the site's page", async () => {
    const s = site({ [FEED]: feedOf([2, 1]) });
    await s.follow({ url: FEED });
    s.state.pages[FEED] = feedOf(down(4, 1));
    await s.later();
    expect((await s.run<{ updates: unknown[] }>("browser.watch.updates.v1")).updates).toMatchObject([{ url: HOME, posts: { n: 2 } }]);
  });
});

describe("which feed", () => {
  it("is taken from one of its posts too, whatever that names to read next, and goes by the site's name", async () => {
    const post = `${HOME}/letter-2`, old = `${HOME}/letter-0`, next = (head: string) => listOf([31, 32, 33, 34, 35], { head: LINK + head, h1: "Letter 2" });
    const s = site({ [post]: next(""), [FEED]: feedOf(down(8, 1)) });
    expect(await s.follow({ url: post })).toMatchObject({ watch: { title: "Harbour Notes", posts: { from: "feed", feed: FEED, home: HOME } } });
    const t = site({ [old]: next(`<meta property="article:published_time" content="2020-01-01">`), [FEED]: feedOf(down(8, 1)) });
    expect(await t.follow({ url: old })).toMatchObject({ watch: { title: "Harbour Notes", posts: { from: "feed", feed: FEED, home: HOME } } });
  });
  it("is not the blog's for a page of jobs", async () => {
    const jobs = listOf(down(9, 4), { head: LINK, base: "/jobs" }).replace(/Letter (\d+) from the harbour/g, "Deck officer for route $1, full time");
    const s = site({ "https://notes.example/jobs": jobs, [FEED]: feedOf(down(8, 1)) });
    await s.follow({ url: "https://notes.example/jobs" });
    expect(s.watch().posts).toMatchObject({ from: "page" });
    await s.later();
    expect(s.asked.map((a) => a.url)).toEqual(["https://notes.example/jobs"]);
  });
  it("is the one of the section that is on the page, never the comments", async () => {
    const head = `<link rel="alternate" type="application/rss+xml" title="Comments" href="/comments/feed"><link rel="alternate" type="application/rss+xml" title="All" href="/all.xml"><link rel="alternate" type="application/rss+xml" title="Blog" href="/blog/feed.xml">`;
    const s = site({ [HOME]: listOf(down(8, 1), { head }), "https://notes.example/all.xml": feedOf([80, 70, 60, 8, 7, 6]), [FEED]: feedOf(down(8, 1)), "https://notes.example/comments/feed": feedOf([90]) });
    await s.follow();
    expect(s.watch().posts?.feed).toBe(FEED);
    expect(s.asked.map((a) => a.url)).toEqual([HOME, FEED]);
  });
  it("is none that the organisation blocks, that Mini never keeps, or that holds a key", async () => {
    const kv = { [NEVER_KV_KEY]: { hosts: ["feeds.example"] } };
    const s = site({ [HOME]: listOf(down(6, 1), { head: `<link rel="alternate" type="application/rss+xml" href="http://192.168.1.4/feed"><link rel="alternate" type="application/rss+xml" href="https://notes.example/feed?access_token=0123456789abcdef0123456789abcdef">` }) }, { kv });
    await s.follow();
    expect(s.asked.map((a) => a.url)).toEqual([HOME]);
    expect(s.watch().posts?.from).toBe("page");
  });
});

describe("a site without a feed", () => {
  it("is followed by the list on its page", async () => {
    const s = site({ [HOME]: listOf(down(8, 1)) });
    await s.follow();
    s.state.pages[HOME] = listOf(down(9, 2));
    await s.later();
    expect(s.news()).toMatchObject([{ posts: { n: 1, list: [{ title: "Letter 9 from the harbour", url: `${HOME}/letter-9` }] } }]);
    s.state.pages[HOME] = listOf([1, 9, 8, 7, 6, 5, 4, 3]);
    await s.later();
    expect(s.news()).toHaveLength(1);
  });
  it("is opened out of sight when its script draws the list", async () => {
    const shell = "<html><head><title>Careers</title></head><body><div id=root></div></body></html>";
    const s = site({ [HOME]: shell }, { drawn: listOf(down(6, 1)) });
    await Promise.all([s.follow(), (async () => { for (let i = 0; i < 12; i++) { await new Promise((r) => setTimeout(r, 200)); clock += 1500; } })()]);
    expect(s.watch()).toMatchObject({ via: "page", posts: { from: "page" }, title: "Careers" });
  });
  it("is said to have no posts when Mini finds none, and is no news when its list goes away", async () => {
    const s = site({ [HOME]: listOf(down(6, 1)), "https://notes.example/about": `<html><head><title>About</title></head><body><main><h1>About us</h1>${"<p>We repair old boats, and have done so for three generations in this harbour.</p>".repeat(8)}</main></body></html>` });
    expect(await s.run("browser.watch.try.v1", { url: "https://notes.example/about", ask: "new posts" })).toMatchObject({ problem: { code: "no_posts" } });
    expect(await s.run("browser.watch.try.v1", { url: HOME, ask: "new posts" })).toMatchObject({ met: false, posts: { n: 6, newest: ["Letter 6 from the harbour", "Letter 5 from the harbour", "Letter 4 from the harbour"] } });
    expect(await s.run("browser.watch.try.v1", { url: HOME })).toMatchObject({ page: { posts: { n: 6 } } });
    await s.follow();
    s.state.pages[HOME] = s.state.pages["https://notes.example/about"] as string;
    await s.later();
    expect(s.watch()).toMatchObject({ problem: { code: "no_posts" }, fails: 1 });
    expect(s.news()).toEqual([]);
  });
});

describe("more new posts than the first page holds", () => {
  const at = (n: number) => (n === 1 ? HOME : `${HOME}/page/${n}`), links = `<nav class="pagination">${[1, 2, 3, 4, 5, 6].map((n) => `<a href="/blog/page/${n}">${n}</a>`).join("")}</nav>`;
  /** The posts from `newest` down to 1, eight to a page, with numbered pages under them. */
  const paged = (newest: number, o: Parameters<typeof listOf>[1] & { foot?: string } = {}) => Object.fromEntries(Array.from({ length: Math.ceil(newest / 8) }, (_, i) => [at(i + 1), listOf(down(newest - i * 8, Math.max(1, newest - i * 8 - 7)), o).replace("</main>", `${o.foot ?? links}</main>`)]));
  const urls = (s: ReturnType<typeof site>) => s.asked.map((a) => a.url);

  it("are read on the pages behind it, and only then", async () => {
    const s = site(paged(30));
    await s.follow();
    expect(urls(s)).toEqual([HOME]); // the first look goes no further: old posts are no news
    expect(s.news()).toEqual([]);
    Object.assign(s.state.pages, paged(33));
    await s.later();
    expect(urls(s)).toEqual([HOME]);
    expect(s.said()).toEqual(["3 new posts, the newest “Letter 33 from the harbour”"]);
    Object.assign(s.state.pages, paged(52));
    await s.later();
    expect(urls(s)).toEqual([HOME, at(2), at(3)]);
    expect(s.said()[1]).toBe("19 new posts, the newest “Letter 52 from the harbour”");
    await s.later();
    expect(urls(s)).toEqual([HOME]);
    expect(s.news()).toHaveLength(2);
  });
  it("are read past a post that the site holds at the top", async () => {
    const held = (newest: number) => { const pages = paged(newest); pages[HOME] = (pages[HOME] ?? "").replace("<article", `<article class="post"><h2><a href="/blog/welcome">Welcome to the harbour letters</a></h2><p>What these letters are about, and who writes them, in a few lines for new readers.</p></article><article`); return pages; };
    const s = site(held(30));
    await s.follow();
    Object.assign(s.state.pages, held(41));
    await s.later();
    expect(s.said()).toEqual(["11 new posts, the newest “Letter 41 from the harbour”"]);
  });
  it("are said to be so many or more when they go on after the last page Mini reads", async () => {
    const s = site(paged(40, { dates: true }));
    await s.follow();
    clock += 35 * 24 * HOUR; // the computer was off, and there was a letter a day
    s.state.pages = paged(75, { dates: true });
    await s.later();
    expect(urls(s)).toEqual([HOME, at(2), at(3), at(4)]);
    expect(s.news()[0]?.posts).toMatchObject({ n: 32, more: true });
    expect((await s.run<{ updates: unknown[] }>("browser.watch.updates.v1")).updates).toMatchObject([{ url: HOME, now: "32 or more new posts, the newest “Letter 75 from the harbour”" }]);
  });
  it("are said to be so many or more when the site has only a button for the rest, or its next page does not come", async () => {
    for (const foot of ["<button>Load more</button>", links]) {
      clock = START;
      const s = site(paged(40, { dates: true, foot }));
      await s.follow();
      Object.assign(s.state.pages, paged(50, { dates: true, foot }));
      s.state.pages[at(2)] = { status: 503 };
      clock += 10 * 24 * HOUR;
      await s.later();
      expect(urls(s)).toEqual(foot === links ? [HOME, at(2)] : [HOME]);
      expect(s.said()).toEqual(["8 or more new posts, the newest “Letter 50 from the harbour”"]);
      expect(s.watch().problem).toBeUndefined();
    }
  });
  it("are never looked for on another site, also when the next page leads there", async () => {
    const away = "https://other.example/blog/page/2";
    for (const next of [`<link rel="next" href="${away}">`, `<link rel="next" href="/blog/page/2">`]) {
      const s = site({ [HOME]: listOf(down(8, 1), { head: next }) });
      await s.follow();
      s.state.pages[HOME] = listOf(down(20, 13), { head: next });
      s.state.pages[at(2)] = { status: 302, headers: { location: away } };
      s.state.pages[away] = listOf(down(12, 5));
      await s.later();
      expect(urls(s).includes(away)).toBe(false);
      expect(s.news()[0]?.posts?.more).toBe(true);
    }
  });
  it("are read in the parts of a feed that it names, or that WordPress has", async () => {
    const own = `<atom:link rel="next" href="/blog/feed.xml?page=2"/>`, wordpress = "<generator>https://wordpress.org/?v=6.8</generator>";
    for (const [head, second] of [[own, `${FEED}?page=2`], [wordpress, `${FEED}?paged=2`]] as const) {
      clock = START;
      const part = (numbers: number[]) => feedOf(numbers).replace("<item>", `${head}<item>`);
      const s = site({ [HOME]: listOf(down(40, 31), { head: LINK }), [FEED]: part(down(40, 31)) });
      await s.follow();
      clock += 14 * 24 * HOUR;
      s.state.pages[FEED] = part(down(54, 45));
      s.state.pages[second] = part(down(45, 36)); // one more came while Mini read
      await s.later();
      expect(urls(s)).toEqual([FEED, second]);
      expect(s.said()).toEqual(["14 new posts, the newest “Letter 54 from the harbour”"]);
      expect(s.watch().posts?.feed).toBe(FEED);
    }
  });
});
