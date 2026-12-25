// Watched pages that changed, in Mini's sidebar: the mark on an open tab, and a row for a page that is not open.
import { describe, expect, it } from "vitest";
import { redactSidebarEntry } from "@mini/types/sidebarPrivacy";
import { placeUpdates, type PageUpdate } from "./pageUpdates";
import { buildEntries, diffEntries, MORE_UPDATES_ID, UPDATE_ROWS_MAX, UPDATE_SEEN_ACTION, updateEntries, updateOfRow } from "./sidebar";
import type { Tab, TabsState } from "./types";

const up = (id: string, over: Partial<PageUpdate> = {}): PageUpdate => ({ id, url: `https://${id}.example.com/page?token=abc`, title: `Page ${id}`, what: "Price is now $89", at: 100, ...over });
const tab = (id: string, over: Partial<Tab> = {}): Tab => ({ id, url: `https://${id}.example.com/page?token=abc`, title: `Tab ${id}`, pinned: false, private: false, agent: false, lastActive: 1, ...over });
const state = (tabs: Tab[]): TabsState => ({ tabs, groups: [], activeId: null, rev: 1 });

describe("a watched page that is open in a tab", () => {
  it("has the unread mark and says only that it changed, until it is looked at", () => {
    const s = state([tab("a"), tab("b", { sleeping: true }), tab("c")]);
    const placed = placeUpdates([up("a"), up("b")], s.tabs);
    const before = buildEntries(s, { now: 1 });
    const marked = buildEntries(s, { now: 1, changed: placed.tabs });
    expect(marked.map((e) => [e.id, e.state?.unread ?? false, e.subtitle])).toEqual([["a", true, "Changed"], ["b", true, "Changed · Sleeping"], ["c", false, undefined]]);
    expect(JSON.stringify(marked)).not.toContain("$89");
    // Only the changed rows are sent, and the unmarked row is what it was.
    const first = diffEntries(new Map(), before);
    expect(diffEntries(first.json, marked).upsert.map((e) => e.id)).toEqual(["a", "b"]);
    const after = buildEntries(s, { now: 1 });
    expect(after.map((e) => e.state?.unread ?? false)).toEqual([false, false, false]);
  });
  it("is never on a private or an agent's tab, even when one is named", () => {
    const s = state([tab("p", { private: true }), tab("g", { agent: true })]);
    for (const e of buildEntries(s, { now: 1, changed: new Set(["p", "g"]) })) expect(e.state?.unread).toBeUndefined();
  });
});

describe("a watched page that is not open", () => {
  it("has no row while nothing is new", () => {
    expect(updateEntries([])).toEqual([]);
    expect(updateEntries([up("a")], { room: 0 })).toEqual([]);
  });
  it("is a private row with the page's name and what is new, and never its address", () => {
    const [e] = updateEntries([up("a")]);
    expect(e).toMatchObject({ id: "update:a", kind: "item", private: true, title: "Page a", subtitle: "Price is now $89", group: { title: "Page updates" }, lastActiveAt: 100, state: { unread: true }, actions: [{ id: UPDATE_SEEN_ACTION, label: "Mark as seen" }] });
    expect(JSON.stringify(e)).not.toContain("token=abc");
    expect(e?.url).toBeUndefined();
  });
  it("shows neither the page nor the change while Mini is locked or Presenting", () => {
    for (const ctx of [{ locked: true }, { presenting: true }]) {
      const r = redactSidebarEntry(updateEntries([up("a")])[0], false, ctx);
      expect(r.level).not.toBe("full");
      expect(JSON.stringify(r)).not.toMatch(/Page a|\$89|example/);
    }
  });
  it("is at most three rows; past that the last one counts the others", () => {
    const list = ["a", "b", "c", "d", "e"].map((id) => up(id));
    expect(updateEntries(list.slice(0, 3)).map((e) => e.id)).toEqual(["update:a", "update:b", "update:c"]);
    const rows = updateEntries(list);
    expect(rows).toHaveLength(UPDATE_ROWS_MAX);
    expect(rows.map((e) => e.title)).toEqual(["Page a", "Page b", "3 more updates"]);
    expect(rows[2]).toMatchObject({ id: MORE_UPDATES_ID, private: true, actions: [{ label: "Mark all as seen" }] });
    expect(rows.map((e) => e.order)).toEqual([0, 1, 2]);
  });
  it("offers to mark all of them from any row, while there is more than one", () => {
    const menus = (n: number) => updateEntries(["a", "b", "c"].slice(0, n).map((id) => up(id))).map((e) => e.actions?.map((a) => a.label));
    expect(menus(1)).toEqual([["Mark as seen"]]);
    expect(menus(2)).toEqual([["Mark as seen", "Mark all as seen"], ["Mark as seen", "Mark all as seen"]]);
  });
  it("says which watch a row stands for, and no other row's id is taken for one", () => {
    expect(updateOfRow("update:w_1")).toBe("w_1");
    expect(updateOfRow(MORE_UPDATES_ID)).toBeNull();
    for (const id of ["w_1", "closed:1", "update:", "update:a b", 5, undefined]) expect(updateOfRow(id)).toBeUndefined();
  });
});
