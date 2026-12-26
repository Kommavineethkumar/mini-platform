// Tidy inactive tabs, the tab-menu row (part 2b): when the row shows, what one press closes, the one batch in the closed ring, and
// the one "Bring back" that reopens them all. Against a fake host, as sidebar.test.ts.
import { beforeEach, describe, expect, it, vi } from "vitest";
import type { ClosedTab } from "./core/closed";
import type { Prompt } from "./core/prompts";
import type { TabAction } from "./core/tabs";

const store = new Map<string, unknown>();
const handlers = new Map<string, (i: unknown) => Promise<unknown>>();
const commandListeners = new Set<(c: { name: string; args?: unknown }) => void>();
const toast = vi.fn();
const toastError = vi.fn();
const kvSet = vi.fn(async (k: string, v: unknown) => { store.set(k, JSON.parse(JSON.stringify(v))); });
const wv = {
  create: vi.fn(async () => ({ id: "wv1" })), navigate: vi.fn(async () => ({})), setBounds: vi.fn(async () => ({})), show: vi.fn(async () => ({})), hide: vi.fn(async () => ({})),
  close: vi.fn(async () => ({})), zoom: vi.fn(async () => ({})), eval: vi.fn(async (_id: string, code: string) => (code.includes("scrollX") ? [0, 480] : {})), capture: vi.fn(), onEvent: vi.fn(() => () => {}),
};
vi.mock("./webview", () => ({ wv }));
vi.mock("./mini", () => ({
  standalone: false, isVisible: () => true, iframeRect: async () => ({ x: 250, y: 50, w: 900, h: 700 }), refreshRect: async () => ({ x: 250, y: 50, w: 900, h: 700 }),
  hostRole: async () => "server", viewId: () => "main", viewInstance: () => "i1", viewParams: () => ({}), ready: async () => ({ view: { id: "main", instance: "i1", slot: "pane" }, settings: {} }),
  mini: {
    handle: (a: string, f: (i: unknown) => Promise<unknown>) => handlers.set(a, f),
    on: (ev: string, fn: (c: { name: string; args?: unknown }) => void) => {
      if (ev !== "command") return () => {};
      commandListeners.add(fn);
      return () => { commandListeners.delete(fn); };
    },
    kv: { get: async (k: string) => store.get(k), set: kvSet, delete: async (k: string) => { store.delete(k); }, list: async () => [] },
    ui: { toast, toastError, openView: vi.fn(), focus: vi.fn() },
    cap: vi.fn(async () => ({})),
  },
}));

const S = await import("./state");
const P = await import("./pages");
const B = await import("./sidebar");
const TA = await import("./tabActions");
const L = await import("./live");
const { KV } = await import("./core/types");

const DAY = 86_400_000;
const open = (id: string, extra: Record<string, unknown> = {}) => S.dispatch({ type: "open", id, url: `https://${id}.example/`, title: `Title ${id}`, now: Date.now(), ...extra } as TabAction);
/** A tab last used `days` ago, opened behind the one in front. */
const idle = (id: string, days = 10, extra: Record<string, unknown> = {}) => open(id, { now: Date.now() - days * DAY, activate: false, ...extra });
const setDays = (tidyAfterDays: number) => { S.settings.value = { ...S.settings.value, tidyAfterDays }; };
/** Give a tab a page the Browser holds, so its scroll position can be read when it closes. */
const live = (id: string, wvId = "wv1") => { P.pages.value = { ...P.pages.value, [id]: { wvId, loading: false } }; };
/** The page ids the host was told to close. */
const closedPages = () => wv.close.mock.calls.map((c) => String((c as unknown[])[0])).sort();
const cmd = (name: string, args: unknown) => {
  const handler = handlers.get(name);
  if (!handler) throw new Error(`No handler for ${name}`);
  return handler(args);
};
const tidy = () => cmd("sidebar.action", { id: "front", action: "tidyInactive" });
const press = (action: string) => { for (const fn of [...commandListeners]) fn({ name: "toast.action", args: { action } }); };
const hasRow = () => (B.currentEntries().find((e) => e.id === "front")?.actions ?? []).some((a) => a.id === "tidyInactive");
const openIds = () => S.tabs.value.tabs.map((t) => t.id).sort();
const ring = () => (store.get(KV.closed) as ClosedTab[] | undefined) ?? [];
const said = () => toast.mock.calls.map((c) => String(c[0]));

