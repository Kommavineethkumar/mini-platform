// Look again (Labs): with the switch off nothing is read or kept; on, a loaded page's Reader text is kept (never for a private or
// agent tab); turning the switch off, or starting with it off, forgets everything.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { signal } from "@preact/signals";
import { LOOK_KV, snapshotKey, type SnapshotKv } from "./core/lookAgain";
import { DEFAULT_SETTINGS, type Settings, type Tab, type TabsState } from "./core/types";

const settings = signal<Settings>({ ...DEFAULT_SETTINGS });
const tabs = signal<TabsState>({ tabs: [], groups: [], activeId: null, rev: 0 });
const ready = signal(false);
vi.mock("./state", () => ({ settings, tabs, ready }));
vi.mock("./mini", () => ({ mini: { kv: {} } }));

const L = await import("./lookAgain");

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
const article = (n = 3) => `<!doctype html><html><head><title>Story</title></head><body><article>${Array.from({ length: n }, (_, i) => `<p>Paragraph ${i} ${"lorem ipsum dolor sit amet ".repeat(4)}</p>`).join("")}</article></body></html>`;
const page = (url = "https://news.example/story", html = article()) => vi.fn(async (_s: string) => ({ url, html }));

let kv: ReturnType<typeof memKv>;
const flush = async () => { await vi.runAllTimersAsync(); };
const lab = (on: boolean) => { settings.value = { ...DEFAULT_SETTINGS, labsLookAgain: on }; };

beforeEach(() => {
  vi.useFakeTimers();
  kv = memKv();
  L.resetSnapshotsForTests(kv);
  settings.value = { ...DEFAULT_SETTINGS };
  tabs.value = { tabs: [tab()], groups: [], activeId: "t1", rev: 1 };
  ready.value = false;
});
afterEach(() => { vi.useRealTimers(); });

describe("with the switch off (the default)", () => {
  it("reads nothing from the page and keeps nothing", async () => {
    const evaluate = page();
    L.noteLoaded("t1", evaluate, 10);
    await flush();
    expect(evaluate).not.toHaveBeenCalled();
    expect(kv.m.size).toBe(0);
  });
});

