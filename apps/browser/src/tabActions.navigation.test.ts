import { afterEach, beforeEach, expect, it, vi } from "vitest";
import * as browser from "./mini";
import { owners } from "./pages";
import { boot, dispatch, tabs } from "./state";
import { activate, closeTab, newTab, openTab, reopenClosedTab, splitTab, switchableTabs } from "./tabActions";
import { OWNER_TTL } from "./core/ownership";
import { KV, type TabsState } from "./core/types";
import { handleSidebarCommand } from "./sidebar";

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