beforeEach(async () => {
  // Drain the last test's "Bring back" (the sidebar keeps it between tests), so no test starts with a batch to bring back.
  press("Bring back"); await new Promise((r) => setTimeout(r, 10));
  store.clear(); handlers.clear(); commandListeners.clear(); toast.mockClear(); toastError.mockClear(); kvSet.mockClear();
  for (const id of Object.keys(P.pages.value)) await P.closePage(id);
  wv.close.mockClear();
  S.tabs.value = { tabs: [], groups: [], activeId: null, rev: 0 };
  P.audible.value = new Set(); P.owners.value = {}; L.prompts.value = [];
  await TA.loadClosed();
  setDays(7);
  B.resetPublished();
  B.registerSidebarCommands();
  await open("front");
});

describe("when the row shows", () => {
  it("has no row while the setting is off", async () => {
    await idle("a");
    setDays(0);
    expect(hasRow()).toBe(false);
  });

  it("has no row when no tab is idle long enough, and one for a tab idle past the limit", async () => {
    await idle("a", 3);
    expect(hasRow()).toBe(false);
    await idle("b", 8);
    expect(hasRow()).toBe(true);
  });

  it("does not count a tab another view owns, and leaves it open", async () => {
    await idle("a"); await idle("b");
    P.owners.value = { a: { instance: "i2", at: Date.now() } };
    expect(hasRow()).toBe(true);
    await tidy();
    expect(openIds()).toEqual(["a", "front"]);
    expect(ring().map((e) => e.tabId)).toEqual(["b"]);
  });

  it("does not count an idle tab that is playing sound or has a card waiting", async () => {
    await idle("a"); await idle("b");
    P.audible.value = new Set(["a"]);
    L.prompts.value = [{ requestId: "r1", tabId: "b", wvId: "wv1", kind: "permission", origin: "https://b.example", permission: "camera", at: Date.now() } satisfies Prompt];
    expect(hasRow()).toBe(false);
    await tidy();
    expect(openIds()).toEqual(["a", "b", "front"]);
    expect(toast).toHaveBeenCalledWith("Nothing to tidy.");
    expect(ring()).toEqual([]);
  });
});

