import { expect, it } from "vitest";
import { RECENT_LIMIT, recentTabs, openSwitcher, stepSwitcher } from "./recentTabs";
import type { Tab } from "./types";

const tab = (id: string, lastActive: number): Tab => ({ id, url: `https://${id}.example/`, title: id, lastActive } as Tab);
const ids = (list: readonly Tab[]) => list.map(t => t.id);

it("lists the current tab first and the rest by when they were last in front, newest first", () => {
  const list = [tab("a", 1), tab("b", 5), tab("c", 3), tab("d", 9)];
  expect(ids(recentTabs(list, "c"))).toEqual(["c", "d", "b", "a"]);
});

it("keeps strip order between tabs last in front at the same moment", () => {
  const list = [tab("a", 4), tab("b", 4), tab("c", 4)];
  expect(ids(recentTabs(list, "c"))).toEqual(["c", "a", "b"]);
});

it("stops at five rows, the current tab included", () => {
  expect(RECENT_LIMIT).toBe(5);
  const list = Array.from({ length: 9 }, (_, i) => tab(`t${i}`, i));
  const rows = recentTabs(list, "t0");
  expect(rows).toHaveLength(5);
  expect(ids(rows)).toEqual(["t0", "t8", "t7", "t6", "t5"]);
});

it("lists the most recent tabs when the current one is not among the candidates", () => {
  expect(ids(recentTabs([tab("a", 1), tab("b", 2)], "gone"))).toEqual(["b", "a"]);
  expect(ids(recentTabs([tab("a", 1), tab("b", 2)], null))).toEqual(["b", "a"]);
});

it("does not change the list it is given", () => {
  const list = [tab("a", 1), tab("b", 2)];
  recentTabs(list, "a");
  expect(ids(list)).toEqual(["a", "b"]);
});

it("opens on the previous tab, and on the oldest row when going back", () => {
  const rows = recentTabs([tab("a", 1), tab("b", 2), tab("c", 3)], "a");
  expect(openSwitcher(rows, "a", false)).toEqual({ ids: ["a", "c", "b"], index: 1 });
  expect(openSwitcher(rows, "a", true)).toEqual({ ids: ["a", "c", "b"], index: 2 });
});

it("does not open with fewer than two tabs to switch between", () => {
  expect(openSwitcher([], null, false)).toBeNull();
  expect(openSwitcher([tab("a", 1)], "a", false)).toBeNull();
});

it("opens on the first row when the current tab is not in the list", () => {
  expect(openSwitcher(recentTabs([tab("a", 1), tab("b", 2)], "gone"), "gone", false)).toEqual({ ids: ["b", "a"], index: 0 });
});

it("steps through the rows and wraps at both ends", () => {
  const s = { ids: ["a", "b", "c"], index: 1 };
  expect(stepSwitcher(s, false).index).toBe(2);
  expect(stepSwitcher({ ...s, index: 2 }, false).index).toBe(0);
  expect(stepSwitcher({ ...s, index: 0 }, true).index).toBe(2);
  expect(stepSwitcher(s, true).index).toBe(0);
  expect(stepSwitcher({ ids: ["a"], index: 0 }, false).index).toBe(0);
});
