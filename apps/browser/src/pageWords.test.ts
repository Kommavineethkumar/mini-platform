// @vitest-environment happy-dom
// Find pages by what they said (Labs), the live half: which pages are read and when, what goes with History, with the switch and
// with a word from the person, and what a search answers. The page is pretend here: its own script is tested in
// core/pageWordsKeep.test.ts, the words in core/pageWords.test.ts, the store in core/pageWordsStore.test.ts.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { Tab } from "./core/types";

const store = new Map<string, unknown>();
/** What another window does right after something was read here. */
let afterRead: ((key: string) => void) | null = null;
const heard = new Map<string, (x: unknown) => void>();
const copy = <T,>(v: T): T => (v === undefined ? v : JSON.parse(JSON.stringify(v)) as T);
vi.mock("./mini", async (real) => {
  const m = await real<typeof import("./mini")>();
  const mine: Record<string, unknown> = {
    context: { workspace: "w" }, on: (e: string, fn: (x: unknown) => void) => { heard.set(e, fn); return () => heard.delete(e); },
    kv: {
      get: async (k: string) => { const v = copy(store.get(k)); afterRead?.(k); return v; }, set: async (k: string, v: unknown) => { store.set(k, copy(v)); }, delete: async (k: string) => { store.delete(k); },
      deleteMany: async (ks: string[]) => { for (const k of ks) store.delete(k); }, list: async (p: string) => [...store.keys()].filter((k) => k.startsWith(p)),
      compareExchange: async (k: string, a: unknown, b: unknown) => { if (JSON.stringify(store.get(k)) !== JSON.stringify(a)) return false; store.set(k, copy(b)); return true; },
    },
    cap: async (_c: string, op: string, a: { prefix: string }) => op === "getPrefix" ? { entries: [...store].filter(([k]) => k.startsWith(a.prefix)).map(([key, value]) => ({ key, value: copy(value) })) } : {},
  };
  return { ...m, mini: new Proxy(m.mini, { get: (t, k) => (typeof k === "string" && k in mine ? mine[k] : Reflect.get(t, k)) }) };
});
const signs = { box: false, hiddenBox: false, leave: false, editor: false, inbox: false, article: false, noCopy: false, scrolled: false };
let page: { url: string; html: string; signs: Partial<typeof signs>; cache?: { noStore: boolean | null; private: boolean | null } }, during: (() => unknown) | null = null;
const run = vi.fn(async (_id: string, script: string): Promise<unknown> => {
  if (script.includes("hiddenBox")) return { url: page.url, ...signs, ...page.signs };
  await during?.();
  return { url: page.url, html: page.html };
});
vi.mock("./webview", async (real) => { const m = await real<typeof import("./webview")>(); return { ...m, wv: { ...m.wv, eval: (id: string, s: string) => run(id, s), docCache: async () => page.cache ?? { noStore: null, private: null } } }; });
const passage = vi.fn(async (): Promise<string> => "found");
vi.mock("./passageOpen", () => ({ showPassage: passage }));

const P = await import("./pages");
const { ready, settings, tabs } = await import("./state");
const L = await import("./pageWordsLab");
const W = await import("./pageWords");
const { signedInOnPage, signedInThrough } = await import("./signIns");
const { ownNeverHosts } = await import("./lookAgain");
const { KV } = await import("./core/types");

const URL1 = "https://news.example/heron", BODY = "The heron stands in the river at dawn and waits, as it has done for as long as anyone in the village can remember.";
const html = (text = BODY) => `<html><head><title>Birds</title></head><body><article><h1>Birds</h1><p>${text}</p><p>Further down the bank a kingfisher shows its colours, and the miller who used to live here kept a list of the days on which he saw one.</p></article></body></html>`;
const tab = (p: Partial<Tab> = {}): Tab => ({ id: "t1", url: URL1, title: "Birds of the river", pinned: false, private: false, agent: false, lastActive: 1, ...p }) as Tab;
const front = (t: Tab, active = true) => { tabs.value = { tabs: [t, tab({ id: "other", url: "mini://history" })], groups: [], activeId: active ? t.id : "other", rev: 1 }; };
const load = (n = 1) => { P.pages.value = { t1: { wvId: "w1", loading: false, loadCompletion: n } }; };
const visit = (at = Date.now(), url = URL1) => { store.set(KV.history, [...((store.get(KV.history) as unknown[]) ?? []), { url, title: "Birds", visitedAt: at, by: "you" }]); };
const lab = (on: boolean) => { settings.value = { ...settings.peek(), labsPageWords: on }; };
const go = (ms = 1000) => vi.advanceTimersByTimeAsync(ms);
const rows = (kind: "i" | "p" | "w") => [...store.keys()].filter((k) => k.startsWith(`browser.pageWords.${kind}.`)).length;
const find = async (q: string) => (await W.findWords(q, 5)).hits.map((h) => h.url);