describe("one press", () => {
  it("closes the idle tabs and leaves pinned, private, agent, grouped, snoozed and the active tab open", async () => {
    await idle("old1", 20); await idle("old2", 12);
    await idle("pin", 30, { pinned: true }); await idle("priv", 30, { private: true }); await idle("bot", 30, { agent: true });
    await idle("grp", 30); await idle("zzz", 30);
    await S.dispatch({ type: "createGroup", id: "g_1", name: "Work", tabId: "grp", color: "#123456" });
    await S.dispatch({ type: "snooze", id: "zzz", until: Date.now() + DAY, now: Date.now() });
    await tidy();
    expect(openIds()).toEqual(["bot", "front", "grp", "pin", "priv", "zzz"]);
    expect(said()).toContain("Tidied 2 tabs.");
    expect(toast).toHaveBeenCalledWith("Tidied 2 tabs.", "Bring back");
  });

  it("writes ONE ring batch, newest first, with each tab's scroll position", async () => {
    await idle("a", 20); await idle("b", 12);
    live("a");
    kvSet.mockClear();
    await tidy();
    expect(kvSet.mock.calls.filter((c) => c[0] === KV.closed)).toHaveLength(1);
    expect(ring().map((e) => e.tabId)).toEqual(["b", "a"]); // the longest idle went in first
    expect(ring().find((e) => e.tabId === "a")?.scroll).toEqual({ x: 0, y: 480 });
    expect(TA.closedList.value.map((e) => e.tabId)).toEqual(["b", "a"]);
  });

  it("closes at most 5 tabs and says how many more are still idle", async () => {
    for (let i = 0; i < 7; i++) await idle(`t${i}`, 10 + i);
    await tidy();
    expect(openIds()).toEqual(["front", "t0", "t1"]); // the two idle the shortest stay
    expect(toast).toHaveBeenCalledWith("Tidied 5 tabs. 2 more are still idle.", "Bring back");
  });

  it("says how many older closed tabs were forgotten when the ring was full", async () => {
    store.set(KV.closed, Array.from({ length: 20 }, (_, i) => ({ url: `https://old${i}.example/`, title: `Old ${i}`, closedAt: Date.now() - 1000 - i })));
    await TA.loadClosed();
    await idle("a"); await idle("b");
    await tidy();
    expect(ring()).toHaveLength(20);
    expect(toast).toHaveBeenCalledWith("Tidied 2 tabs. 2 older closed tabs were forgotten to make room.", "Bring back");
  });

  it("does not mention forgotten tabs when the ring had room", async () => {
    await idle("a");
    await tidy();
    expect(toast).toHaveBeenCalledWith("Tidied 1 tab.", "Bring back");
  });

  it("closes nothing and says so when the ring cannot be read completely", async () => {
    store.set(KV.closed, "not a list");
    await idle("a");
    await tidy();
    expect(openIds()).toEqual(["a", "front"]);
    expect(store.get(KV.closed)).toBe("not a list");
    expect(toastError).toHaveBeenCalledWith("Couldn't tidy your tabs just now. Nothing was closed.");
  });

  it("says Nothing to tidy and closes nothing when the list is empty at press time (a stale menu)", async () => {
    await idle("a");
    expect(hasRow()).toBe(true);
    setDays(0);
    await tidy();
    expect(openIds()).toEqual(["a", "front"]);
    expect(toast).toHaveBeenCalledWith("Nothing to tidy.");
    expect(kvSet.mock.calls.filter((c) => c[0] === KV.closed)).toHaveLength(0);
  });

  it("leaves a tab alone that was used while its page was being read", async () => {
    await idle("a"); await idle("b");
    live("a", "wvA"); live("b", "wvB");
    const pending = TA.tidyTabs(["a", "b"]);
    await S.dispatch({ type: "activate", id: "a", now: Date.now() });
    const done = await pending;
    expect(openIds()).toEqual(["a", "front"]);
    expect(done.closed).toHaveLength(1);
    expect(closedPages()).toEqual(["wvB"]);
    // Seen before anything is written: one write, and never a record of the tab that stayed.
    expect(kvSet.mock.calls.filter((c) => c[0] === KV.closed)).toHaveLength(1);
    expect(ring().map((e) => e.tabId)).toEqual(["b"]);
  });

  it("leaves a tab alone that was used while the ring was being written, and keeps no record of it", async () => {
    await idle("a"); await idle("b");
    live("a", "wvA"); live("b", "wvB");
    kvSet.mockImplementationOnce(async (k: string, v: unknown) => {
      store.set(k, JSON.parse(JSON.stringify(v)));
      await S.dispatch({ type: "activate", id: "a", now: Date.now() });
    });
    const done = await TA.tidyTabs(["a", "b"]);
    expect(openIds()).toEqual(["a", "front"]);
    expect(done.closed).toHaveLength(1);
    expect(ring().map((e) => e.tabId)).toEqual(["b"]); // no second copy of "a" to reopen later
    expect(TA.closedList.value.map((e) => e.tabId)).toEqual(["b"]);
    expect(closedPages()).toEqual(["wvB"]);
  });

  it.each(["group", "snooze"] as const)("keeps a tab protected by %s while closed history is being written", async (protect) => {
    await idle("a"); await idle("b");
    live("a", "wvA"); live("b", "wvB");
    expect(hasRow()).toBe(true);
    const until = Date.now() + DAY;
    kvSet.mockImplementationOnce(async (key: string, value: unknown) => {
      expect(key).toBe(KV.closed);
      store.set(key, JSON.parse(JSON.stringify(value)));
      await S.dispatch(protect === "group"
        ? { type: "createGroup", id: "g_1", name: "Work", tabId: "a" }
        : { type: "snooze", id: "a", until, now: Date.now() });
    });
    await tidy();
    expect(openIds()).toEqual(["a", "front"]);
    const kept = S.tabs.value.tabs.find(t => t.id === "a");
    expect(protect === "group" ? kept?.group : kept?.snoozedUntil).toBe(protect === "group" ? "g_1" : until);
    expect(ring().map(e => e.tabId)).toEqual(["b"]);
    expect(TA.closedList.value.map(e => e.tabId)).toEqual(["b"]);
    expect(closedPages()).not.toContain("wvA");
    expect(toast).toHaveBeenCalledWith("Tidied 1 tab.", "Bring back");
  });

  it("closes the pages of the tidied tabs, and only those", async () => {
    await idle("a", 20); await idle("b", 12); await idle("pin", 30, { pinned: true });
    live("a", "wvA"); live("b", "wvB"); live("pin", "wvP"); live("front", "wvF");
    await tidy();
    expect(openIds()).toEqual(["front", "pin"]);
    expect(closedPages()).toEqual(["wvA", "wvB"]);
    expect(Object.keys(P.pages.value).sort()).toEqual(["front", "pin"]);
  });

  it("closes nothing when the ring cannot be written, and offers no Bring back", async () => {
    await idle("a"); await idle("b");
    live("a", "wvA"); live("b", "wvB");
    kvSet.mockRejectedValueOnce(new Error("disk"));
    await tidy();
    expect(openIds()).toEqual(["a", "b", "front"]);
    expect(toastError).toHaveBeenCalledWith("Couldn't tidy your tabs just now. Nothing was closed.");
    expect(closedPages()).toEqual([]);
    expect(ring()).toEqual([]);
    expect(TA.closedList.value).toEqual([]);
    press("Bring back");
    await new Promise((r) => setTimeout(r, 20));
    expect(said().filter((w) => w.startsWith("Brought back") || w.startsWith("Those tabs"))).toEqual([]);
  });

  it("ignores a second press while the first is still running, with no false error", async () => {
    await idle("a", 20); await idle("b", 12);
    await Promise.all([tidy(), tidy()]);
    expect(openIds()).toEqual(["front"]);
    expect(said().filter((w) => w.startsWith("Tidied"))).toEqual(["Tidied 2 tabs."]);
    expect(toastError).not.toHaveBeenCalled();
    expect(ring()).toHaveLength(2);
  });
});

