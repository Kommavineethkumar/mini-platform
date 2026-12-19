// Reopen group, the tab-menu row: which closed group is offered, how its row reads, what one press brings back (only that group's
// tabs, from one complete read of the ring, in their group) and what it says when nothing can come back. Against a fake host,
// as sidebar.closeGroup.test.ts.
import { beforeEach, describe, expect, it, vi } from "vitest";
import { closedGroups, type ClosedTab } from "./core/closed";
import { buildEntries, CommandError, fitActions, MAX_ACTIONS, planAction, REOPEN_ALL_ACTION, REOPEN_GROUP_PREFIX, reopenGroupRow, tabActions } from "./core/sidebar";
import { emptyTabs, tabsReducer, type TabAction } from "./core/tabs";
import type { TabsState } from "./core/types";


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
const CL = await import("./closedTabsLab");
const { mini } = await import("./mini");

const DAY = 86_400_000;
const open = (id: string, extra: Record<string, unknown> = {}) => S.dispatch({ type: "open", id, url: `https://${id}.example/`, title: `Title ${id}`, now: Date.now(), ...extra } as TabAction);
/** A tab last used `days` ago, opened behind the one in front. */
const idle = (id: string, days = 10, extra: Record<string, unknown> = {}) => open(id, { now: Date.now() - days * DAY, activate: false, ...extra });
/** Put the tabs in one group, the first one starting it. */
const group = async (gid: string, name: string, ids: string[], color = "#123456") => {
  await S.dispatch({ type: "createGroup", id: gid, name, tabId: ids[0] ?? "", color });
  for (const id of ids.slice(1)) await S.dispatch({ type: "setGroup", id, group: gid });
};
/** Open `n` tabs named `<prefix>0`... in a group `gid`. */
const many = async (prefix: string, n: number, gid: string, name = "Trip") => {
  const ids = Array.from({ length: n }, (_, i) => `${prefix}${i}`);
  for (const [i, id] of ids.entries()) await idle(id, 30 - i);
  await group(gid, name, ids);
  return ids;
};
const cmd = (name: string, args: unknown) => {
  const handler = handlers.get(name);
  if (!handler) throw new Error(`No handler for ${name}`);
  return handler(args);
};
const closeGroup = (id: string) => cmd("sidebar.action", { id, action: "closeGroup" });
const press = (action: string) => { for (const fn of [...commandListeners]) fn({ name: "toast.action", args: { action } }); };
const openIds = () => S.tabs.value.tabs.map((t) => t.id).sort();
const ring = () => (store.get(KV.closed) as ClosedTab[] | undefined) ?? [];
const said = () => toast.mock.calls.map((c) => String(c[0]));
const ringWrites = () => kvSet.mock.calls.filter((c) => c[0] === KV.closed).length;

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
  CL.closedTabsOn.value = true; B.markSessionStart(0);
  await open("front");
});

// ---- Pure parts: which group is offered, the row, the plan ----

/** A ring row as `closedToday` gives it: a sidebar id and the record. */
const cr = (id: string, group: ClosedTab["group"], extra: Partial<ClosedTab> = {}) => ({ id, tab: { url: `https://${id}.example/`, title: id, closedAt: 1000, group, ...extra } as ClosedTab });
const trip = { id: "g1", name: "Trip", color: "#111111" };
const other = { id: "g2", name: "Other", color: "#222222" };

