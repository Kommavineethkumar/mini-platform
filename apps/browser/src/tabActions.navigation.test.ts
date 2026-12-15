import { afterEach, beforeEach, expect, it, vi } from "vitest";
import * as browser from "./mini";
import { owners, setTabMuted } from "./pages";
import { boot, dispatch, tabs } from "./state";
import { activate, closeTab, newTab, openTab, reopenClosed, reopenClosedTab, splitTab, switchableTabs, undoCloseTab, windowTab } from "./tabActions";
import { OWNER_TTL } from "./core/ownership";
import { KV, type TabsState } from "./core/types";
import { handleSidebarCommand } from "./sidebar";
import { closeTabWithUndo } from "./closeUndo";
import { closedIds } from "./core/closed";
import { closedTabsOn } from "./closedTabsLab";

beforeEach(async () => {
  localStorage.clear();
  await browser.ready();
  await boot({ wipePrivate: false });
  owners.value = {};
});
afterEach(() => vi.restoreAllMocks());

it("keeps keyboard selection in the pane and privacy mode while allowing expired owners", async () => {
  const first = await openTab("https://one.example/");
  const second = await openTab("https://two.example/");
  const secret = await openTab("https://private.example/", { private: true });
  const asleep = await openTab("https://later.example/");
  const now = Date.now();
  await dispatch({ type: "open", id: "agent", url: "https://agent.example/", agent: true, now },
    { type: "snooze", id: asleep, until: now + 60000, now });
  await activate(first);
  owners.value = { [second]: { at: now, instance: "other" } };
  const choices = () => switchableTabs().map(t => t.id);
  expect(choices()).toEqual([first]);
  owners.value = { [second]: { at: now - OWNER_TTL, instance: "other" } };
  expect(choices()).toEqual([first, second]);
  await activate(secret);
  expect(choices()).toEqual([secret]);
});

it("splits a background link without changing the source tab, and leaves a fresh tab if the last local tab moves", async () => {
  const open = vi.spyOn(browser, "openBrowserView").mockImplementation(() => {});
  const first = await openTab("https://one.example/");
  const source = await openTab("https://source.example/");
  const link = await openTab("https://link.example/", { after: source, activate: false });
  await splitTab(link);
  expect(open).toHaveBeenCalledWith(expect.objectContaining({ params: expect.objectContaining({ tabId: link }) }));
  expect(tabs.value.activeId).toBe(source);
  owners.value = { [first]: { at: Date.now(), instance: "left" }, [link]: { at: Date.now(), instance: "right" } };
  await splitTab(source);
  expect(tabs.value.tabs.find(t => t.id === tabs.value.activeId)?.url).toBe("mini://newtab");
});

it("reports a missing explicit split or pop-out without changing the move target", async () => {
  const show = vi.spyOn(browser, "openBrowserView").mockImplementation(() => {});
  const source = await openTab("mini://bookmarks", { activate: false });
  await splitTab(source);
  windowTab(source);
  const params = { tabId: source, adoptFrom: browser.viewInstance(), moveTab: true, reportMissingMove: true };
  expect(show.mock.calls).toEqual([
    [{ view: "main", slot: "pane", newInstance: true, params }],
    [{ view: "main", slot: "window", newInstance: true, params }],
  ]);
});

it("prefers the local tab after a close even when a different pane was more recently active", async () => {
  const local = await openTab("https://local.example/");
  const remote = await openTab("https://remote.example/");
  const id = await openTab("https://active.example/");
  const now = Date.now();
  await dispatch({ type: "activate", id: remote, now: now + 1 }, { type: "activate", id, now: now + 2 });
  owners.value = { [remote]: { at: now, instance: "right" } };
  await closeTab(id);
  expect(tabs.value.activeId).toBe(local);
});

it("leaves a local start page when only a different pane's tab remains", async () => {
  const remote = await openTab("https://remote.example/");
  const id = await openTab("https://active.example/");
  owners.value = { [remote]: { at: Date.now(), instance: "right" } };
  await closeTab(id);
  expect(tabs.value.tabs.find(t => t.id === tabs.value.activeId)?.url).toBe("mini://newtab");
  expect(tabs.value.tabs.some(t => t.id === remote)).toBe(true);
});