describe("Bring back", () => {
  const tidied = async () => {
    await idle("a", 20); await idle("b", 12);
    live("a");
    await tidy();
  };
  const backToast = () => said().filter((w) => w.startsWith("Brought back") || w.startsWith("Those tabs"));

  it("reopens every tab of the batch in one step and takes them out of the ring", async () => {
    await tidied();
    expect(openIds()).toEqual(["front"]);
    press("Bring back");
    await vi.waitFor(() => expect(backToast()).toEqual(["Brought back 2 tabs."]));
    expect(S.tabs.value.tabs.filter((t) => t.id !== "front").map((t) => t.url).sort()).toEqual(["https://a.example/", "https://b.example/"]);
    expect(ring()).toEqual([]);
  });

  it("does nothing on a second press", async () => {
    await tidied();
    press("Bring back"); press("Bring back");
    await vi.waitFor(() => expect(backToast()).toHaveLength(1));
    await new Promise((r) => setTimeout(r, 20));
    expect(backToast()).toEqual(["Brought back 2 tabs."]);
    expect(S.tabs.value.tabs).toHaveLength(3);
  });

  it("gives one answer, not two, after registering the commands twice", async () => {
    B.registerSidebarCommands();
    expect(commandListeners.size).toBe(1);
    await tidied();
    press("Bring back");
    await vi.waitFor(() => expect(backToast()).toHaveLength(1));
    await new Promise((r) => setTimeout(r, 20));
    expect(backToast()).toEqual(["Brought back 2 tabs."]);
    expect(toastError).not.toHaveBeenCalled();
  });

  it("is not triggered by the Undo button of another toast", async () => {
    await tidied();
    press("Undo");
    await new Promise((r) => setTimeout(r, 20));
    expect(backToast()).toEqual([]);
    expect(ring()).toHaveLength(2);
    press("Bring back");
    await vi.waitFor(() => expect(backToast()).toEqual(["Brought back 2 tabs."]));
  });

  it("says so in plain words when the tabs were already reopened elsewhere", async () => {
    await tidied();
    store.set(KV.closed, []);
    await TA.loadClosed();
    press("Bring back");
    await vi.waitFor(() => expect(backToast()).toEqual(["Those tabs can't be brought back."]));
    expect(openIds()).toEqual(["front"]);
  });

  it("waits for a page that is still closing when it is asked at once", async () => {
    await idle("a", 20); await idle("b", 12);
    const closing = TA.tidyTabs(["a", "b"]);
    const back = TA.reopenClosed();
    const [done, reopened] = await Promise.all([closing, back]);
    expect(done.closed).toHaveLength(2);
    expect(reopened).toHaveLength(1);
    const left = S.tabs.value.tabs.map((t) => t.id).filter((id) => id !== "front");
    expect(left).toEqual(reopened.map((t) => t.id));
    expect(ring()).toHaveLength(1);
  });
});

