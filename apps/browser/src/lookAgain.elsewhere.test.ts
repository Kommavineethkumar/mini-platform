// @vitest-environment happy-dom
// Look again (Labs): what one Browser view forgets, every other view stops showing at once. Two views share one store; the host
// says the store changed (`storage.changed`, key only), and this view drops the change chips, the diff panel with its old text,
// Look again offers, return notes and linked-page rows for the pages that went. It never writes, reads a page or fetches.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { signal } from "@preact/signals";
import { LOOK_KV, NEVER_KV_KEY, createSnapshotStore, type SnapshotKv } from "./core/lookAgain";
import { SIGNED_IN_KV_KEY, withSignedIn } from "./core/lookAgainSignedIn";
import { DEFAULT_SETTINGS, type Settings, type TabsState } from "./core/types";
import type { ChangeNote, LookAgainListener } from "./lookAgain";

const settings = signal<Settings>({ ...DEFAULT_SETTINGS });
const tabs = signal<TabsState>({ tabs: [], groups: [], activeId: null, rev: 0 });
const ready = signal(false);
vi.mock("./state", () => ({ settings, tabs, ready }));
const handlers = new Map<string, (v: unknown) => void>();
vi.mock("./mini", () => ({ mini: { kv: {}, app: { id: "dev.mini.browser" }, context: { workspace: "w" }, on: (type: string, cb: (v: unknown) => void) => { handlers.set(type, cb); return () => handlers.delete(type); } } }));

const L = await import("./lookAgain");

/** A store both views share. `hold` stalls the next read of the index until `release` is called. */
function memKv() {
  const m = new Map<string, unknown>();
  let gate: Promise<void> | null = null;
  let open: (() => void) | null = null;
  const kv: SnapshotKv & { m: Map<string, unknown>; hold(): void; release(): void } = {
    m,
    hold() { gate = new Promise<void>((r) => { open = r; }); },
    release() { open?.(); gate = null; open = null; },
    async get<T>(k: string) {
      if (k === LOOK_KV.index && gate) { const g = gate; gate = null; await g; }
      return (m.has(k) ? JSON.parse(JSON.stringify(m.get(k))) : undefined) as T | undefined;
    },
    async set(k, v) { m.set(k, JSON.parse(JSON.stringify(v))); },
    async delete(k) { m.delete(k); },
    async list(prefix = "") { return [...m.keys()].filter((k) => k.startsWith(prefix)); },
  };
  return kv;
}

const text = "One two three four five six seven eight nine ten. ".repeat(6);
const note = (url: string, profile?: string): ChangeNote => ({ url, ...(profile ? { profile } : {}), since: 1, at: 2, added: 1, removed: 0, changed: 0, entries: [], seen: false });

let kv: ReturnType<typeof memKv>;
/** The other Browser view: its own store over the same storage. */
let other: ReturnType<typeof createSnapshotStore>;
let t = 0;
const lab = (on: boolean) => { settings.value = { ...DEFAULT_SETTINGS, labsLookAgain: on }; };
const keep = async (url: string, profile?: string) => { await L.snapshots().record({ url, text, ...(profile ? { profile } : {}) }); };
const changed = (key: string, extra: Record<string, unknown> = {}) => handlers.get("storage.changed")?.({ key, ...extra });

beforeEach(() => {
  vi.useFakeTimers();
  t = 10_000_000;
  vi.setSystemTime(t);
  kv = memKv();
  L.resetSnapshotsForTests(kv, () => t);
  other = createSnapshotStore({ kv, enabled: () => true, now: () => t });
  handlers.clear();
  ready.value = false;
  lab(true);
  tabs.value = { tabs: [], groups: [], activeId: null, rev: 1 };
});
afterEach(() => { vi.useRealTimers(); });

async function start() {
  const stop = L.startLookAgain();
  ready.value = true;
  await vi.advanceTimersByTimeAsync(0);
  return stop;
}

