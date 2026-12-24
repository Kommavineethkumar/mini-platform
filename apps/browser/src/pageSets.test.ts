// A set of pages gets ready before its time in the real page layer: one page at a time, silent, no visit in History, none of the
// person's own pages put to sleep for it, and nothing half-loaded left behind on a slow or missing network.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

let made = 0;
type Ev = Record<string, unknown>;
let emit: (e: Ev) => void = () => {};
const wv = {
  create: vi.fn(async (_: { url: string }) => ({ id: `wv${++made}` })), navigate: vi.fn(async () => ({})), setBounds: vi.fn(async () => ({})), show: vi.fn(async () => ({})),
  hide: vi.fn(async () => ({})), close: vi.fn(async () => ({})), eval: vi.fn(async (): Promise<unknown> => false), capture: vi.fn(), list: vi.fn(async () => ({ webviews: [] as { id: string }[] })),
  setMuted: vi.fn(async (_id: string, muted: boolean) => ({ ok: true, muted })), setStorePolicy: vi.fn(async () => ({})),
  syncCookies: vi.fn(async () => ({})), adopt: vi.fn(async () => ({ adopted: false })), onEvent: vi.fn((f: (e: Ev) => void) => { emit = f; return () => {}; }),
};
const store = new Map<string, unknown>();
const cap = vi.fn(async () => ({}));
const toast = vi.fn();
const commands = new Set<(c: { name: string; args?: unknown }) => void>();
vi.mock("./webview", () => ({ wv }));
vi.mock("./mini", () => ({
  standalone: false, isVisible: () => true,
  iframeRect: async () => ({ x: 0, y: 0, w: 900, h: 700 }), refreshRect: async () => ({ x: 0, y: 0, w: 900, h: 700 }),
  hostRole: async () => "desktop", viewId: () => "main", viewInstance: () => "i1", viewParams: () => ({}),
  ready: async () => ({ view: { id: "main", instance: "i1", slot: "pane" }, settings: {} }),
  mini: {
    on: (ev: string, fn: (c: { name: string }) => void) => { if (ev === "command") commands.add(fn); return () => { commands.delete(fn); }; },
    kv: { get: async (k: string) => store.get(k), set: async (k: string, v: unknown) => { store.set(k, JSON.parse(JSON.stringify(v))); }, delete: async (k: string) => { store.delete(k); }, list: async () => [] },
    ui: { toast, toastError: vi.fn(), openView: vi.fn(), focus: vi.fn() }, cap, handle: vi.fn(),
  },
}));

const P = await import("./pages");
const S = await import("./state");
const R = await import("./pageSets");
const { unseen } = await import("./unseen");
const { startUpdates } = await import("./startUpdates");
import type { PageSet, Tab } from "./core/types";

const tab = (id: string, url: string, o: Partial<Tab> = {}): Tab => ({ id, url, title: id, group: null, pinned: false, private: false, agent: false, lastActive: 1, openedAt: 1, ...o });
const NINE = new Date(2026, 11, 28, 9).getTime(), PREP = NINE - 4 * 60_000;
const pagesOf = (n: number) => Array.from({ length: n }, (_, i) => ({ id: `p${i}`, url: `https://site${i}.example/`, title: `Page ${i}` }));
const setOf = (n: number): PageSet => ({ id: "g1", name: "Morning", color: "#2f6fe4", when: { at: "09:00" }, day: "2026-12-28", pages: pagesOf(n) });
const flush = async () => { for (let i = 0; i < 40; i++) await vi.advanceTimersByTimeAsync(5); };
const begin = (sets: PageSet[], more: Tab[] = []) => {
  const all = [tab("mine", "https://work.example/", { lastActive: PREP }), ...more];
  S.tabs.value = { tabs: all, groups: [], activeId: "mine", rev: 1, sets };
  store.set("browser.tabs", JSON.parse(JSON.stringify(S.tabs.value)));
  S.ready.value = true;
};
const opened = () => wv.create.mock.calls.map(([o]) => o.url);
const loaded = async (tabId: string) => { emit({ type: "webview.event", id: P.pages.value[tabId]?.wvId, event: "loaded" }); await flush(); };
let stops: (() => void)[] = [];

