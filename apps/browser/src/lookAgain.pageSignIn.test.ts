// Look again (Labs): a sign-in on the page's own form puts the site on the signed-in list (lookAgainPageSignIn.ts). The page in
// front is asked only whether a password box holds text; the page going on by itself after that, or the box going away, lists the
// site as signed in on its own page and forgets what was kept of it. The person's own Back, Reload or address bar, an emptied box,
// a new load, a private or Agent tab, a site already listed and the switch off note nothing.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { signal } from "@preact/signals";
import type { SnapshotKv } from "./core/lookAgain";
import { PASSWORD_STATE_SCRIPT } from "./core/lookAgainPageSignIn";
import { SIGNED_IN_KV_KEY, readSignedInList, touchSignedIn, withSignedIn, SIGNED_IN_TOUCH_MS } from "./core/lookAgainSignedIn";
import { DEFAULT_SETTINGS, type Settings, type Tab, type TabsState } from "./core/types";

const settings = signal<Settings>({ ...DEFAULT_SETTINGS });
const tabs = signal<TabsState>({ tabs: [], groups: [], activeId: null, rev: 0 });
const ready = signal(false);
vi.mock("./state", () => ({ settings, tabs, ready }));
vi.mock("./mini", () => ({ mini: { kv: {} } }));

const L = await import("./lookAgain");
const P = await import("./lookAgainPageSignIn");

function memKv() {
  const m = new Map<string, unknown>();
  const kv: SnapshotKv & { m: Map<string, unknown> } = {
    m,
    async get<T>(k: string) { return (m.has(k) ? JSON.parse(JSON.stringify(m.get(k))) : undefined) as T | undefined; },
    async set(k, v) { m.set(k, JSON.parse(JSON.stringify(v))); },
    async delete(k) { m.delete(k); },
    async list(prefix = "") { return [...m.keys()].filter((k) => k.startsWith(prefix)); },
  };
  return kv;
}

const tab = (over: Partial<Tab> = {}): Tab => ({ id: "t1", url: "https://news.example/login", title: "Sign in", private: false, agent: false, ...over } as Tab);
const lab = (on: boolean) => { settings.value = { ...DEFAULT_SETTINGS, labsLookAgain: on }; };
const stored = () => (kv.m.get(SIGNED_IN_KV_KEY) as { sites: { host: string; at: number; by?: string }[] } | undefined)?.sites;
const flush = async () => { await vi.runAllTimersAsync(); };

let kv: ReturnType<typeof memKv>;
let answer: unknown;
let asked: { tabId: string; script: string }[];
let shown: boolean;
let stop: () => void;

beforeEach(() => {
  vi.useFakeTimers();
  vi.setSystemTime(new Date("2026-12-01T10:00:00Z"));
  kv = memKv();
  L.resetSnapshotsForTests(kv);
  lab(true);
  tabs.value = { tabs: [tab()], groups: [], activeId: "t1", rev: 1 };
  answer = 1;
  asked = [];
  shown = true;
  P.resetPageSignIns();
  stop = P.startPageSignIns(() => shown, {
    tab: () => tabs.peek().tabs.find((t) => t.id === tabs.peek().activeId) ?? null,
    shown: () => shown,
    ask: (tabId, script) => { asked.push({ tabId, script }); return Promise.resolve(answer); },
    signedIn: (tabId, host) => { void L.noteSignedIn(tabId, host, "page"); },
  }, () => () => {});
});
afterEach(() => { stop(); vi.useRealTimers(); });

/** The page answers `state` to one look. */
const look = async (state: unknown) => { answer = state; await P.checkPageSignIn(); await flush(); };

