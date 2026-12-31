// The Browser's sidebar side against a fake host: what is published to shell.sidebar, and how commands change tabs.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const store = new Map<string, unknown>();
const caps: { cap: string; op: string; args: any }[] = [];
let capFail: Error | null = null;
const handlers = new Map<string, (i: unknown) => Promise<any>>();
const listeners = new Set<(m: unknown) => void>();
/** A press on a notice's button, as the shell sends it. */
const press = (action: string) => { for (const f of [...listeners]) f({ name: "toast.action", args: { action } }); };
const toast = vi.fn();
const toastError = vi.fn();
const wv = {
  create: vi.fn(async () => ({ id: "wv1" })), navigate: vi.fn(async () => ({})), setBounds: vi.fn(async () => ({})), show: vi.fn(async () => ({})), hide: vi.fn(async () => ({})),
  close: vi.fn(async () => ({})), zoom: vi.fn(async () => ({})), eval: vi.fn(async () => ({})), capture: vi.fn(), onEvent: vi.fn(() => () => {}),
};
vi.mock("./webview", () => ({ wv }));
vi.mock("./mini", () => ({
  standalone: false, isVisible: () => true, iframeRect: async () => ({ x: 250, y: 50, w: 900, h: 700 }), refreshRect: async () => ({ x: 250, y: 50, w: 900, h: 700 }),
  hostRole: async () => "server", viewId: () => "main", viewInstance: () => "i1", viewParams: () => ({}), ready: async () => ({ view: { id: "main", instance: "i1", slot: "pane" }, settings: {} }),
  mini: {
    handle: (a: string, f: any) => handlers.set(a, f), on: (_name: string, f: any) => { listeners.add(f); return () => listeners.delete(f); },
    kv: { get: async (k: string) => store.get(k), set: async (k: string, v: unknown) => { store.set(k, JSON.parse(JSON.stringify(v))); }, delete: async (k: string) => { store.delete(k); }, list: async () => [] },
    ui: { toast, toastError, openView: vi.fn(), focus: vi.fn() },
    cap: vi.fn(async (cap: string, op: string, args: { remove?: unknown[] }) => {
      if (capFail && cap === "shell.sidebar") throw capFail;
      caps.push({ cap, op, args });
      return cap === "shell.sidebar" && op === "upsert" && args.remove ? { removed: args.remove.length } : {};
    }),
  },
}));

const S = await import("./state");
const P = await import("./pages");
const B = await import("./sidebar");
const T = await import("./thumbs");
const I = await import("./icons");
const TI = await import("./tabIcons");
const CL = await import("./closedTabsLab");
const TA = await import("./tabActions");

const open = (id: string, extra: Record<string, unknown> = {}) => S.dispatch({ type: "open", id, url: `https://${id}.example/`, title: `Title ${id}`, now: Date.now(), ...extra } as never);
const sidebarCalls = () => caps.filter((c) => c.cap === "shell.sidebar");
const cmd = (name: string, args: unknown) => handlers.get(name)!(args);

beforeEach(async () => {
  store.clear(); caps.length = 0; capFail = null; toast.mockClear(); toastError.mockClear(); handlers.clear();
  for (const id of Object.keys(P.pages.value)) await P.closePage(id);
  S.tabs.value = { tabs: [], groups: [], activeId: null, rev: 0 };
  P.audible.value = new Set(); T.resetThumbs(); I.siteIcons.value = {}; I.movingIcons.value = {};
  P.owners.value = {}; // a holder another test left behind would own (and speak for) this test's tabs
  B.resetPublished();
  B.registerSidebarCommands();
});

it("does not reopen a different visit after a sidebar site-rule save", async () => {
  const { mini } = await import("./mini");
  await open("a");
  const stop = B.startSidebarPublisher();
  const save = mini.kv.set.bind(mini.kv);
  let release!: () => void;
  const hold = new Promise<void>(resolve => { release = resolve; });
  let saving = false;
  const writes = vi.spyOn(mini.kv, "set").mockImplementation(async (key, value, workspace) => {
    if (key === "browser.siteEngines") { saving = true; await hold; }
    return save(key, value, workspace);
  });
  try {
    const pending = cmd("sidebar.action", { id: "a", action: "site:none" });
    await vi.waitFor(() => expect(saving).toBe(true));
    await S.dispatch({ type: "update", id: "a", patch: { url: "https://different.example/", engine: "reviewed-engine" } });
    release();
    await pending;
    const current = S.tabs.value.tabs.find(tab => tab.id === "a");
    expect(current).toMatchObject({ url: "https://different.example/", engine: "reviewed-engine" });
    expect(toast).not.toHaveBeenCalledWith("a.example opens in the usual engine again");
  } finally { release(); writes.mockRestore(); stop(); }
});