describe("with the switch on", () => {
  beforeEach(() => lab(true));

  it("keeps the page's Reader text a moment after it loads", async () => {
    const evaluate = page();
    L.noteLoaded("t1", evaluate, 10);
    expect(evaluate).not.toHaveBeenCalled();
    await flush();
    expect(evaluate).toHaveBeenCalledTimes(1);
    const s = await L.snapshots().read("https://news.example/story");
    expect(s?.latest.text).toContain("Paragraph 0");
    expect(s?.latest.text.split("\n\n")).toHaveLength(3);
  });

  it("keeps the project profile apart", async () => {
    tabs.value = { ...tabs.value, tabs: [tab({ profile: "project-a" })] };
    L.noteLoaded("t1", page(), 10);
    await flush();
    expect(await L.snapshots().read("https://news.example/story")).toBeUndefined();
    expect(await L.snapshots().read("https://news.example/story", "project-a")).toBeDefined();
  });

  it("never reads a private or agent tab, or a page that is not http(s)", async () => {
    for (const t of [tab({ private: true }), tab({ agent: true }), tab({ url: "mini://history" }), tab({ url: "file:///tmp/a.html" })]) {
      tabs.value = { ...tabs.value, tabs: [t] };
      const evaluate = page(t.url);
      L.noteLoaded("t1", evaluate, 10);
      await flush();
      expect(evaluate).not.toHaveBeenCalled();
    }
    expect(kv.m.size).toBe(0);
  });

  it("never reads a page on the never-store list: built-in mail, bank and sign-in hosts, or a site the person chose", async () => {
    await kv.set("browser.lookAgainNever", { v: 1, hosts: ["news.example"] });
    for (const url of ["https://mail.google.com/mail/u/0/", "https://www.paypal.com/myaccount", "https://shop.example/checkout", "https://news.example/story"]) {
      tabs.value = { ...tabs.value, tabs: [tab({ url })] };
      const evaluate = page(url);
      L.noteLoaded("t1", evaluate, 10);
      await flush();
      expect(evaluate).not.toHaveBeenCalled();
    }
    expect([...kv.m.keys()]).toEqual(["browser.lookAgainNever"]);
  });

  it("reads nothing when Look Again is disabled during the site preference read", async () => {
    const get = kv.get.bind(kv);
    let release = () => {};
    const held = new Promise<void>(resolve => { release = resolve; });
    kv.get = async <T,>(key: string) => {
      if (key === "browser.lookAgainNever") await held;
      return get<T>(key);
    };
    const evaluate = page();
    const reading = L.readAndKeep("t1", "https://news.example/story", evaluate);
    lab(false);
    release();
    expect(await reading).toBe(false);
    expect(evaluate).not.toHaveBeenCalled();
    expect(await L.snapshots().count()).toBe(0);
  });

  it("reads nothing if the tab becomes private while cache rules are checked", async () => {
    let release = () => {};
    const held = new Promise<null>(resolve => { release = () => resolve(null); });
    const evaluate = page();
    const cacheRules = vi.fn(() => held);
    const reading = L.readAndKeep("t1", "https://news.example/story", evaluate, cacheRules);
    for (let i = 0; i < 6 && !cacheRules.mock.calls.length; i++) await Promise.resolve();
    expect(cacheRules).toHaveBeenCalledTimes(1);
    tabs.value = { ...tabs.value, tabs: [tab({ private: true })] };
    release();
    expect(await reading).toBe(false);
    expect(evaluate).not.toHaveBeenCalled();
    expect(await L.snapshots().count()).toBe(0);
  });

  it("skips sign-in pages, nearly empty pages and a page that moved on", async () => {
    L.noteLoaded("t1", page(undefined, `<form><input type="password"></form>${article()}`), 10);
    await flush();
    L.noteLoaded("t1", page(undefined, "<p>Hi</p>"), 10);
    await flush();
    L.noteLoaded("t1", page("https://news.example/other"), 10);
    await flush();
    expect(kv.m.size).toBe(0);
  });

  it("keeps no copy of a page whose own response said no-store or private, and still keeps one where the engine cannot say", async () => {
    const asked = (rules: { noStore: boolean | null; private: boolean | null } | null) => vi.fn(async () => rules);
    for (const rules of [{ noStore: true, private: false }, { noStore: false, private: true }]) {
      const evaluate = page();
      L.noteLoaded("t1", evaluate, 10, asked(rules));
      await flush();
      expect(evaluate).not.toHaveBeenCalled();
    }
    expect(kv.m.size).toBe(0);
    const failing = vi.fn(async () => { throw new Error("unknown op"); });
    L.noteLoaded("t1", page(), 10, failing);
    await flush();
    expect(failing).toHaveBeenCalledTimes(1);
    expect(await L.snapshots().read("https://news.example/story")).toBeTruthy();
    for (const rules of [null, { noStore: null, private: null }, { noStore: false, private: false }]) {
      const evaluate = page();
      L.noteLoaded("t1", evaluate, 10, asked(rules));
      await flush();
      expect(evaluate).toHaveBeenCalledTimes(1);
    }
  });

  it("forgets the copy kept on an earlier visit once the page's own response says no-store or private, in that profile only", async () => {
    const asked = (rules: { noStore: boolean | null; private: boolean | null } | null) => vi.fn(async () => rules);
    for (const rules of [{ noStore: true, private: null }, { noStore: null, private: true }]) {
      L.noteLoaded("t1", page(), 10);
      await flush();
      expect(L.hasKeptReading(tab())).toBe(true);
      // The same page kept in a project profile too: a sign-in in one profile says nothing about another.
      await L.snapshots().record({ url: "https://news.example/story", profile: "project-a", text: "kept elsewhere ".repeat(10) });
      const read = L.nextRead("t1");
      const evaluate = page();
      const cache = asked(rules);
      L.noteLoaded("t1", evaluate, 10, cache);
      // Forgotten as soon as the page is in, before the reading is due: nothing offers Look again for it.
      await vi.advanceTimersByTimeAsync(0);
      expect(await L.snapshots().read("https://news.example/story")).toBeUndefined();
      expect(L.hasKeptReading(tab())).toBe(false);
      await flush();
      expect(evaluate).not.toHaveBeenCalled();
      expect(cache).toHaveBeenCalledTimes(1);
      expect(await read).toEqual({ url: "https://news.example/story", kept: false, sealed: true });
      expect(await L.snapshots().read("https://news.example/story")).toBeUndefined();
      expect(await L.snapshots().read("https://news.example/story", "project-a")).toBeDefined();
      await L.snapshots().forgetPage("https://news.example/story", "project-a");
    }
  });

  it("keeps an earlier copy where the engine cannot say, and a reading that only failed is not called sealed", async () => {
    L.noteLoaded("t1", page(), 10);
    await flush();
    const read = L.nextRead("t1");
    L.noteLoaded("t1", page(undefined, "<p>Hi</p>"), 10, vi.fn(async () => ({ noStore: null, private: null })));
    await flush();
    expect(await read).toEqual({ url: "https://news.example/story", kept: false });
    expect(await L.snapshots().read("https://news.example/story")).toBeDefined();
    expect(L.hasKeptReading(tab())).toBe(true);
  });

  it("drops a pending read when the tab's page closes or a new load starts", async () => {
    const first = page();
    L.noteLoaded("t1", first, 10);
    L.forgetTabRead("t1");
    await flush();
    expect(first).not.toHaveBeenCalled();
    const a = page(), b = page();
    L.noteLoaded("t1", a, 10);
    L.noteLoaded("t1", b, 10);
    await flush();
    expect(a).not.toHaveBeenCalled();
    expect(b).toHaveBeenCalledTimes(1);
  });

  it("keeps nothing when the switch goes off while the page is being read", async () => {
    const evaluate = vi.fn(async () => { lab(false); return { url: "https://news.example/story", html: article() }; });
    L.noteLoaded("t1", evaluate, 10);
    await flush();
    expect(evaluate).toHaveBeenCalled();
    expect(kv.m.size).toBe(0);
  });
});