it("closes without offering Undo or overwriting an incomplete recently closed list", async () => {
  const older = { tabId: "t_saved", url: "mini://history", title: "History", closedAt: Date.now() };
  const incomplete = [older, { futureRecord: "keep without decoding" }];
  const previous = await browser.mini.kv.get(KV.closed);
  try {
    await browser.mini.kv.set(KV.closed, incomplete);
    const current = await openTab("mini://bookmarks");
    const toast = vi.fn();

    const offered = await closeTabWithUndo(current, { toast });
    expect(tabs.peek().tabs.some(t => t.id === current)).toBe(false);
    expect(await browser.mini.kv.get(KV.closed)).toEqual(incomplete);
    expect(offered).toBe(false);
    expect(toast).not.toHaveBeenCalled();

    await browser.mini.kv.set(KV.closed, [older]);
    const next = await openTab("mini://bookmarks");
    expect(await closeTabWithUndo(next, { toast })).toBe(true);
    expect(toast).toHaveBeenCalledTimes(1);
    expect(await browser.mini.kv.get(KV.closed)).toMatchObject([{ tabId: next }, { tabId: older.tabId }]);
  } finally {
    if (previous === undefined) await browser.mini.kv.delete(KV.closed);
    else await browser.mini.kv.set(KV.closed, previous);
  }
});

it.each(["selected sidebar Reopen", "selected Undo"] as const)(
  "does not discard closed history from a partial read during %s", async action => {
    const now = Date.now();
    const selected = { tabId: "t_selected", url: "mini://bookmarks", title: "Reviewed page", closedAt: now };
    const restoredSibling = { tabId: "t_recovered", url: "mini://history", title: "Only copy", closedAt: now - 1 };
    const unrelated = { tabId: "t_unrelated", url: "mini://settings", title: "Unrelated", closedAt: now - 2 };
    const partial = [selected, { futureRecord: "Keep this exact unreadable sibling" }, unrelated];
    const complete = [selected, restoredSibling, unrelated];
    const [id] = closedIds(complete);
    if (!id) throw new Error("Expected a fixture sidebar id");
    const sidebar = action === "selected sidebar Reopen";
    const activateReviewed = () => sidebar
      ? handleSidebarCommand("sidebar.activate", { id })
      : handleSidebarCommand("sidebar.action", { id: selected.tabId, action: "undoClose" });
    const store = browser.mini.kv;
    const put = store.set.bind(store);
    await put(KV.closed, partial);
    const original = tabs.peek();
    const writer = vi.spyOn(store, "set");
    const visibleBefore = closedTabsOn.peek();
    closedTabsOn.value = true;
    try {
      const rejected = await Promise.allSettled([activateReviewed(), activateReviewed()]);
      expect(await store.get(KV.closed), "a known selected tab must not delete its unreadable sibling").toEqual(partial);
      expect(rejected).toMatchObject([
        { status: "rejected", reason: { message: "Couldn’t read the complete closed tab list." } },
        { status: "rejected", reason: { message: "Couldn’t read the complete closed tab list." } },
      ]);
      expect(writer.mock.calls.filter(([key]) => key === KV.closed || key === KV.tabs)).toEqual([]);
      expect(tabs.peek()).toEqual(original);

      await put(KV.closed, complete);
      const retried = await Promise.allSettled([activateReviewed(), activateReviewed()]);
      expect(retried.filter(r => r.status === "fulfilled")).toEqual([{ status: "fulfilled", value: { ok: true, ids: [selected.tabId] } }]);
      expect(retried.filter(r => r.status === "rejected")).toHaveLength(1);
      expect(writer.mock.calls.filter(([key]) => key === KV.closed).map(([, value]) => value)).toEqual([[restoredSibling, unrelated]]);
      expect(tabs.peek().tabs.filter(t => t.id === selected.tabId)).toHaveLength(1);
      expect(tabs.peek().tabs.some(t => [restoredSibling.tabId, unrelated.tabId].includes(t.id))).toBe(false);
      expect(await store.get(KV.closed)).toEqual([restoredSibling, unrelated]);
    } finally { writer.mockRestore(); closedTabsOn.value = visibleBefore; await store.delete(KV.closed); }
  },
);