describe("publishing tabs as shell.sidebar entries", () => {
  it("publishes a mixed update and close in one snapshot without an intermediate duplicate row", async () => {
    await open("a"); await open("b");
    await B.publishNow();
    expect(sidebarCalls()).toHaveLength(1);
    expect(sidebarCalls()[0]).toMatchObject({ op: "set" });
    expect(sidebarCalls()[0].args.entries.map((e: any) => e.id)).toEqual(["a", "b"]);

    await B.publishNow();
    expect(sidebarCalls()).toHaveLength(1); // nothing changed

    await S.dispatch({ type: "update", id: "a", patch: { title: "Renamed" } }, { type: "close", id: "b" });
    await B.publishNow();
    const rest = sidebarCalls().slice(1);
    expect(rest.map((c) => c.op)).toEqual(["upsert"]);
    expect(rest[0].args.entries.map((e: any) => [e.id, e.title])).toEqual([["a", "Renamed"]]);
    expect(rest[0].args.remove).toEqual(["b"]);
  });

  it("closes a middle tab in one frame, preserving the order of surviving tabs", async () => {
    await open("a"); await open("b"); await open("c");
    await B.publishNow();
    vi.useFakeTimers();
    const stop = B.startSidebarPublisher();
    try {
      await S.dispatch({ type: "close", id: "b" });
      await vi.advanceTimersByTimeAsync(16);
      const changes = sidebarCalls().slice(1);
      // The tab under it only moved up, so its row goes as its new place and nothing else.
      expect(changes).toMatchObject([{ op: "upsert", args: { entries: [{ id: "c", order: 1 }], remove: ["b"] } }]);
      expect(changes[0]?.args.entries).toEqual([{ id: "c", order: 1 }]);
    } finally { stop(); vi.useRealTimers(); }
  });

  it("a tab opened, closed or moved among hundreds sends that tab's row and places, not the list again", async () => {
    const now = Date.now();
    await S.dispatch({ type: "openMany", items: Array.from({ length: 300 }, (_, i) => ({ id: `t${i}`, url: `https://s${i}.example/`, title: `Page ${i}`, sleeping: true, now: now - i })), activateLast: true } as never);
    await B.publishNow();
    /** The host's copy, as it is after each call. */
    const host = new Map<string, any>();
    const take = () => {
      const calls = sidebarCalls();
      for (const { op, args } of calls) {
        if (op === "set") host.clear();
        for (const e of args.entries ?? []) host.set(e.id, e.kind ? e : { ...host.get(e.id), ...e });
        for (const id of args.remove ?? args.ids ?? []) host.delete(id);
      }
      caps.length = 0;
      return calls;
    };
    take();
    const steps: (() => Promise<unknown>)[] = [
      () => S.dispatch({ type: "close", id: "t3" }),
      () => open("beside", { after: "t5" }),
      () => cmd("sidebar.move", { id: "t290", order: 2 }),
      () => S.dispatch({ type: "pin", id: "t250", pinned: true }),
    ];
    for (const step of steps) {
      await step();
      await B.publishNow();
      const calls = take();
      expect(calls.map((c) => c.op)).toEqual(["upsert"]);
      expect(calls[0]?.args.entries.filter((e: any) => e.kind).length).toBeLessThanOrEqual(3);
      expect(JSON.stringify(calls[0]?.args).length).toBeLessThan(20_000);
      const next = B.currentEntries();
      expect(next.map((e) => ({ ...host.get(e.id) }))).toEqual(JSON.parse(JSON.stringify(next)));
      expect(host.size).toBe(next.length);
    }
  });

  it("icons that change while tabs come, go and move leave the host with every row as it is", async () => {
    const now = Date.now(), seed = { n: 7 }, rnd = (n: number) => { seed.n = (seed.n * 48271) % 2147483647; return seed.n % n; };
    const png = (n: number) => `data:image/png;base64,${"ABCDEFGH"[n % 8]?.repeat(8)}`, gif = (n: number) => `data:image/gif;base64,${"ABCDEFGH"[n % 8]?.repeat(8)}`;
    await S.dispatch({ type: "openMany", items: Array.from({ length: 120 }, (_, i) => ({ id: `t${i}`, url: `https://s${i % 40}.example/`, title: `Page ${i}`, sleeping: i % 3 === 0, now: now - i })), activateLast: false });
    const host = new Map<string, any>();
    const ids = () => S.tabs.value.tabs.map((t: { id: string }) => t.id);
    const one = () => ids()[rnd(ids().length)] as string;
    try {
      for (let step = 0; step < 60; step++) {
        for (let k = 0; k <= rnd(3); k++) {
          const id = one(), site = `s${rnd(40)}.example`, what = rnd(7), tab = S.tabs.value.tabs.find((t: { id: string }) => t.id === id);
          if (what === 0) await S.dispatch({ type: "close", id });
          else if (what === 1) await open(`n${step}-${k}`, { after: id });
          else if (what === 2) await cmd("sidebar.move", { id, order: rnd(ids().length) });
          else if (what === 3) await S.dispatch({ type: "activate", id, now: now + step });
          else if (what === 4) I.siteIcons.value = { ...I.siteIcons.value, [site]: png(rnd(8)) };
          else if (what === 5) I.movingIcons.value = rnd(2) ? { [site]: gif(rnd(8)) } : {};
          else if (tab) {
            P.pages.value = { ...P.pages.value, [id]: { ...P.pages.value[id], loading: false, wvId: `wv-${id}` } };
            TI.tabIcons.value = rnd(3) ? { ...TI.tabIcons.value, [id]: { host: new URL(tab.url).host, icon: png(rnd(8)) } } : {};
          }
        }
        await B.publishNow();
        for (const { op, args } of sidebarCalls()) {
          if (op === "set") host.clear();
          for (const e of args.entries ?? []) host.set(e.id, e.kind ? e : { ...host.get(e.id), ...e });
          for (const id of args.remove ?? args.ids ?? []) host.delete(id);
        }
        caps.length = 0;
        const next = B.currentEntries();
        expect(next.map((e) => ({ ...host.get(e.id) })), `step ${step}`).toEqual(JSON.parse(JSON.stringify(next)));
        expect(host.size).toBe(next.length);
      }
    } finally { TI.tabIcons.value = {}; I.movingIcons.value = {}; I.siteIcons.value = {}; }
  });

  it("a host that lacks a row that only moved gets the full list at once", async () => {
    const { mini } = await import("./mini");
    await open("a"); await open("b"); await open("c");
    await B.publishNow();
    caps.length = 0;
    await S.dispatch({ type: "close", id: "a" });
    vi.mocked(mini.cap).mockImplementationOnce(async () => { throw new Error("kind must be one of tab"); });
    await B.publishNow();
    expect(sidebarCalls()).toMatchObject([{ op: "set" }]);
    expect(sidebarCalls()[0]?.args.entries.map((e: any) => e.id)).toEqual(["b", "c"]);
  });

  it("a host from before `remove` in an upsert is told of the closed tab on its own", async () => {
    const { mini } = await import("./mini");
    await open("a"); await open("b"); await open("c");
    await B.publishNow();
    caps.length = 0;
    await S.dispatch({ type: "close", id: "a" });
    vi.mocked(mini.cap).mockImplementationOnce(async (cap: string, op: string, args: any) => { caps.push({ cap, op, args }); return { count: 3 } as never; });
    await B.publishNow();
    expect(sidebarCalls()).toMatchObject([{ op: "upsert" }, { op: "remove", args: { ids: ["a"] } }]);
  });

  it("carries loading, audible, the real favicon and the thumbnail", async () => {
    await open("a"); await open("b");
    P.pages.value = { ...P.pages.value, b: { loading: true } };
    P.audible.value = new Set(["b"]);
    I.siteIcons.value = { "b.example": "data:image/png;base64,AAAA" };
    T.setThumb("a", "data:image/jpeg;base64,/9j/xx");
    await S.dispatch({ type: "activate", id: "b", now: Date.now() });
    await B.publishNow();
    const entries = sidebarCalls()[0].args.entries as any[];
    const b = entries.find((e) => e.id === "b"), a = entries.find((e) => e.id === "a");
    expect(b).toMatchObject({ icon: "data:image/png;base64,AAAA", state: { active: true, loading: true, audible: true } });
    expect(a.thumbnail).toBe("data:image/jpeg;base64,/9j/xx");
  });

  it("sends the front tab's row again when its site's moving icon arrives", async () => {
    await open("a");
    I.siteIcons.value = { "a.example": "data:image/png;base64,AAAA" };
    await B.publishNow();
    I.movingIcons.value = { "a.example": "data:image/gif;base64,BBBB" };
    await B.publishNow();
    expect(sidebarCalls().at(-1)).toMatchObject({ op: "upsert", args: { entries: [{ id: "a", icon: "data:image/png;base64,AAAA", iconMotion: "data:image/gif;base64,BBBB" }] } });
  });

  it("shows the icon a page changed to on its tab alone, in place of the site's moving one", async () => {
    await open("a");
    const site = "data:image/png;base64,AAAA", count = "data:image/png;base64,CCCC";
    I.siteIcons.value = { "a.example": site };
    I.movingIcons.value = { "a.example": "data:image/gif;base64,BBBB" };
    P.pages.value = { ...P.pages.value, a: { ...P.pages.value.a, loading: false, wvId: "wv-a" } };
    await B.publishNow();
    TI.tabIcons.value = { a: { host: "a.example", icon: count } };
    try {
      await B.publishNow();
      const [entry] = (sidebarCalls().at(-1)?.args.entries ?? []) as { id: string; icon?: string; iconMotion?: string }[];
      expect([entry?.id, entry?.icon, entry?.iconMotion]).toEqual(["a", count, undefined]);
      expect(I.siteIcons.value).toEqual({ "a.example": site });
    } finally { TI.tabIcons.value = {}; }
    await B.publishNow();
    expect(sidebarCalls().at(-1)).toMatchObject({ op: "upsert", args: { entries: [{ id: "a", icon: site, iconMotion: "data:image/gif;base64,BBBB" }] } });
  });

  it("publishes a pinned tab's page colour, and one change when the colour arrives later", async () => {
    await open("a"); await open("b");
    await S.dispatch({ type: "pin", id: "a", pinned: true });
    P.pages.value = { ...P.pages.value, a: { loading: false, color: "rgb(47, 111, 228)" }, b: { loading: false, color: "rgb(1, 2, 3)" } };
    await B.publishNow();
    const entries = sidebarCalls().at(0)?.args.entries as Array<{ id: string; accent?: string }>;
    expect(entries.find((e) => e.id === "a")?.accent).toBe("#2f6fe4");
    expect(entries.find((e) => e.id === "b")).not.toHaveProperty("accent"); // not pinned

    vi.useFakeTimers();
    const stop = B.startSidebarPublisher();
    try {
      await vi.advanceTimersByTimeAsync(50);
      const before = sidebarCalls().length;
      P.pages.value = { ...P.pages.value, a: { ...P.pages.value.a, color: "rgb(47, 111, 228)", progress: 0.4 } }; // same colour, other page news
      await vi.advanceTimersByTimeAsync(50);
      expect(sidebarCalls()).toHaveLength(before);
      P.pages.value = { ...P.pages.value, a: { ...P.pages.value.a, color: "rgb(228, 87, 47)" } };
      await vi.advanceTimersByTimeAsync(50);
      const sent = sidebarCalls().slice(before);
      expect(sent).toHaveLength(1);
      const entries = (sent[0]?.args.entries ?? []) as Array<{ id: string; accent?: string }>;
      expect(entries.map((e) => [e.id, e.accent])).toEqual([["a", "#e4572f"]]);
    } finally { stop(); vi.useRealTimers(); }
  });

  it("resyncs the next workspace when an old publish finishes after invalidation", async () => {
    const { mini } = await import("./mini");
    await open("a");
    vi.mocked(mini.cap).mockImplementationOnce(async () => { B.resetPublished(); });
    await B.publishNow();
    await B.publishNow();
    expect(sidebarCalls()).toMatchObject([{ op: "set" }]);
  });

  it("a host without shell.sidebar does not break the Browser: it backs off and later resyncs in full", async () => {
    await open("a");
    capFail = new Error("not available");
    await B.publishNow();
    expect(B.publishStats.errors).toBeGreaterThan(0);
    capFail = null;
    B.resetPublished();
    await B.publishNow();
    expect(sidebarCalls()[0]).toMatchObject({ op: "set" });
  });

  it("reads the owners map from storage on a full resync and when it went stale, not on every publish", async () => {
    vi.useFakeTimers({ toFake: ["Date"] });
    try {
      await open("a");
      const reads = () => B.publishStats.ownerReads;
      const start = reads();
      await B.publishNow(); // first publish: a full `set`, from storage's map
      expect(reads()).toBe(start + 1);
      await S.dispatch({ type: "update", id: "a", patch: { title: "One" } });
      await B.publishNow();
      await S.dispatch({ type: "update", id: "a", patch: { title: "Two" } });
      await B.publishNow();
      expect(reads()).toBe(start + 1); // the map is fresh: no host round trip per publish
      vi.setSystemTime(Date.now() + B.OWNERS_FRESH_MS);
      store.set("browser.owners", { a: { instance: "other", at: Date.now(), loading: true } });
      await B.publishNow();
      expect(reads()).toBe(start + 2);
    } finally { vi.useRealTimers(); }
  });

  it("the publisher follows what entries are built from, not page progress", async () => {
    vi.useFakeTimers();
    const stop = B.startSidebarPublisher();
    try {
      await open("a");
      P.pages.value = { ...P.pages.value, a: { wvId: "wv1", loading: true, progress: 0.1 } };
      await vi.runAllTimersAsync();
      const calls = sidebarCalls().length;
      const idle = vi.getTimerCount();
      for (const progress of [0.3, 0.5, 0.8]) P.pages.value = { ...P.pages.value, a: { wvId: "wv1", loading: true, progress } };
      expect(vi.getTimerCount()).toBe(idle); // no publish scheduled: no rebuild, no diff
      P.pages.value = { ...P.pages.value, a: { wvId: "wv1", loading: false, progress: 0.8 } };
      expect(vi.getTimerCount()).toBe(idle + 1);
      await vi.runAllTimersAsync();
      expect(sidebarCalls().length).toBe(calls + 1);
      expect(sidebarCalls().at(-1)).toMatchObject({ op: "upsert" });
    } finally { stop(); vi.useRealTimers(); }
  });

  it("tab mute statuses keep their identity while only pages change, and follow a real status change", async () => {
    await open("a");
    P.pages.value = { ...P.pages.value, a: { wvId: "wv1", loading: true, progress: 0.1 } };
    const before = P.tabMuteStatus.value;
    P.pages.value = { ...P.pages.value, a: { wvId: "wv1", loading: true, progress: 0.6 } };
    expect(P.tabMuteStatus.value).toBe(before);
    P.muteStatus.value = { a: { muted: true, state: "pending" } };
    expect(P.tabMuteStatus.value).not.toBe(before);
    expect(P.tabMuteStatus.value.a).toEqual({ muted: true, state: "pending" });
    P.muteStatus.value = {};
  });
});

