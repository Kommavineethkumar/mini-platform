import { afterEach, beforeEach, expect, it, vi } from "vitest";
import * as browser from "./mini";
import { owners } from "./pages";
import { boot, dispatch, tabs } from "./state";
import { openFolderAsGroup, openTab } from "./tabActions";

beforeEach(async () => {
  localStorage.clear();
  await browser.ready();
  await boot({ wipePrivate: false });
  owners.value = {};
});
afterEach(() => vi.restoreAllMocks());

const A = "https://a.example/", B = "https://b.example/", C = "https://c.example/";

it("opens the pages as one new group named after the folder, in order, with the current tab left in front", async () => {
  const first = await openTab("https://first.example/");
  const spy = vi.spyOn(browser.mini.kv, "set");
  const { opened, name } = await openFolderAsGroup({ name: "Trip", urls: [A, B, C], viewerId: first });
  expect(opened).toBe(3);
  expect(name).toBe("Trip");
  const group = tabs.value.groups.find((g) => g.name === "Trip");
  expect(group).toBeTruthy();
  const inGroup = tabs.value.tabs.filter((t) => t.group === group?.id);
  expect(inGroup.map((t) => t.url)).toEqual([A, B, C]);
  expect(tabs.value.tabs.at(-1)?.url).toBe(C);
  expect(tabs.value.activeId).toBe(first);
  expect(spy.mock.calls.filter(([k]) => k === "tabs").length).toBeLessThanOrEqual(1);
});

it("gives the group a free name when the folder name is taken", async () => {
  await openFolderAsGroup({ name: "Trip", urls: [A, B] });
  expect((await openFolderAsGroup({ name: "Trip", urls: [C, "https://d.example/"] })).name).toBe("Trip 2");
  expect(tabs.value.groups.map((g) => g.name)).toEqual(["Trip", "Trip 2"]);
});

it("calls a blank folder name Group", async () => {
  await openFolderAsGroup({ name: "  ", urls: [A, B] });
  expect(tabs.value.groups.map((g) => g.name)).toEqual(["Group"]);
});

it("opens fewer than two usable pages as nothing and writes nothing", async () => {
  const spy = vi.spyOn(browser.mini.kv, "set");
  expect((await openFolderAsGroup({ name: "Trip", urls: [A] })).opened).toBe(0);
  expect((await openFolderAsGroup({ name: "Trip", urls: [A, "javascript:alert(1)"] })).opened).toBe(0);
  expect(tabs.value.groups).toEqual([]);
  expect(spy).not.toHaveBeenCalled();
});

it("opens at most 20 pages and leaves addresses that are not web pages out", async () => {
  const many = Array.from({ length: 25 }, (_, i) => `https://p${i}.example/`);
  const { opened } = await openFolderAsGroup({ name: "Big", urls: ["about:blank", ...many] });
  expect(opened).toBe(20);
  const group = tabs.value.groups.find((g) => g.name === "Big");
  expect(tabs.value.tabs.filter((t) => t.group === group?.id).map((t) => t.url)).toEqual(many.slice(0, 20));
});

it("skips a page the group would hold twice", async () => {
  const { opened } = await openFolderAsGroup({ name: "Trip", urls: [A, A, B] });
  expect(opened).toBe(2);
});

it("opens the pages in the profile of the tab the page is shown in", async () => {
  const viewer = await openTab("https://viewer.example/", { profile: "project-x" });
  await openFolderAsGroup({ name: "Trip", urls: [A, B], viewerId: viewer });
  const group = tabs.value.groups.find((g) => g.name === "Trip");
  expect(tabs.value.tabs.filter((t) => t.group === group?.id).map((t) => t.profile)).toEqual(["project-x", "project-x"]);
});

it("keeps the group's tabs out of private mode and leaves existing tabs alone", async () => {
  const before = await openTab("https://before.example/");
  await dispatch({ type: "activate", id: before, now: Date.now() });
  await openFolderAsGroup({ name: "Trip", urls: [A, B] });
  const group = tabs.value.groups.find((g) => g.name === "Trip");
  expect(tabs.value.tabs.filter((t) => t.group === group?.id).every((t) => !t.private && !t.agent)).toBe(true);
  expect(tabs.value.tabs.find((t) => t.id === before)?.group ?? null).toBeNull();
});
