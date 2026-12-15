// Close group, the tab-menu row: when the row shows, what one press closes (the group's own tabs, in one ring batch), the one toast
// and the one "Bring back" that reopens them with the group. Against a fake host, as sidebar.tidy.test.ts.
import { beforeEach, describe, expect, it, vi } from "vitest";
import type { ClosedTab } from "./core/closed";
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
/** Put the tabs in one group, the first one starting it. */
const group = async (gid: string, name: string, ids: string[], color = "#123456") => {
  await S.dispatch({ type: "createGroup", id: gid, name, tabId: ids[0] ?? "", color });
  for (const id of ids.slice(1)) await S.dispatch({ type: "setGroup", id, group: gid });
};
/** Pin a tab that is already in a group (a tab joining a group is unpinned, so it is pinned afterwards). */
const pinIn = (id: string) => S.dispatch({ type: "pin", id, pinned: true });
/** Open `n` tabs named `<prefix>0`... in a group `gid`. */
const many = async (prefix: string, n: number, gid: string, name = "Trip") => {
  const ids = Array.from({ length: n }, (_, i) => `${prefix}${i}`);
  for (const [i, id] of ids.entries()) await idle(id, 30 - i);
  await group(gid, name, ids);
  return ids;
};
const live = (id: string, wvId = "wv1") => { P.pages.value = { ...P.pages.value, [id]: { wvId, loading: false } }; };
const cmd = (name: string, args: unknown) => {
  const handler = handlers.get(name);
  if (!handler) throw new Error(`No handler for ${name}`);
  return handler(args);
};
const closeGroup = (id: string) => cmd("sidebar.action", { id, action: "closeGroup" });
const press = (action: string) => { for (const fn of [...commandListeners]) fn({ name: "toast.action", args: { action } }); };
const hasRow = (id: string) => (B.currentEntries().find((e) => e.id === id)?.actions ?? []).some((a) => a.id === "closeGroup");
const openIds = () => S.tabs.value.tabs.map((t) => t.id).sort();
const ring = () => (store.get(KV.closed) as ClosedTab[] | undefined) ?? [];
const said = () => toast.mock.calls.map((c) => String(c[0]));
const ringWrites = () => kvSet.mock.calls.filter((c) => c[0] === KV.closed).length;
const backToast = () => said().filter((w) => w.startsWith("Brought back") || w.startsWith("Those tabs"));

beforeEach(async () => {
  // Drain the last test's "Bring back" (the sidebar keeps it between tests), so no test starts with a batch to bring back.
  press("Bring back"); await new Promise((r) => setTimeout(r, 10));
  store.clear(); handlers.clear(); commandListeners.clear(); toast.mockClear(); toastError.mockClear(); kvSet.mockClear();
  for (const id of Object.keys(P.pages.value)) await P.closePage(id);
  wv.close.mockClear();
  S.tabs.value = { tabs: [], groups: [], activeId: null, rev: 0 };
  P.audible.value = new Set(); P.owners.value = {}; L.prompts.value = [];
  await TA.loadClosed();
  B.resetPublished();
  B.registerSidebarCommands();
  await open("front");
});

