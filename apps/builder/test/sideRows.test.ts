// Your apps in Mini's sidebar (core/sideRows.ts): each view of Builder changes only the rows it knows about.
import { describe, expect, it } from "vitest";
import type { SidebarEntry } from "@mini/sdk";
import type { ProjectInfo } from "../src/core/persist";
import { BEAT_MS, MAX_ROWS, projectOfRow, rowChanges, rowOf, type ThisView } from "../src/core/sideRows";

const app = (id: string, updatedAt: number, name = id): ProjectInfo => ({ id, name, blueprint: "quick", updatedAt });
const view = (v: Partial<ThisView> = {}): ThisView => ({ me: "v1", building: false, asks: false, news: false, ...v });
/** What Mini holds after the changes. */
const apply = (have: SidebarEntry[], c: ReturnType<typeof rowChanges>): SidebarEntry[] => {
  const m = new Map(have.map((e) => [e.id, e]));
  for (const id of c.remove) m.delete(id);
  for (const r of c.upsert) m.set(r.id, { ...r, ...(r.ownerInstance ? {} : { ownerInstance: undefined }) } as SidebarEntry);
  return [...m.values()];
};
const row = (list: SidebarEntry[], project: string) => list.find((e) => e.id === rowOf(project))!;
const NOW = 1_000_000;

describe("your apps in the sidebar", () => {
  it("lists every kept app, leaves the studio's old drafts out, and marks the open one as this view's", () => {
    const rows = apply([], rowChanges([], [app("a", 1), app("b", 2), app("legacy:quick", 3)], view({ project: "a", name: "Tally" }), NOW));
    expect(rows.map((r) => r.id).sort()).toEqual(["app:a", "app:b"]);
    expect(row(rows, "a")).toMatchObject({ title: "Tally", state: { active: true }, ownerInstance: "v1", kind: "item" });
    expect(row(rows, "b").ownerInstance).toBeUndefined();
    expect(row(rows, "b").state?.active).toBeUndefined();
  });

  it("says nothing when nothing changed", () => {
    const projects = [app("a", 1), app("b", 2)];
    const rows = apply([], rowChanges([], projects, view({ project: "a" }), NOW));
    expect(rowChanges(rows, projects, view({ project: "a" }), NOW)).toEqual({ upsert: [], remove: [] });
  });

  it("two views at work keep each other's rows", () => {
    // The first one has no name yet: its row says what was asked for, and goes on saying it.
    const projects = [app("a", 1, ""), app("b", 2)];
    let rows = apply([], rowChanges([], projects, view({ project: "a", name: "Make a tally", building: true }), NOW));
    rows = apply(rows, rowChanges(rows, projects, view({ me: "v2", project: "b" }), NOW + 1000));
    expect(row(rows, "a")).toMatchObject({ title: "Make a tally", state: { loading: true }, subtitle: "Building", ownerInstance: "v1" });
    expect(row(rows, "b")).toMatchObject({ state: { active: true }, ownerInstance: "v2" });
    // The first one is done: the second one's row stands.
    rows = apply(rows, rowChanges(rows, projects, view({ project: "a", news: true }), NOW + 2000));
    expect(row(rows, "a").state).toEqual({ active: true, unread: true });
    expect(row(rows, "a").subtitle).toBeUndefined();
    expect(row(rows, "b").ownerInstance).toBe("v2");
  });

  it("lets go of the app it leaves", () => {
    const projects = [app("a", 1), app("b", 2)];
    let rows = apply([], rowChanges([], projects, view({ project: "a" }), NOW));
    rows = apply(rows, rowChanges(rows, projects, view({ project: "b" }), NOW));
    expect(row(rows, "a").ownerInstance).toBeUndefined();
    expect(row(rows, "a").state).toEqual({});
    expect(row(rows, "b").ownerInstance).toBe("v1");
  });

  it("clears a build whose view is gone, and never one that still says it is at it", () => {
    const projects = [app("a", 1)];
    const rows = apply([], rowChanges([], projects, view({ me: "gone", project: "a", building: true }), NOW));
    expect(rowChanges(rows, projects, view(), NOW + BEAT_MS).upsert).toEqual([]);
    const later = apply(rows, rowChanges(rows, projects, view(), NOW + 4 * BEAT_MS));
    expect(row(later, "a").state?.loading).toBeUndefined();
    expect(row(later, "a").ownerInstance).toBeUndefined();
  });

  it("takes a renamed and a deleted app along, and says when a build waits for an answer", () => {
    const rows = apply([], rowChanges([], [app("a", 1, "Old"), app("b", 2)], view(), NOW));
    const c = rowChanges(rows, [app("a", 1, "New name")], view({ project: "a", name: "New name", building: true, asks: true }), NOW);
    expect(c.remove).toEqual(["app:b"]);
    expect(row(apply(rows, c), "a")).toMatchObject({ title: "New name", subtitle: "Needs your answer", state: { unread: true } });
  });

  it("keeps the apps changed last, and always the open one", () => {
    const many = Array.from({ length: MAX_ROWS + 10 }, (_, i) => app(`p${i}`, i));
    const { upsert } = rowChanges([], many, view({ project: "p0" }), NOW);
    expect(upsert).toHaveLength(MAX_ROWS + 1);
    expect(upsert.map((r) => r.id)).toContain("app:p0");
    expect(upsert.map((r) => r.id)).not.toContain("app:p1");
  });

  it("knows its own rows", () => {
    expect(projectOfRow(rowOf("x"))).toBe("x");
    expect(projectOfRow("app:")).toBeNull();
    expect(projectOfRow("note:1")).toBeNull();
  });
});

