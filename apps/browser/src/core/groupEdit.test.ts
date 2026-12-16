import { describe, expect, it } from "vitest";
import { dissolveConflict, planGroupEdits } from "./groupEdit";
import { MAX_GROUP_NAME } from "./groupName";
import { emptyTabs, tabsReducer as r } from "./tabs";
import type { TabsState } from "./types";

const open = (s: TabsState, id: string) => r(s, { type: "open", id, url: `https://${id}.example/`, now: 1000 });

/** Three groups: Research (a, b; blue), Reading (c; green) and Trips (d; pink); tab e is ungrouped. */
const world = (): TabsState => {
  let s = emptyTabs();
  for (const id of ["a", "b", "c", "d", "e"]) s = open(s, id);
  s = r(s, { type: "createGroup", id: "g1", name: "Research", tabId: "a", color: "#2f6fe4" });
  s = r(s, { type: "setGroup", id: "b", group: "g1" });
  s = r(s, { type: "createGroup", id: "g2", name: "Reading", tabId: "c", color: "#178542" });
  return r(s, { type: "createGroup", id: "g3", name: "Trips", tabId: "d", color: "#c2477d" });
};
const nameOf = (s: TabsState, id: string) => s.groups.find((g) => g.id === id)?.name;

describe("planGroupEdits", () => {
  it("renames a group and clears autoNamed", () => {
    let s = world();
    s = r(s, { type: "createGroup", id: "g4", name: "Github", tabId: "e", autoNamed: true });
    const out = planGroupEdits(s, { edit: [{ group: "  github ", name: "Code review" }] });
    expect(nameOf(out.state, "g4")).toBe("Code review");
    expect(out.state.groups.find((g) => g.id === "g4")?.autoNamed).toBeUndefined();
    expect(out.edited.renamed).toEqual([{ from: "Github", to: "Code review" }]);
    expect(out.skipped).toEqual([]);
  });

  it("cleans a new name: invisible characters, direction marks, 40 characters, never splitting an emoji", () => {
    const hidden = planGroupEdits(world(), { edit: [{ group: "Research", name: "Trip\u200b \u202eplan\u2066ning" }] });
    expect(nameOf(hidden.state, "g1")).toBe("Trip planning");
    const long = planGroupEdits(world(), { edit: [{ group: "Research", name: `${"x".repeat(39)}😀😀` }] });
    const cut = nameOf(long.state, "g1") ?? "";
    expect(Array.from(cut)).toHaveLength(MAX_GROUP_NAME);
    expect(cut).toBe(`${"x".repeat(39)}😀`);
    expect(cut).not.toMatch(/[\ud800-\udbff](?![\udc00-\udfff])/);
  });

  it("refuses a name another group has, and a name that is empty after cleaning", () => {
    const out = planGroupEdits(world(), { edit: [{ group: "Research", name: "reading" }, { group: "Trips", name: " \u200b\u202e " }] });
    expect(out.skipped).toEqual([{ group: "Research", reason: "name_taken" }, { group: "Trips", reason: "bad_name" }]);
    expect(nameOf(out.state, "g1")).toBe("Research");
    expect(nameOf(out.state, "g3")).toBe("Trips");
  });

  it("lets a group change only the letter case of its own name", () => {
    const out = planGroupEdits(world(), { edit: [{ group: "Research", name: "RESEARCH" }] });
    expect(nameOf(out.state, "g1")).toBe("RESEARCH");
    expect(out.skipped).toEqual([]);
  });

  it("skips an unknown group and a name two groups share", () => {
    let s = world();
    s = r(s, { type: "createGroup", id: "g4", name: "reading", tabId: "e" });
    const out = planGroupEdits(s, { edit: [{ group: "Nope", name: "X" }, { group: "READING", color: "green" }], dissolve: ["Missing", "Reading"] });
    expect(out.skipped).toEqual([
      { group: "Nope", reason: "no_such_group" },
      { group: "READING", reason: "ambiguous_name" },
      { group: "Missing", reason: "no_such_group" },
      { group: "Reading", reason: "ambiguous_name" },
    ]);
    expect(out.state).toBe(s);
  });

  it("recolours by name and by #rrggbb, and reports a bad colour while still applying the rename", () => {
    const out = planGroupEdits(world(), {
      edit: [{ group: "Research", color: "Green" }, { group: "Reading", color: "#AABBCC" }, { group: "Trips", name: "Holidays", color: "teal" }],
    });
    expect(out.state.groups.map((g) => g.color)).toEqual(["#178542", "#AABBCC", "#c2477d"]);
    expect(nameOf(out.state, "g3")).toBe("Holidays");
    expect(out.edited.recoloured).toEqual([{ group: "Research", color: "green" }, { group: "Reading", color: "#AABBCC" }]);
    expect(out.edited.renamed).toEqual([{ from: "Trips", to: "Holidays" }]);
    expect(out.skipped).toEqual([{ group: "Trips", reason: "bad_color" }]);
  });

  it("dissolves a group and keeps its tabs, including a snoozed one, ungrouped and open", () => {
    let s = world();
    s = r(s, { type: "setGroup", id: "e", group: "g1" });
    s = { ...s, tabs: s.tabs.map((t) => (t.id === "b" ? { ...t, snoozedUntil: 99_999 } : t)) };
    const out = planGroupEdits(s, { dissolve: ["research"] });
    expect(out.state.groups.map((g) => g.name)).toEqual(["Reading", "Trips"]);
    expect(out.state.tabs).toHaveLength(s.tabs.length);
    for (const id of ["a", "b", "e"]) expect(out.state.tabs.find((t) => t.id === id)?.group).toBeNull();
    expect(out.state.tabs.find((t) => t.id === "b")?.snoozedUntil).toBe(99_999);
    expect(out.state.tabs.find((t) => t.id === "c")?.group).toBe("g2");
    expect(out.edited.dissolved).toEqual([{ group: "Research", tabs: 3 }]);
  });

  it("can edit a group that the same call just made", () => {
    const made = r(world(), { type: "createGroup", id: "g9", name: "Fresh", tabId: "e" });
    const out = planGroupEdits(made, { edit: [{ group: "fresh", name: "Brand new", color: "orange" }] });
    expect(nameOf(out.state, "g9")).toBe("Brand new");
    expect(out.state.groups.find((g) => g.id === "g9")?.color).toBe("#d9822b");
  });

  it("an edit that renames a group applies before a dissolve of the new name is looked up, so the old name is gone", () => {
    const out = planGroupEdits(world(), { edit: [{ group: "Research", name: "Plans" }], dissolve: ["Research"] });
    expect(out.skipped).toEqual([{ group: "Research", reason: "no_such_group" }]);
  });

  it("a no-change plan returns the same state object", () => {
    const s = world();
    expect(planGroupEdits(s, {}).state).toBe(s);
    expect(planGroupEdits(s, { edit: [], dissolve: [] }).state).toBe(s);
    const same = planGroupEdits(s, { edit: [{ group: "Research", name: "Research", color: "blue" }, { group: "Reading", color: "#178542" }] });
    expect(same.state).toBe(s);
    expect(same.edited).toEqual({ renamed: [], recoloured: [], dissolved: [] });
    expect(same.skipped).toEqual([]);
  });
});

describe("dissolveConflict", () => {
  it("rejects dissolving a group the same call fills or edits", () => {
    expect(dissolveConflict({ filled: ["Research"], edit: [], dissolve: [" research "] })).toBe("research");
    expect(dissolveConflict({ filled: [], edit: [{ group: "Reading", name: "R" }], dissolve: ["READING"] })).toBe("READING");
    expect(dissolveConflict({ filled: ["A"], edit: [{ group: "B", color: "blue" }], dissolve: ["C"] })).toBeNull();
    expect(dissolveConflict({ filled: [], edit: [], dissolve: [] })).toBeNull();
  });
});