describe("which tabs one press closes, and when the row shows", () => {
  it("picks only the group's own tabs, the longest idle first, and leaves the other groups and loose tabs", async () => {
    await many("t", 3, "g1");
    await many("u", 2, "g2", "Other");
    await idle("loose");
    expect(TA.groupToClose("g1")).toEqual({ ids: ["t0", "t1", "t2"], left: 0 });
    expect(TA.groupToClose("g2")).toEqual({ ids: ["u0", "u1"], left: 0 });
    expect([...TA.closableGroups()].sort()).toEqual(["g1", "g2"]);
  });

  it("leaves out pinned, snoozed, agent, Peek, mid-close and other-window tabs", async () => {
    await many("t", 2, "g1");
    for (const [id, extra] of [["pin", {}], ["bot", { agent: true }], ["pk", { peek: true }]] as const) {
      await idle(id, 5, extra);
      await S.dispatch({ type: "setGroup", id, group: "g1" });
    }
    await pinIn("pin");
    await idle("zzz"); await S.dispatch({ type: "setGroup", id: "zzz", group: "g1" });
    await S.dispatch({ type: "snooze", id: "zzz", until: Date.now() + DAY, now: Date.now() });
    await idle("far"); await S.dispatch({ type: "setGroup", id: "far", group: "g1" });
    P.owners.value = { far: { instance: "i2", at: Date.now() } };
    await idle("gone"); await S.dispatch({ type: "setGroup", id: "gone", group: "g1" });
    const going = TA.closeTab("gone");
    expect(TA.groupToClose("g1").ids).toEqual(["t0", "t1"]);
    await going;
  });

  it("offers the row for 2 to 20 closable tabs, and not for 1 or 21", async () => {
    await many("one", 1, "g1");
    expect(TA.closableGroups().has("g1")).toBe(false);
    await many("two", 2, "g2");
    expect(TA.closableGroups().has("g2")).toBe(true);
    await many("twenty", 20, "g3");
    expect(TA.closableGroups().has("g3")).toBe(true);
    await many("big", 21, "g4");
    expect(TA.closableGroups().has("g4")).toBe(false);
    expect(TA.groupToClose("g4").left).toBe(1);
  });

  it("does not count a pinned or an agent tab toward the 2", async () => {
    await idle("a"); await idle("pin"); await idle("bot", 10, { agent: true });
    await group("g1", "Trip", ["a", "pin", "bot"]);
    await pinIn("pin");
    expect(TA.closableGroups().has("g1")).toBe(false);
  });

  it("offers nothing while the tab in front is private", async () => {
    await many("t", 3, "g1");
    await open("priv", { private: true });
    expect(TA.closableGroups().size).toBe(0);
    expect(TA.groupToClose("g1")).toEqual({ ids: [], left: 0 });
  });

  it.each([
    { name: "two tabs", build: async () => { await many("t", 2, "g1"); } },
    { name: "one tab", build: async () => { await many("t", 1, "g1"); } },
    { name: "three with one pinned", build: async () => { await many("t", 2, "g1"); await idle("p", 5); await S.dispatch({ type: "setGroup", id: "p", group: "g1" }); await pinIn("p"); } },
    { name: "two with one in another window", build: async () => { await many("t", 2, "g1"); P.owners.value = { t0: { instance: "i2", at: Date.now() } }; } },
    { name: "21 tabs", build: async () => { await many("t", 21, "g1"); } },
  ])("the row and the press share one rule: $name", async ({ build }) => {
    await build();
    const pick = TA.groupToClose("g1");
    expect(TA.closableGroups().has("g1")).toBe(pick.ids.length >= 2 && pick.left === 0);
    const first = S.tabs.value.tabs.find((t) => t.group === "g1");
    if (first) expect(hasRow(first.id)).toBe(TA.closableGroups().has("g1"));
  });

  it("shows the row in the sidebar menu for a tab of a closable group, and not for a loose tab", async () => {
    await many("t", 3, "g1");
    await idle("loose");
    expect(hasRow("t1")).toBe(true);
    expect(hasRow("loose")).toBe(false);
    expect(hasRow("front")).toBe(false);
  });

  it("takes the row away from the tabs that are left when a sibling closes", async () => {
    await many("t", 2, "g1");
    expect(hasRow("t0")).toBe(true);
    await TA.closeTab("t1");
    expect(hasRow("t0")).toBe(false);
  });
});