it("rechecks completeness before consuming the exact Undo row found by an earlier complete read", async () => {
  const selected = { tabId: "t_undo_selected", url: "mini://bookmarks", title: "Reviewed page", closedAt: 2 };
  const another = { tabId: "t_newly_closed", url: "mini://history", title: "Other pane", closedAt: 1 };
  const partial = [selected, { futureRecord: "Keep this exact unreadable sibling" }];
  const store = browser.mini.kv;
  await store.set(KV.closed, partial);
  const read = store.get.bind(store);
  let first = true;
  const reader = vi.spyOn(store, "get").mockImplementation(async (key, workspace) => {
    if (key === KV.closed && first) { first = false; return [selected, another]; }
    return read(key, workspace);
  });
  const writer = vi.spyOn(store, "set");
  try {
    const outcome = await Promise.allSettled([undoCloseTab(selected.tabId)]);
    expect(await read(KV.closed), "the mutation must use its own complete read").toEqual(partial);
    expect(outcome).toMatchObject([{ status: "rejected", reason: { message: "Couldn’t read the complete closed tab list." } }]);
    expect(reader.mock.calls.filter(([key]) => key === KV.closed)).toHaveLength(2);
    expect(writer.mock.calls.filter(([key]) => key === KV.closed || key === KV.tabs)).toEqual([]);
    expect(tabs.peek().tabs.some(t => t.id === selected.tabId)).toBe(false);
  } finally { reader.mockRestore(); writer.mockRestore(); await store.delete(KV.closed); }
});

it("reserves the closing tab before a same-turn reopen and ignores a repeated close", async () => {
  const id = await openTab("https://example.com/");
  const closing = closeTab(id);
  const duplicate = closeTab(id);
  const reopened = reopenClosedTab();
  expect(await duplicate).toBe(false);
  expect(await closing).toBe(true);
  expect((await reopened)?.tabId).toBe(id);
  expect(tabs.value.activeId).toBe(id);
  expect(await reopenClosedTab()).toBeNull();
});


it.each(["reopen", "undo"] as const)("restores the original group rather than its same-name neighbor on %s", async action => {
  const original = { id: "group-original", name: "Research", color: "#224477" };
  const neighbor = { id: "group-neighbor", name: original.name, color: "#aa6633" };
  await dispatch({ type: "createGroup", ...original }, { type: "createGroup", ...neighbor });
  const next = await openTab("mini://bookmarks", { group: neighbor.id });
  const closed = await openTab("mini://history", { group: original.id });
  expect(await closeTab(closed)).toBe(true);
  await dispatch({ type: "removeGroup", id: original.id });
  const keep = tabs.peek().tabs.find(t => t.id === next);
  expect(tabs.peek().groups).toEqual([{ ...neighbor, collapsed: false }]);

  const returned = action === "undo" ? await undoCloseTab(closed) : (await reopenClosedTab())?.tabId;
  expect(returned).toBe(closed);
  expect(tabs.peek().activeId).toBe(closed);
  expect(tabs.peek().tabs.find(t => t.id === closed)?.group).toBe(original.id);
  expect(tabs.peek().tabs.find(t => t.id === next)).toEqual(keep);
  expect(tabs.peek().groups).toEqual([{ ...neighbor, collapsed: false }, { ...original, collapsed: false }]);
  expect(await browser.mini.kv.get(KV.closed)).toEqual([]);
});

it("keeps newer metadata when reopening into the still-existing original group", async () => {
  const original = { id: "group-original", name: "Old label", color: "#224477" };
  await dispatch({ type: "createGroup", ...original });
  const closed = await openTab("mini://history", { group: original.id });
  expect(await closeTab(closed)).toBe(true);
  await dispatch({ type: "renameGroup", id: original.id, name: "Current label" }, { type: "toggleGroup", id: original.id });

  expect((await reopenClosedTab())?.tabId).toBe(closed);
  expect(tabs.peek().tabs.find(t => t.id === closed)?.group).toBe(original.id);
  expect(tabs.peek().groups).toEqual([{ ...original, name: "Current label", collapsed: true }]);
});