describe("closedGroups", () => {
  it("groups ring rows by group id, newest group first, ids in ring order, name and color from the newest tab of the group", () => {
    const rows = [
      cr("r0", trip), cr("r1", other), cr("r2", { ...trip, name: "Old name", color: "#999999" }), cr("r3", null), cr("r4", trip), cr("r5", other),
    ];
    expect(closedGroups(rows)).toEqual([
      { id: "g1", name: "Trip", color: "#111111", ids: ["r0", "r2", "r4"] },
      { id: "g2", name: "Other", color: "#222222", ids: ["r1", "r5"] },
    ]);
  });

  it("leaves out a group with only 1 closed tab, pinned records, records with no group, and group ids that are not safe to put in an action id", () => {
    const rows = [
      cr("a0", { ...trip, id: "solo" }), cr("b0", null), cr("c0", undefined),
      cr("p0", trip, { pinned: true }), cr("p1", trip, { pinned: true }), cr("p2", trip),
      cr("s0", { ...trip, id: "has space" }), cr("s1", { ...trip, id: "has space" }),
      cr("c1", { ...trip, id: "a:b" }), cr("c2", { ...trip, id: "a:b" }),
      cr("l0", { ...trip, id: "x".repeat(121) }), cr("l1", { ...trip, id: "x".repeat(121) }),
      cr("", other), cr("o1", other),
    ];
    expect(closedGroups(rows)).toEqual([]);
    // One pinned record does not count towards the group, the others still do.
    expect(closedGroups([cr("k0", trip), cr("k1", trip, { pinned: true }), cr("k2", trip)])).toEqual([{ id: "g1", name: "Trip", color: "#111111", ids: ["k0", "k2"] }]);
    expect(closedGroups([cr("m0", { ...trip, id: "x".repeat(120) }), cr("m1", { ...trip, id: "x".repeat(120) })])).toHaveLength(1);
  });

  it("two groups in the ring: returns both, the one whose tab closed last first, and never mixes their ids", () => {
    const rows = [cr("n0", other), cr("n1", trip), cr("n2", other), cr("n3", trip)];
    const found = closedGroups(rows);
    expect(found.map((g) => g.id)).toEqual(["g2", "g1"]);
    expect(found.map((g) => g.ids)).toEqual([["n0", "n2"], ["n1", "n3"]]);
  });
});

describe("reopenGroupRow", () => {
  it("reads 'Reopen group “Trip” (3 tabs)' and gives no row without an offer", () => {
    expect(reopenGroupRow({ id: "g1", name: "Trip", count: 3 })).toEqual({ id: `${REOPEN_GROUP_PREFIX}g1`, label: "Reopen group “Trip” (3 tabs)" });
    expect(reopenGroupRow({ id: "g1", name: "Trip", count: 1 })?.label).toBe("Reopen group “Trip” (1 tab)");
    expect(reopenGroupRow(undefined)).toBeUndefined();
    expect(reopenGroupRow(null)).toBeUndefined();
  });

  it("cuts a long name to 40 whole characters, never through an emoji", () => {
    expect(reopenGroupRow({ id: "g1", name: "x".repeat(60), count: 2 })?.label).toBe(`Reopen group “${"x".repeat(39)}…” (2 tabs)`);
    expect(reopenGroupRow({ id: "g1", name: "😀".repeat(60), count: 2 })?.label).toBe(`Reopen group “${"😀".repeat(39)}…” (2 tabs)`);
    expect(reopenGroupRow({ id: "g1", name: "y".repeat(40), count: 2 })?.label).toBe(`Reopen group “${"y".repeat(40)}” (2 tabs)`);
  });

  it("turns newlines and control characters into spaces, and an empty name into a plain label", () => {
    expect(reopenGroupRow({ id: "g1", name: "Line1\r\nLine2\u0007x", count: 2 })?.label).toBe("Reopen group “Line1 Line2 x” (2 tabs)");
    expect(reopenGroupRow({ id: "g1", name: "", count: 3 })?.label).toBe("Reopen group (3 tabs)");
    expect(reopenGroupRow({ id: "g1", name: " \n\t ", count: 3 })?.label).toBe("Reopen group (3 tabs)");
  });

  it("stays within the host's 80-character label even for the longest name", () => {
    expect(reopenGroupRow({ id: "g1", name: "w".repeat(500), count: 20 })?.label.length).toBeLessThanOrEqual(80);
  });
});

