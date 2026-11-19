import { describe, expect, it } from "vitest";
import { groupByKind, pinCommandTitleMatch, rankItems, scoreItem, type PaletteItem } from "./rank";

const it_ = (id: string, kind: PaletteItem["kind"], title: string, sub?: string, keywords?: string[]): PaletteItem => ({ id, kind, title, sub, keywords });
const items = [
  it_("a1", "action", "Start a terminal session", "terminal.start.v2"),
  it_("a2", "action", "List terminal panes", "terminal.panes.v2"),
  it_("a3", "action", "Create a note", "notes.create.v1"),
  it_("p1", "app", "Terminal", "dev.mini.terminal"),
  it_("p2", "app", "Notes"),
  it_("v1", "view", "Notes · Main"),
  it_("s1", "setting", "Terminal: default shell", "settings › terminal"),
  it_("s2", "setting", "Appearance", "settings", ["theme", "dark", "light"]),
];

describe("palette ranking", () => {
  it("prefix beats substring, exact beats prefix", () => {
    const r = rankItems(items, "terminal");
    expect(r[0]!.id).toBe("p1"); // exact title
    expect(r.slice(0, 4).map((x) => x.id)).toEqual(expect.arrayContaining(["a1", "a2", "s1"]));
  });
  it("requires every token to match", () => {
    expect(rankItems(items, "start term").map((x) => x.id)).toEqual(["a1"]);
    expect(rankItems(items, "start zzz")).toEqual([]);
  });
  it("matches ids, keywords and fuzzy subsequences", () => {
    expect(rankItems(items, "notes.create")[0]!.id).toBe("a3");
    expect(rankItems(items, "theme")[0]!.id).toBe("s2");
    expect(rankItems(items, "tmsn").map((x) => x.id)).toContain("a1");
  });
  it("is case and accent insensitive", () => {
    expect(rankItems(items, "TERMINAL")[0]!.id).toBe("p1");
    expect(scoreItem(it_("x", "app", "Café"), "cafe")).toBeGreaterThan(0);
  });
  it("scopes restrict the kinds", () => {
    expect(rankItems(items, "terminal", "apps").map((x) => x.id)).toEqual(["p1"]);
    expect(rankItems(items, "", "settings").map((x) => x.id)).toEqual(["s1", "s2"]);
    expect(rankItems(items, "note", "actions").map((x) => x.id)).toEqual(["a3"]);
  });
  it("empty query keeps order, grouped by kind and capped", () => {
    const many = Array.from({ length: 10 }, (_, i) => it_(`a${i}`, "action", `Action ${i}`));
    expect(rankItems([...many, it_("p", "app", "App")], "").map((x) => x.id)).toEqual(["a0", "a1", "a2", "a3", "a4", "a5", "p"]);
    expect(rankItems(many, "", "actions")).toHaveLength(10);
  });
  it("ties break by kind order then original order", () => {
    const r = rankItems([it_("s", "setting", "Notes"), it_("a", "app", "Notes")], "notes");
    expect(r.map((x) => x.id)).toEqual(["a", "s"]);
  });
  it("groups for display", () => {
    expect(groupByKind(rankItems(items, "")).map((g) => g.title)).toEqual(["Actions", "Apps", "Views", "Settings"]);
  });

  it("puts a command whose title the query spells out ahead of fuzzy action matches", () => {
    const items: PaletteItem[] = [
      // An action whose words happen to match every token (its description, as real ones carry).
      { id: "action:agent.delegate.v1", kind: "action", title: "Hand a sub-task to a fresh agent", sub: "agent.delegate.v1", keywords: ["revert", "layout", "to", "original"] },
      { id: "action:agent.bot.state.v1", kind: "action", title: "Read or update bot state", sub: "agent.bot.state.v1" },
      { id: "page:layouts", kind: "view", title: "Layouts" },
      { id: "command:layoutEdit.revert", kind: "view", title: "Revert layout to original", sub: "Turn My layout off; your edits are kept" },
    ];
    const first = (q: string) => pinCommandTitleMatch(groupByKind(rankItems(items, q)), q).flatMap((g) => g.items)[0]?.id;
    // (without the pin the Actions section leads: Enter would run an agent action)
    expect(groupByKind(rankItems(items, "Revert layout to original")).flatMap((g) => g.items)[0]?.kind).toBe("action");
    expect(first("Revert layout to original")).toBe("command:layoutEdit.revert");
    expect(first("revert layout")).toBe("command:layoutEdit.revert");
    // Short or non-title queries keep the usual order.
    const plain = groupByKind(rankItems(items, "rev"));
    expect(pinCommandTitleMatch(plain, "rev")).toBe(plain);
    const other = groupByKind(rankItems(items, "agent"));
    expect(pinCommandTitleMatch(other, "agent")).toBe(other);
  });
});
