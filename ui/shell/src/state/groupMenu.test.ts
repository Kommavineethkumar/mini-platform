// @vitest-environment happy-dom
import { describe, expect, it } from "vitest";
import { BOARD_GROUP_ACTION, CLOSE_GROUP_ACTION, COMPARE_ACTION, COPY_LINKS_GROUP_ACTION, GROUP_BACK_ACTION, GROUP_MENU_HEADER_ONLY, PAGE_SET_ACTION, READ_GROUP_LATER_ACTION, SHARE_GROUP_ACTION, UNGROUP_ACTION, comparable, groupMenuOf } from "./groupMenu";
import type { SbEntry } from "./sidebarModel";

const B = "dev.mini.browser";
const ALL = [
  { id: "renameGroup", label: "Rename group…" },
  { id: COPY_LINKS_GROUP_ACTION, label: "Copy links for this group" },
  { id: BOARD_GROUP_ACTION, label: "Put this group on a board" },
  { id: UNGROUP_ACTION, label: "Ungroup" },
  { id: CLOSE_GROUP_ACTION, label: "Close group", destructive: true },
];
const tab = (id: string, extra: Partial<SbEntry> = {}): SbEntry => ({ appId: B, id, kind: "tab", title: `Tab ${id}`, group: { id: "g1", title: "Trip" }, actions: ALL, ...extra });
const kinds = (rows: readonly SbEntry[], fold?: { key: string; open: boolean }) => groupMenuOf(rows, { fold })?.items.map((i) => i.kind);

