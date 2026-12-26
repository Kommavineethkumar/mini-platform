// The rows of open notes in Mini's sidebar (src/openRow.ts): what the worker puts back when it publishes, what a view marks.
import { describe, expect, it } from "vitest";
import type { WorkerCtx } from "@mini/sdk/worker";
import type { SidebarEntry } from "@mini/types";
import { RECENT_IN_SIDEBAR, noteActions, titleOf, titleSpan } from "../src/core";
import { ALL_NOTES_ROW, MAX_ONLY_OPEN, isOnlyOpen, markChanges, onlyOpenIds, withOpenRows } from "../src/openRow";
import worker from "../src/worker";
import { fakeCtx } from "./fake-ctx";

const row = (id: string, over: Partial<SidebarEntry> = {}): SidebarEntry => ({ id, kind: "item", title: `Note ${id}`, lastActiveAt: 1, actions: noteActions(false), ...over });
const openRow = (id: string, owner?: string, at = 1) => row(id, { lastActiveAt: at, actions: [...noteActions(false), { id: "close", label: "Close" }], ...(owner ? { state: { active: true }, ownerInstance: owner } : {}) });
const note = (id: string) => ({ id, title: `Note ${id}`, pinned: false });

describe("the view's mark", () => {
  it("marks the listed row of the note it shows, and moves when it shows another", () => {
    const first = markChanges([row("a"), row("b")], "v1", note("a"), 5);
    expect(first).toEqual({ upsert: [{ ...row("a"), state: { active: true }, ownerInstance: "v1" }], remove: [] });
    const next = markChanges([...first.upsert, row("b")], "v1", note("b"), 6);
    expect(next.upsert.map((r) => [r.id, r.state, r.ownerInstance])).toEqual([["a", {}, ""], ["b", { active: true }, "v1"]]);
    expect(next.remove).toEqual([]);
  });

  it("adds a row for a note on neither list, that can be closed, and takes it away when the view moves on", () => {
    const { upsert } = markChanges([row("a")], "v1", note("old"), 5);
    expect(upsert).toEqual([{ id: "old", kind: "item", title: "Note old", lastActiveAt: 5, state: { active: true }, ownerInstance: "v1",
      actions: [{ id: "pin", label: "Pin" }, { id: "rename", label: "Rename…" }, { id: "close", label: "Close" }] }]);
    expect(markChanges([row("a"), ...upsert], "v1", null, 6)).toEqual({ upsert: [], remove: ["old"] });
    // A view that is let go to save memory leaves the row, unmarked.
    expect(markChanges(upsert, "v1", null, 6, { keep: true }).upsert[0]).toMatchObject({ id: "old", state: {}, ownerInstance: "" });
  });

  it("leaves another view's marks alone, and takes one over only when asked to", () => {
    const rows = [row("a", { state: { active: true }, ownerInstance: "v2" }), row("b")];
    expect(markChanges(rows, "v1", note("b"), 5).upsert.map((r) => r.id)).toEqual(["b"]);
    expect(markChanges(rows, "v1", note("a"), 5)).toEqual({ upsert: [], remove: [] });
    expect(markChanges(rows, "v1", note("a"), 5, { take: true }).upsert[0]?.ownerInstance).toBe("v1");
    expect(markChanges([openRow("a", "v1")], "v1", note("a"), 5, { take: true })).toEqual({ upsert: [], remove: [] });
  });
});

describe("the worker's rows", () => {
  it("puts the marks back and lists a note that is only open last, with its title as it is now", () => {
    const live = (id: string) => (id === "old" ? { text: "# Renamed\nsecret", pinned: false } : undefined);
    const rows = withOpenRows([row("a"), row("b")], [row("b", { ownerInstance: "v1", state: { active: true } }), openRow("old", "v2", 7), openRow("gone", "v3")], live);
    expect(rows.map((r) => [r.id, r.title, r.ownerInstance])).toEqual([["a", "Note a", undefined], ["b", "Note b", "v1"], ["old", "Renamed", "v2"]]);
    expect(rows[2]).toMatchObject({ lastActiveAt: 7, state: { active: true } });
    expect(rows[2] && isOnlyOpen(rows[2])).toBe(true);
    expect(JSON.stringify(rows)).not.toContain("secret");
  });

  it("keeps a bounded number of rows that are only open, those a view shows first", () => {
    const stored = [...Array.from({ length: 20 }, (_, i) => openRow(`o${i}`, undefined, i + 1)), openRow("shown", "v1", 0), ALL_NOTES_ROW, row("was-recent")];
    const ids = onlyOpenIds([], stored);
    expect(ids).toHaveLength(MAX_ONLY_OPEN);
    expect(ids.slice(0, 2)).toEqual(["shown", "o19"]);
  });

  it("through the real action: two views' marks survive a save, and All notes comes last once there are more notes", async () => {
    const f = fakeCtx();
    let rows: SidebarEntry[] = [];
    const base = f.ctx.cap.bind(f.ctx);
    f.ctx.cap = (async (capability: string, op: string, args?: unknown) => {
      if (capability !== "shell.sidebar") return base(capability, op, args);
      if (op === "list") return { entries: structuredClone(rows) };
      rows = structuredClone((args as { entries: SidebarEntry[] }).entries);
      return { count: rows.length };
    }) as WorkerCtx["cap"];
    const clock = Date.now;
    let t = 1_000;
    Date.now = () => ++t;
    try {
      const ids: string[] = [];
      for (let i = 0; i < RECENT_IN_SIDEBAR; i++) ids.push((await worker["notes.create.v1"]({ text: `N${i}` }, f.ctx)).id);
      expect(rows.map((r) => r.id)).toEqual([...ids].reverse());
      const [oldest = "", second = ""] = ids;
      const show = (id: string, view: string) => { const c = markChanges(rows, view, { id, title: "x", pinned: false }, t); rows = rows.map((r) => c.upsert.find((u) => u.id === r.id) ?? r); };
      show(oldest, "v1"); show(second, "v2");
      const { id: fresh } = await worker["notes.create.v1"]({ text: "Fresh" }, f.ctx);
      // The oldest fell off the recent list while it is open: it keeps a row, and every note still has one.
      expect(rows.map((r) => r.id)).toEqual([fresh, ...ids.slice(1).reverse(), oldest]);
      expect(rows.filter((r) => r.state?.active).map((r) => [r.id, r.ownerInstance])).toEqual([[second, "v2"], [oldest, "v1"]]);
      await worker["notes.delete.v1"]({ id: oldest }, f.ctx);
      expect(rows.map((r) => r.id)).toEqual([fresh, ...ids.slice(1).reverse()]);
      for (const text of ["One more", "And one"]) await worker["notes.create.v1"]({ text }, f.ctx);
      expect(rows.at(-2)).toMatchObject({ id: second, ownerInstance: "v2" });
      expect(rows.at(-1)).toEqual(ALL_NOTES_ROW);
      expect(rows).toHaveLength(RECENT_IN_SIDEBAR + 2);
    } finally { Date.now = clock; }
  });
});

it("titleSpan is where titleOf reads the title", () => {
  const text = "\n\n## Plan for May  \nbody";
  const at = titleSpan(text);
  expect(at && text.slice(at.start, at.end)).toBe("Plan for May");
  expect(titleOf(text)).toBe("Plan for May");
  expect(titleSpan(" \n ")).toBeNull();
});
