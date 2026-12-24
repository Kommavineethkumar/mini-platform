// The worker's side of bringing notes in, taking them back and taking all of them out: nothing the window sends is trusted, nothing
// already here is changed, and every note added can be taken back.
import { describe, expect, it } from "vitest";
import { addNotes, allNotes, NotSeen } from "../src/bring/desk";
import { CALL_NOTES, LAST_KEY, MARK, markLength, markOf, noteIdOf, type AddInput, type ImportRecord, type NewNote } from "../src/bring/model";
import type { Ready } from "../src/bring/plan";
import { readMiniFile } from "../src/bring/miniFile";
import { MAX_TEXT, type Note } from "../src/core";
import worker from "../src/worker";
import { fakeCtx } from "./fake-ctx";

const live = (store: Map<string, unknown>) => [...store.entries()].filter(([k, v]) => k.startsWith("note:") && !(v as Note).trashedAt).map(([, v]) => v as Note);
const add = (ctx: ReturnType<typeof fakeCtx>["ctx"], notes: NewNote[], more: Partial<AddInput> = {}) => worker["notes.import.add.v1"]({ notes, from: "obsidian", ...more }, ctx);
const check = (ctx: ReturnType<typeof fakeCtx>["ctx"]) => ({ importCheck: async (marks: string[], expectedWorkspace?: string) => worker["notes.import.check.v1"]({ marks, ...(expectedWorkspace === undefined ? {} : { expectedWorkspace }) }, ctx) });
const T = Date.UTC(2025, 1, 2);

describe("marks", () => {
  it("tell texts apart and pass over blank space at the end", () => {
    expect(markOf("a \n")).toBe(markOf("a"));
    expect(new Set(Array.from({ length: 5_000 }, (_, i) => markOf(`Note ${i}`))).size).toBe(5_000);
    for (let n = 0; n < 1_500; n++) { const m = markOf("x".repeat(n)); expect(m).toMatch(MARK); expect(markLength(m)).toBe(n); }
    for (const t of ["", "a", "x".repeat(MAX_TEXT)]) { expect(markOf(t)).toMatch(MARK); expect(noteIdOf(markOf(t))).toMatch(/^n_[a-z0-9]+$/); }
  });
});