describe("a sign-in on the page's own form", () => {
  it("is the page going on by itself after a password box held text: the site is listed and what was kept of it goes", async () => {
    await L.snapshots().record({ url: "https://news.example/today", text: "kept before" });
    await L.snapshots().record({ url: "https://other.example/b", text: "elsewhere" });
    await look(1);
    await look(2);
    expect(asked.every((a) => a.script === PASSWORD_STATE_SCRIPT && a.tabId === "t1")).toBe(true);
    expect(stored()).toBeUndefined();
    P.pageLeftBy("t1", "page");
    await flush();
    expect(stored()).toEqual([{ host: "news.example", at: Date.now(), by: "page" }]);
    expect(L.signedInSites.value).toEqual([{ host: "news.example", at: Date.now(), by: "page" }]);
    expect(L.neverHosts.value).toContain("news.example");
    expect(await L.snapshots().read("https://news.example/today")).toBeUndefined();
    expect(await L.snapshots().read("https://other.example/b")).toBeDefined();
    // Listed now: the page is not asked again.
    const before = asked.length;
    await look(2);
    expect(asked.length).toBe(before);
  });

  it("covers the site a sign-in door belongs to", async () => {
    tabs.value = { tabs: [tab({ url: "https://login.paper.example/session" })], groups: [], activeId: "t1", rev: 2 };
    await look(2);
    P.pageLeftBy("t1", "page");
    await flush();
    expect(stored()?.map((s) => s.host)).toEqual(["paper.example"]);
  });

  it("is a box that held text gone from the page without a load", async () => {
    await look(2);
    await look(0);
    expect(stored()?.map((s) => [s.host, s.by])).toEqual([["news.example", "page"]]);
  });

  it("is never the person's own Back, Reload or address bar, nor a page left with its box emptied", async () => {
    await look(2);
    P.pageLeftBy("t1", "browser");
    P.pageLeftBy("t1", "page");
    await flush();
    expect(stored()).toBeUndefined();
    await look(2);
    await look(1);
    P.pageLeftBy("t1", "page");
    await look(0);
    expect(stored()).toBeUndefined();
  });

  it("starts over with a new load, and takes no answer that came from the page before it", async () => {
    await look(2);
    L.noteLoaded("t1", vi.fn(async () => null), 10_000);
    P.pageLeftBy("t1", "page");
    await flush();
    expect(stored()).toBeUndefined();
    // An answer that comes back after the page moved on is not the new page's.
    let release: (v: unknown) => void = () => {};
    stop();
    stop = P.startPageSignIns(() => true, {
      tab: () => tabs.peek().tabs[0] ?? null, shown: () => true,
      ask: () => new Promise((r) => { release = r; }),
      signedIn: (tabId, host) => { void L.noteSignedIn(tabId, host, "page"); },
    }, () => () => {});
    const pending = P.checkPageSignIn();
    L.noteLoaded("t1", vi.fn(async () => null), 10_000);
    release(2);
    await pending;
    P.pageLeftBy("t1", "page");
    await flush();
    expect(stored()).toBeUndefined();
  });

  it("asks nothing in a private or Agent tab, a non-web page, with the Browser behind or the switch off", async () => {
    for (const over of [{ private: true }, { agent: true }, { url: "mini://history" }]) {
      tabs.value = { tabs: [tab(over)], groups: [], activeId: "t1", rev: 3 };
      await look(2);
      P.pageLeftBy("t1", "page");
    }
    tabs.value = { tabs: [tab()], groups: [], activeId: "t1", rev: 4 };
    shown = false;
    await look(2);
    shown = true;
    lab(false);
    await look(2);
    P.pageLeftBy("t1", "page");
    await flush();
    expect(asked).toEqual([]);
    expect(stored()).toBeUndefined();
  });

  it("drops what it watched when the switch goes off", async () => {
    await look(2);
    lab(false);
    P.pageLeftBy("t1", "page");
    lab(true);
    P.pageLeftBy("t1", "page");
    await flush();
    expect(stored()).toBeUndefined();
  });
});

describe("waking", () => {
  it("asks the page on a timer only while the switch is on", () => {
    stop();
    lab(false);
    let running = 0;
    const every = vi.fn(() => { running++; return () => { running--; }; });
    stop = P.startPageSignIns(() => true, undefined, every);
    expect(every).not.toHaveBeenCalled();
    lab(true);
    expect(running).toBe(1);
    lab(false);
    expect(running).toBe(0);
    lab(true);
    stop();
    expect(running).toBe(0);
  });
});

describe("the list keeps how the site was signed in to", () => {
  const now = Date.parse("2026-12-01T10:00:00Z");
  it("as stored, renewed by a visit, and worded as Mini's own once Mini signed in there", () => {
    const page = withSignedIn([], "news.example", now, "page");
    expect(page).toEqual([{ host: "news.example", at: now, by: "page" }]);
    expect(readSignedInList({ v: 1, sites: [...page, { host: "x.example", at: now, by: "elsewhere" }] }, now))
      .toEqual([{ host: "news.example", at: now, by: "page" }, { host: "x.example", at: now }]);
    expect(touchSignedIn(page, "news.example", now + SIGNED_IN_TOUCH_MS)?.[0]?.by).toBe("page");
    const mini = withSignedIn(page, "news.example", now + 1);
    expect(mini[0]).toEqual({ host: "news.example", at: now + 1 });
    expect(withSignedIn(mini, "news.example", now + 2, "page")[0]).toEqual({ host: "news.example", at: now + 2 });
  });
});
