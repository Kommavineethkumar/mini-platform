// Flow TAB-05, "Make a stack…": the person names a stack and picks its tabs; the Browser makes the group under that name and
// answers its id, and the kin Undo takes it away only while it still holds exactly those tabs.
import { describe, expect, it } from "vitest";
import { KIN_UNSTACK_ACTION, MAKE_STACK_ACTION, MAX_STACK_NAME, buildEntries, planCommand } from "./sidebar";
import { emptyTabs, tabsReducer as r } from "./tabs";
import type { TabAction } from "./tabs";
import type { TabsState } from "./types";

const open = (s: TabsState, id: string, extra: Record<string, unknown> = {}) =>
  r(s, { type: "open", id, url: `https://${id}.example/page`, title: `Title ${id}`, now: 1000, activate: false, ...extra } as TabAction);
const env = { now: 5000, uid: (p: string) => `${p}_made` };
const apply = (s: TabsState, ...a: TabAction[]) => a.reduce(r, s);
const make = (s: TabsState, id: string, ids: unknown, name: unknown) => planCommand(s, "sidebar.action", { id, action: MAKE_STACK_ACTION, with: ids, name }, env);

function base() {
  let s = open(emptyTabs(), "a");
  s = open(s, "b");
  s = open(s, "c");
  s = open(s, "p", { private: true });
  s = open(s, "pin", { pinned: true });
  s = r(s, { type: "createGroup", id: "g1", name: "Mine" });
  s = open(s, "x");
  return r(s, { type: "setGroup", id: "x", group: "g1" });
}

describe("Make a stack", () => {
  it("puts the picked tabs in a new group under the person's name and answers its id", () => {
    const plan = make(base(), "a", ["b", "c"], "  Trip   planning ");
    expect(plan.result).toEqual({ groupId: "g_made", ids: ["a", "b", "c"] });
    const s = apply(base(), ...plan.actions);
    expect(s.groups.find((g) => g.id === "g_made")?.name).toBe("Trip planning");
    const e = buildEntries(s, { now: 9000 }).filter((x) => x.group?.id === "g_made");
    expect(e.map((x) => x.id)).toEqual(["a", "b", "c"]);
  });

  it("makes a stack of one tab, cuts a long name, and leaves private, pinned and grouped tabs where they are", () => {
    const one = make(base(), "a", [], "Solo");
    expect(one.result?.ids).toEqual(["a"]);
    const plan = make(base(), "a", ["p", "pin", "x", "gone"], "x".repeat(90));
    expect(plan.result?.ids).toEqual(["a"]);
    const s = apply(base(), ...plan.actions);
    expect(s.groups.find((g) => g.id === "g_made")?.name.length).toBe(MAX_STACK_NAME);
    expect(s.tabs.find((t) => t.id === "x")?.group).toBe("g1");
  });

  it("refuses a missing name, a tab a group may not take, and a list that is not one", () => {
    expect(() => make(base(), "a", ["b"], "   ")).toThrowError(expect.objectContaining({ code: "invalid_input" }));
    expect(() => make(base(), "a", ["b"], 4)).toThrowError(expect.objectContaining({ code: "invalid_input" }));
    expect(() => make(base(), "pin", ["a"], "Pinned")).toThrowError(expect.objectContaining({ code: "conflict" }));
    expect(() => make(base(), "x", ["a"], "Grouped")).toThrowError(expect.objectContaining({ code: "conflict" }));
    expect(() => make(base(), "a", "b", "Text")).toThrowError(expect.objectContaining({ code: "invalid_input" }));
  });

  it("is undone by the kin Undo while the stack holds exactly the tabs it was made with", () => {
    const s = apply(base(), ...make(base(), "a", ["b"], "Two").actions);
    const undo = planCommand(s, "sidebar.action", { id: "a", action: `${KIN_UNSTACK_ACTION}g_made`, expect: ["a", "b"] }, env);
    const back = apply(s, ...undo.actions);
    expect(back.groups.some((g) => g.id === "g_made")).toBe(false);
    expect(back.tabs.filter((t) => t.id === "a" || t.id === "b").every((t) => !t.group)).toBe(true);
  });
});