const st = (...ids: string[]): TabsState => ids.reduce((s, id) => tabsReducer(s, { type: "open", id, url: `https://${id}.example/page`, title: `Title ${id}`, now: 1000 } as TabAction), emptyTabs());
const privateTab = (): TabsState => tabsReducer(st("a"), { type: "open", id: "p", url: "https://p.example/page", title: "Title p", now: 1000, private: true } as TabAction);
const tabIn = (s: TabsState, id: string) => { const t = s.tabs.find((x) => x.id === id); if (!t) throw new Error(`No tab ${id}`); return t; };
const penv = { now: 5000, uid: (p: string) => `${p}_new` };
const offer = { id: "g1", name: "Trip", count: 3 };
const idsOf = (s: TabsState, id: string, env: Parameters<typeof buildEntries>[1] = { now: 5000 }) => (buildEntries(s, env).find((e) => e.id === id)?.actions ?? []).map((a) => a.id);

describe("tabActions (core)", () => {
  it("shows the row on an ordinary tab right after Reopen closed tabs, never on a private tab, never when no offer is given", () => {
    const s = privateTab();
    const withOffer = idsOf(s, "a", { now: 5000, closedCount: 3, reopenGroup: offer });
    expect(withOffer).toContain("reopenGroup:g1");
    expect(withOffer.indexOf("reopenGroup:g1")).toBe(withOffer.indexOf(REOPEN_ALL_ACTION) + 1);
    expect(idsOf(s, "p", { now: 5000, closedCount: 3, reopenGroup: offer }).some((x) => x.startsWith(REOPEN_GROUP_PREFIX))).toBe(false);
    expect(idsOf(s, "a", { now: 5000, closedCount: 3, reopenGroup: null }).some((x) => x.startsWith(REOPEN_GROUP_PREFIX))).toBe(false);
    expect(idsOf(s, "a", { now: 5000, closedCount: 3 }).some((x) => x.startsWith(REOPEN_GROUP_PREFIX))).toBe(false);
    // The rest of the menu is the same with and without the row.
    expect(withOffer.filter((x) => x !== "reopenGroup:g1")).toEqual(idsOf(s, "a", { now: 5000, closedCount: 3 }));
  });

  it("takes the row as an appended parameter and keeps it out of a private tab's menu", () => {
    const s = privateTab();
    const r = reopenGroupRow(offer);
    expect(tabActions(tabIn(s, "a"), s, undefined, false, undefined, 0, undefined, false, true, undefined, false, r)).toContainEqual(r);
    expect(tabActions(tabIn(s, "p"), s, undefined, false, undefined, 0, undefined, false, true, undefined, false, r)).not.toContainEqual(r);
    expect(tabActions(tabIn(s, "a"), s)).toEqual(tabActions(tabIn(s, "a"), s, undefined, false, undefined, 0, undefined, false, false, undefined, false, undefined));
  });
});

describe("fitActions", () => {
  it("with 33 actions the reopenGroup row is dropped and Close tab stays", () => {
    const list = [...Array.from({ length: MAX_ACTIONS - 1 }, (_, i) => ({ id: `x${i}`, label: `Row ${i}` })), { id: "reopenGroup:g1", label: "Reopen group (3 tabs)" }, { id: "close", label: "Close tab" }];
    expect(list).toHaveLength(MAX_ACTIONS + 1);
    const fit = fitActions(list);
    expect(fit).toHaveLength(MAX_ACTIONS);
    expect(fit.map((a) => a.id)).not.toContain("reopenGroup:g1");
    expect(fit.map((a) => a.id)).toContain("close");
  });
});

