// Look again: a sign-in through Mini's own controls (signIns.ts) puts the site on the signed-in list. Nothing more of it
// is read, what was kept of it goes with its chip, the list is kept outside Forget, a visit renews it, History can take a site off,
// and nothing is noted for a private or Agent tab or with the switch off, which also clears the list.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { signal } from "@preact/signals";
import type { SnapshotKv } from "./core/lookAgain";
import { SIGNED_IN_KV_KEY, SIGNED_IN_TOUCH_MS } from "./core/lookAgainSignedIn";
import { DEFAULT_SETTINGS, type Settings, type Tab, type TabsState } from "./core/types";

const settings = signal<Settings>({ ...DEFAULT_SETTINGS });
const tabs = signal<TabsState>({ tabs: [], groups: [], activeId: null, rev: 0 });
const ready = signal(false);
vi.mock("./state", () => ({ settings, tabs, ready }));
vi.mock("./mini", () => ({ mini: { kv: {} } }));

const L = await import("./lookAgain");
const { signedInThrough } = await import("./signIns");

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

const tab = (over: Partial<Tab> = {}): Tab => ({ id: "t1", url: "https://news.example/story", title: "Story", private: false, agent: false, ...over } as Tab);
const article = (words: string) => `<!doctype html><html><body><article>${[0, 1, 2].map((i) => `<p>Paragraph ${i} ${words} ${"lorem ipsum dolor sit amet ".repeat(4)}</p>`).join("")}</article></body></html>`;
const page = (url = "https://news.example/story", html = article("first")) => vi.fn(async (_s: string) => ({ url, html }));

let kv: ReturnType<typeof memKv>;
const flush = async () => { await vi.runAllTimersAsync(); };
const must = <T,>(v: T | null | undefined): T => { if (v == null) throw new Error("missing value"); return v; };
const lab = (on: boolean) => { settings.value = { ...DEFAULT_SETTINGS, labsLookAgain: on }; };
const stored = () => (kv.m.get(SIGNED_IN_KV_KEY) as { sites: { host: string; at: number }[] } | undefined)?.sites.map((s) => s.host);

beforeEach(() => {
  vi.useFakeTimers();
  vi.setSystemTime(new Date("2026-12-01T10:00:00Z"));
  kv = memKv();
  L.resetSnapshotsForTests(kv);
  lab(true);
  tabs.value = { tabs: [tab()], groups: [], activeId: "t1", rev: 1 };
  ready.value = false;
});
afterEach(() => { vi.useRealTimers(); });

describe("two windows at once", () => {
  it("a sign-in here stays when another window writes the list in the same moment", async () => {
    const same = (a: unknown, b: unknown) => JSON.stringify(a) === JSON.stringify(b), read = kv.get;
    kv.compareExchange = async (k, was, next) => { if (!same(kv.m.get(k), was)) return false; await kv.set(k, next); return true; };
    let once = true;
    // The other window notes a sign-in of its own right after this one read the list.
    kv.get = async <T,>(k: string) => { const v = await read<T>(k); if (k === SIGNED_IN_KV_KEY && once) { once = false; await kv.set(k, { v: 1, sites: [{ host: "club.example", at: Date.now() }] }); } return v; };
    expect(await L.noteSignedIn("t1", "news.example")).toBe("news.example");
    expect(stored()?.sort()).toEqual(["club.example", "news.example"]);
    expect(L.neverHosts.value).toEqual(expect.arrayContaining(["club.example", "news.example"]));
  });
});

