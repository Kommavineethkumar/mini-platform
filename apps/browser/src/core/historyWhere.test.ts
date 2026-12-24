import { describe, expect, it } from "vitest";
import { rangeConfirm, rangeDone } from "./history";
import { fromHost, hostHistoryRows, toHostBody } from "./hostHistory";
import { historyPlaces, placeWords, readWorkspaceNames, unplacedLine } from "./historyWhere";
import type { HistoryEntry } from "./types";

const T = new Date(2026, 11, 23, 12).getTime(), MIN = 60_000;
const own = (name: string, at: number, o: Partial<HistoryEntry> = {}): HistoryEntry => ({ url: `https://${name}.example/`, title: name, visitedAt: at, by: "you", ...o });
const host = (name: string, at: number, workspace?: string, o: Partial<HistoryEntry> = {}): HistoryEntry => own(name, at, { id: `h_${name}_${at}`, ...(workspace ? { workspace } : {}), ...o });
const names = (l: readonly HistoryEntry[]) => l.map((h) => h.title);

describe("which workspace a visit was in", () => {
  it("is this one when the visit says so, or when this workspace's own list has it", () => {
    const p = historyPlaces([own("old", T), own("new", T + 100 * MIN)], [host("old", T), host("unknown", T + MIN), host("new", T + 100 * MIN, "a"), host("theirs", T + 101 * MIN, "b")], "a");
    expect(names(p.here)).toEqual(["old", "new"]);
    expect(p.here.map((h) => h.id)).toEqual([undefined, `h_new_${T + 100 * MIN}`]);
    expect(names(p.unplaced)).toEqual(["unknown"]);
    expect(p.elsewhere).toBe(true);
  });
  it("keeps a page another workspace opened at the same time out of here", () => {
    const p = historyPlaces([own("wiki", T)], [host("wiki", T, "a"), host("wiki", T + MIN, "b")], "a");
    expect(p.here).toHaveLength(1);
    expect(p.unplaced).toEqual([]);
  });
  it("does not take another person's, profile's or run's visit of the page for the one in the list", () => {
    const p = historyPlaces([own("wiki", T)], [host("wiki", T, undefined, { by: "agent" }), host("wiki", T, undefined, { profile: "project-x" }), host("wiki", T + 40 * MIN)], "a");
    expect(p.unplaced).toHaveLength(3);
  });
  it("reads the host's field, and a row with a strange one is still listed", () => {
    const row = { id: "h", url: "https://a.example/", title: "A", visitedAt: T, actor: { kind: "person" } };
    const rows = hostHistoryRows({ entries: [{ ...row, workspace: "a" }, row, { ...row, workspace: 7 }] });
    expect(rows?.map(fromHost).map((h) => h.workspace)).toEqual(["a", undefined, undefined]);
    expect("workspace" in toHostBody({ url: "https://a.example/", at: T, by: "you" })).toBe(false);
    expect(toHostBody({ url: "https://a.example/", at: T, by: "agent" }, "a")).toMatchObject({ workspace: "a" });
  });
});

describe("the words", () => {
  const known = readWorkspaceNames({ workspaces: [{ id: "a", name: "Personal" }, { id: "b", name: " Work " }, { id: "c" }, { name: "no id" }, null] });
  it("name only a workspace the person can open now", () => {
    expect([...(known ?? [])]).toEqual([["a", "Personal"], ["b", "Work"], ["c", ""]]);
    expect(placeWords({ workspace: "b" }, "a", known)).toBe("in Work");
    expect(placeWords({ workspace: "c" }, "a", known)).toBe("in another workspace");
    expect(placeWords({ workspace: "left" }, "a", known)).toBe("in another workspace");
    expect(placeWords({ workspace: "b" }, "a", null)).toBe("in another workspace");
    expect(placeWords({ workspace: "a" }, "a", known)).toBe("");
    expect(placeWords({}, "a", known)).toBe("");
    for (const bad of [null, {}, { workspaces: "x" }]) expect(readWorkspaceNames(bad)).toBeNull();
  });
  it("say up to which day pages have no workspace", () => {
    const day = new Date(2026, 11, 24).toLocaleDateString(undefined, { day: "numeric", month: "long" });
    expect(unplacedLine([], T)).toBe("");
    expect(unplacedLine([host("x", T), host("y", T - 9e8)], T + 3 * 86_400_000)).toBe(`Mini did not note the workspace of some pages from before ${day}. They are under All workspaces.`);
    expect(unplacedLine([host("x", T)], T + MIN)).toContain("some earlier pages");
    expect(unplacedLine([host("x", T)], T + 40 * 86_400_000)).toContain("2026");
  });
  it("say what a deletion covers", () => {
    expect(rangeConfirm("all", 12, false, undefined, "here")).toBe("Delete all history in this workspace (12 pages)?");
    expect(rangeConfirm("hour", 1, false, "Lisbon", "here")).toBe("Delete 1 page from the last hour in this workspace, not only what is in Lisbon?");
    expect(rangeConfirm("today", 3, true, undefined, "everywhere")).toBe("Delete 3+ pages from today in all workspaces?");
    expect(rangeDone("all", "here")).toBe("Deleted all history in this workspace.");
    expect(rangeDone("today", "everywhere")).toBe("Cleared history from today in all workspaces.");
  });
});
