// Frecency: what a person uses often rises among similar matches, and never beats a better match.
import { describe, expect, it } from "vitest";
import { FRECENCY_MAX, frecencyBoost, groupByKind, KIND_ORDER, KIND_TITLE, rankItems, recentItems, scoreItem, usageCounts, type PaletteItem } from "./rank";

const it_ = (id: string, kind: PaletteItem["kind"], title: string, sub?: string): PaletteItem => ({ id, kind, title, sub });
const items = [
  it_("action:terminal.start.v2", "action", "Start a terminal session", "terminal.start.v2"),
  it_("action:terminal.panes.v2", "action", "List terminal panes", "terminal.panes.v2"),
  it_("app:dev.mini.terminal", "app", "Terminal", "dev.mini.terminal"),
  it_("app:dev.mini.notes", "app", "Notes"),
  it_("app:dev.mini.files", "app", "Files"),
];

describe("frecency", () => {
  it("grows with the logarithm of the count and stops at the cap", () => {
    expect(frecencyBoost(undefined)).toBe(0);
    expect(frecencyBoost(0)).toBe(0);
    expect(frecencyBoost(-3)).toBe(0);
    expect(frecencyBoost(1)).toBe(3);
    expect(frecencyBoost(3)).toBe(6);
    expect(frecencyBoost(7)).toBe(9);
    expect(frecencyBoost(15)).toBe(FRECENCY_MAX);
    expect(frecencyBoost(100000)).toBe(FRECENCY_MAX);
  });
  it("reads the host's counters as palette item ids", () => {
    const u = usageCounts({ apps: [{ app: "dev.mini.notes", opens: 4, actions: [{ action: "notes.search.v1", count: 9 }, { action: "notes.create.v1", count: 0 }] }, { app: "dev.mini.files", opens: 0 }] });
    expect([...u]).toEqual([["app:dev.mini.notes", 4], ["action:notes.search.v1", 9]]);
    expect(usageCounts(null).size).toBe(0);
    expect(usageCounts({}).size).toBe(0);
  });
  it("lifts the more used of two equal matches", () => {
    expect(rankItems(items, "terminal", "actions").map((i) => i.id)).toEqual(["action:terminal.start.v2", "action:terminal.panes.v2"]);
    const usage = new Map([["action:terminal.panes.v2", 7]]);
    expect(rankItems(items, "terminal", "actions", 6, usage).map((i) => i.id)).toEqual(["action:terminal.panes.v2", "action:terminal.start.v2"]);
    expect(scoreItem(items[1]!, "terminal", usage) - scoreItem(items[1]!, "terminal")).toBe(9);
  });
  it("never beats a better match", () => {
    const usage = new Map([["action:terminal.panes.v2", 100000]]);
    expect(rankItems(items, "terminal", "all", 6, usage)[0]!.id).toBe("app:dev.mini.terminal");
  });
  it("does not make something match that did not", () => {
    const usage = new Map([["app:dev.mini.notes", 50]]);
    expect(scoreItem(items[3]!, "terminal", usage)).toBe(0);
    expect(rankItems(items, "terminal", "all", 6, usage).map((i) => i.id)).not.toContain("app:dev.mini.notes");
  });
  it("lists the most used first before anything is typed", () => {
    const usage = new Map([["app:dev.mini.files", 9], ["app:dev.mini.notes", 2], ["action:terminal.panes.v2", 2], ["app:gone", 99]]);
    expect(recentItems(items, usage).map((i) => i.id)).toEqual(["app:dev.mini.files", "action:terminal.panes.v2", "app:dev.mini.notes"]);
    expect(recentItems(items, usage, 1).map((i) => i.id)).toEqual(["app:dev.mini.files"]);
    expect(recentItems(items, undefined)).toEqual([]);
    expect(recentItems(items, new Map())).toEqual([]);
  });
});

describe("the omni-search kinds", () => {
  it("have a title and a place in the order, after the shell's own results and before the agent", () => {
    for (const k of ["note", "file", "task", "recipe", "bot"] as const) {
      expect(KIND_TITLE[k]).toBeTruthy();
      expect(KIND_ORDER.indexOf(k)).toBeGreaterThan(KIND_ORDER.indexOf("chat"));
      expect(KIND_ORDER.indexOf(k)).toBeLessThan(KIND_ORDER.indexOf("agent"));
    }
    expect(new Set(KIND_ORDER).size).toBe(KIND_ORDER.length);
  });
  it("group under their own headings and stay out of the scoped lists", () => {
    const mixed = [it_("n", "note", "Roadmap"), it_("b", "bot", "Roadmap bot"), it_("f", "file", "roadmap.md"), it_("a", "action", "Roadmap")];
    expect(groupByKind(mixed).map((g) => g.title)).toEqual(["Actions", "Notes", "Files", "Bots"]);
    expect(rankItems(mixed, "roadmap", "actions").map((i) => i.id)).toEqual(["a"]);
  });
});