describe("planAction", () => {
  it("plans one reopenGroup effect with the tab id and the group id, and refuses a private tab in a plain sentence", () => {
    const s = privateTab();
    expect(planAction(s, tabIn(s, "a"), "reopenGroup:g_1", penv)).toEqual({ actions: [], effects: [{ kind: "reopenGroup", id: "a", groupId: "g_1" }] });
    expect(() => planAction(s, tabIn(s, "p"), "reopenGroup:g_1", penv)).toThrowError(expect.objectContaining({ code: "conflict", message: "Private tabs can't reopen closed tabs." }));
  });

  it("refuses an empty, spaced, colon or over-long group id", () => {
    const s = st("a");
    for (const bad of ["", "a b", "a:b", "x".repeat(121)]) {
      const fn = () => planAction(s, tabIn(s, "a"), `reopenGroup:${bad}`, penv);
      expect(fn).toThrowError(CommandError);
      expect(fn).toThrowError(expect.objectContaining({ code: "invalid_input", message: "That group can't be reopened." }));
    }
  });
});

describe("buildEntries cache", () => {
  it("gives the row when the offer appears, loses it when the offer goes, and re-uses the entry while the offer is unchanged", () => {
    const s = st("a", "b");
    const pick = (env: Parameters<typeof buildEntries>[1]) => buildEntries(s, env).find((e) => e.id === "b");
    const plain = pick({ now: 5000 });
    const offered = pick({ now: 5000, reopenGroup: offer });
    expect(offered).not.toBe(plain);
    expect(offered?.actions?.map((a) => a.id)).toContain("reopenGroup:g1");
    expect(pick({ now: 5000, reopenGroup: { ...offer } })).toBe(offered);
    const renamed = pick({ now: 5000, reopenGroup: { ...offer, count: 2 } });
    expect(renamed).not.toBe(offered);
    expect(renamed?.actions?.find((a) => a.id === "reopenGroup:g1")?.label).toBe("Reopen group “Trip” (2 tabs)");
    const gone = pick({ now: 5000, reopenGroup: null });
    expect(gone?.actions?.map((a) => a.id)).not.toContain("reopenGroup:g1");
  });
});

// ---- The view: the row in the menu, and what one press brings back ----

const menuRow = (id = "front") => (B.currentEntries().find((e) => e.id === id)?.actions ?? []).find((a) => a.id.startsWith(REOPEN_GROUP_PREFIX));
const reopenGroup = (id: string, gid: string) => cmd("sidebar.action", { id, action: `${REOPEN_GROUP_PREFIX}${gid}` });
const NONE = "This group has no closed tabs to bring back.";
const NOT_SURE = "Could not confirm which closed tabs this group has. Check your open tabs before trying again.";
/** The ring cannot be read completely while `fn` runs. */
const unreadable = async (fn: () => Promise<void>) => {
  const original = mini.kv.get.bind(mini.kv);
  const read = vi.spyOn(mini.kv, "get").mockImplementation(async (k, ...args) => {
    if (k === KV.closed) throw new Error("Fixture read unavailable");
    return original(k, ...args);
  });
  try { await fn(); } finally { read.mockRestore(); }
};

describe("when the row shows", () => {
  it("shows only while the Closed tabs lab is on, and not for tabs closed before this view started", async () => {
    await many("t", 3, "g1");
    expect(menuRow()).toBeUndefined();
    await closeGroup("t0");
    expect(menuRow()).toEqual({ id: "reopenGroup:g1", label: "Reopen group “Trip” (3 tabs)" });
    CL.closedTabsOn.value = false;
    expect(menuRow()).toBeUndefined();
    CL.closedTabsOn.value = true;
    expect(menuRow()).toBeDefined();
    B.markSessionStart(Date.now() + 60_000);
    expect(menuRow()).toBeUndefined();
  });

  it("offers only a group with 2 or more closed tabs", async () => {
    await many("t", 2, "g1");
    await TA.closeTab("t0");
    expect(menuRow()).toBeUndefined();
    await TA.closeTab("t1");
    expect(menuRow()?.label).toBe("Reopen group “Trip” (2 tabs)");
  });

  it("never counts a private tab or an agent tab", async () => {
    await many("t", 2, "g1");
    await idle("bot", 5, { agent: true });
    await S.dispatch({ type: "setGroup", id: "bot", group: "g1" });
    await idle("hush", 5, { private: true });
    await S.dispatch({ type: "setGroup", id: "hush", group: "g1" });
    for (const id of ["bot", "hush", "t0", "t1"]) await TA.closeTab(id);
    expect(ring().map((r) => r.tabId).sort()).toEqual(["t0", "t1"]);
    expect(menuRow()?.label).toBe("Reopen group “Trip” (2 tabs)");
  });
});