it("the open app's row has the icon it has now, before the kept list knows it", () => {
  const list = [{ id: "a", name: "Tally", blueprint: "focus", updatedAt: 1 }] as never;
  const view = { me: "v1", project: "a", name: "Tally", building: false, asks: false, news: false };
  expect(rowChanges([], list, view, 5).upsert[0]?.icon).toBeUndefined();
  const drawn = rowChanges([], list, { ...view, mark: { glyph: "truck", colour: "#0b7069" } }, 5).upsert[0]?.icon;
  expect(drawn).toContain("data:image/svg+xml");
  expect(rowChanges([], list, { ...view, mark: { glyph: "star", colour: "#0b7069" } }, 5).upsert[0]?.icon).not.toBe(drawn);
});

describe("apps pinned on Start", () => {
  it("puts the apps pinned on Start first, with Unpin, and lets a row go back to its place", () => {
    const projects = [app("a", 1), app("b", 2), app("c", 3)];
    let rows = apply([], rowChanges([], projects, view(), NOW, ["b", "a"]));
    // As on Start: the pinned ones keep the order of the list, the one changed last first.
    expect(row(rows, "b")).toMatchObject({ order: 0, actions: [{ id: "unpin", label: "Unpin" }, { id: "name", label: "Name and icon…" }] });
    expect(row(rows, "a").order).toBe(1);
    expect(row(rows, "c").order).toBeUndefined();
    expect(row(rows, "c").actions?.[0]).toEqual({ id: "pin", label: "Pin to top" });
    expect(rowChanges(rows, projects, view(), NOW, ["b", "a"]).upsert).toEqual([]);
    const c = rowChanges(rows, projects, view(), NOW, ["a"]);
    expect(c.upsert.map((r) => r.id).sort()).toEqual(["app:a", "app:b"]);
    rows = apply(rows, c);
    expect(row(rows, "b").order).toBeUndefined();
  });
  it("keeps a pinned app's row though forty others changed since", () => {
    const projects = [app("old", 0), ...Array.from({ length: MAX_ROWS + 5 }, (_, i) => app(`p${i}`, i + 1))];
    const { upsert } = rowChanges([], projects, view(), NOW, ["old"]);
    expect(upsert).toHaveLength(MAX_ROWS);
    expect(upsert.some((r) => r.id === "app:old")).toBe(true);
  });
});