describe("signing in through Mini", () => {
  it("puts the site on the list, forgets what was kept of it with its chip, and keeps nothing more of it", async () => {
    await L.snapshots().record({ url: "https://live.news.example/a", text: "kept before" });
    await L.snapshots().record({ url: "https://news.example/story", text: "an older reading" });
    await L.snapshots().record({ url: "https://news.example/story", text: "a newer reading" }, );
    await L.snapshots().record({ url: "https://other.example/b", text: "elsewhere" });
    L.changeNotes.value = { t1: { url: "https://news.example/story", since: 0, at: 1, added: 1, removed: 0, changed: 0, entries: [], seen: false } };

    expect(await L.noteSignedIn("t1", "login.news.example")).toBe("news.example");
    expect(stored()).toEqual(["news.example"]);
    expect(L.signedInSites.value.map((s) => s.host)).toEqual(["news.example"]);
    expect(L.neverHosts.value).toContain("news.example");
    expect(L.ownNeverHosts.value).toEqual([]);
    expect(L.changeNotes.value.t1).toBeUndefined();
    expect(await L.snapshots().read("https://news.example/story")).toBeUndefined();
    expect(await L.snapshots().read("https://live.news.example/a")).toBeUndefined();
    expect(await L.snapshots().read("https://other.example/b")).toBeDefined();

    const evaluate = page();
    L.noteLoaded("t1", evaluate, 10);
    await flush();
    expect(evaluate).not.toHaveBeenCalled();
    expect(await L.snapshots().read("https://news.example/story")).toBeUndefined();
    expect(await L.snapshots().record({ url: "https://news.example/other", text: "x" })).toBe(false);
  });

  it("hears the Browser's sign-in controls once Look again has started, and stops with it", async () => {
    ready.value = true;
    const stop = L.startLookAgain();
    signedInThrough("t1", "news.example");
    await flush();
    expect(stored()).toEqual(["news.example"]);
    stop();
    signedInThrough("t1", "other.example");
    await flush();
    expect(stored()).toEqual(["news.example"]);
  });

  it("notes nothing for a private or Agent tab, a tab that is gone, or something that is not a host", async () => {
    for (const t of [tab({ private: true }), tab({ agent: true })]) {
      tabs.value = { ...tabs.value, tabs: [t] };
      expect(await L.noteSignedIn("t1", "news.example")).toBeNull();
    }
    tabs.value = { ...tabs.value, tabs: [tab()] };
    expect(await L.noteSignedIn("gone", "news.example")).toBeNull();
    expect(await L.noteSignedIn("t1", "not a host")).toBeNull();
    expect(kv.m.has(SIGNED_IN_KV_KEY)).toBe(false);
    expect(L.signedInSites.value).toEqual([]);
  });

  it("notes nothing with the switch off, and the switch going off clears the list", async () => {
    lab(false);
    expect(await L.noteSignedIn("t1", "news.example")).toBeNull();
    expect(kv.m.has(SIGNED_IN_KV_KEY)).toBe(false);

    lab(true);
    ready.value = true;
    const stop = L.startLookAgain();
    await flush();
    await L.noteSignedIn("t1", "news.example");
    expect(stored()).toEqual(["news.example"]);
    lab(false);
    await flush();
    expect(kv.m.has(SIGNED_IN_KV_KEY)).toBe(false);
    expect(L.signedInSites.value).toEqual([]);
    expect(L.neverHosts.value).toEqual([]);
    stop();
  });

  it("Forget what Mini saw leaves the list, and History can take a site off it", async () => {
    await L.noteSignedIn("t1", "news.example");
    await L.snapshots().forgetAll();
    expect(stored()).toEqual(["news.example"]);
    await L.keepSignedInSiteAgain("news.example");
    expect(stored()).toEqual([]);
    expect(L.neverHosts.value).toEqual([]);
    const evaluate = page();
    L.noteLoaded("t1", evaluate, 10);
    await flush();
    expect(evaluate).toHaveBeenCalledTimes(1);
    expect(await L.snapshots().read("https://news.example/story")).toBeDefined();
  });

  it("sits beside the person's own never-store list without changing it", async () => {
    await L.neverKeepSite("t1", "https://fern.example/");
    await L.noteSignedIn("t1", "news.example");
    expect(L.ownNeverHosts.value).toEqual(["fern.example"]);
    expect(L.neverHosts.value).toEqual(["fern.example", "news.example"]);
    await L.keepSiteAgain("fern.example");
    expect(L.neverHosts.value).toEqual(["news.example"]);
    // Another view's list is read before each page is kept.
    await kv.set(SIGNED_IN_KV_KEY, { v: 1, sites: [{ host: "paper.example", at: Date.now() }] });
    expect(await L.loadNeverList()).toEqual(["paper.example"]);
  });

  it("a visit to the site renews its place on the list at most once a day", async () => {
    await L.noteSignedIn("t1", "news.example");
    const first = must((kv.m.get(SIGNED_IN_KV_KEY) as { sites: { at: number }[] }).sites[0]).at;
    vi.setSystemTime(first + SIGNED_IN_TOUCH_MS / 2);
    L.noteLoaded("t1", page(), 10);
    await flush();
    expect(must((kv.m.get(SIGNED_IN_KV_KEY) as { sites: { at: number }[] }).sites[0]).at).toBe(first);
    vi.setSystemTime(first + SIGNED_IN_TOUCH_MS + 1);
    L.noteLoaded("t1", page(), 10);
    await flush();
    expect(must((kv.m.get(SIGNED_IN_KV_KEY) as { sites: { at: number }[] }).sites[0]).at).toBe(first + SIGNED_IN_TOUCH_MS + 1);
  });

  it("a private tab's visit renews nothing", async () => {
    await L.noteSignedIn("t1", "news.example");
    const first = must((kv.m.get(SIGNED_IN_KV_KEY) as { sites: { at: number }[] }).sites[0]).at;
    vi.setSystemTime(first + 2 * SIGNED_IN_TOUCH_MS);
    tabs.value = { ...tabs.value, tabs: [tab({ private: true })] };
    L.noteLoaded("t1", page(), 10);
    await flush();
    expect(must((kv.m.get(SIGNED_IN_KV_KEY) as { sites: { at: number }[] }).sites[0]).at).toBe(first);
  });
});