let stop = () => {};
beforeEach(async () => {
  vi.useFakeTimers(); vi.setSystemTime(new Date(2026, 11, 24, 12)); store.clear(); run.mockClear(); passage.mockClear(); passage.mockResolvedValue("found"); during = null;
  page = { url: URL1, html: html(), signs: {} };
  ready.value = true; P.visible.value = true; ownNeverHosts.value = []; W.resetPageWordsForTests();
  front(tab()); load(); visit(); lab(true); stop = W.startPageWords();
  await go(0);
});
afterEach(async () => { stop(); lab(false); P.pages.value = {}; tabs.value = { tabs: [], groups: [], activeId: null, rev: 0 }; await go(10); vi.useRealTimers(); });

describe("which pages are read", () => {
  it("one that was in front for ten seconds, once", async () => {
    await go(9000);
    expect(rows("p")).toBe(0);
    await go(1500);
    expect(rows("p")).toBe(1);
    expect(await find("kingfishers bank")).toEqual([URL1]);
    run.mockClear(); await go(60_000);
    expect(run).not.toHaveBeenCalled();
  });
  it("sooner once it was scrolled", async () => {
    page.signs = { scrolled: true };
    await go(4500);
    expect(rows("p")).toBe(1);
  });
  it("not one that was left before that, and not one behind another or while the Browser is out of sight", async () => {
    await go(8000); front(tab(), false); await go(20_000);
    expect(rows("p")).toBe(0);
    P.visible.value = false; front(tab()); await go(20_000);
    expect(rows("p")).toBe(0);
    P.visible.value = true; await go(10_500);
    expect(rows("p")).toBe(1);
  });
  it.each([["a private tab", { private: true }], ["an Agent's tab", { agent: true }]])("never %s: nothing is asked of its page", async (_n, p) => {
    run.mockClear(); front(tab(p)); load(2); await go(20_000);
    expect(run).not.toHaveBeenCalled();
    expect(rows("p")).toBe(0);
  });
  it.each(["https://mail.google.com/mail/u/0/", "https://login.shop.example/", "http://192.168.1.4/wiki", "https://www.google.com/search?q=heron"])("never %s: nothing is asked of the page", async (url) => {
    run.mockClear(); page.url = url; front(tab({ url })); load(2); await go(20_000);
    expect(run).not.toHaveBeenCalled();
    expect(await W.wordsOfPage(tab({ url }))).toMatchObject({ state: "left" });
  });
  it("not one with a password box, one its site wants no copy of, or one with hardly any text, and says why", async () => {
    let n = 2;
    for (const [set, why] of [[() => { page.signs = { box: true }; }, "box"], [() => { page.signs = {}; page.cache = { noStore: true, private: null }; }, "no-copy"], [() => { page.cache = undefined; page.html = "<p>Short.</p>"; }, "short"]] as const) {
      set(); load(n++); await go(10_500);
      expect(await W.wordsOfPage(tab())).toEqual({ state: "left", why, site: "news.example" });
    }
    expect(rows("p")).toBe(0);
  });
  it("not a page that moved on, lost its tab, or lost the switch while it was read", async () => {
    during = () => { page.url = "https://news.example/other"; };
    await go(10_500); expect(rows("p")).toBe(0);
    page.url = URL1; load(2); during = () => { load(3); };
    await go(10_500); expect(rows("p")).toBe(0);
    load(4); during = () => { lab(false); };
    await go(10_500); expect(rows("p")).toBe(0);
  });
  it("a page read again is kept as it is now", async () => {
    await go(10_500);
    page.html = html("Now a stork stands there, and nobody in the village can say when the heron left, or whether it means to come back.");
    load(2); await go(10_500);
    expect(await find("stork")).toEqual([URL1]);
    expect(await find('"stands in the river"')).toEqual([]);
    expect(rows("p")).toBe(1);
  });
});