describe("one press", () => {
  it("closes the group's tabs in ONE ring write and says so once, with Bring back", async () => {
    await many("t", 3, "g1");
    await many("u", 2, "g2", "Other");
    await idle("loose");
    live("t0", "wvA");
    kvSet.mockClear();
    await closeGroup("t1");
    expect(openIds()).toEqual(["front", "loose", "u0", "u1"]);
    expect(ringWrites()).toBe(1);
    expect(ring().map((e) => e.tabId).sort()).toEqual(["t0", "t1", "t2"]);
    expect(said()).toEqual(["Closed group “Trip” (3 tabs)."]);
    expect(toast).toHaveBeenCalledTimes(1);
    expect(toast).toHaveBeenCalledWith("Closed group “Trip” (3 tabs).", "Bring back");
    expect(toastError).not.toHaveBeenCalled();
  });

  it("leaves a pinned tab of the group open and counts only the tabs that closed", async () => {
    await many("t", 2, "g1");
    await idle("p", 5);
    await S.dispatch({ type: "setGroup", id: "p", group: "g1" });
    await pinIn("p");
    await closeGroup("t0");
    expect(openIds()).toEqual(["front", "p"]);
    expect(toast).toHaveBeenCalledWith("Closed group “Trip” (2 tabs).", "Bring back");
  });

  it("cuts a very long group name", async () => {
    await many("u", 2, "g2", "x".repeat(60));
    await closeGroup("u0");
    expect(toast).toHaveBeenLastCalledWith(`Closed group “${"x".repeat(23)}…” (2 tabs).`, "Bring back");
  });

  it("cuts a group name by whole characters, so an emoji is never split", async () => {
    const name = "😀".repeat(30); // 60 UTF-16 units: a cut at unit 23 would land inside a pair
    await many("u", 2, "g2", name);
    await closeGroup("u0");
    const words = String(toast.mock.calls.at(-1)?.[0]);
    expect(words).not.toContain("\uFFFD");
    expect(words).toBe(`Closed group “${"😀".repeat(23)}…” (2 tabs).`);
  });

  it("leaves the name out when a restored group has none", async () => {
    await many("u", 2, "g2", "Trip");
    // Older or hand-edited saved state: the group has no name, and the Browser restores it as "".
    const saved = store.get(KV.tabs) as { groups: Record<string, unknown>[] };
    for (const g of saved.groups) delete g.name;
    await S.refreshTabs();
    expect(S.tabs.value.groups.map((g) => g.name)).toEqual([""]);
    await closeGroup("u0");
    expect(toast).toHaveBeenLastCalledWith("Closed group (2 tabs).", "Bring back");
  });

  it("says how many older closed tabs were forgotten when the ring was full", async () => {
    store.set(KV.closed, Array.from({ length: 20 }, (_, i) => ({ url: `https://old${i}.example/`, title: `Old ${i}`, closedAt: Date.now() - 1000 - i })));
    await TA.loadClosed();
    await many("t", 2, "g1");
    await closeGroup("t0");
    expect(toast).toHaveBeenCalledWith("Closed group “Trip” (2 tabs). 2 older closed tabs were forgotten to make room.", "Bring back");
  });

  it("closes a group that holds the tab in front, and lands on a tab that stays open", async () => {
    await many("t", 2, "g1");
    await idle("loose");
    await S.dispatch({ type: "activate", id: "t1", now: Date.now() });
    expect(S.tabs.value.activeId).toBe("t1");
    await closeGroup("t1");
    expect(openIds()).toEqual(["front", "loose"]);
    expect(["front", "loose"]).toContain(S.tabs.value.activeId);
    expect(said()).toEqual(["Closed group “Trip” (2 tabs)."]);
  });

  it("closes a group that is every tab: the tabs go in one batch and the Browser opens its own start page", async () => {
    await many("t", 2, "g1");
    await S.dispatch({ type: "setGroup", id: "front", group: "g1" });
    await S.dispatch({ type: "activate", id: "t0", now: Date.now() });
    await closeGroup("t0");
    // With nothing left, only the closes go out (see batchCloseActions); the page opens the start page, so none is made here.
    expect(openIds()).toEqual([]);
    expect(ring().map((e) => e.tabId).sort()).toEqual(["front", "t0", "t1"]);
    expect(said()).toEqual(["Closed group “Trip” (3 tabs)."]);
    expect(toastError).not.toHaveBeenCalled();
  });

  it("closes the pages of the group's tabs, and only those", async () => {
    await many("t", 2, "g1");
    await idle("loose");
    live("t0", "wvA"); live("t1", "wvB"); live("loose", "wvL");
    await closeGroup("t0");
    expect(wv.close.mock.calls.map((c) => String((c as unknown[])[0])).sort()).toEqual(["wvA", "wvB"]);
    expect(Object.keys(P.pages.value).sort()).toEqual(["loose"]);
  });

  it("leaves a tab alone that left the group while the ring was being written, and keeps no record of it", async () => {
    await many("t", 3, "g1");
    kvSet.mockImplementationOnce(async (k: string, v: unknown) => {
      store.set(k, JSON.parse(JSON.stringify(v)));
      await S.dispatch({ type: "setGroup", id: "t2", group: null });
    });
    const done = await TA.closeGroupTabs("g1")(["t0", "t1", "t2"]);
    expect(done.closed).toHaveLength(2);
    expect(openIds()).toEqual(["front", "t2"]);
    expect(ring().map((e) => e.tabId).sort()).toEqual(["t0", "t1"]);
  });

  it("ignores a second press while the first is still running, with no false error", async () => {
    await many("t", 3, "g1");
    await Promise.all([closeGroup("t0"), closeGroup("t1")]);
    expect(openIds()).toEqual(["front"]);
    expect(said()).toEqual(["Closed group “Trip” (3 tabs)."]);
    expect(toastError).not.toHaveBeenCalled();
    expect(ring()).toHaveLength(3);
  });

  it("says plainly that a group which grew past 20 closable tabs is too big, and closes nothing", async () => {
    await many("t", 3, "g1");
    expect(hasRow("t0")).toBe(true);
    for (let i = 0; i < 18; i++) { await idle(`x${i}`); await S.dispatch({ type: "setGroup", id: `x${i}`, group: "g1" }); }
    await closeGroup("t0");
    expect(toast).toHaveBeenCalledWith("This group has too many tabs to close at once.");
    expect(openIds()).toHaveLength(22);
    expect(ringWrites()).toBe(0);
  });

  it("says Nothing to close when nothing in the group qualifies any more (a stale menu)", async () => {
    await many("t", 2, "g1");
    P.owners.value = { t0: { instance: "i2", at: Date.now() }, t1: { instance: "i2", at: Date.now() } };
    await closeGroup("t0");
    expect(toast).toHaveBeenCalledWith("Nothing to close in this group.");
    expect(openIds()).toEqual(["front", "t0", "t1"]);
    expect(ringWrites()).toBe(0);
  });

  it("closes nothing when the ring cannot be written, and offers no Bring back", async () => {
    await many("t", 2, "g1");
    kvSet.mockRejectedValueOnce(new Error("disk"));
    await closeGroup("t0");
    expect(openIds()).toEqual(["front", "t0", "t1"]);
    expect(toastError).toHaveBeenCalledWith("Couldn't close this group just now. Nothing was closed.");
    expect(toast).not.toHaveBeenCalled();
    press("Bring back");
    await new Promise((r) => setTimeout(r, 20));
    expect(backToast()).toEqual([]);
  });

  it("refuses a tab with no group in plain words, and closes nothing", async () => {
    await many("t", 2, "g1");
    await idle("loose");
    await expect(closeGroup("loose")).rejects.toMatchObject({ code: "conflict", message: "This tab isn't in a group." });
    expect(openIds()).toEqual(["front", "loose", "t0", "t1"]);
    expect(toast).not.toHaveBeenCalled();
  });

  it("removes the group with its last tab, and keeps it while a snoozed tab of it is left", async () => {
    await many("t", 2, "g1");
    await closeGroup("t0");
    expect(S.tabs.value.groups).toEqual([]);
    await many("u", 2, "g2");
    await idle("zzz", 5); await S.dispatch({ type: "setGroup", id: "zzz", group: "g2" });
    await S.dispatch({ type: "snooze", id: "zzz", until: Date.now() + DAY, now: Date.now() });
    await closeGroup("u0");
    expect(openIds()).toEqual(["front", "zzz"]);
    expect(S.tabs.value.groups.map((g) => g.id)).toEqual(["g2"]);
  });
});

