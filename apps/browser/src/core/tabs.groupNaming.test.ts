// A group the Browser named itself follows its tabs; a group the person named, or any other group, never does.
import { describe, expect, it } from "vitest";
import { planCommand, RENAME_GROUP_ACTION } from "./sidebar";
import { emptyTabs, restoreTabs, tabsReducer as r } from "./tabs";
import type { TabAction } from "./tabs";
import type { TabsState } from "./types";

const env = { now: 5000, uid: (p: string) => `${p}_made` };
const open = (s: TabsState, id: string, url: string, title = "", extra: Record<string, unknown> = {}) =>
  r(s, { type: "open", id, url, title, now: 1000, activate: false, ...extra } as TabAction);
const apply = (s: TabsState, ...a: TabAction[]) => a.reduce(r, s);
const name = (s: TabsState, id = "g1") => s.groups.find((g) => g.id === id)?.name;

/** Two GitHub tabs in one auto-named group "g1". */
function github(): TabsState {
  let s = open(emptyTabs(), "a", "https://github.com/x", "x");
  s = open(s, "b", "https://github.com/y", "y");
  return apply(s, { type: "createGroup", id: "g1", name: "Github", tabId: "a", autoNamed: true }, { type: "setGroup", id: "b", group: "g1" });
}

describe("a group named from its tabs", () => {
  it("is renamed when tabs of another site take over", () => {
    let s = github();
    s = open(s, "c", "https://rust-lang.org/", "r", { group: "g1" });
    s = open(s, "d", "https://rust-lang.org/learn", "r", { group: "g1" });
    s = open(s, "e", "https://docs.rust-lang.org/", "r", { group: "g1" });
    expect(name(s)).toBe("Group 1");
    s = open(s, "f", "https://rust-lang.org/more", "r", { group: "g1" });
    expect(name(s)).toBe("Rust-lang");
  });

  it("is renamed when a tab leaves", () => {
    let s = github();
    s = open(s, "c", "https://news.test/", "n", { group: "g1" });
    s = apply(s, { type: "moveTo", id: "c", groupId: null, now: 1 });
    expect(name(s)).toBe("Github");
    s = open(s, "d", "https://other.test/", "o", { group: "g1" });
    s = open(s, "e", "https://other.test/2", "o", { group: "g1" });
    s = open(s, "f", "https://other.test/3", "o", { group: "g1" });
    s = open(s, "g", "https://other.test/4", "o", { group: "g1" });
    expect(name(s)).toBe("Other");
    s = apply(s, { type: "moveTo", id: "d", groupId: null, now: 1 }, { type: "moveTo", id: "e", groupId: null, now: 1 }, { type: "moveTo", id: "f", groupId: null, now: 1 }, { type: "moveTo", id: "g", groupId: null, now: 1 });
    expect(name(s)).toBe("Github");
  });

  it("is named again when a tab closes", () => {
    let s = github();
    s = open(s, "c", "https://other.test/", "o", { group: "g1" });
    s = open(s, "d", "https://other.test/2", "o", { group: "g1" });
    s = open(s, "e", "https://other.test/3", "o", { group: "g1" });
    s = open(s, "f", "https://other.test/4", "o", { group: "g1" });
    expect(name(s)).toBe("Other");
    s = apply(s, ...["c", "d", "e", "f"].map((id) => ({ type: "close", id, now: 2 }) as TabAction));
    expect(name(s)).toBe("Github");
  });

  it("does not flip between numbers while it stays right", () => {
    let s = github();
    s = apply(s, { type: "createGroup", id: "g2", name: "Other" });
    s = open(s, "c", "https://github.com/z", "z", { group: "g1" });
    expect(name(s)).toBe("Github");
  });

  it("is named from title words when its tabs share them", () => {
    let s = open(emptyTabs(), "a", "https://a.test/1", "Kayak routes");
    s = open(s, "b", "https://b.test/2", "");
    s = apply(s, { type: "createGroup", id: "g1", name: "Group 1", tabId: "a", autoNamed: true }, { type: "setGroup", id: "b", group: "g1" });
    s = open(s, "c", "https://c.test/3", "Kayak gear", { group: "g1" });
    s = open(s, "d", "https://d.test/4", "Kayak shops", { group: "g1" });
    s = open(s, "e", "https://e.test/5", "Kayak clubs", { group: "g1" });
    expect(name(s)).toBe("Kayak");
  });

  it("is renamed once when a member's first title arrives, not on later title changes", () => {
    let s = open(emptyTabs(), "a", "https://a.test/1", "");
    s = open(s, "b", "https://b.test/2", "");
    s = apply(s, { type: "createGroup", id: "g1", name: "Group 1", tabId: "a", autoNamed: true }, { type: "setGroup", id: "b", group: "g1" });
    s = apply(s, { type: "update", id: "a", patch: { title: "Hiking trails" } }, { type: "update", id: "b", patch: { title: "Hiking boots" } });
    expect(name(s)).toBe("Hiking");
    s = apply(s, { type: "update", id: "a", patch: { title: "Camping stoves" } }, { type: "update", id: "b", patch: { title: "Camping tents" } });
    expect(name(s)).toBe("Hiking");
  });

  it("keeps its name when a member only navigates", () => {
    let s = github();
    s = apply(s, { type: "update", id: "a", patch: { url: "https://elsewhere.test/" } });
    expect(name(s)).toBe("Github");
  });

  it("follows the same rule when replayed on the same state", () => {
    const s = github();
    const a: TabAction = { type: "update", id: "a", patch: { title: "New title" } };
    expect(r(r(s, a), a)).toEqual(r(s, a));
  });
});