describe("what the person says goes", () => {
  it("Forget this page: gone, and not read again in this visit, but on the next", async () => {
    await go(10_500);
    expect(await W.wordsOfPage(tab())).toMatchObject({ state: "kept" });
    await W.forgetThisPage(tab());
    expect([rows("p"), rows("w")]).toEqual([0, 0]);
    await go(30_000);
    expect(rows("p")).toBe(0);
    expect(await W.wordsOfPage(tab())).toEqual({ state: "forgotten" });
    load(2); await go(10_500);
    expect(rows("p")).toBe(1);
  });
  it("Never keep words from this site: gone, never again, until it is taken back", async () => {
    await go(10_500);
    await W.neverKeepWords(tab());
    expect(rows("p")).toBe(0);
    load(2); await go(10_500);
    expect(rows("p")).toBe(0);
    expect(await W.wordsOfPage(tab())).toEqual({ state: "left", why: "mine", site: "news.example" });
    // Taken back: this very visit counts again.
    await W.keepWordsAgain(tab()); await go(10_500);
    expect(rows("p")).toBe(1);
  });
  it("a site excluded elsewhere, or while a page of it is read, leaves nothing", async () => {
    await go(10_500);
    ownNeverHosts.value = ["news.example"]; store.set("browser.lookAgainNever", { v: 1, hosts: ["news.example"] }); await go(10);
    expect(rows("p")).toBe(0);
    ownNeverHosts.value = []; store.delete("browser.lookAgainNever"); load(2);
    during = () => { store.set("browser.lookAgainNever", { v: 1, hosts: ["news.example"] }); };
    await go(10_500);
    expect(rows("p")).toBe(0);
  });
  it("a sign-in here is kept beside one that another window notes in the same moment", async () => {
    const KEY = "browser.pageWordsSignedIn", there = { v: 1, sites: [{ host: "club.example", at: Date.now() }] };
    afterRead = (k) => { if (k === KEY) { afterRead = null; store.set(KEY, there); } };
    signedInThrough("t1", "news.example"); await go(10);
    expect((store.get(KEY) as typeof there).sites.map((x) => x.host).sort()).toEqual(["club.example", "news.example"]);
  });
  it.each([["through Mini", signedInThrough], ["on the page's own form", signedInOnPage]])("a site signed in to %s is let go and kept out; a private tab's sign-in says nothing", async (_n, signIn) => {
    await go(10_500);
    front(tab({ private: true })); signIn("t1", "login.news.example"); await go(10);
    expect(rows("p")).toBe(1);
    front(tab()); signIn("t1", "login.news.example"); await go(10);
    expect(rows("p")).toBe(0);
    load(2); await go(10_500);
    expect(rows("p")).toBe(0);
    expect(await W.wordsOfPage(tab())).toMatchObject({ why: "signed-in" });
    await W.keepWordsAgain(tab()); load(3); await go(10_500);
    expect(rows("p")).toBe(1);
  });
});

describe("goes with History", () => {
  it("a deleted visit takes the page along when the Browser comes back; what aged out of a full list does not", async () => {
    await go(10_500); await go(70_000);
    store.set(KV.history, []);
    P.visible.value = false; P.visible.value = true; await go(10);
    expect(rows("p")).toBe(0);
    load(2); visit(); await go(10_500); await go(70_000);
    const url = `https://long.example/${"x".repeat(1900)}`;
    store.set(KV.history, Array.from({ length: 500 }, (_, i) => ({ url: `${url}${i}`, title: "x", visitedAt: Date.now() + i, by: "you" })));
    P.visible.value = false; P.visible.value = true; await go(10);
    expect(rows("p")).toBe(1);
  });
  it("Settings' word that a time was cleared takes what was read in it", async () => {
    await go(10_500);
    heard.get("command")?.({ name: "lookAgain.historyCleared", args: { since: Date.now() - 3_600_000, until: Date.now() } }); await go(10);
    expect(rows("p")).toBe(0);
  });
  it("deleting here: a page, a time, everything", async () => {
    for (const what of [{ pages: [{ url: URL1 }] }, { since: Date.now() - 1000 }, undefined]) {
      load(Math.random()); await go(10_500);
      expect(rows("p")).toBe(1);
      L.forgetWordsOf(what); await go(10);
      expect(rows("p")).toBe(0);
      expect(await find("heron")).toEqual([]);
    }
  });
});

describe("the switch", () => {
  it("off deletes what was kept, also when it went off while no Browser was open, and otherwise does nothing", async () => {
    await go(10_500);
    stop();
    const end = L.watchPageWords(); await go(10);
    lab(false); await go(50);
    expect([...store.keys()].filter((k) => k.startsWith("browser.pageWords"))).toEqual([]);
    end();
    store.set("browser.pageWords.p.0", {}); store.set(L.KEEPING_KEY, true);
    L.watchPageWords()(); await go(50);
    expect([...store.keys()].filter((k) => k.startsWith("browser.pageWords"))).toEqual([]);
    run.mockClear(); load(9); await go(20_000);
    expect(run).not.toHaveBeenCalled();
    expect(await W.findWords("heron", 5)).toEqual({ hits: [], more: false });
  });
});