it("does not duplicate a group another pane restored before the reopen compare-and-swap", async () => {
  const original = { id: "group-original", name: "Saved label", color: "#224477" };
  const concurrent = { ...original, name: "Current label", color: "#aa6633", collapsed: true };
  await dispatch({ type: "createGroup", ...original });
  const closed = await openTab("mini://history", { group: original.id });
  expect(await closeTab(closed)).toBe(true);
  await dispatch({ type: "removeGroup", id: original.id });

  let attempts = 0;
  const expected = await browser.mini.kv.get<TabsState>(KV.tabs);
  if (!expected) throw new Error("Expected the standalone fixture tab store");
  const cap = browser.mini.cap.bind(browser.mini);
  const conditional = vi.spyOn(browser.mini, "cap").mockImplementation(async (name, op, args) => {
    if (name !== "storage.kv" || op !== "compareExchange" || !args || typeof args !== "object" ||
        !("key" in args) || args.key !== KV.tabs || !("replacement" in args) || !("expected" in args)) {
      return cap(name, op, args);
    }
    // Synthetic pane commits the same group under its exact id before first CAS.
    if (++attempts === 1) await browser.mini.kv.set(KV.tabs, { ...expected, groups: [concurrent], rev: expected.rev + 1 });
    const request = args as { expected: { value: unknown }; replacement: { value: unknown } };
    const live = await browser.mini.kv.get<TabsState>(KV.tabs);
    if (JSON.stringify(live) !== JSON.stringify(request.expected.value)) return { swapped: false };
    await browser.mini.kv.set(KV.tabs, request.replacement.value);
    return { swapped: true };
  });
  try {
    expect((await reopenClosedTab())?.tabId).toBe(closed);
    expect(attempts).toBe(2);
    expect(tabs.peek().tabs.find(t => t.id === closed)?.group).toBe(original.id);
    expect(tabs.peek().groups).toEqual([concurrent]);
    expect((await browser.mini.kv.get<TabsState>(KV.tabs))?.groups).toEqual([concurrent]);
  } finally { conditional.mockRestore(); }
});

it.each([
  { private: true, zoom: 1.75, expected: 1.75 },
  { private: true, zoom: 4, expected: 3 },
  { private: true, zoom: undefined, expected: 1 },
  { private: false, zoom: 1.75, expected: 1 },
])("duplicates only the allowed tab zoom (private: $private, source zoom: $zoom)", async ({ private: privateTab, zoom, expected }) => {
  const source = await openTab("mini://bookmarks", { private: privateTab });
  const ordinary = await openTab("mini://history");
  await dispatch({ type: "update", id: source, patch: { zoom } }, { type: "update", id: ordinary, patch: { zoom: 1.25 } });
  const sitePreference = { "zoom.fixture.invalid": 1.25 };
  await browser.mini.kv.set(KV.siteZoom, sitePreference);
  const write = vi.spyOn(browser.mini.kv, "set");
  if (!browser.mini.kv.compareExchange) throw new Error("expected fixture compare-and-swap");
  const swap = vi.spyOn(browser.mini.kv as Required<typeof browser.mini.kv>, "compareExchange");

  await handleSidebarCommand("sidebar.action", { id: source, action: "duplicate" });
  const copied = tabs.peek().tabs.find(t => t.id === tabs.peek().activeId);
  expect(copied?.id).not.toBe(source);
  expect(copied?.id).not.toBe(ordinary);
  expect(copied).toMatchObject({ url: "mini://bookmarks", private: privateTab, agent: false });
  expect(copied?.zoom ?? 1).toBe(expected);
  expect(tabs.peek().tabs.find(t => t.id === source)?.zoom).toBe(zoom);
  expect(tabs.peek().tabs.find(t => t.id === ordinary)?.zoom).toBe(1.25);
  if (privateTab) {
    const shared = await browser.mini.kv.get<TabsState>(KV.tabs);
    const local = await browser.mini.kv.get<TabsState>(KV.private);
    expect(shared?.tabs.some(t => t.id === copied?.id)).toBe(false);
    const stored = local?.tabs.find(t => t.id === copied?.id);
    expect(stored?.private).toBe(true);
    expect(stored?.zoom ?? 1).toBe(expected);
  }
  const blank = await newTab();
  expect(tabs.peek().tabs.find(t => t.id === blank)?.zoom).toBeUndefined();
  expect(await browser.mini.kv.get(KV.siteZoom)).toEqual(sitePreference);
  expect([...write.mock.calls, ...swap.mock.calls].some(([k]) => k === KV.siteZoom)).toBe(false);
});