beforeEach(() => {
  vi.useFakeTimers({ now: PREP });
  made = 0; store.clear(); vi.clearAllMocks();
  P.mode.value = "native"; P.pages.value = {}; S.history.value = [];
  S.settings.value = { ...S.settings.value, maxLiveTabs: 8 };
});
afterEach(async () => { for (const stop of stops.splice(0)) stop(); await flush(); S.ready.value = false; unseen.value = new Set(); vi.useRealTimers(); });
const start = () => { stops = [...P.startPageEffects(), R.startPageSets()]; };

describe("a set gets ready", () => {
  it("loads its pages one at a time, silent and unseen, and shows them loaded at the time", async () => {
    begin([setOf(2)]); start();
    await S.wakeSnoozed(PREP); await flush();
    expect(opened()).toEqual(["https://work.example/", "https://site0.example/"]); // the second waits for the first
    expect(wv.setMuted).toHaveBeenCalledWith(P.pages.value.p0?.wvId, true, expect.anything());
    await loaded("p0");
    expect(opened()).toHaveLength(3);
    await loaded("p1");
    expect(S.history.value.some((h) => h.url.includes("site"))).toBe(false);
    expect(S.takeOpenedSets()).toEqual([]);

    vi.setSystemTime(NINE);
    await S.wakeSnoozed(NINE); await flush();
    R.saySetsReady(S.takeOpenedSets());
    expect(toast.mock.calls).toEqual([["Morning is ready: 2 pages", "Show them"]]);
    expect(S.activeTab.value?.id).toBe("mine");
    expect(opened()).toHaveLength(3); // nothing loads twice
    expect(wv.close).not.toHaveBeenCalled();

    // "Show them" goes to the first page, which may sound from now on and is a visit.
    vi.setSystemTime(NINE + 60_000);
    for (const fn of commands) fn({ name: "toast.action", args: { action: "Show them" } });
    await flush();
    expect(S.activeTab.value?.id).toBe("p0");
    expect(wv.setMuted).toHaveBeenLastCalledWith(P.pages.value.p0?.wvId, false, expect.anything());
    expect(S.history.value.filter((h) => h.url === "https://site0.example/")).toHaveLength(1);
    expect(unseen.value.has("p1")).toBe(true);
  });

  it("lets a page go after 30 seconds, goes on with the next, and tries once more at the time", async () => {
    begin([setOf(2)]); start();
    await S.wakeSnoozed(PREP); await flush();
    const slow = P.pages.value.p0?.wvId;
    await vi.advanceTimersByTimeAsync(R.SET_LOAD_MS); await flush();
    expect(wv.close).toHaveBeenCalledWith(slow);
    expect(P.pages.value.p0?.wvId).toBeUndefined();
    await loaded("p1");
    expect(opened()).toEqual(["https://work.example/", "https://site0.example/", "https://site1.example/"]);
    vi.setSystemTime(NINE);
    await S.wakeSnoozed(NINE); await flush();
    expect(opened().filter((u) => u.includes("site0"))).toHaveLength(2);
    await vi.advanceTimersByTimeAsync(R.SET_LOAD_MS); await flush();
    // Not again and again: it loads when it is opened.
    expect(opened().filter((u) => u.includes("site0"))).toHaveLength(2);
    expect(S.tabs.value.tabs.find((t) => t.id === "p0")).toMatchObject({ group: "g1", snoozedUntil: null });
  });

  it("takes only the places that are free, so no page of the person's is put to sleep", async () => {
    S.settings.value = { ...S.settings.value, maxLiveTabs: 3 };
    begin([setOf(5)]); start();
    await S.wakeSnoozed(PREP); await flush();
    for (const id of ["p0", "p1"]) await loaded(id);
    expect(opened()).toEqual(["https://work.example/", "https://site0.example/", "https://site1.example/"]);
    await vi.advanceTimersByTimeAsync(5_000);
    expect(wv.close).not.toHaveBeenCalled();
  });

  it("keeps what it loaded while the tabs change before the time", async () => {
    begin([setOf(1)]); start();
    await S.wakeSnoozed(PREP); await flush();
    await loaded("p0");
    await S.dispatch({ type: "update", id: "p0", patch: { title: "Its own title" } }); await flush();
    expect(wv.close).not.toHaveBeenCalled();
    vi.setSystemTime(NINE);
    await S.wakeSnoozed(NINE); await flush();
    expect(opened()).toHaveLength(2);
  });

  it("asks again when the computer was busy at first, as it is just after waking", async () => {
    S.settings.value = { ...S.settings.value, maxLiveTabs: 1 };
    begin([setOf(1)]); start();
    await S.wakeSnoozed(PREP); await flush();
    expect(opened()).toEqual(["https://work.example/"]);
    S.settings.value = { ...S.settings.value, maxLiveTabs: 8 };
    await vi.advanceTimersByTimeAsync(R.SET_WAIT_MS); await flush();
    expect(opened()).toEqual(["https://work.example/", "https://site0.example/"]);
  });

  it("stops loading in the background once the person opens the page", async () => {
    begin([setOf(1)]); start();
    await S.wakeSnoozed(NINE); await flush();
    const id = P.pages.value.p0?.wvId;
    await S.dispatch({ type: "activate", id: "p0", now: NINE + 1 }); await flush();
    await vi.advanceTimersByTimeAsync(R.SET_LOAD_MS * 2);
    expect(wv.close).not.toHaveBeenCalledWith(id);
    expect(unseen.value.has("p0")).toBe(false);
  });
});