describe("answering the sidebar", () => {
  it("registers all five commands", () => {
    expect([...handlers.keys()].sort()).toEqual(["sidebar.action", "sidebar.activate", "sidebar.close", "sidebar.move", "sidebar.snooze"]);
  });

  it("snoozing the tab in front goes on to a tab of this view, not to the page another window shows", async () => {
    await open("mine"); await open("theirs"); await open("front");
    P.owners.value = { theirs: { instance: "other", at: Date.now() } };
    const now = Date.now();
    await S.dispatch({ type: "touch", id: "mine", now: now - 9000 }, { type: "touch", id: "theirs", now: now + 1 });
    await cmd("sidebar.snooze", { id: "front", until: now + 3_600_000 });
    expect(S.tabs.value.tabs.find((t) => t.id === "front")?.snoozedUntil).toBe(now + 3_600_000);
    expect(S.tabs.value.activeId).toBe("mine");
  });

  it("activate shows that tab (and brings a snoozed one back)", async () => {
    await open("a"); await open("b");
    await S.dispatch({ type: "snooze", id: "a", until: Date.now() + 3_600_000, now: Date.now() });
    expect(await cmd("sidebar.activate", { id: "a" })).toEqual({ ok: true });
    expect(S.tabs.value.activeId).toBe("a");
    expect(S.tabs.value.tabs.find((t) => t.id === "a")!.snoozedUntil).toBeNull();
  });

  it("close removes the tab and its page", async () => {
    await open("a"); await open("b");
    await P.ensurePage(S.tabs.value.tabs[0]);
    // The tab is kept in recently closed tabs, so the answer names the Undo the shell may offer (flow TAB-03).
    expect(await cmd("sidebar.close", { id: "a" })).toEqual({ ok: true, undo: "undoClose" });
    expect(S.tabs.value.tabs.map((t) => t.id)).toEqual(["b"]);
    expect(P.iframeSrc.value["a"]).toBeUndefined();
  });

  it("Undo of a close (TAB-03) brings that very tab back, in front, once; a private tab offers no Undo", async () => {
    const { mini } = await import("./mini");
    await open("a"); await open("b");
    await S.dispatch({ type: "createGroup", id: "g_q", name: "Queues", tabId: "a", color: "#123456" });
    await S.dispatch({ type: "activate", id: "b", now: Date.now() });
    expect(await cmd("sidebar.close", { id: "a" })).toEqual({ ok: true, undo: "undoClose" });
    await S.dispatch({ type: "removeGroup", id: "g_q" }); // its group went meanwhile: it is made again
    vi.mocked(mini.ui.focus).mockClear();
    const res = await cmd("sidebar.action", { id: "a", action: "undoClose" });
    expect(res).toEqual({ ok: true, ids: ["a"] });
    const back = S.tabs.value.tabs.find((t) => t.id === "a");
    expect(back).toMatchObject({ url: "https://a.example/", title: "Title a", group: "g_q" });
    expect(S.tabs.value.groups.map((g) => g.name)).toEqual(["Queues"]);
    expect(S.tabs.value.activeId).toBe("a");
    expect(store.get("browser.closed")).toEqual([]);
    expect(mini.ui.focus).not.toHaveBeenCalled();
    // Pressed again: nothing opens twice, and the shell is told why (not `not_found`, which would ask another frame).
    await expect(cmd("sidebar.action", { id: "a", action: "undoClose" })).rejects.toMatchObject({ code: "conflict" });
    expect(S.tabs.value.tabs.filter((t) => t.id === "a")).toHaveLength(1);

    await open("p", { private: true });
    expect(await cmd("sidebar.close", { id: "p" })).toEqual({ ok: true });
    await expect(cmd("sidebar.action", { id: "p", action: "undoClose" })).rejects.toMatchObject({ code: "conflict" });
  });

  describe("a page that comes back again and again", () => {
    const EVERY_DAY = { at: "09:00" };
    const tab = (id: string) => S.tabs.value.tabs.find((t) => t.id === id);
    const until = () => { const d = new Date(); return new Date(d.getFullYear(), d.getMonth(), d.getDate() + 1, 9).getTime(); };
    const away = async () => { await open("a"); await open("b"); await cmd("sidebar.snooze", { id: "b", until: until(), repeat: EVERY_DAY }); };

    it("is snoozed with its rule, says it, and publishes it to the sidebar", async () => {
      await away();
      expect(tab("b")).toMatchObject({ snoozedUntil: until(), snoozeRepeat: EVERY_DAY });
      expect(toast).toHaveBeenLastCalledWith(expect.stringMatching(/^Title b snoozed until .+, then every day at 9:00/), "Undo snooze");
      const row = B.currentEntries().find((e) => e.id === "b");
      expect(row).toMatchObject({ snoozedUntil: until(), snoozeRepeat: EVERY_DAY });
      expect(row?.actions?.map((x) => x.id)).toEqual(expect.arrayContaining(["unsnooze", "snooze:stop"]));
    });

    it("closing it while it is open puts it away until its next time, with a way to stop", async () => {
      await away();
      await cmd("sidebar.activate", { id: "b" });
      expect(tab("b")).toMatchObject({ snoozedUntil: null, snoozeRepeat: EVERY_DAY });
      caps.length = 0;
      expect(await cmd("sidebar.close", { id: "b" })).toEqual({ ok: true }); // nothing was closed, so there is no Undo close
      expect(tab("b")?.snoozedUntil).toBeGreaterThan(Date.now());
      expect(S.tabs.value.activeId).toBe("a");
      expect(store.get("browser.closed") ?? []).toEqual([]);
      expect(toast).toHaveBeenLastCalledWith(expect.stringMatching(/^Title b comes back /), "Stop repeating");
      await vi.waitFor(() => expect(caps.some((c) => c.cap === "schedule" && c.op === "set")).toBe(true));
      press("Stop repeating");
      await vi.waitFor(() => expect(tab("b")).toBeUndefined());
      expect((store.get("browser.closed") as { tabId: string }[]).map((c) => c.tabId)).toEqual(["b"]);
      await vi.waitFor(() => expect(toast).toHaveBeenLastCalledWith("Title b no longer comes back by itself"));
    });

    it("closing it while it is away closes it for good", async () => {
      await away();
      expect(await cmd("sidebar.close", { id: "b" })).toEqual({ ok: true, undo: "undoClose" });
      expect(tab("b")).toBeUndefined();
    });

    it("reads the place in the page it was at; a private one is refused, and nothing of it is read", async () => {
      await open("a"); await open("b"); await open("c", { private: true });
      P.pages.value = { ...P.pages.value, b: { wvId: "wv_b", loading: false }, c: { wvId: "wv_c", loading: false } };
      wv.eval.mockClear();
      const read = () => (wv.eval.mock.calls as unknown[][]).map((c) => c[0]);
      await cmd("sidebar.snooze", { id: "b", until: until() });
      expect(read()).toContain("wv_b");
      await expect(cmd("sidebar.snooze", { id: "c", until: until() })).rejects.toMatchObject({ code: "conflict" });
      expect(read()).not.toContain("wv_c");
    });
    it("Undo takes the last snooze back: open and in front again, or away until the time before", async () => {
      await open("a"); await open("b"); // b is in front
      await cmd("sidebar.snooze", { id: "b", until: until(), repeat: EVERY_DAY });
      expect(S.tabs.value.activeId).toBe("a");
      press("Undo snooze");
      await vi.waitFor(() => expect(S.tabs.value.activeId).toBe("b"));
      expect(tab("b")?.snoozedUntil).toBeNull();
      expect(tab("b")?.snoozeRepeat ?? null).toBeNull();
      await cmd("sidebar.snooze", { id: "b", until: until(), repeat: EVERY_DAY });
      await cmd("sidebar.snooze", { id: "b", until: until() + 60_000, repeat: null, quiet: true });
      expect(await cmd("sidebar.action", { id: "b", action: "snooze:undo" })).toEqual({ ok: true });
      expect(tab("b")).toMatchObject({ snoozedUntil: until(), snoozeRepeat: EVERY_DAY });
      await expect(cmd("sidebar.action", { id: "b", action: "snooze:undo" })).rejects.toMatchObject({ code: "conflict" });
    });

    it("a short choice puts it off and it goes on repeating; Stop repeating ends that", async () => {
      await away();
      await cmd("sidebar.action", { id: "b", action: "snooze:nextweek" });
      expect(tab("b")?.snoozeRepeat).toEqual(EVERY_DAY);
      await cmd("sidebar.action", { id: "b", action: "snooze:stop" });
      expect(tab("b")?.snoozeRepeat ?? null).toBeNull();
      expect(tab("b")?.snoozedUntil).toBeGreaterThan(Date.now());
      expect(toast).toHaveBeenLastCalledWith(expect.stringMatching(/^Title b comes back once more, /));
    });

    it("refuses a rule that is not one, and a repeat for a private tab", async () => {
      await open("a"); await open("p", { private: true });
      await expect(cmd("sidebar.snooze", { id: "a", until: until(), repeat: { at: "nine" } })).rejects.toMatchObject({ code: "invalid_input" });
      await expect(cmd("sidebar.snooze", { id: "p", until: until(), repeat: EVERY_DAY })).rejects.toMatchObject({ code: "conflict" });
      expect(tab("a")?.snoozedUntil ?? null).toBeNull();
    });
  });

  it("snooze hides the tab until the time, tells the person, and sets the headless wake-up", async () => {
    await open("a"); await open("b");
    const until = Date.now() + 2 * 3_600_000;
    await cmd("sidebar.snooze", { id: "b", until });
    expect(S.tabs.value.tabs.find((t) => t.id === "b")!.snoozedUntil).toBe(until);
    expect(S.tabs.value.activeId).toBe("a");
    expect(toast).toHaveBeenCalledWith(expect.stringMatching(/Title b snoozed until/), "Undo snooze");
    await vi.waitFor(() => expect(caps.some((c) => c.cap === "schedule" && c.op === "set" && c.args.action === "browser.snooze.wake.v1")).toBe(true));
    // it is stored, so the worker and other views see it
    expect((store.get("browser.tabs") as any).tabs.find((t: any) => t.id === "b").snoozedUntil).toBe(until);
    // and it returns when the time comes, announced once
    await S.wakeSnoozed(until + 1000);
    expect(S.tabs.value.tabs.find((t) => t.id === "b")!.snoozedUntil).toBeNull();
  });

  it("a snooze preset from the context menu picks the time itself", async () => {
    await open("a"); await open("b");
    await cmd("sidebar.action", { id: "a", action: "snooze:tomorrow" });
    const until = S.tabs.value.tabs.find((t) => t.id === "a")!.snoozedUntil!;
    expect(until).toBeGreaterThan(Date.now());
    expect(new Date(until).getHours()).toBe(9);
  });

  it("wakeSnoozed reports tabs that came back, not tabs the person opened early", async () => {
    await open("a"); await open("b");
    const soon = Date.now() + 40_000;
    await S.dispatch({ type: "snooze", id: "a", until: soon, now: Date.now() }, { type: "snooze", id: "b", until: soon, now: Date.now() });
    S.noteSnoozed();
    await cmd("sidebar.activate", { id: "b" }); // opened early
    expect(await S.wakeSnoozed(Date.now())).toEqual([]); // the next poll sees it, long before its time
    const back = await S.wakeSnoozed(soon + 1);
    expect(back.map((t) => t.id)).toEqual(["a"]);
    expect(await S.wakeSnoozed(soon + 2)).toEqual([]);
  });

  it("a tab that the worker or another view brought back first is not told of again here", async () => {
    await open("a"); await open("b");
    const soon = Date.now() + 40_000, asked = soon + 30;
    await S.dispatch({ type: "snooze", id: "a", until: soon, now: Date.now() });
    S.noteSnoozed();
    const held = store.get("browser.tabs") as import("./core/types").TabsState;
    store.set("browser.tabs", { ...(await import("./core/tabs")).tabsReducer(held, { type: "wakeDue", now: soon + 5 }) });
    await S.refreshTabs();
    const back = await S.wakeSnoozed(asked);
    expect(back.map((t) => t.id)).toEqual(["a"]); // the new tab page still names it
    expect(S.backByThisView(back, asked)).toEqual([]);
    // One that this view brings back itself is told of here.
    await S.dispatch({ type: "snooze", id: "b", until: soon + 60_000, now: Date.now() });
    S.noteSnoozed();
    expect(S.backByThisView(await S.wakeSnoozed(soon + 60_001), soon + 60_001).map((t) => t.id)).toEqual(["b"]);
  });

  it("move puts a tab in a group (made on the fly), and null takes it out: the Stacks pile operations", async () => {
    await open("a"); await open("b");
    await cmd("sidebar.move", { id: "a", groupId: "pile1" });
    await cmd("sidebar.move", { id: "b", groupId: "pile1" });
    expect(S.tabs.value.groups.map((g) => g.id)).toEqual(["pile1"]);
    expect(S.tabs.value.tabs.map((t) => t.group)).toEqual(["pile1", "pile1"]);
    await B.publishNow();
    const entries = sidebarCalls().at(-1)!.args.entries as any[];
    expect(entries.map((e) => e.group?.id)).toEqual(["pile1", "pile1"]);
    await cmd("sidebar.move", { id: "b", groupId: null });
    expect(S.tabs.value.tabs.find((t) => t.id === "b")!.group).toBeNull();
    await cmd("sidebar.move", { id: "b", order: 0 });
    expect(S.tabs.value.tabs[0].id).toBe("b");
  });

  it("actions: pin, new group, duplicate, copy link, sleep", async () => {
    await open("a"); await open("b");
    await cmd("sidebar.action", { id: "a", action: "pin" });
    expect(S.tabs.value.tabs.find((t) => t.id === "a")!.pinned).toBe(true);
    await cmd("sidebar.action", { id: "b", action: "group:new" });
    expect(S.tabs.value.groups).toHaveLength(1);
    expect(S.tabs.value.tabs.find((t) => t.id === "b")!.group).toBe(S.tabs.value.groups[0].id);
    await cmd("sidebar.action", { id: "a", action: "duplicate" });
    expect(S.tabs.value.tabs.filter((t) => t.url === "https://a.example/")).toHaveLength(2);
  });

  it("errors come back as typed errors the shell can show", async () => {
    await open("a");
    await expect(cmd("sidebar.activate", { id: "gone" })).rejects.toMatchObject({ code: "not_found" });
    await expect(cmd("sidebar.snooze", { id: "a", until: 5 })).rejects.toMatchObject({ code: "invalid_input" });
    await expect(cmd("sidebar.move", { id: "a" })).rejects.toMatchObject({ code: "invalid_input" });
    await expect(cmd("sidebar.action", { id: "a", action: "boom" })).rejects.toMatchObject({ code: "not_found" });
  });

  it("never activates or focuses a tab another Browser view already closed", async () => {
    const { mini } = await import("./mini");
    await open("x");
    await open("a");
    const shared = store.get("browser.tabs") as typeof S.tabs.value;
    store.set("browser.tabs", { ...shared, rev: shared.rev + 1, tabs: shared.tabs.filter(t => t.id !== "x") });
    vi.mocked(mini.ui.focus).mockClear();
    const active: (string | null)[] = [];
    const stop = S.tabs.subscribe(state => active.push(state.activeId));
    try {
      await expect(cmd("sidebar.activate", { id: "x" })).rejects.toMatchObject({ code: "not_found" });
      expect(active).not.toContain("x");
      expect(S.tabs.value.activeId).toBe("a");
      expect(mini.ui.focus).not.toHaveBeenCalled();
    } finally { stop(); }
  });

  it("does not trust a locally known tab when the shared list cannot be read", async () => {
    const { mini } = await import("./mini");
    await open("x");
    await open("a");
    vi.mocked(mini.ui.focus).mockClear();
    const read = vi.spyOn(mini.kv, "get").mockRejectedValueOnce(new Error("storage unavailable"));
    try {
      await expect(cmd("sidebar.activate", { id: "x" })).rejects.toThrow("storage unavailable");
      expect(S.tabs.value.activeId).toBe("a");
      expect(mini.ui.focus).not.toHaveBeenCalled();
    } finally { read.mockRestore(); }
  });

  it("sees tabs another Browser view added to storage before answering", async () => {
    await open("a");
    const shared = store.get("browser.tabs") as any;
    store.set("browser.tabs", { ...shared, tabs: [...shared.tabs, { id: "x", url: "https://x.example/", title: "X", pinned: false, private: false, agent: false, lastActive: 5 }] });
    expect(await cmd("sidebar.activate", { id: "x" })).toEqual({ ok: true });
    expect(S.tabs.value.activeId).toBe("x");
  });
});

