import { describe, expect, it } from "vitest";
import { keepProjectTabs, openedWords, PAGES_AT_ONCE, parsePagesAsk, planPages, PROJECT_TABS_CAP, projectTabOf, readProjectTabs, recordOf, savedProjectTabs, withOpenNeighbour, type ProjectTab } from "./projectTabs";

const rec = (tabId: string, x: Partial<ProjectTab> = {}): ProjectTab => ({ tabId, url: `https://${tabId}.example/`, title: tabId, closedAt: 10, ...x });
const asked = (id: string) => ({ id, url: `https://${id}.example/`, title: id });
const tab = (id: string, x: object = {}) => ({ id, url: `https://${id}.example/`, title: id, private: false, agent: false, pinned: false, lastActive: 1, ...x }) as never;

describe("the list", () => {
  it("keeps an address as a project does, and only a web page with a tab id", () => {
    expect(projectTabOf({ url: "https://me:pw@a.example/x?q=1&access_token=s#t=9", title: "A", closedAt: 1, tabId: "t1", pinned: true, home: { url: "https://a.example/?token=s", title: "A" } }))
      .toEqual({ url: "https://a.example/x?q=1", title: "A", closedAt: 1, tabId: "t1", pinned: true, home: { url: "https://a.example/", title: "A" } });
    expect(projectTabOf({ url: "mini://history", title: "H", closedAt: 1, tabId: "t1" })).toBeNull();
    expect(projectTabOf({ url: "https://a.example/", title: "A", closedAt: 1 })).toBeNull();
  });
  it("holds one for each tab, newest first, and drops the oldest past the cap", () => {
    const many = Array.from({ length: PROJECT_TABS_CAP }, (_, i) => rec(`t${i}`, { closedAt: i + 1 }));
    const next = keepProjectTabs(keepProjectTabs([], many), [rec("t5", { closedAt: 9999 }), rec("new", { closedAt: 9998 })]);
    expect(next).toHaveLength(PROJECT_TABS_CAP);
    expect(next.slice(0, 2).map((r) => r.tabId)).toEqual(["t5", "new"]);
    expect(next.filter((r) => r.tabId === "t5")).toHaveLength(1);
    expect(next.some((r) => r.tabId === "t0")).toBe(false);
  });
  it("reads back what it wrote, leaves out what does not read, and does not touch a newer one", () => {
    const list = [rec("a", { lastActive: 4, scroll: { x: 0, y: 7 }, profile: "project-birch", group: { id: "g", name: "G", color: "#111111" }, before: ["b"] })];
    expect(readProjectTabs(JSON.parse(JSON.stringify(savedProjectTabs(list))))).toEqual({ list, keep: false });
    expect(readProjectTabs({ v: 1, tabs: [null, 3, { url: "file:///x", tabId: "f", closedAt: 1 }, { url: "https://x.example/", tabId: "<b>", closedAt: 1 }, rec("a"), rec("a")] }).list.map((r) => r.tabId)).toEqual(["a"]);
    for (const odd of [{ v: 2, tabs: [] }, [], "x", { v: 1 }]) expect(readProjectTabs(odd)).toEqual({ list: [], keep: true });
    expect(readProjectTabs(undefined)).toEqual({ list: [], keep: false });
  });
  it("names an open neighbour when every tab a place names has closed too", () => {
    const full = Array.from({ length: 20 }, (_, i) => `c${i}`);
    expect(withOpenNeighbour(full, ["x", "y"])).toEqual([...full.slice(0, 19), "x"]);
    expect(withOpenNeighbour(["c1"], ["x"])).toEqual(["c1"]);
    expect(withOpenNeighbour([...full.slice(0, 19), "y"], ["x", "y"])?.at(-1)).toBe("y");
  });
});

describe("what to open", () => {
  it("takes the record of the last close; of one close the project's place and the ring's whole address", () => {
    const mine = rec("a", { before: ["b"] });
    expect(recordOf("a", [mine], [{ ...rec("a"), url: "https://a.example/?state=1" }])).toMatchObject({ url: "https://a.example/?state=1", before: ["b"] });
    expect(recordOf("a", [mine], [rec("a", { closedAt: 11, url: "https://later.example/" })])?.url).toBe("https://later.example/");
    expect(recordOf("a", [rec("a", { closedAt: 12 })], [rec("a", { closedAt: 11, url: "https://old.example/" })])?.url).toBe("https://a.example/");
    expect(recordOf("a", [], [{ ...rec("a"), url: "mini://history" }])).toBeNull();
  });
  it("brings the one used last to the front, else the first, else the one asked for", () => {
    const state = { tabs: [tab("z")] };
    const kept = [rec("a", { lastActive: 5 }), rec("b", { lastActive: 9 })];
    expect(planPages({ pages: [asked("a"), asked("b")] }, state, kept, []).front).toBe("b");
    expect(planPages({ pages: [asked("a"), asked("b")] }, state, [], []).front).toBe("a");
    expect(planPages({ pages: [asked("a"), asked("b")], front: "a" }, state, kept, []).front).toBe("a");
    expect(planPages({ pages: [asked("z")] }, state, [], [])).toMatchObject({ open: [], front: null });
  });
  it("does not take a private or an Agent's tab for the page", () => {
    const state = { tabs: [tab("p", { url: "https://a.example/", private: true }), tab("g", { url: "https://a.example/", agent: true })] };
    expect(planPages({ pages: [asked("a")] }, state, [], []).open).toHaveLength(1);
  });
  it("survives records that name each other", () => {
    const kept = [rec("a", { before: ["b"] }), rec("b", { before: ["a"] })];
    expect(planPages({ pages: [asked("a"), asked("b")] }, { tabs: [] }, kept, []).open).toHaveLength(2);
  });
});

it("reads only an ask that reads", () => {
  expect(parsePagesAsk({ workspace: "w", pages: [asked("a"), asked("a"), { id: "x", url: "javascript:1" }, null] })).toEqual({ workspace: "w", pages: [asked("a")] });
  expect(parsePagesAsk({ workspace: "w", pages: Array.from({ length: 99 }, (_, i) => asked(`t${i}`)) })?.pages).toHaveLength(PAGES_AT_ONCE);
  for (const odd of [null, {}, { pages: [asked("a")] }, { workspace: "w", pages: [] }]) expect(parsePagesAsk(odd)).toBeNull();
});
it("says how many", () => {
  expect(openedWords(1)).toBe("Opened 1 page.");
  expect(openedWords(60, 2)).toBe("Opened 60 pages. 2 more are still in the project.");
});