describe("forgetting on switch-off", () => {
  const seed = () => kv.set(LOOK_KV.page(snapshotKey("https://news.example/story")), { url: "https://news.example/story", latest: { text: "x", at: 1, seen: Date.now() } });

  it("forgets everything when the switch goes from on to off", async () => {
    lab(true);
    ready.value = true;
    const stop = L.startLookAgain();
    L.noteLoaded("t1", page(), 10);
    await flush();
    expect(kv.m.size).toBeGreaterThan(0);
    lab(false);
    await flush();
    expect(kv.m.size).toBe(0);
    stop();
  });

  it("forgets at start-up when the switch is off (turned off while Mini was closed)", async () => {
    await seed();
    const stop = L.startLookAgain();
    await flush();
    expect(kv.m.size).toBe(1); // not before the settings are read
    ready.value = true;
    await flush();
    expect(kv.m.size).toBe(0);
    stop();
  });

  it("removes text older than 30 days from the device at start-up with the switch on, and keeps the rest", async () => {
    const DAY = 86_400_000;
    const old = "https://old.example/story";
    const fresh = "https://news.example/story";
    const mixed = "https://mixed.example/story";
    await kv.set(LOOK_KV.page(snapshotKey(old)), { url: old, latest: { text: "old text", at: 1, seen: Date.now() - 31 * DAY } });
    await kv.set(LOOK_KV.page(snapshotKey(fresh)), { url: fresh, latest: { text: "fresh text", at: 2, seen: Date.now() - DAY } });
    await kv.set(LOOK_KV.page(snapshotKey(mixed)), { url: mixed, latest: { text: "new", at: 4, seen: Date.now() - DAY }, prev: { text: "older", at: 3, seen: Date.now() - 40 * DAY } });
    await kv.set(LOOK_KV.index, { v: 1, rows: [
      { k: snapshotKey(old), seen: Date.now() - 31 * DAY, size: 8 },
      { k: snapshotKey(fresh), seen: Date.now() - DAY, size: 10 },
    ] });
    lab(true);
    ready.value = true;
    const stop = L.startLookAgain();
    await flush();
    expect(kv.m.has(LOOK_KV.page(snapshotKey(old)))).toBe(false);
    expect(kv.m.has(LOOK_KV.page(snapshotKey(fresh)))).toBe(true);
    expect(JSON.stringify(kv.m.get(LOOK_KV.page(snapshotKey(mixed))))).not.toContain("older");
    expect(JSON.stringify(kv.m.get(LOOK_KV.index))).not.toContain(snapshotKey(old));
    stop();
  });

  it("keeps what it has when the switch stays on", async () => {
    lab(true);
    await seed();
    ready.value = true;
    const stop = L.startLookAgain();
    settings.value = { ...settings.value, labsHands: true };
    await flush();
    expect(kv.m.size).toBe(1);
    stop();
  });
});