describe("loading in the sidebar follows the page", () => {
  it("a holder in another view that stopped refreshing is not believed about loading", async () => {
    await open("a");
    P.owners.value = { a: { instance: "other", at: Date.now() - 60_000, loading: true } };
    expect(B.currentEntries().find((e) => e.id === "a")?.state?.loading).toBeUndefined();
    P.owners.value = { a: { instance: "other", at: Date.now(), loading: true } };
    expect(B.currentEntries().find((e) => e.id === "a")?.state?.loading).toBe(true);
    P.owners.value = {};
  });
});


describe("copying a tab's link from the sidebar", () => {
  const withClipboard = async (write: (text: string) => Promise<void>, action = "copyLink", id = "a") => {
    const old = Object.getOwnPropertyDescriptor(navigator, "clipboard");
    Object.defineProperty(navigator, "clipboard", { configurable: true, value: { writeText: write } });
    const oldExec = document.execCommand;
    document.execCommand = () => false;
    try { await cmd("sidebar.action", { id, action }); } finally { document.execCommand = oldExec; if (old) Object.defineProperty(navigator, "clipboard", old); else delete (navigator as { clipboard?: unknown }).clipboard; }
  };
  it("says so with a plain toast when it copied", async () => {
    await open("a");
    await withClipboard(async () => {});
    expect(toast).toHaveBeenCalledWith("Link copied");
    expect(toastError).not.toHaveBeenCalled();
  });
  it("says it failed with the failure toast (not the neutral one, which draws a check mark) when it could not", async () => {
    await open("a");
    await withClipboard(async () => { throw new Error("denied"); });
    expect(toastError).toHaveBeenCalledWith("Couldn't copy the link");
    expect(toast).not.toHaveBeenCalled();
  });
  it("copies a Markdown link and says so", async () => {
    await open("a", { title: "Q3 [draft]" });
    const write = vi.fn(async (_: string) => {});
    await withClipboard(write, "copyMarkdownLink");
    expect(write).toHaveBeenCalledWith("[Q3 \\[draft\\]](https://a.example/)");
    expect(toast).toHaveBeenCalledWith("Markdown link copied");
    expect(toastError).not.toHaveBeenCalled();
  });
  it("shows the failure toast when the Markdown link could not be copied", async () => {
    await open("a");
    await withClipboard(async () => { throw new Error("denied"); }, "copyMarkdownLink");
    expect(toastError).toHaveBeenCalledWith("Couldn't copy the link");
    expect(toast).not.toHaveBeenCalled();
  });
  it("never copies a private tab as a Markdown link", async () => {
    await open("a");
    await open("q", { private: true });
    const write = vi.fn(async (_: string) => {});
    await expect(withClipboard(write, "copyMarkdownLink", "q")).rejects.toThrow("Private tabs can't be copied as a link.");
    expect(write).not.toHaveBeenCalled();
    expect(toast).not.toHaveBeenCalled();
    expect(toastError).not.toHaveBeenCalled();
  });
  // Changes the live tab when the planner reads its address (after the planner's own private check), which is the "changed since
  // it was planned" case the effect checks again. Reads from anywhere else, such as a publish, are left alone.
  const changeAfterPlanning = (id: string, change: Record<string, unknown>) => {
    const live = S.tabs.value.tabs.find((t) => t.id === id) as unknown as Record<string, unknown>;
    const url = live.url;
    Object.defineProperty(live, "url", {
      configurable: true,
      get() {
        if (!new Error().stack?.includes("planAction")) return url;
        Object.defineProperty(live, "url", { value: url, writable: true, configurable: true });
        Object.assign(live, change);
        return url;
      },
    });
  };
  it("does not copy a tab that turned private after it was planned", async () => {
    await open("a");
    changeAfterPlanning("a", { private: true });
    const write = vi.fn(async (_: string) => {});
    await withClipboard(write, "copyMarkdownLink");
    expect(write).not.toHaveBeenCalled();
    expect(toast).not.toHaveBeenCalled();
    expect(toastError).toHaveBeenCalledWith("This page can't be copied as a Markdown link.");
  });
  it("does not copy a tab that left the web after it was planned", async () => {
    await open("a");
    changeAfterPlanning("a", { url: "mini://settings" });
    const write = vi.fn(async (_: string) => {});
    await withClipboard(write, "copyMarkdownLink");
    expect(write).not.toHaveBeenCalled();
    expect(toast).not.toHaveBeenCalled();
    expect(toastError).toHaveBeenCalledWith("This page can't be copied as a Markdown link.");
  });
});