describe("the automatic run (quiet)", () => {
  const quiet = () => B.runTidy({ quiet: true });

  it("closes the idle tabs and says so once, in its own words, with Bring back", async () => {
    await idle("a", 20); await idle("b", 12);
    expect(await quiet()).toBe("closed");
    expect(openIds()).toEqual(["front"]);
    expect(toast).toHaveBeenCalledTimes(1);
    expect(toast).toHaveBeenCalledWith("Tidied 2 inactive tabs.", "Bring back");
    expect(ring().map((e) => e.tabId)).toEqual(["b", "a"]);
  });

  it("says a single tab in the singular, and does not count the ones still idle", async () => {
    await idle("a");
    await quiet();
    expect(toast).toHaveBeenCalledWith("Tidied 1 inactive tab.", "Bring back");
    toast.mockClear();
    press("Bring back"); await new Promise((r) => setTimeout(r, 10));
    toast.mockClear();
    for (let i = 0; i < 7; i++) await idle(`t${i}`, 10 + i);
    await quiet();
    expect(toast).toHaveBeenCalledWith("Tidied 5 inactive tabs.", "Bring back");
  });

  it("says nothing at all when no tab is idle, or the switch for days is 0", async () => {
    expect(await quiet()).toBe("none");
    await idle("a");
    setDays(0);
    expect(await quiet()).toBe("none");
    expect(toast).not.toHaveBeenCalled();
    expect(toastError).not.toHaveBeenCalled();
  });

  it("leaves the never-touch tabs alone, as the menu does", async () => {
    await idle("pin", 30, { pinned: true }); await idle("priv", 30, { private: true }); await idle("owned"); await idle("loud");
    P.owners.value = { owned: { instance: "i2", at: Date.now() } };
    P.audible.value = new Set(["loud"]);
    expect(await quiet()).toBe("none");
    expect(openIds()).toEqual(["front", "loud", "owned", "pin", "priv"]);
  });

  it("says nothing when it could not close anything, and tells the caller so", async () => {
    await idle("a");
    kvSet.mockRejectedValueOnce(new Error("disk"));
    expect(await quiet()).toBe("failed");
    expect(openIds()).toEqual(["a", "front"]);
    expect(toast).not.toHaveBeenCalled();
    expect(toastError).not.toHaveBeenCalled();
  });

  it("answers busy, with no words, while a tidy is already running", async () => {
    await idle("a", 20); await idle("b", 12);
    const [first, second] = await Promise.all([quiet(), quiet()]);
    expect([first, second].sort()).toEqual(["busy", "closed"]);
    expect(said()).toEqual(["Tidied 2 inactive tabs."]);
  });

  it("is brought back by the same one press as the menu's", async () => {
    await idle("a", 20); await idle("b", 12);
    await quiet();
    press("Bring back");
    await new Promise((r) => setTimeout(r, 20));
    expect(openIds()).toEqual(["a", "b", "front"]);
  });
});

describe("started with the sidebar", () => {
  it("tidies once on its own after the first wait, when it is switched on, and stops with the sidebar", async () => {
    vi.useFakeTimers();
    try {
      await idle("a", 20);
      S.settings.value = { ...S.settings.value, tidyAfterDays: 7, autoTidy: true };
      S.ready.value = true;
      const stop = B.startSidebarPublisher();
      await vi.advanceTimersByTimeAsync(60_000);
      expect(openIds()).toEqual(["front"]);
      expect(toast).toHaveBeenCalledWith("Tidied 1 inactive tab.", "Bring back");
      stop();
      toast.mockClear();
      await idle("b", 20);
      await vi.advanceTimersByTimeAsync(24 * 3_600_000);
      expect(openIds()).toEqual(["b", "front"]);
      expect(toast).not.toHaveBeenCalled();
    } finally {
      S.settings.value = { ...S.settings.value, autoTidy: false };
      vi.useRealTimers();
    }
  });
});

describe("clearing the blank New Tab page, started with the sidebar", () => {
  const activate = (id: string) => S.dispatch({ type: "activate", id, now: Date.now() } as TabAction);

  it("closes the Start page you left five seconds later, leaves nothing in Recently closed, and stops with the sidebar", async () => {
    vi.useFakeTimers();
    const wasStartWidgets = S.settings.value.startWidgets;
    try {
      S.settings.value = { ...S.settings.value, startWidgets: false };
      S.ready.value = true;
      await open("blank", { url: "mini://newtab" });
      const stop = B.startSidebarPublisher();
      await activate("front");
      await vi.advanceTimersByTimeAsync(4_000);
      expect(openIds()).toEqual(["blank", "front"]);
      await vi.advanceTimersByTimeAsync(2_000);
      expect(openIds()).toEqual(["front"]);
      expect(S.tabs.value.activeId).toBe("front");
      expect(ring()).toEqual([]);
      await open("second", { url: "mini://newtab" });
      await activate("front");
      stop();
      await vi.advanceTimersByTimeAsync(10_000);
      expect(openIds()).toEqual(["front", "second"]);
    } finally {
      S.settings.value = { ...S.settings.value, startWidgets: wasStartWidgets };
      vi.useRealTimers();
    }
  });
});