describe("finding", () => {
  const keep = async (n: number, text: string, at: number, url = `https://site${n}.example/${n}`) => {
    vi.setSystemTime(at); page = { url, html: html(text), signs: {} }; visit(at, url); front(tab({ url, title: `Page ${n}` })); load(n + 10); await go(10_500);
  };
  it("puts the page where the words stand together first, then the one read last, and says when there are more", async () => {
    const t = Date.now();
    await keep(1, "A lantern hung by the old door that nobody used, and the harbour was far away on the other side of the hill from there.", t + 1e6);
    await keep(2, "The lantern in the harbour burned all night for the boats that had not come home, and the wives stood by it and waited.", t + 2e6);
    await keep(3, "Nobody lit a lantern. That was the rule, and it held through the long winter for every house along the road. The harbour stayed dark.", t + 3e6);
    const r = await W.findWords("harbour lantern", 2);
    expect(r.hits[0]?.url).toBe("https://site2.example/2");
    expect(r.hits).toHaveLength(2);
    expect(r.more).toBe(true);
    expect((await W.findWords("lantern", 5, { site: "site3.example" })).hits.map((h) => h.url)).toEqual(["https://site3.example/3"]);
    expect((await W.findWords("lantern", 5, { until: t + 1.5e6 })).hits.map((h) => h.url)).toEqual(["https://site1.example/1"]);
  });
  it("opens at the sentence, and shows Mini's copy when it is not there, or the page is gone", async () => {
    await go(10_500);
    const hit = (await W.findWords("river dawn", 5)).hits[0];
    if (!hit) throw new Error("nothing found");
    await W.goToWords("t1", hit, "river dawn");
    expect(passage).toHaveBeenCalledWith("t1", BODY, true);
    expect(L.keptCopy.value).toBeNull();
    passage.mockResolvedValue("missing"); await W.goToWords("t1", hit, "river dawn");
    expect(L.keptCopy.value).toMatchObject({ url: URL1, why: "missing", query: "river dawn", title: "Birds of the river" });
    expect(L.keptCopy.value?.text).toContain(BODY);
    L.keptCopy.value = null; passage.mockResolvedValue("unread"); await W.goToWords("t1", hit, "river dawn");
    expect(L.keptCopy.value).toMatchObject({ why: "unread" });
    // The person went elsewhere meanwhile: nothing opens over what they do now.
    L.keptCopy.value = null; front(tab(), false); await W.goToWords("t1", hit, "river dawn");
    expect(L.keptCopy.value).toBeNull();
  });
});

describe("what is kept of a page that changed", () => {
  it("stays as it was when the page was opened for a sentence it no longer says, and is renewed on the next visit", async () => {
    await go(10_500);
    const hit = (await W.findWords("river dawn", 5)).hits[0];
    if (!hit) throw new Error("nothing found");
    page.html = html("This page has moved, and everything that used to be here is now somewhere else, where we hope that you will find it again one day.");
    page.signs = { scrolled: true };
    passage.mockImplementation(async () => { await new Promise((r) => setTimeout(r, 6000)); return "missing"; });
    load(2); const going = W.goToWords("t1", hit, "river dawn"); await go(20_000); await going;
    expect(await find("river dawn")).toEqual([URL1]);
    load(3); await go(10_500);
    expect(await find("river dawn")).toEqual([]);
    expect(await find("moved somewhere")).toEqual([URL1]);
  });
});

describe("who can read them", () => {
  it("no action, worker or widget of the Browser knows the kept words", async () => {
    const { readFileSync, readdirSync } = await import("node:fs"), { join } = await import("node:path");
    const dir = import.meta.dirname, manifest = readFileSync(join(dir, "../manifest.json"), "utf8");
    const actions = JSON.stringify((JSON.parse(manifest) as { actions?: unknown }).actions ?? []);
    expect(actions).not.toMatch(/pageWords/i);
    const users = readdirSync(dir).filter((f) => /\.tsx?$/.test(f) && !/\.test\./.test(f) && /from "\.\/(core\/)?pageWords(Store)?"|import\("\.\/pageWords"\)/.test(readFileSync(join(dir, f), "utf8")));
    expect(users.sort()).toEqual(["pageWords.ts", "pageWordsLab.ts"]);
    for (const f of ["worker.ts", "agentActions.ts", "widgets.ts", "core/suggest.ts"]) expect(readFileSync(join(dir, f), "utf8"), f).not.toMatch(/pageWords/i);
  });
});