describe("Labs, Ask from where it asked: a waiting permission card on the tab's row", () => {
  it("publishes the asking badge and the sentence while a card waits for the person, and nothing with the switch off", async () => {
    const L = await import("./live");
    await open("a"); await open("b");
    L.prompts.value = [];
    L.queuePrompt({ kind: "permission", requestId: "q1", wvId: "w", tabId: "a", at: Date.now(), origin: "https://a.example", permission: "camera" } as never);
    expect(B.currentEntries().find((e) => e.id === "a")?.state?.badge).toBeUndefined();
    S.settings.value = { ...S.settings.value, labsAskWhere: true };
    try {
      const a = B.currentEntries().find((e) => e.id === "a")!;
      expect(a.state?.badge).toBe("asking");
      expect(a.subtitle).toBe("a.example is asking to use your camera");
      expect(B.currentEntries().find((e) => e.id === "b")?.state?.badge).toBeUndefined();
      L.settlePrompt("q1");
      expect(B.currentEntries().find((e) => e.id === "a")?.state?.badge).toBeUndefined();
    } finally {
      S.settings.value = { ...S.settings.value, labsAskWhere: false };
      L.prompts.value = [];
    }
  });
});

describe("today's closed tabs in the sidebar (TAB-33, TAB-11), with the lab on", () => {
  type Pub = { id: string; title?: string };
  const lastEntries = (): Pub[] => { const c = sidebarCalls().at(-1); return c?.op === "set" ? c.args.entries : []; };
  const publishAll = async () => { B.resetPublished(); await B.publishNow(); return lastEntries(); };
  beforeEach(() => {
    vi.setSystemTime(new Date(2026, 3, 20, 12));
    CL.closedTabsOn.value = true;
  });
  afterEach(() => { CL.closedTabsOn.value = false; vi.useRealTimers(); });

  it("publishes a tab closed today as a closed: entry after the live ones; a private tab closed leaves nothing", async () => {
    await open("a"); await open("b"); await open("p", { private: true });
    await cmd("sidebar.close", { id: "a" });
    await cmd("sidebar.close", { id: "p" });
    const entries = await publishAll();
    expect(entries.map((e) => e.id).filter((id: string) => !id.startsWith("closed:"))).toEqual(["b"]);
    const closed = entries.filter((e) => e.id.startsWith("closed:"));
    expect(closed).toHaveLength(1);
    expect(closed[0]).toMatchObject({ kind: "tab", title: "Title a", subtitle: "Closed", url: "https://a.example/", actions: [{ id: "reopen", label: "Reopen tab" }] });
    expect(JSON.stringify(entries)).not.toContain("p.example");
  });

  it("leaves out what closed on an earlier day", async () => {
    store.set("browser.closed", [{ url: "https://old.example/", title: "Old", closedAt: Date.now() - 2 * 86_400_000 }]);
    expect((await publishAll()).some((e) => e.id.startsWith("closed:"))).toBe(false);
  });

  it("activate on a closed entry reopens it the Shift+Cmd+T way, shows the Browser and takes it out of the list", async () => {
    const { mini } = await import("./mini");
    await open("keep");
    store.set("browser.closed", [{ url: "https://gone.example/", title: "Gone", closedAt: Date.now() - 60_000, openedAt: Date.now() - 600_000 }]);
    const [entry] = (await publishAll()).filter((e) => e.id.startsWith("closed:"));
    const res = await cmd("sidebar.activate", { id: entry?.id });
    const back = S.tabs.value.tabs.find((t) => t.url === "https://gone.example/");
    expect(res).toEqual({ ok: true, ids: [back?.id] });
    expect(S.tabs.value.activeId).toBe(back?.id);
    expect(mini.ui.focus).toHaveBeenCalled();
    expect(store.get("browser.closed")).toEqual([]);
    expect((await publishAll()).some((e) => e.id.startsWith("closed:"))).toBe(false);
    // Pressed again (a stale row): nothing opens twice, and the shell is told why.
    await expect(cmd("sidebar.activate", { id: entry?.id })).rejects.toMatchObject({ code: "conflict" });
    expect(S.tabs.value.tabs.filter((t) => t.url === "https://gone.example/")).toHaveLength(1);
  });

  it("reopens a whole hour in one command, and the Reopen action reopens one", async () => {
    const t0 = Date.now() - 3_600_000;
    store.set("browser.closed", [
      { url: "https://one.example/", title: "One", closedAt: t0 + 3 },
      { url: "https://two.example/", title: "Two", closedAt: t0 + 2 },
      { url: "https://three.example/", title: "Three", closedAt: t0 + 1 },
    ]);
    const ids = (await publishAll()).filter((e) => e.id.startsWith("closed:")).map((e) => e.id);
    expect(ids).toHaveLength(3);
    const res = await cmd("sidebar.activate", { id: ids[0], ids: [ids[0], ids[2], "t_live", 5] });
    expect(res.ids).toHaveLength(2);
    expect(S.tabs.value.tabs.map((t) => t.title).sort()).toEqual(["One", "Three"]);
    expect(await cmd("sidebar.action", { id: ids[1], action: "reopen" })).toMatchObject({ ok: true });
    expect(S.tabs.value.tabs.map((t) => t.title).sort()).toEqual(["One", "Three", "Two"]);
    expect(store.get("browser.closed")).toEqual([]);
  });

  it("a closed tab cannot be closed, snoozed, moved or given another action", async () => {
    store.set("browser.closed", [{ url: "https://c.example/", title: "C", closedAt: Date.now() - 1000 }]);
    const [e] = (await publishAll()).filter((x) => x.id.startsWith("closed:"));
    for (const [name, args] of [["sidebar.close", {}], ["sidebar.snooze", { until: Date.now() + 3_600_000 }], ["sidebar.move", { order: 0 }], ["sidebar.action", { action: "pin" }]] as const) {
      await expect(cmd(name, { id: e?.id, ...args })).rejects.toMatchObject({ code: "conflict" });
    }
    expect(store.get("browser.closed")).toHaveLength(1);
  });

  it("picks up a tab another Browser view closed once the tab list changes", async () => {
    await open("a"); await open("b");
    await B.publishNow();
    // Another view closed "a": it wrote the ring and the tab list.
    store.set("browser.closed", [{ url: "https://a.example/", title: "Title a", closedAt: Date.now() - 10 }]);
    await S.dispatch({ type: "close", id: "a" });
    await B.publishNow();
    const up = sidebarCalls().at(-1)?.args.entries;
    expect(up.some((e: Pub) => e.id.startsWith("closed:") && e.title === "Title a")).toBe(true);
  });
});