describe("pressing the row", () => {
  it("reopens only the newer group's tabs, with their old ids, in a group with the old id, name and colour, and keeps the rest of the ring", async () => {
    await many("u", 2, "g2", "Other");
    await closeGroup("u0");
    await idle("loose");
    await TA.closeTab("loose");
    await many("t", 3, "g1");
    await closeGroup("t0");
    expect(ring()).toHaveLength(6);
    expect(menuRow()?.label).toBe("Reopen group “Trip” (3 tabs)");
    kvSet.mockClear(); toast.mockClear();

    await expect(reopenGroup("front", "g1")).resolves.toMatchObject({ ok: true });

    expect(openIds()).toEqual(["front", "t0", "t1", "t2"]);
    for (const id of ["t0", "t1", "t2"]) expect(S.tabs.value.tabs.find((t) => t.id === id)?.group).toBe("g1");
    expect(S.tabs.value.groups).toMatchObject([{ id: "g1", name: "Trip", color: "#123456" }]);
    expect(S.tabs.value.activeId).toBe("t2");
    expect(ring().map((r) => r.tabId).sort()).toEqual(["loose", "u0", "u1"]);
    expect(ringWrites()).toBe(1);
    expect(said()).toEqual(["Reopened group “Trip” (3 tabs)."]);
    expect(toastError).not.toHaveBeenCalled();
  });

  it("round trip: Close group, then Reopen group on a tab that stayed open, brings back the tabs and the group and empties the ring", async () => {
    await many("t", 3, "g1");
    await closeGroup("t0");
    expect(openIds()).toEqual(["front"]);
    expect(S.tabs.value.groups).toEqual([]);
    await reopenGroup("front", "g1");
    expect(openIds()).toEqual(["front", "t0", "t1", "t2"]);
    expect(S.tabs.value.groups).toMatchObject([{ id: "g1", name: "Trip" }]);
    expect(ring()).toEqual([]);
  });

  it("a second press reopens nothing twice: no new tabs, the ring unchanged, one plain toast", async () => {
    await many("t", 3, "g1");
    await closeGroup("t0");
    await reopenGroup("front", "g1");
    const before = openIds();
    kvSet.mockClear(); toast.mockClear();
    await reopenGroup("front", "g1");
    expect(openIds()).toEqual(before);
    expect(ringWrites()).toBe(0);
    expect(ring()).toEqual([]);
    expect(said()).toEqual([NONE]);
  });

  it("a stale view reopens what the stored ring still has, and the toast counts the real result", async () => {
    await many("t", 3, "g1");
    await closeGroup("t0");
    expect(menuRow()?.label).toBe("Reopen group “Trip” (3 tabs)");
    // Another view brought one back: the stored ring has 2 of 3, this view's list still has 3.
    store.set(KV.closed, ring().filter((r) => r.tabId !== "t1"));
    expect(menuRow()?.label).toBe("Reopen group “Trip” (3 tabs)");
    toast.mockClear();
    await reopenGroup("front", "g1");
    expect(openIds()).toEqual(["front", "t0", "t2"]);
    expect(said()).toEqual(["Reopened group “Trip” (2 tabs)."]);
    expect(ring()).toEqual([]);
  });

  it("when the group is still open with another tab, the reopened tabs join it and no second group of that id appears", async () => {
    await many("t", 4, "g1");
    for (const id of ["t0", "t1", "t2"]) await TA.closeTab(id);
    expect(menuRow()?.label).toBe("Reopen group “Trip” (3 tabs)");
    await reopenGroup("front", "g1");
    expect(S.tabs.value.groups.filter((g) => g.id === "g1")).toHaveLength(1);
    expect(S.tabs.value.tabs.filter((t) => t.group === "g1").map((t) => t.id).sort()).toEqual(["t0", "t1", "t2", "t3"]);
  });

  it("when the lab is turned off between drawing the menu and pressing, nothing reopens and the ring is not written", async () => {
    await many("t", 3, "g1");
    await closeGroup("t0");
    expect(menuRow()).toBeDefined();
    CL.closedTabsOn.value = false;
    kvSet.mockClear(); toast.mockClear();
    await reopenGroup("front", "g1");
    expect(openIds()).toEqual(["front"]);
    expect(ringWrites()).toBe(0);
    expect(ring()).toHaveLength(3);
    expect(said()).toEqual([NONE]);
  });

  it("when the ring cannot be read completely, no tab opens, the ring is not rewritten, and the plain 'couldn’t confirm' sentence shows", async () => {
    await many("t", 3, "g1");
    await closeGroup("t0");
    kvSet.mockClear(); toast.mockClear();
    await unreadable(async () => { await reopenGroup("front", "g1"); });
    expect(openIds()).toEqual(["front"]);
    expect(ringWrites()).toBe(0);
    expect(ring()).toHaveLength(3);
    expect(toastError).toHaveBeenCalledWith(NOT_SURE);
    expect(said()).toEqual([]);
  });

  it("refuses a private tab and a malformed group id in plain words", async () => {
    await idle("hush", 5, { private: true });
    await expect(reopenGroup("hush", "g1")).rejects.toMatchObject({ code: "conflict", message: "Private tabs can't reopen closed tabs." });
    await expect(reopenGroup("front", "a b")).rejects.toMatchObject({ code: "invalid_input", message: "That group can't be reopened." });
  });
});

