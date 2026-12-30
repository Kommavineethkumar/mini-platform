import { describe, expect, it } from "vitest";
import { acrossFor, arrange, changeView, drawnLines, groupOf, iconStep, lineAt, linesOf, lookOf, MAX_FOLDERS, movedViews, NO_VIEWS, readViews, sameForAll, topsOf, viewOf, wayTo, type Item } from "../src/views/model";
import { twoLines } from "../src/views/Tile";

const now = new Date(2026, 11, 26, 15).getTime(), clock = { now, firstDay: 1, locale: "en-US" }, DAY = 86_400_000, MB = 1024 * 1024;
const file = (path: string, size = 10, ago = 0): Item => ({ path, kind: "file", size, mtime: now - ago * DAY }), dir = (path: string): Item => ({ path, kind: "dir", size: 0, mtime: now });
const paths = (items: readonly Item[]) => items.map((i) => i.path);

describe("folder views", () => {
  it("keeps a view for each folder, and one for all when asked, which stays for the folders with none of their own", () => {
    let views = changeView(NO_VIEWS, "A", { look: "icons" });
    views = changeView(views, "B", { group: "kind", by: "date", back: true });
    expect(viewOf(views, "A")).toEqual({ look: "icons", group: "none" });
    expect(viewOf(views, "C").look).toBe("list");
    expect(views.folders.B).toEqual({ group: "kind", by: "date", back: true });
    // Columns go on through the folders nobody chose a look for; icons do not.
    expect([lookOf(views, "B", "columns"), lookOf(views, "A", "columns"), lookOf(views, "C", "icons")]).toEqual(["columns", "icons", "list"]);
    const all = sameForAll(views, "A", true);
    expect(viewOf(all, "B").look).toBe("icons");
    expect(changeView(all, "B", { look: "columns" }).folders).toEqual(views.folders);
    const again = sameForAll(all, "A", false);
    expect(viewOf(again, "B")).toEqual({ look: "icons", group: "kind", by: "date", back: true });
    expect(viewOf(again, "C").look).toBe("icons");
  });
  it("reads what was kept, and nothing it does not know", () => {
    const views = changeView(NO_VIEWS, "", { look: "columns", by: "size", back: false });
    expect(readViews(JSON.parse(JSON.stringify({ v: 1, ...views })))).toEqual(views);
    expect(readViews({ size: 9999, all: { look: "wheel" }, folders: { A: 3, C: { look: "wheel" }, B: { look: "icons", group: "none", by: "colour" } } })).toEqual({ same: false, size: 232, all: NO_VIEWS.all, folders: { B: { look: "icons", group: "none" } } });
    expect(readViews("x")).toBe(NO_VIEWS);
  });
  it("lets the folders chosen longest ago go, and follows a folder that is moved", () => {
    let views = NO_VIEWS;
    for (let i = 0; i <= MAX_FOLDERS; i++) views = changeView(views, `f${i}`, { look: "icons" });
    expect(Object.keys(views.folders)).toHaveLength(MAX_FOLDERS);
    expect(views.folders.f0).toBeUndefined();
    const moved = movedViews(changeView(changeView(NO_VIEWS, "A/B", { look: "icons" }), "", { look: "columns" }), (p) => p === "A" || p.startsWith("A/") ? `Z${p.slice(1)}` : p);
    expect(Object.keys(moved?.folders ?? {})).toEqual(["Z/B", ""]);
    expect(movedViews(NO_VIEWS, (p) => p)).toBeUndefined();
  });

  it("groups by kind, with the folders first, and folds one away", () => {
    const items = [dir("d"), file("a.md"), file("b.png"), file("c.pdf"), file("e.xyz")];
    const out = arrange(items, { group: "kind" }, new Set(["picture"]), clock);
    expect(out.groups.map((g) => [g.label, g.count, g.at])).toEqual([["Folders", 1, 0], ["Documents", 2, 1], ["Pictures", 1, 3], ["Other", 1, 3]]);
    expect(paths(out.rows)).toEqual(["d", "a.md", "c.pdf", "e.xyz"]);
  });
  it("groups by when it changed, and turns the groups round with the order", () => {
    const items = [file("now"), file("yesterday", 1, 1), file("week", 1, 5), file("month", 1, 20), file("october", 1, 80), file("old", 1, 500), { ...file("none"), mtime: null }];
    expect(items.map((i) => groupOf(i, "date", clock).label)).toEqual(["Today", "Yesterday", "Last 7 days", "Last 30 days", "October", "2025", "No date"]);
    expect(arrange(items, { group: "date", by: "date", back: true }, new Set(), clock).groups.map((g) => g.label)).toEqual(["2025", "October", "Last 30 days", "Last 7 days", "Yesterday", "Today", "No date"]);
  });
  it("puts what is dated after today, as by a camera with a wrong clock, in a group of its own and not under Today", () => {
    const at = (name: string, mtime: number): Item => ({ path: name, kind: "file", size: 1, mtime }), rows = [at("new.txt", now), at("tonight.txt", now + 6 * 3_600_000), at("cam.jpg", new Date(2037, 0, 1).getTime())];
    expect(arrange(rows, { group: "date" }, new Set(), clock).groups.map((g) => [g.label, g.count])).toEqual([["After today", 1], ["Today", 2]]);
    expect(arrange(rows, { group: "date", by: "date", back: true }, new Set(), clock).groups.map((g) => g.label)).toEqual(["Today", "After today"]);
  });
  it("groups by size, the largest first", () => {
    expect(arrange([file("e", 0), file("s", 2000), file("m", 20 * MB), dir("d"), file("h", 3000 * MB)], { group: "size" }, new Set(), clock).groups.map((g) => g.label)).toEqual(["Folders", "Over 1 GB", "10 to 100 MB", "Under 100 KB", "Empty"]);
  });

  it("lays icons out in lines under their headings, and the arrows keep the column", () => {
    const { groups } = arrange([dir("1"), dir("2"), dir("3"), dir("4"), dir("5"), file("a.md"), file("b.md")], { group: "kind" }, new Set(), clock), lines = linesOf(7, groups, 3);
    expect(lines.map((l) => "head" in l ? l.head.label : [l.from, l.to])).toEqual(["Folders", [0, 3], [3, 5], "Documents", [5, 7]]);
    expect(iconStep("ArrowDown", 1, 7, lines)).toBe(4);
    expect(iconStep("ArrowDown", 2, 7, lines)).toBe(4);
    expect(iconStep("ArrowDown", 3, 7, lines)).toBe(5);
    expect(iconStep("ArrowUp", 6, 7, lines)).toBe(4);
    expect(iconStep("ArrowDown", 6, 7, lines)).toBe(6);
    expect(iconStep("ArrowRight", 6, 7, lines)).toBe(6);
    expect(iconStep("ArrowUp", -1, 7, lines)).toBe(0);
    expect(iconStep("Enter", 1, 7, lines)).toBeUndefined();
    expect(topsOf(lines, 30, 100)).toEqual([0, 30, 130, 230, 260, 360]);
  });
  it("draws the lines near what is in sight", () => {
    const tops = topsOf(linesOf(5000, [], 5), 30, 100);
    expect(lineAt(tops, 250)).toBe(2);
    const [from, to] = drawnLines(tops, 50_000, 800);
    expect(from).toBeLessThanOrEqual(492); expect(to).toBeGreaterThanOrEqual(508); expect(to - from).toBeLessThan(40);
    expect(drawnLines(tops, 1e9, 800)[1]).toBe(1000);
    expect(drawnLines([0], 0, 800)).toEqual([0, 0]);
    expect([acrossFor(500, 100, 8), acrossFor(40, 100, 8)]).toEqual([4, 1]);
  });
  it("knows the way to a folder, and keeps the ending of a long name", () => {
    expect(wayTo("A/B/C")).toEqual(["", "A", "A/B"]);
    expect(wayTo("")).toEqual([]);
    expect(twoLines("Lease.md", 136)).toBe("Lease.md");
    expect(twoLines("A very long name for the agreement about the roof.md", 136)).toMatch(/^A very.*….* ?roof\.md$/);
  });
});