describe("yesterday's set is still open", () => {
  const theirs = () => [tab("p0", "https://site0.example/story", { group: "g1", lastActive: PREP - 9e7 })];
  it("brings an open page back to its address and loads it anew, unless something is typed in it", async () => {
    for (const typed of [false, true]) {
      vi.setSystemTime(PREP); vi.clearAllMocks(); P.pages.value = {};
      begin([setOf(1)], theirs()); start();
      await flush();
      const t = S.tabs.value.tabs.find((x) => x.id === "p0");
      if (t) void P.ensurePage(t);
      await flush();
      await loaded("p0"); await loaded("mine");
      wv.eval.mockResolvedValue(typed);
      vi.setSystemTime(NINE);
      await S.wakeSnoozed(NINE); await flush();
      if (typed) expect(wv.navigate).not.toHaveBeenCalled();
      else expect(wv.navigate).toHaveBeenCalledWith(P.pages.value.p0?.wvId, "https://site0.example/");
      expect(S.tabs.value.tabs).toHaveLength(2);
      for (const stop of stops.splice(0)) stop();
      unseen.value = new Set();
    }
  });
});

describe("on the new tab page", () => {
  const came = (at: number) => { const set = { ...setOf(2), day: "2026-12-29", opened: { at, unread: 0 } }; begin([set], pagesOf(2).map((p) => tab(p.id, p.url, { group: "g1", lastActive: 1 }))); S.tabs.value = { ...S.tabs.value, groups: [{ id: "g1", name: "Morning", color: "#2f6fe4", collapsed: false }] }; };
  it("waits as one row, also when it opened with no Browser open, until one of its pages is looked at", async () => {
    came(PREP - 1000);
    start();
    expect(startUpdates.value.map((u) => [u.title, u.what])).toEqual([["Morning", "2 pages are ready"]]);
    await startUpdates.value[0]!.open();
    await flush();
    expect(S.tabs.value.activeId).toBe("p0");
    expect(startUpdates.value).toEqual([]);
  });
  it("can be cleared", () => {
    came(PREP - 2000);
    start();
    startUpdates.value[0]!.dismiss();
    expect(startUpdates.value).toEqual([]);
  });
});

describe("what the dialog does", () => {
  const press = async (action: string) => { for (const fn of [...commands]) fn({ name: "toast.action", args: { action } }); await flush(); };
  it("keeps a set, starts the clock and says when it opens", async () => {
    begin([]); S.tabs.value = { ...S.tabs.value, sets: undefined };
    expect(await R.savePageSet(setOf(2))).toBe(true);
    expect(cap).toHaveBeenCalledWith("schedule", "set", expect.objectContaining({ id: "snooze.wake", every: "1m" }));
    expect(toast.mock.calls.at(-1)?.[0]).toMatch(/^Morning opens every day at 9:00.AM\. Next: Today 9:00.AM$/);
  });
  it("skips one time and stops, each with a way back", async () => {
    begin([setOf(1)]);
    await R.skipPageSet(setOf(1));
    expect(S.tabs.value.sets?.[0]?.day).toBe("2026-12-29");
    expect(toast.mock.calls.at(-1)).toEqual([expect.stringMatching(/^Morning skips Today 9:00.AM\. Next: Tomorrow 9:00.AM$/), "Undo skip"]);
    await press("Undo skip");
    expect(S.tabs.value.sets?.[0]?.day).toBe("2026-12-28");
    await R.stopPageSet(setOf(1));
    expect(S.tabs.value.sets).toBeUndefined();
    await press("Undo stop");
    expect(S.tabs.value.sets).toHaveLength(1);
  });
});