describe("reopenSessionGroup", () => {
  const closed = async () => { await many("t", 3, "g1"); await closeGroup("t0"); kvSet.mockClear(); };

  it("returns nothing for an unknown group, for records closed before `since`, and when the lab is off", async () => {
    await closed();
    expect(await TA.reopenSessionGroup("nope", 0, () => true)).toEqual([]);
    expect(await TA.reopenSessionGroup("g1", Date.now() + 60_000, () => true)).toEqual([]);
    expect(await TA.reopenSessionGroup("g1", 0, () => false)).toEqual([]);
    expect(ringWrites()).toBe(0);
    expect(ring()).toHaveLength(3);
  });

  it("returns the records it opened, newest first", async () => {
    await closed();
    const back = await TA.reopenSessionGroup("g1", 0, () => true);
    expect(back.map((b) => b.entry.tabId)).toEqual(["t2", "t1", "t0"]);
    expect(back.every((b) => b.entry.group?.name === "Trip")).toBe(true);
  });

  it("rejects when the ring cannot be read completely", async () => {
    await closed();
    await unreadable(async () => { await expect(TA.reopenSessionGroup("g1", 0, () => true)).rejects.toThrow(); });
    expect(ring()).toHaveLength(3);
  });
});

it.each([false, true])("does not consume a pending group restore from an earlier Closed Tabs Lab visit (reenable=%s)", async (reenable) => {
  await many("u", 2, "g2", "Other");
  await closeGroup("u0");
  await many("t", 3, "g1");
  await closeGroup("t0");
  await new Promise((r) => setTimeout(r, 25));
  expect(menuRow()?.id).toBe(`${REOPEN_GROUP_PREFIX}g1`);
  const idsBefore = ring().map((e) => e.tabId);
  expect(idsBefore).toHaveLength(5);

  let unblock = () => {};
  let entered = () => {};
  const held = new Promise<void>(resolve => { unblock = resolve; });
  const reading = new Promise<void>(resolve => { entered = resolve; });
  let intercept = true;
  const original = mini.kv.get.bind(mini.kv);
  const read = vi.spyOn(mini.kv, "get").mockImplementation(async (k, ...args) => {
    if (k === KV.closed && intercept) { intercept = false; entered(); await held; }
    return original(k, ...args);
  });
  const unwatch = CL.watchClosedTabs(mini);
  const shell = (on: boolean) => { for (const fn of [...commandListeners]) fn({ name: CL.CLOSED_TABS_COMMAND, args: { on } }); };
  kvSet.mockClear(); toast.mockClear();
  const pending = reopenGroup("front", "g1");
  try {
    await reading;
    shell(false);
    expect(menuRow()).toBeUndefined();
    if (reenable) shell(true);
    unblock();
    await pending;
    expect(openIds()).toEqual(["front"]);
    expect(ringWrites()).toBe(0);
    expect(ring().map((e) => e.tabId)).toEqual(idsBefore);
    expect(said()).toEqual([]);

    if (!reenable) shell(true);
    await B.publishNow();
    expect(menuRow()?.id).toBe(`${REOPEN_GROUP_PREFIX}g1`);
    await reopenGroup("front", "g1");
    expect(openIds()).toEqual(["front", "t0", "t1", "t2"]);
    expect(S.tabs.value.activeId).toBe("t2");
    expect(S.tabs.value.groups.map((g) => g.id)).toEqual(["g1"]);
    expect(ring().map((e) => e.tabId).sort()).toEqual(["u0", "u1"]);
    expect(ringWrites()).toBe(1);
    expect(said()).toEqual(["Reopened group “Trip” (3 tabs)."]);
  } finally {
    unblock();
    await pending.catch(() => {});
    read.mockRestore();
    unwatch();
  }
});