describe("a group that is not named from its tabs", () => {
  it("a group with no mark keeps its name as tabs come and go", () => {
    let s = open(emptyTabs(), "a", "https://github.com/x", "x");
    s = apply(s, { type: "createGroup", id: "g1", name: "Reading", tabId: "a" });
    for (const id of ["b", "c", "d"]) s = open(s, id, `https://other.test/${id}`, "o", { group: "g1" });
    expect(name(s)).toBe("Reading");
  });

  it("renaming by hand locks the name, even to the same text", () => {
    let s = github();
    const plan = planCommand(s, "sidebar.action", { id: "a", action: RENAME_GROUP_ACTION, name: "Github" }, env);
    expect(plan.actions).toEqual([{ type: "renameGroup", id: "g1", name: "Github" }]);
    s = apply(s, ...plan.actions as TabAction[]);
    expect(s.groups[0]?.autoNamed).toBeUndefined();
    for (const id of ["c", "d", "e"]) s = open(s, id, `https://other.test/${id}`, "o", { group: "g1" });
    expect(name(s)).toBe("Github");
  });

  it("an unchanged name on a group with no mark plans nothing", () => {
    let s = open(emptyTabs(), "a", "https://github.com/x", "x");
    s = apply(s, { type: "createGroup", id: "g1", name: "Reading", tabId: "a" });
    expect(planCommand(s, "sidebar.action", { id: "a", action: RENAME_GROUP_ACTION, name: "Reading" }, env).actions).toEqual([]);
  });

  it("a new group from the menu is named from its tab and marked", () => {
    let s = open(emptyTabs(), "a", "https://github.com/x", "x");
    const plan = planCommand(s, "sidebar.action", { id: "a", action: "group:new" }, env);
    s = apply(s, ...plan.actions as TabAction[]);
    expect(s.groups[0]).toMatchObject({ name: "Github", autoNamed: true });
  });

  it("moving a tab into a new group marks it; into an existing one does not change the mark", () => {
    let s = open(emptyTabs(), "a", "https://github.com/x", "x");
    const plan = planCommand(s, "sidebar.move", { id: "a", groupId: "gx" }, env);
    s = apply(s, ...plan.actions as TabAction[]);
    expect(s.groups[0]).toMatchObject({ id: "gx", name: "Github", autoNamed: true });
  });

  it("groups saved before the mark load without it and keep their names", () => {
    const saved = JSON.stringify({ tabs: [], groups: [{ id: "g", name: "Old", color: "#2f6fe4", collapsed: false }], activeId: null, rev: 1 });
    expect(restoreTabs(JSON.parse(saved), "shared").groups[0]).toEqual({ id: "g", name: "Old", color: "#2f6fe4", collapsed: false });
  });

  it("the mark survives a save and load", () => {
    const s = github();
    expect(restoreTabs(JSON.parse(JSON.stringify(s)), "shared").groups[0]?.autoNamed).toBe(true);
  });
});