describe("notes.import.add.v1", () => {
  it("adds notes with their dates, pin and kind, says what is here, and keeps what it needs to take them back", async () => {
    const { ctx, store } = fakeCtx();
    await worker["notes.create.v1"]({ text: "# Here" }, ctx);
    const marks = ["# Here", "# New"].map(markOf);
    expect(await worker["notes.import.check.v1"]({ marks }, ctx)).toEqual({ here: [marks[0]] });
    const r = await add(ctx, [{ text: "# New", createdAt: T, updatedAt: T + 5, pinned: true, kind: "recipe", agentAccess: "read" }, { text: "# Two" }]);
    expect(r).toMatchObject({ added: 2, here: 0, undo: { action: "notes.import.undo.v1", input: { import: r.import }, title: "Take back 2 notes from Obsidian" } });
    expect(live(store).find((n) => n.text === "# New")).toEqual({ id: noteIdOf(markOf("# New")), text: "# New", createdAt: T, updatedAt: T + 5, pinned: true, kind: "recipe", agentAccess: "read" });
    const again = await add(ctx, [{ text: "# New" }, { text: "# Three" }, { text: "# Three  " }], { import: r.import });
    expect(again).toMatchObject({ import: r.import, added: 1, here: 2 });
    expect((await worker["notes.import.check.v1"](undefined, ctx)).last).toEqual({ id: r.import, from: "obsidian", at: expect.any(Number), count: 3 });
    // The record holds ids and times, never words.
    expect(JSON.stringify(store.get(LAST_KEY))).not.toContain("New");
  });

  it("knows a note it added after that was edited here, and never writes over it", async () => {
    const { ctx, store } = fakeCtx();
    const r = await add(ctx, [{ text: "# Plan", updatedAt: T }]);
    const id = noteIdOf(markOf("# Plan"));
    await worker["notes.update.v1"]({ id, text: "# Plan\nmy words" }, ctx);
    expect(await worker["notes.import.check.v1"]({ marks: [markOf("# Plan")] }, ctx)).toMatchObject({ here: [markOf("# Plan")] });
    expect(await add(ctx, [{ text: "# Plan" }], { import: r.import })).toMatchObject({ added: 0, here: 1 });
    // A copy, when that is asked for, is a note of its own.
    expect(await add(ctx, [{ text: "# Plan" }, { text: "# Plan" }], { duplicates: "keep" })).toMatchObject({ added: 2, here: 0 });
    expect(live(store).map((n) => n.text).sort()).toEqual(["# Plan", "# Plan", "# Plan\nmy words"]);
  });

  it("refuses what it was not given properly, and then writes nothing", async () => {
    const { ctx, store } = fakeCtx();
    const bad: [unknown, RegExp][] = [
      [undefined, /"notes" must be a list/], [{ notes: [], from: "notion" }, /"notes" must be a list/],
      [{ notes: Array.from({ length: CALL_NOTES + 1 }, () => ({ text: "x" })), from: "notion" }, /"notes" must be a list/],
      [{ notes: [{ text: "x" }], from: "__proto__" }, /"from" must be one of/], [{ notes: [{ text: 5 }], from: "keep" }, /needs its "text"/],
      [{ notes: [{ text: "ok" }, { text: " \n" }], from: "keep" }, /no words/], [{ notes: [{ text: "x".repeat(MAX_TEXT + 1) }], from: "keep" }, /too long/],
      [{ notes: [{ text: "x", kind: "virus" }], from: "keep" }, /"kind"/], [{ notes: [{ text: "x" }], from: "keep", import: "../x" }, /"import"/],
      [{ notes: [{ text: "x" }], from: "keep", import: "i_gone" }, /Another import began/], [{ notes: [{ text: "x" }], from: "keep", expectedWorkspace: "other" }, /Workspace changed/],
    ];
    for (const [input, words] of bad) await expect(worker["notes.import.add.v1"](input as AddInput, ctx)).rejects.toThrow(words);
    expect([...store.keys()]).toEqual([]);
    await expect(worker["notes.import.check.v1"]({ marks: ["n_x"] }, ctx)).rejects.toThrow(/"marks"/);
  });

  it("does not believe a time that cannot be one, or keys that are not a note's", async () => {
    const { ctx, store } = fakeCtx();
    const before = Date.now();
    await add(ctx, [{ text: "a", createdAt: Date.now() + 9e10, updatedAt: Number.NaN, id: "n_x", trashedAt: 5, source: { appId: "x" } } as unknown as NewNote, { text: "b", createdAt: T + 50, updatedAt: T }]);
    const [a, b] = ["a", "b"].map((t) => live(store).find((n) => n.text === t));
    expect(a).toEqual({ id: noteIdOf(markOf("a")), text: "a", pinned: false, createdAt: a?.updatedAt, updatedAt: expect.any(Number) });
    expect(a?.updatedAt).toBeGreaterThanOrEqual(before);
    expect(b).toMatchObject({ createdAt: T, updatedAt: T });
  });
});

describe("notes.import.undo.v1", () => {
  it("moves the import to Trash and leaves the notes changed since, and the same files can come in again", async () => {
    const { ctx, store } = fakeCtx();
    await worker["notes.create.v1"]({ text: "# Mine" }, ctx);
    const r = await add(ctx, [{ text: "# A", updatedAt: T }, { text: "# B", updatedAt: T }, { text: "# C", updatedAt: T }]);
    await worker["notes.update.v1"]({ id: noteIdOf(markOf("# B")), pinned: true }, ctx);
    await worker["notes.delete.v1"]({ id: noteIdOf(markOf("# C")) }, ctx);
    expect(await worker["notes.import.undo.v1"]({ import: r.import }, ctx)).toEqual({ removed: 1, stayed: 1, message: "1 note moved to Trash. 1 note you changed since stays." });
    expect(live(store).map((n) => n.text).sort()).toEqual(["# B", "# Mine"]);
    expect((await worker["notes.trash.list.v1"](undefined, ctx)).notes.map((n) => n.text).sort()).toEqual(["# A", "# C"]);
    await expect(worker["notes.import.undo.v1"]({ import: r.import }, ctx)).rejects.toThrow("That import can no longer be taken back.");
    expect(await add(ctx, [{ text: "# A" }, { text: "# B" }, { text: "# C" }])).toMatchObject({ added: 2, here: 1 });
    // They came back in their own places, not beside the ones in Trash.
    expect([...store.keys()].filter((k) => k.startsWith("note:"))).toHaveLength(4);
  });

  it("does not let an agent take away a note it may only read", async () => {
    const { ctx, store } = fakeCtx();
    const r = await add(ctx, [{ text: "# Kept", agentAccess: "read" }, { text: "# Free" }]);
    ctx.actor = { kind: "agent", appId: "dev.mini.agent" } as typeof ctx.actor;
    expect(await worker["notes.import.undo.v1"]({ import: r.import }, ctx)).toMatchObject({ removed: 1, stayed: 1 });
    expect(live(store).map((n) => n.text)).toEqual(["# Kept"]);
  });
});