describe("groupMenuOf", () => {
  it("lists Rename, Copy links, Put on a board, Ungroup and Close group in that order, with Close group last and in danger", () => {
    const m = groupMenuOf([tab("a"), tab("b")]);
    expect(m?.items.map((i) => [i.kind, i.label, i.sep, !!i.danger])).toEqual([
      ["rename", "Rename group…", false, false],
      ["copy", "Copy links", true, false],
      ["board", "Put on a board", false, false],
      ["ungroup", "Ungroup", false, false],
      ["close", "Close group", true, true],
    ]);
    expect(m).toMatchObject({ groupId: "g1", title: "Trip" });
  });

  it("adds Collapse or Expand only when the layout folds the group", () => {
    const rows = [tab("a")];
    expect(kinds(rows)).not.toContain("fold");
    expect(groupMenuOf(rows, { fold: { key: "folder:g1", open: true } })?.items[1]).toMatchObject({ kind: "fold", label: "Collapse" });
    expect(groupMenuOf(rows, { fold: { key: "folder:g1", open: false } })?.items[1]).toMatchObject({ kind: "fold", label: "Expand" });
  });

  it("leaves out, never greys, a row the Browser does not offer", () => {
    const only = (...ids: string[]) => ALL.filter((a) => ids.includes(a.id));
    expect(kinds([tab("a", { actions: only("renameGroup", UNGROUP_ACTION) })])).toEqual(["rename", "ungroup"]);
    expect(kinds([tab("a", { actions: only(UNGROUP_ACTION, CLOSE_GROUP_ACTION) })])).toEqual(["ungroup", "close"]);
    expect(groupMenuOf([tab("a", { actions: only(UNGROUP_ACTION, CLOSE_GROUP_ACTION) })])?.items[0]?.sep).toBe(false);
  });

  it("takes each row from the first live member that offers it", () => {
    const a = tab("a", { actions: [{ id: UNGROUP_ACTION, label: "Ungroup" }] });
    const b = tab("b");
    const m = groupMenuOf([a, b]);
    expect(m?.items.find((i) => i.kind === "ungroup")?.entry).toBe(a);
    expect(m?.items.find((i) => i.kind === "rename")?.entry).toBe(b);
    expect(m?.items.find((i) => i.kind === "close")?.entry).toBe(b);
  });

  it("ignores private, redacted and agent tabs, and tabs of other apps or groups", () => {
    expect(groupMenuOf([tab("p", { private: true }), tab("r", { redacted: true }), tab("g", { state: { agent: true } })])).toBeNull();
    expect(groupMenuOf([tab("x", { appId: "dev.mini.notes" })])).toBeNull();
    const m = groupMenuOf([tab("o", { group: { id: "g2", title: "Other" } }), tab("a")]);
    expect(m?.groupId).toBe("g2");
    expect(m?.items.every((i) => i.entry.group?.id === "g2")).toBe(true);
  });

  it("is null for a header whose members offer nothing, or with no members", () => {
    expect(groupMenuOf([tab("a", { actions: [] })])).toBeNull();
    expect(groupMenuOf([])).toBeNull();
    expect(groupMenuOf([{ appId: B, id: "a", kind: "tab", title: "A", actions: ALL }])).toBeNull();
  });

  it("puts sharing with the team above Ungroup, in the Browser's own words", () => {
    const share = { id: SHARE_GROUP_ACTION, label: "Share 2 more with the team…" };
    const m = groupMenuOf([tab("a"), tab("b", { actions: [...ALL, share] })]);
    expect(m?.items.map((i) => i.kind)).toEqual(["rename", "copy", "board", "share", "ungroup", "close"]);
    expect(m?.items[3]).toMatchObject({ label: "Share 2 more with the team…", action: SHARE_GROUP_ACTION, entry: { id: "b" }, sep: false });
  });

  it("asks for a time at which the group opens, and stays within ten rows with everything on", () => {
    const all = [{ id: READ_GROUP_LATER_ACTION, label: "Read this group later" }, { id: PAGE_SET_ACTION, label: "Open at a set time…" }, { id: SHARE_GROUP_ACTION, label: "Share group with the team…" }, { id: COMPARE_ACTION, label: "Compare pages" }];
    const m = groupMenuOf([tab("a", { actions: [...ALL, ...all] }), tab("b", { actions: [...ALL, ...all] })], { fold: { key: "k", open: true } });
    expect(m?.items.map((i) => i.kind)).toEqual(["rename", "fold", "copy", "later", "time", "board", "compare", "share", "ungroup", "close"]);
    expect(m?.items[4]).toMatchObject({ label: "Open at a set time…", action: PAGE_SET_ACTION, sep: false });
  });

  it("names the actions only a header shows", () => {
    expect(GROUP_MENU_HEADER_ONLY).toEqual([UNGROUP_ACTION, READ_GROUP_LATER_ACTION, BOARD_GROUP_ACTION, PAGE_SET_ACTION, COMPARE_ACTION]);
    expect(groupMenuOf([tab("a", { actions: [{ id: READ_GROUP_LATER_ACTION, label: "Read this group later" }, { id: UNGROUP_ACTION, label: "Ungroup" }] })])?.items.map((i) => i.label)).toEqual(["Read this group later", "Ungroup"]);
  });

  it("puts the way back first, in the Browser's own words, only when a member offers it", () => {
    const back = { actions: [{ id: GROUP_BACK_ACTION, label: "Back to Trip plan" }, ...ALL] };
    const a = tab("a"), b = tab("b", back);
    const m = groupMenuOf([a, b]);
    expect(m?.items.map((i) => [i.label, i.sep])).toEqual([["Back to Trip plan", false], ["Rename group…", true], ["Copy links", true], ["Put on a board", false], ["Ungroup", false], ["Close group", true]]);
    expect(m?.items[0]).toMatchObject({ kind: "back", entry: b, action: GROUP_BACK_ACTION });
    expect(kinds([a])).not.toContain("back");
    expect(groupMenuOf([tab("p", { ...back, private: true }), a])?.items[0]?.kind).toBe("rename");
  });

  it("offers Compare these pages for the members the Browser can compare, once there are two", () => {
    const can = { actions: [...ALL, { id: COMPARE_ACTION, label: "Compare pages" }] };
    const a = tab("a", can), b = tab("b", can), odd = tab("n");
    const m = groupMenuOf([a, odd, b]);
    expect(m?.items.map((i) => i.label)).toEqual(["Rename group…", "Copy links", "Put on a board", "Compare these pages", "Ungroup", "Close group"]);
    expect(m?.items.find((i) => i.kind === "compare")).toMatchObject({ entry: a, rows: [a, b] });
    expect(kinds([a, odd])).not.toContain("compare");
    // Private and agent tabs never count, even if an entry said so.
    expect(comparable([a, tab("p", { ...can, private: true }), tab("g", { ...can, state: { agent: true } })])).toEqual([]);
  });
});