describe("Reopen closed tabs (tab menu): everything this Browser view closed today, in one go", () => {
  const T = new Date(2026, 3, 20, 12).getTime();
  const rec = (name: string, ago: number, extra: Record<string, unknown> = {}) => ({ url: `https://${name}.example/`, title: name, closedAt: T - ago, ...extra });
  const seed = async (...records: ReturnType<typeof rec>[]) => { store.set("browser.closed", records); await TA.loadClosed(); };
  const rowOn = (id: string) => (B.currentEntries().find((e) => e.id === id)?.actions ?? []).some((a) => a.id === "reopenClosedAll");
  beforeEach(() => {
    vi.setSystemTime(T);
    B.markSessionStart(T - 3_600_000);
    CL.closedTabsOn.value = true;
  });
  afterEach(async () => {
    store.set("browser.closed", []);
    await TA.loadClosed();
    B.markSessionStart(0);
    CL.closedTabsOn.value = false;
    vi.useRealTimers();
  });

  it("counts nothing and offers no row with the lab off, even with records from today", async () => {
    CL.closedTabsOn.value = false;
    await open("a"); await open("b");
    await seed(rec("one", 1000), rec("two", 2000), rec("three", 3000));
    expect(B.closedReopenCount()).toBe(0);
    expect(rowOn("a")).toBe(false);
  });

  it("offers the row on a live tab only while two or more of today's closed tabs are there, never on a private tab", async () => {
    await open("a"); await open("b"); await open("p", { private: true });
    await seed(rec("one", 1000), rec("yesterday", 86_400_000));
    expect(B.closedReopenCount()).toBe(1);
    expect(rowOn("a")).toBe(false);
    await seed(rec("one", 1000), rec("two", 2000), rec("three", 3000));
    expect(B.closedReopenCount()).toBe(3);
    expect(rowOn("a")).toBe(true);
    expect(rowOn("b")).toBe(true);
    expect(rowOn("p")).toBe(false);
    await seed(rec("one", 1000));
    expect(rowOn("a")).toBe(false);
  });

  it("leaves out tabs closed before this view started, though they are from today", async () => {
    await open("a"); await open("b");
    await seed(rec("one", 1000), rec("early", 2 * 3_600_000), rec("earlier", 2 * 3_600_000 + 1));
    expect(B.closedReopenCount()).toBe(1);
    expect(rowOn("a")).toBe(false);
    B.markSessionStart(T - 3 * 3_600_000);
    expect(B.closedReopenCount()).toBe(3);
  });

  it("reopens this view's closed tabs in one command, the latest in front, and keeps older records in the ring", async () => {
    await open("a");
    await seed(rec("one", 1000), rec("two", 2000), rec("three", 3000), rec("old", 2 * 3_600_000));
    expect(await cmd("sidebar.action", { id: "a", action: "reopenClosedAll" })).toMatchObject({ ok: true });
    const urls = S.tabs.value.tabs.map((t) => t.url).sort();
    expect(urls).toEqual(["https://a.example/", "https://one.example/", "https://three.example/", "https://two.example/"]);
    expect(S.tabs.value.tabs.find((t) => t.id === S.tabs.value.activeId)?.url).toBe("https://one.example/");
    const left = store.get("browser.closed") as { url: string }[];
    expect(left.map((r) => r.url)).toEqual(["https://old.example/"]);
    expect(toast).toHaveBeenCalledWith("Reopened 3 tabs.");
    expect(new Set(S.tabs.value.tabs.map((t) => t.id)).size).toBe(S.tabs.value.tabs.length);
  });

  it.each(["malformed", "unavailable"] as const)("does not batch reopen or rewrite the %s closed history", async when => {
    const { mini } = await import("./mini");
    await open("a");
    const first = rec("one", 1000), second = rec("two", 2000), old = rec("old", 2 * 3_600_000);
    await seed(first, second, old);
    expect(rowOn("a")).toBe(true);
    const latest = when === "malformed" ? [first, null, second, old] : [first, second, old];
    store.set("browser.closed", latest);
    const before = JSON.stringify(latest);
    const original = mini.kv.get.bind(mini.kv);
    const read = vi.spyOn(mini.kv, "get").mockImplementation(async (k, ...args) => {
      if (when === "unavailable" && k === "browser.closed") throw new Error("Fixture read unavailable");
      return original(k, ...args);
    });
    try {
      await cmd("sidebar.action", { id: "a", action: "reopenClosedAll" });
      expect(S.tabs.peek().tabs.map(t => t.id)).toEqual(["a"]);
      expect(JSON.stringify(store.get("browser.closed"))).toBe(before);
      expect(toast).not.toHaveBeenCalled();
      expect(toastError).toHaveBeenCalledWith("Couldn’t confirm which closed tabs reopened. Check your open tabs before trying again.");
    } finally { read.mockRestore(); }

    store.set("browser.closed", [first, second, old]);
    await cmd("sidebar.action", { id: "a", action: "reopenClosedAll" });
    expect(S.tabs.peek().tabs.map(t => t.url).sort()).toEqual(["https://a.example/", first.url, second.url]);
    expect(store.get("browser.closed")).toEqual([old]);
    expect(toast).toHaveBeenCalledWith("Reopened 2 tabs.");
  });

  it("opens nothing on a second press and says so", async () => {
    await open("a");
    await seed(rec("one", 1000), rec("two", 2000));
    await cmd("sidebar.action", { id: "a", action: "reopenClosedAll" });
    const count = S.tabs.value.tabs.length;
    toast.mockClear();
    await cmd("sidebar.action", { id: "a", action: "reopenClosedAll" });
    expect(S.tabs.value.tabs).toHaveLength(count);
    expect(toast).toHaveBeenCalledWith("No closed tabs to reopen.");
  });

  it("does nothing when pressed after the lab was turned off, and leaves the ring as it was", async () => {
    await open("a"); await open("b");
    await seed(rec("one", 1000), rec("two", 2000));
    expect(rowOn("a")).toBe(true);
    CL.closedTabsOn.value = false;
    const before = S.tabs.value.tabs.map((t) => t.id);
    toast.mockClear();
    expect(await cmd("sidebar.action", { id: "a", action: "reopenClosedAll" })).toMatchObject({ ok: true });
    expect(S.tabs.value.tabs.map((t) => t.id)).toEqual(before);
    expect(store.get("browser.closed")).toHaveLength(2);
    expect(toast).toHaveBeenCalledWith("No closed tabs to reopen.");
    // Turning the lab back on brings the same records back into reach.
    CL.closedTabsOn.value = true;
    expect(B.closedReopenCount()).toBe(2);
  });

  it("gives a record whose old tab id is already open a new id, so ids stay unique", async () => {
    await open("a");
    await seed(rec("one", 1000, { tabId: "a" }), rec("two", 2000));
    await cmd("sidebar.action", { id: "a", action: "reopenClosedAll" });
    const all = S.tabs.value.tabs;
    expect(all).toHaveLength(3);
    expect(new Set(all.map((t) => t.id)).size).toBe(3);
  });

  it("never keeps a private tab in the ring, and refuses the action from one in plain words", async () => {
    await open("a"); await open("p", { private: true });
    await cmd("sidebar.close", { id: "p" });
    expect(JSON.stringify(store.get("browser.closed") ?? [])).not.toContain("p.example");
    await open("q", { private: true });
    await seed(rec("one", 1000), rec("two", 2000));
    const before = S.tabs.value.tabs.length;
    await expect(cmd("sidebar.action", { id: "q", action: "reopenClosedAll" })).rejects.toMatchObject({ code: "conflict", message: "Private tabs can't reopen closed tabs." });
    expect(S.tabs.value.tabs).toHaveLength(before);
    expect(store.get("browser.closed")).toHaveLength(2);
  });
});
describe("today's closed tabs with the Closed tabs lab off (labs.closedtabs, the default)", () => {
  type Pub = { id: string; title?: string };
  const lastEntries = (): Pub[] => { const c = sidebarCalls().at(-1); return c?.op === "set" ? c.args.entries : []; };
  const publishAll = async () => { B.resetPublished(); await B.publishNow(); return lastEntries(); };
  // A listener like the one main.tsx installs: what the shell's `labs.closedtabs` command does to the Browser.
  const shellSays = (name: string, args?: unknown) => {
    let fn: ((cmd: { name: string; args?: unknown }) => void) | undefined;
    const off = CL.watchClosedTabs({ on: (_ev, f) => { fn = f; return () => {}; } });
    fn?.({ name, args });
    off();
  };
  beforeEach(() => { vi.setSystemTime(new Date(2026, 3, 20, 12)); });
  afterEach(() => { CL.closedTabsOn.value = false; vi.useRealTimers(); });

  it("a Browser that never heard the switch publishes only live tabs, and does not read the ring for them", async () => {
    expect(CL.closedTabsOn.value).toBe(false);
    await open("a"); await open("b");
    await cmd("sidebar.close", { id: "a" });
    store.set("browser.closed", [...((store.get("browser.closed") as unknown[]) ?? []), { url: "https://older.example/", title: "Older", closedAt: Date.now() - 60_000 }]);
    const entries = await publishAll();
    expect(entries.map((e) => e.id)).toEqual(["b"]);
    expect(JSON.stringify(entries)).not.toContain("a.example");
    expect(JSON.stringify(entries)).not.toContain("older.example");
    expect(B.currentEntries().some((e) => e.id.startsWith("closed:"))).toBe(false);
    // Shift+Cmd+T's ring still keeps the closed tab: only the sidebar publishing is behind the lab.
    expect((store.get("browser.closed") as { url: string }[]).map((r) => r.url)).toContain("https://a.example/");
  });

  it("follows only the shell's labs.closedtabs word, and only a literal true turns it on", () => {
    shellSays("labs.premended", { on: true });
    expect(CL.closedTabsOn.value).toBe(false);
    shellSays("labs.closedtabs", { on: "yes" });
    expect(CL.closedTabsOn.value).toBe(false);
    shellSays("labs.closedtabs", { on: true });
    expect(CL.closedTabsOn.value).toBe(true);
    shellSays("labs.closedtabs", {});
    expect(CL.closedTabsOn.value).toBe(false);
  });

  it("turning it on publishes today's closed tabs; turning it off again takes them back off the host", async () => {
    await open("keep");
    store.set("browser.closed", [{ url: "https://gone.example/", title: "Gone", closedAt: Date.now() - 60_000 }]);
    expect((await publishAll()).map((e) => e.id)).toEqual(["keep"]);
    shellSays("labs.closedtabs", { on: true });
    await B.publishNow();
    const up = sidebarCalls().filter((c) => c.op === "upsert").flatMap((c) => c.args.entries as Pub[]);
    const closedId = up.find((e) => e.id.startsWith("closed:") && e.title === "Gone")?.id;
    expect(closedId).toBeTruthy();
    shellSays("labs.closedtabs", { on: false });
    await B.publishNow();
    const removed = sidebarCalls().filter((c) => c.op === "remove").flatMap((c) => c.args.ids as string[]);
    expect(removed).toContain(closedId);
    expect((await publishAll()).map((e) => e.id)).toEqual(["keep"]);
  });

  it("a closed: id asked for while it is off reopens nothing", async () => {
    CL.closedTabsOn.value = true;
    store.set("browser.closed", [{ url: "https://gone.example/", title: "Gone", closedAt: Date.now() - 60_000 }]);
    const [entry] = (await publishAll()).filter((e) => e.id.startsWith("closed:"));
    if (!entry) throw new Error("Expected a published closed: row before switching the lab off");
    expect(entry.id).toMatch(/^closed:/);
    CL.closedTabsOn.value = false;
    await expect(cmd("sidebar.activate", { id: entry.id })).rejects.toMatchObject({ code: "conflict" });
    expect(S.tabs.value.tabs.some((t) => t.url === "https://gone.example/")).toBe(false);
    expect(store.get("browser.closed")).toHaveLength(1);
  });
});