describe("Bring back", () => {
  it("returns every tab with the group, one group not three, and says how many", async () => {
    await many("t", 3, "g1");
    await idle("loose");
    await closeGroup("t0");
    expect(openIds()).toEqual(["front", "loose"]);
    press("Bring back");
    await vi.waitFor(() => expect(backToast()).toEqual(["Brought back 3 tabs."]));
    const back = S.tabs.value.tabs.filter((t) => t.id !== "front" && t.id !== "loose");
    expect(back.map((t) => t.url).sort()).toEqual(["https://t0.example/", "https://t1.example/", "https://t2.example/"]);
    expect(S.tabs.value.groups).toHaveLength(1);
    expect(S.tabs.value.groups[0]).toMatchObject({ name: "Trip", color: "#123456" });
    expect(new Set(back.map((t) => t.group))).toEqual(new Set([S.tabs.value.groups[0]?.id]));
    expect(ring()).toEqual([]);
  });

  it("does nothing on a second press, and is not triggered by the Undo button of another toast", async () => {
    await many("t", 2, "g1");
    await closeGroup("t0");
    press("Undo");
    await new Promise((r) => setTimeout(r, 20));
    expect(backToast()).toEqual([]);
    expect(ring()).toHaveLength(2);
    press("Bring back"); press("Bring back");
    await vi.waitFor(() => expect(backToast()).toHaveLength(1));
    await new Promise((r) => setTimeout(r, 20));
    expect(backToast()).toEqual(["Brought back 2 tabs."]);
  });
});