it.each(["retired read", "still on read", "retired write"] as const)(
  "only reports a failed group restore if its read still owns the visit or its selected write could have started (%s)",
  async (phase) => {
    await many("t", 3, "g1");
    await closeGroup("t0");
    await new Promise((r) => setTimeout(r, 25));
    expect(menuRow()?.id).toBe(`${REOPEN_GROUP_PREFIX}g1`);
    const idsBefore = ring().map((e) => e.tabId);
    expect(idsBefore).toHaveLength(3);
    let reject = () => {};
    let entered = () => {};
    const held = new Promise<void>((_r, no) => { reject = () => no(new Error("synthetic failed storage reply")); });
    const started = new Promise<void>((resolve) => { entered = resolve; });
    const originalRead = mini.kv.get.bind(mini.kv), originalWrite = mini.kv.set.bind(mini.kv);
    let reads = 0, writes = 0;
    const read = vi.spyOn(mini.kv, "get").mockImplementation(async (k, ...args) => {
      if (k === KV.closed && phase !== "retired write" && reads++ === 0) { entered(); await held; }
      return originalRead(k, ...args);
    });
    const write = vi.spyOn(mini.kv, "set").mockImplementation(async (k, value, ...args) => {
      if (k === KV.closed && phase === "retired write" && writes++ === 0) { entered(); await held; }
      return originalWrite(k, value, ...args);
    });
    const unwatch = CL.watchClosedTabs(mini);
    const shell = (on: boolean) => { for (const fn of [...commandListeners]) fn({ name: CL.CLOSED_TABS_COMMAND, args: { on } }); };
    kvSet.mockClear(); toast.mockClear(); toastError.mockClear();
    const pending = reopenGroup("front", "g1");
    try {
      await started;
      if (phase !== "still on read") { shell(false); shell(true); }
      reject();
      await pending;
      expect(openIds()).toEqual(["front"]);
      expect(ringWrites()).toBe(0);
      expect(ring().map((e) => e.tabId)).toEqual(idsBefore);
      expect(said()).toEqual([]);
      expect(writes).toBe(phase === "retired write" ? 1 : 0);
      if (phase === "retired read") expect(toastError).not.toHaveBeenCalled();
      else expect(toastError).toHaveBeenCalledExactlyOnceWith(NOT_SURE);
    } finally {
      reject();
      await pending.catch(() => {});
      read.mockRestore();
      write.mockRestore();
      unwatch();
    }
  },
);