describe("a page forgotten in another Browser view", () => {
  it("takes this view's chip, open diff panel, Look again offer and return note with it, at once", async () => {
    await keep("https://a.example/story");
    await keep("https://b.example/");
    const stop = await start();
    L.changeNotes.value = { t1: note("https://a.example/story"), t2: note("https://b.example/") };
    L.changePanel.value = "t1";
    L.keptPages.value = { t1: { url: "https://a.example/story" }, t2: { url: "https://b.example/" } };
    L.placeReturn.value = { tabId: "t1", url: "https://a.example/story", since: 1, state: "changed", seq: 1 };

    await other.forgetPage("https://a.example/story");
    changed(LOOK_KV.index);
    await vi.advanceTimersByTimeAsync(0);

    expect(Object.keys(L.changeNotes.value)).toEqual(["t2"]);
    expect(L.changePanel.value).toBeNull();
    expect(Object.keys(L.keptPages.value)).toEqual(["t2"]);
    expect(L.placeReturn.value).toBeNull();
    stop();
  });

  it("Forget what Mini saw in another view clears every chip here", async () => {
    await keep("https://a.example/");
    await keep("https://b.example/", "project-x");
    const stop = await start();
    L.changeNotes.value = { t1: note("https://a.example/"), t2: note("https://b.example/", "project-x") };
    await other.forgetAll();
    changed(LOOK_KV.index);
    await vi.advanceTimersByTimeAsync(0);
    expect(L.changeNotes.value).toEqual({});
    stop();
  });

  it("tells the linked-page rows and kept marks only about pages that went, never about one that was not kept", async () => {
    await keep("https://a.example/");
    await keep("https://b.example/");
    const stop = await start();
    const heard: ((url: string, profile?: string) => boolean)[] = [];
    const listener: LookAgainListener = { forgot: (m) => { heard.push(m); } };
    L.lookAgainListeners.add(listener);
    await other.forgetPage("https://a.example/");
    changed(LOOK_KV.index);
    await vi.advanceTimersByTimeAsync(0);
    L.lookAgainListeners.delete(listener);
    expect(heard).toHaveLength(1);
    expect(heard[0]("https://a.example/")).toBe(true);
    expect(heard[0]("https://b.example/")).toBe(false);
    // A page this view read but never kept (a linked-page chip can sit on one) is not taken for forgotten.
    expect(heard[0]("https://never-kept.example/")).toBe(false);
    stop();
  });

  it("keeps everything when the store still holds the page, or the word is about another app, workspace or key", async () => {
    await keep("https://a.example/");
    const stop = await start();
    L.changeNotes.value = { t1: note("https://a.example/") };
    changed(LOOK_KV.index);
    await vi.advanceTimersByTimeAsync(0);
    expect(Object.keys(L.changeNotes.value)).toEqual(["t1"]);

    await other.forgetPage("https://a.example/");
    changed(LOOK_KV.index, { appId: "dev.mini.notes" });
    changed(LOOK_KV.index, { workspace: "another" });
    changed("browser.history");
    await vi.advanceTimersByTimeAsync(0);
    expect(Object.keys(L.changeNotes.value)).toEqual(["t1"]);
    stop();
  });

  it("does nothing with the switch off or before the Browser is ready", async () => {
    await keep("https://a.example/");
    L.startLookAgain();
    L.changeNotes.value = { t1: note("https://a.example/") };
    await other.forgetPage("https://a.example/");
    changed(LOOK_KV.index);
    await vi.advanceTimersByTimeAsync(0);
    expect(Object.keys(L.changeNotes.value)).toEqual(["t1"]);
  });

  it("reads again when this view kept a page while the index was being read, and keeps that page's chip", async () => {
    await keep("https://a.example/");
    const stop = await start();
    L.changeNotes.value = { t1: note("https://a.example/") };
    await other.forgetPage("https://a.example/");

    kv.hold();
    changed(LOOK_KV.index);
    await vi.advanceTimersByTimeAsync(0);
    // This view keeps a new page while the read is held, and gives it a chip.
    const keeping = keep("https://fresh.example/");
    kv.release();
    await keeping;
    L.changeNotes.value = { ...L.changeNotes.value, t2: note("https://fresh.example/") };
    await vi.advanceTimersByTimeAsync(0);
    // The answer crossed a keep of this view's, so nothing was dropped on it.
    expect(Object.keys(L.changeNotes.value).sort()).toEqual(["t1", "t2"]);

    await vi.advanceTimersByTimeAsync(L.ELSEWHERE_RETRY_MS);
    expect(Object.keys(L.changeNotes.value)).toEqual(["t2"]);
    stop();
  });
});

describe("a site kept out in another Browser view", () => {
  it("Never keep this site there takes this view's chips for that site and its subdomains", async () => {
    await keep("https://news.example/a");
    await keep("https://live.news.example/b");
    await keep("https://other.example/");
    const stop = await start();
    L.changeNotes.value = { t1: note("https://news.example/a"), t2: note("https://live.news.example/b"), t3: note("https://other.example/") };
    await kv.set(NEVER_KV_KEY, { v: 1, hosts: ["news.example"] });
    changed(NEVER_KV_KEY);
    await vi.advanceTimersByTimeAsync(0);
    expect(Object.keys(L.changeNotes.value)).toEqual(["t3"]);
    expect(L.neverHosts.value).toContain("news.example");
    stop();
  });

  it("a sign-in there does the same", async () => {
    await keep("https://club.example/news");
    await keep("https://other.example/");
    const stop = await start();
    L.changeNotes.value = { t1: note("https://club.example/news"), t2: note("https://other.example/") };
    await kv.set(SIGNED_IN_KV_KEY, { v: 1, sites: withSignedIn([], "club.example", t) });
    changed(SIGNED_IN_KV_KEY);
    await vi.advanceTimersByTimeAsync(0);
    expect(Object.keys(L.changeNotes.value)).toEqual(["t2"]);
    stop();
  });
});

describe("when Look again stops", () => {
  it("stops listening for other views", async () => {
    const stop = await start();
    stop();
    expect(handlers.has("storage.changed")).toBe(false);
  });
});