it("keeps the colliding live tab unchanged when replaying the closed mute intent", async () => {
  const url = "https://quiet.fixture.invalid/";
  const id = await openTab(url);
  await setTabMuted(id, true);
  expect(await closeTab(id)).toBe(true);
  const saved = await browser.mini.kv.get<TabsState>(KV.tabs);
  if (!saved) throw new Error("Expected fixture tab storage");
  const sibling = { id, url, title: "New live fixture tab", private: false, agent: false, pinned: false, openedAt: 1, lastActive: 1, muted: false };
  const cap = browser.mini.cap.bind(browser.mini);
  let injected = false;
  const compare = vi.spyOn(browser.mini, "cap").mockImplementation(async (name, op, args) => {
    if (name !== "storage.kv" || op !== "compareExchange" || !args || typeof args !== "object" ||
        !("key" in args) || args.key !== KV.tabs || !("replacement" in args) || !("expected" in args)) {
      return cap(name, op, args);
    }
    if (!injected) {
      injected = true;
      await browser.mini.kv.set(KV.tabs, { ...saved, tabs: [...saved.tabs, sibling], rev: saved.rev + 1 });
    }
    const request = args as { expected: { value: unknown }; replacement: { value: unknown } };
    const live = await browser.mini.kv.get<TabsState>(KV.tabs);
    if (JSON.stringify(live) !== JSON.stringify(request.expected.value)) return { swapped: false };
    await browser.mini.kv.set(KV.tabs, request.replacement.value);
    return { swapped: true };
  });
  try {
    const [reopened] = await reopenClosed();
    expect(injected).toBe(true);
    expect(reopened?.id).toBeDefined();
    expect(reopened?.id).not.toBe(id);
    expect(tabs.peek().tabs.find(t => t.id === id)).toMatchObject(sibling);
    const stored = await browser.mini.kv.get<TabsState>(KV.tabs);
    expect(stored?.tabs.find(t => t.id === id)).toMatchObject(sibling);
    expect(stored?.tabs.find(t => t.id === reopened?.id)).toMatchObject({ url, muted: true });
  } finally { compare.mockRestore(); }
});

it.each(["muted", "default"] as const)("keeps the %s sound choice on a background Kin reopen", async sound => {
  const url = "mini://bookmarks";
  const id = await openTab(url);
  if (sound === "muted") await setTabMuted(id, true);
  const inFront = await openTab("mini://history");
  expect(await closeTab(id)).toBe(true);
  expect(await handleSidebarCommand("sidebar.action", { id, action: "kin:reopen" })).toMatchObject({ ok: true, ids: [id] });
  expect(tabs.peek().activeId).toBe(inFront);

  const reopened = tabs.peek().tabs.find(t => t.id === id);
  const stored = (await browser.mini.kv.get<TabsState>(KV.tabs))?.tabs.find(t => t.id === id);
  expect(reopened).toMatchObject({ id, url });
  expect(stored).toMatchObject({ id, url });
  if (sound === "muted") {
    expect(reopened?.muted).toBe(true);
    expect(stored?.muted).toBe(true);
  } else {
    expect(reopened).not.toHaveProperty("muted");
    expect(stored).not.toHaveProperty("muted");
  }
});

it("reopens an older closed tab entry without adding mute intent", async () => {
  const id = "t_fixture_legacy_unmuted";
  await browser.mini.kv.set(KV.closed, [{ tabId: id, url: "https://quiet.fixture.invalid/", title: "Old fixture", closedAt: Date.now() }]);
  expect((await reopenClosedTab())?.tabId).toBe(id);
  expect(tabs.peek().tabs.find(t => t.id === id)).not.toHaveProperty("muted");
});