describe("a large library", () => {
  const ready = (i: number): Ready => ({ note: { text: `# Note ${i}\n${"words ".repeat(20)}`, updatedAt: T + i }, title: `Note ${i}`, mark: "" });
  it("comes in as one import in several calls, goes out in pages, and is taken back as one", async () => {
    const { ctx, store } = fakeCtx();
    const plan = { adds: Array.from({ length: 1_030 }, (_, i) => ready(i)), known: 0, over: 0 };
    let calls = 0;
    const done = await addNotes(plan, "evernote", false, { ...check(ctx), importAdd: async (input) => { calls++; return worker["notes.import.add.v1"](input, ctx); } });
    expect(done).toMatchObject({ added: 1_030, here: 0 });
    expect(calls).toBe(6);
    expect((store.get(LAST_KEY) as ImportRecord).notes).toHaveLength(1_030);
    const zip = await allNotes({ exportAll: async (cursor) => worker["notes.export.all.v1"](cursor ? { cursor } : {}, ctx) });
    expect(zip?.count).toBe(1_030);
    expect((await worker["notes.import.undo.v1"]({ import: done.import }, ctx)).message).toBe("1,030 notes moved to Trash.");
    expect(live(store)).toEqual([]);
  });

  it("keeps what was added when a later call fails, still as one import", async () => {
    const { ctx } = fakeCtx();
    const plan = { adds: Array.from({ length: 450 }, (_, i) => ready(i)), known: 0, over: 0 };
    let calls = 0;
    const done = await addNotes(plan, "keep", false, { ...check(ctx), importAdd: async (input) => { if (++calls === 3) throw new Error("gone"); return worker["notes.import.add.v1"](input, ctx); } });
    expect(done).toMatchObject({ added: 400, error: new Error("gone") });
    expect(await worker["notes.import.undo.v1"]({ import: done.import }, ctx)).toMatchObject({ removed: 400, stayed: 0 });
    await expect(addNotes(plan, "keep", false, { ...check(ctx), importAdd: async () => { throw new Error("gone"); } })).rejects.toThrow("gone");
  });

  it.each([1, 2])("goes on when the answer to piece %i is lost: the notes are found, counted and can be taken back", async (piece) => {
    const { ctx, store } = fakeCtx();
    await add(ctx, [{ text: "# Earlier" }], { from: "keep" });
    const plan = { adds: Array.from({ length: 450 }, (_, i) => ready(i)), known: 0, over: 0 };
    let calls = 0;
    const done = await addNotes(plan, "keep", false, { ...check(ctx), importAdd: async (input) => { const r = await worker["notes.import.add.v1"](input, ctx); if (++calls === piece) throw Object.assign(new Error("late"), { code: "timeout" }); return r; } });
    expect(done).toMatchObject({ added: 450, import: (store.get(LAST_KEY) as ImportRecord).id });
    expect(done.error).toBeUndefined();
    expect(await worker["notes.import.undo.v1"]({ import: done.import }, ctx)).toMatchObject({ removed: 450, stayed: 0 });
    expect(live(store).map((n) => n.text)).toEqual(["# Earlier"]);
  });

  it("does not take another window's import for its own, nor say that nothing was added when it could not look", async () => {
    const { ctx } = fakeCtx();
    const plan = { adds: [ready(1), ready(2)], known: 0, over: 0 }, late = () => Object.assign(new Error("late"), { code: "timeout" });
    await expect(addNotes(plan, "keep", false, { ...check(ctx), importAdd: async () => { await add(ctx, [{ text: "# Theirs" }], { from: "keep" }); throw late(); } })).rejects.toThrow("late");
    let asked = 0;
    await expect(addNotes(plan, "keep", false, { importCheck: async (marks, ws) => { if (++asked > 1) throw late(); return check(ctx).importCheck(marks, ws); }, importAdd: async () => { throw late(); } })).rejects.toBeInstanceOf(NotSeen);
  });
});

describe("notes.export.all.v1", () => {
  it("gives each live note as a file that reads back exactly, and leaves out Trash", async () => {
    const { ctx } = fakeCtx();
    const { id } = await worker["notes.create.v1"]({ text: "# A\n\n", pinned: true, kind: "clip" }, ctx);
    const gone = await worker["notes.create.v1"]({ text: "# Gone" }, ctx);
    await worker["notes.delete.v1"]({ id: gone.id }, ctx);
    const { note } = await worker["notes.get.v1"]({ id }, ctx);
    const out = await worker["notes.export.all.v1"](undefined, ctx);
    expect(out.files.map((f) => f.name)).toEqual(["A.md"]);
    expect(readMiniFile(out.files[0]?.content ?? "")).toEqual({ text: "# A\n\n", pinned: true, kind: "clip", createdAt: note.createdAt, updatedAt: note.updatedAt });
  });
});
