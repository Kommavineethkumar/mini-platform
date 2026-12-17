import { afterEach, beforeEach, expect, it, vi } from "vitest";
import * as browser from "./mini";
import { owners } from "./pages";
import { boot, dispatch, tabs } from "./state";
import { closeImportedTabs, openImportedTabs, openTab } from "./tabActions";

beforeEach(async () => {
  localStorage.clear();
  await browser.ready();
  await boot({ wipePrivate: false });
  owners.value = {};
});
afterEach(() => vi.restoreAllMocks());

const urls = () => tabs.value.tabs.map((t) => t.url);

it("openImportedTabs opens everything in one write, asleep, in the new-tab profile, and returns the ids", async () => {
  const first = await openTab("https://first.example/");
  const spy = vi.spyOn(browser.mini.kv, "set");
  const { ids } = await openImportedTabs([
    { url: "https://a.example/", title: "A", pinned: true },
    { url: "https://b.example/", title: "B", pinned: false },
  ]);
  expect(ids).toHaveLength(2);
  const opened = tabs.value.tabs.filter((t) => ids.includes(t.id));
  expect(opened.map((t) => [t.url, t.title, t.pinned, !!t.sleeping])).toEqual([
    ["https://a.example/", "A", true, true],
    ["https://b.example/", "B", false, true],
  ]);
  expect(tabs.value.activeId).toBe(first);
  expect(opened.map((t) => t.profile)).toEqual(opened.map(() => tabs.value.tabs.find((t) => t.id === first)?.profile));
  expect(spy.mock.calls.filter(([k]) => k === "tabs").length).toBeLessThanOrEqual(1);
});

it("openImportedTabs returns no ids for an empty list and writes nothing", async () => {
  const spy = vi.spyOn(browser.mini.kv, "set");
  const before = urls();
  expect((await openImportedTabs([])).ids).toEqual([]);
  expect(urls()).toEqual(before);
  expect(spy).not.toHaveBeenCalled();
});

it("closeImportedTabs closes pinned imported tabs too but not a private or agent tab", async () => {
  const { ids } = await openImportedTabs([
    { url: "https://a.example/", title: "A", pinned: true },
    { url: "https://b.example/", title: "B", pinned: false },
  ]);
  const secret = await openTab("https://private.example/", { private: true });
  await dispatch({ type: "open", id: "agent1", url: "https://agent.example/", agent: true, now: Date.now() });
  await closeImportedTabs([...ids, secret, "agent1"]);
  const left = urls();
  expect(left).not.toContain("https://a.example/");
  expect(left).not.toContain("https://b.example/");
  expect(left).toContain("https://private.example/");
  expect(left).toContain("https://agent.example/");
});

it("openImportedTabs skips a page that became open after the file was read", async () => {
  await openTab("https://already.example/");
  const { ids } = await openImportedTabs([
    { url: "https://already.example/", title: "Same", pinned: false },
    { url: "https://new.example/", title: "New", pinned: false },
  ]);
  expect(ids).toHaveLength(1);
  expect(urls().filter((u) => u === "https://already.example/")).toHaveLength(1);
  expect(urls()).toContain("https://new.example/");
});
