import { describe, expect, it } from "vitest";
import { addedPages, addedToWords, looked, seenGroupsFrom, untoldPages, type SeenGroups } from "./teamGroupNews";
import type { TeamGroupPageRow, TeamGroupRow } from "./teamGroups";

const by = (name: string) => ({ id: `u_${name}`, name });
const page = (id: string, over: Partial<TeamGroupPageRow> = {}): TeamGroupPageRow => ({ v: 1, id, url: `https://${id}.example/`, title: id, at: 1, by: by("Ben"), mine: false, pending: false, ...over });
const group = (id: string, pages: TeamGroupPageRow[], name = "Trip"): TeamGroupRow => ({ v: 1, id, name, at: 1, by: by("Ben"), mine: false, pending: false, pages });
const ids = (pages: readonly { id: string }[]) => pages.map((p) => p.id);

describe("what was added to a shared group", () => {
  it("counts from the first look, only what others added, until the person looks into the group", () => {
    const first = group("g1", [page("a"), page("b")]);
    expect(addedPages(first, {})).toEqual([]);
    let all = looked({}, [first], false);
    expect(addedPages(first, all)).toEqual([]);
    const later = group("g1", [page("a"), page("b"), page("c"), page("d", { mine: true })]);
    expect(ids(addedPages(later, all))).toEqual(["c"]);
    expect(ids(untoldPages(later, all))).toEqual(["c"]);
    // The list said how many: the new tab page is quiet, the group still marks them.
    all = looked(all, [later], false);
    expect(untoldPages(later, all)).toEqual([]);
    expect(ids(addedPages(later, all))).toEqual(["c"]);
    const more = group("g1", [...later.pages, page("e")]);
    expect(ids(untoldPages(more, all))).toEqual(["e"]);
    all = looked(all, [more], true);
    expect(addedPages(more, all)).toEqual([]);
  });

  it("changes nothing, and so writes nothing, when there is nothing new to see", () => {
    const row = group("g1", [page("a")]), all = looked({}, [row], true);
    expect(looked(all, [row], true)).toBe(all);
    expect(looked(all, [row], false)).toBe(all);
    // A page that was taken away is no news either.
    expect(looked(all, [group("g1", [])], true)).toBe(all);
  });

  it("keeps the sixty groups looked at last, and reads back only what it can use", () => {
    let all: SeenGroups = {};
    for (let i = 0; i < 61; i++) all = looked(all, [group(`g${i}x`, [page("a")])], true);
    expect(Object.keys(all)).toHaveLength(60);
    expect(all.g0x).toBeUndefined();
    expect(seenGroupsFrom(JSON.parse(JSON.stringify(all)))).toEqual(all);
    for (const bad of [undefined, null, "x", ["g"], 4]) expect(seenGroupsFrom(bad)).toEqual({});
    expect(seenGroupsFrom({ g1: { seen: ["a", 3, null] }, g2: "no" })).toEqual({ g1: { seen: ["a"], told: [] } });
    // A group with the name of something every object has.
    expect(addedPages(group("constructor", [page("a")]), {})).toEqual([]);
  });

  it("says who added how many, and to what", () => {
    expect(addedToWords([{ row: group("g1", []), pages: [page("a")] }])).toBe("Ben added a page to “Trip”");
    expect(addedToWords([{ row: group("g1", []), pages: [page("a"), page("b", { by: by("Priya") })] }])).toBe("The team added 2 pages to “Trip”");
    expect(addedToWords([{ row: group("g1", []), pages: [page("a")] }, { row: group("g2", []), pages: [page("b", { by: { id: "u_Ben", name: "" } })] }])).toBe("Ben added 2 pages to 2 shared tab groups");
  });
});