describe("Kin's kin:kept question (labs.kin): which closed tabs Reopen could still bring back", () => {
  const ask = (ids: unknown) => cmd("sidebar.action", { id: "t_any", action: "kin:kept", ids });

  it("answers the closed tabs the ring keeps, and changes nothing: no tab opens, the ring stays, nothing is published", async () => {
    await open("a"); await open("b"); await open("live");
    await cmd("sidebar.close", { id: "a" });
    await cmd("sidebar.close", { id: "b" });
    await new Promise((r) => setTimeout(r, 20)); // the closes' own publish
    const ring = JSON.stringify(store.get("browser.closed"));
    const tabsBefore = JSON.stringify(S.tabs.value);
    caps.length = 0;
    B.resetPublished(); // any publish now would be a full one, so a scheduled publish could not hide
    expect(await ask(["a", "b", "live", "gone", "a"])).toEqual({ ok: true, kept: ["a", "b"] });
    expect(JSON.stringify(store.get("browser.closed"))).toBe(ring);
    expect(JSON.stringify(S.tabs.value)).toBe(tabsBefore);
    await new Promise((r) => setTimeout(r, 20));
    expect(sidebarCalls()).toEqual([]);
  });

  it("never names a private or agent tab that closed, and a tab Reopen brought back is no longer kept", async () => {
    await open("a"); await open("p", { private: true }); await open("g", { agent: true });
    for (const id of ["a", "p", "g"]) await cmd("sidebar.close", { id });
    expect(await ask(["a", "p", "g"])).toEqual({ ok: true, kept: ["a"] });
    expect(await cmd("sidebar.action", { id: "a", action: "kin:reopen" })).toMatchObject({ ok: true, ids: ["a"] });
    expect(await ask(["a"])).toEqual({ ok: true, kept: [] });
  });

  it("refuses a tab it no longer keeps in words the shell shows, never as `not_found` (the shell's \"no handler here\")", async () => {
    // Round 258: the shell's own reading of a frame's error (ui/shell/src/state/uiFrames.ts), not a copy of it.
    const { isNoHandler } = await import("../../../ui/shell/src/state/uiFrames");
    await open("a");
    await cmd("sidebar.close", { id: "a" });
    expect(await cmd("sidebar.action", { id: "a", action: "kin:reopen" })).toMatchObject({ ok: true, ids: ["a"] });
    for (const id of ["a", "never"]) {
      const err: unknown = await cmd("sidebar.action", { id, action: "kin:reopen" }).then(() => null, (e: unknown) => e);
      expect(err).toMatchObject({ code: "conflict", message: "That tab is no longer in recently closed tabs, so it can't be reopened." });
      expect(isNoHandler(err as { code?: string })).toBe(false);
    }
  });

  it("drops what is not a list of tab ids", async () => {
    expect(await ask("a")).toEqual({ ok: true, kept: [] });
    expect(await ask([5, null, "<x>"])).toEqual({ ok: true, kept: [] });
  });
});

it("clears the sidebar speaker when a remote view's ownership expires", async () => {
  vi.useFakeTimers({ toFake: ["Date"] });
  try {
    await open("playing");
    const { OWNER_TTL } = await import("./core/ownership");
    store.set("browser.owners", { playing: { instance: "other", at: Date.now(), loading: true, audible: true } });
    await B.publishNow();
    expect(sidebarCalls()[0]?.args.entries[0].state).toMatchObject({ loading: true, audible: true });
    vi.setSystemTime(Date.now() + OWNER_TTL);
    await B.publishNow();
    expect(sidebarCalls()).toHaveLength(2);
    const expired = sidebarCalls()[1];
    if (!expired) throw new Error("Missing sidebar update after owner expiry");
    expect(expired.args.entries[0].state.loading).not.toBe(true);
    expect(expired.args.entries[0].state.audible).not.toBe(true);
  } finally { vi.useRealTimers(); }
});
