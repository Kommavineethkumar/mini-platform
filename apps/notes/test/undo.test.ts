// "The bar knows the pane", one undo: each change Notes makes answers with how to take it back (`undo`), and that undo
// only ever touches the note as the change left it.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import manifest from "../manifest.json";
import worker from "../src/worker";
import { CHANGED_SINCE, REVISION_GAP_MS, undoText } from "../src/core";
import type { Note, UndoHint } from "../src/core";
import { fakeCtx } from "./fake-ctx";

beforeEach(() => { vi.useFakeTimers(); vi.setSystemTime(1_000_000); });
afterEach(() => { vi.useRealTimers(); });

type Ctx = ReturnType<typeof fakeCtx>["ctx"];
/** What the actions here answer, as far as these tests read it. */
type Result = { id: string; note: { updatedAt: number }; undo?: UndoHint; deleted?: boolean; restored?: boolean };
const must = <T,>(v: T | null | undefined, what = "value"): T => { if (v == null) throw new Error(`${what} is not there`); return v; };

const run = (id: string, input: unknown, ctx: Ctx) =>
  (worker[id as keyof typeof worker] as (i: unknown, c: unknown) => Promise<Result>)(input, ctx);
/** Presses a result's undo, as the bar would. */
const runUndo = async (r: Result, ctx: Ctx) => { const u = must(r.undo, "undo"); return run(u.action, u.input, ctx); };

describe("undo from the bar", () => {
  it("a new note's undo moves it to Trash, and its own undo takes it out again", async () => {
    const { ctx, store } = fakeCtx();
    const made = await run("notes.create.v1", { text: "Standup\nnotes" }, ctx);
    expect(made.undo).toEqual({ action: "notes.delete.v1", input: { id: made.id, expectedUpdatedAt: 1_000_000, expectedMark: expect.any(String) }, title: "Move “Standup” to Trash" });

    const gone = await runUndo(made, ctx);
    expect(gone).toMatchObject({ deleted: true, undo: { action: "notes.restore.v1", input: { id: made.id } } });
    expect((store.get(`note:${made.id}`) as Note).trashedAt).toBe(1_000_000);

    const back = await runUndo(gone, ctx);
    expect(back).toMatchObject({ restored: true });
    expect((store.get(`note:${made.id}`) as Note).trashedAt).toBeUndefined();

    // Taking it out of Trash can be taken back too: it goes back to Trash, while it is as it came out.
    expect(back.undo).toEqual({ action: "notes.delete.v1", input: { id: made.id, expectedMark: expect.any(String), expectedUpdatedAt: 1_000_000 }, title: "Move “Standup” back to Trash" });
    vi.setSystemTime(1_000_900);
    expect(await runUndo(back, ctx)).toMatchObject({ deleted: true });
    expect((store.get(`note:${made.id}`) as Note).trashedAt).toBe(1_000_900);
  });

  it("a note that was made, added to and put back as it was made can still go; one that says something else stays", async () => {
    const { ctx, store } = fakeCtx();
    const made = await run("notes.create.v1", { text: "Trip" }, ctx);
    vi.setSystemTime(1_000_100);
    const added = await run("notes.append.v1", { id: made.id, text: "- a" }, ctx);
    await expect(runUndo(made, ctx)).rejects.toThrow(/changed since/);
    vi.setSystemTime(1_000_200);
    await runUndo(added, ctx);
    expect(await runUndo(made, ctx)).toMatchObject({ deleted: true });
    expect((store.get(`note:${made.id}`) as Note).trashedAt).toBe(1_000_200);
  });

  it("does not let an earlier Undo restore a note that was put in Trash again later", async () => {
    const { ctx, store } = fakeCtx();
    const note = await run("notes.create.v1", { text: "Plan" }, ctx);
    const first = await run("notes.delete.v1", { id: note.id }, ctx);
    vi.setSystemTime(1_000_100);
    await run("notes.restore.v1", { id: note.id }, ctx);
    await run("notes.update.v1", { id: note.id, text: "Newer plan" }, ctx);
    vi.setSystemTime(1_000_200);
    const second = await run("notes.delete.v1", { id: note.id }, ctx);
    await expect(runUndo(first, ctx)).rejects.toThrow(/changed in Trash/i);
    expect(store.get(`note:${note.id}`)).toMatchObject({ text: "Newer plan", trashedAt: 1_000_200 });
    expect(await runUndo(second, ctx)).toMatchObject({ restored: true });
  });

  it("leaves a note taken out of Trash alone once it was edited after", async () => {
    const { ctx, store } = fakeCtx();
    const made = await run("notes.create.v1", { text: "Standup" }, ctx);
    const gone = await runUndo(made, ctx);
    const back = await runUndo(gone, ctx);
    vi.setSystemTime(1_000_500);
    await run("notes.update.v1", { id: made.id, text: "Standup and more" }, ctx);
    await expect(runUndo(back, ctx)).rejects.toThrow(CHANGED_SINCE);
    expect((store.get(`note:${made.id}`) as Note).trashedAt).toBeUndefined();
  });

  it("leaves a new note alone once it was edited after it was made", async () => {
    const { ctx, store } = fakeCtx();
    const made = await run("notes.create.v1", { text: "Standup" }, ctx);
    vi.setSystemTime(1_000_500);
    await run("notes.update.v1", { id: made.id, text: "Standup and more" }, ctx);
    await expect(runUndo(made, ctx)).rejects.toThrow(CHANGED_SINCE);
    expect((store.get(`note:${made.id}`) as Note).trashedAt).toBeUndefined();
  });

  it("a change to the text is undone by restoring the version before it, which is itself undoable", async () => {
    const { ctx, store } = fakeCtx();
    const made = await run("notes.create.v1", { text: "Plan\nmilk" }, ctx);
    vi.setSystemTime(1_000_000 + REVISION_GAP_MS + 1);
    const upd = await run("notes.update.v1", { id: made.id, text: "Plan\nmilk and tea" }, ctx);
    expect(upd.undo).toMatchObject({ action: "notes.revisions.restore.v1", input: { id: made.id, expectedUpdatedAt: upd.note.updatedAt }, title: "Put back “Plan” as it was" });

    vi.setSystemTime(1_000_000 + 2 * REVISION_GAP_MS);
    const restored = await runUndo(upd, ctx);
    expect(restored).toMatchObject({ restored: true, undo: { action: "notes.revisions.restore.v1" } });
    expect((store.get(`note:${made.id}`) as Note).text).toBe("Plan\nmilk");

    // Undoing the undo brings the change back.
    vi.setSystemTime(1_000_000 + 3 * REVISION_GAP_MS);
    await runUndo(restored, ctx);
    expect((store.get(`note:${made.id}`) as Note).text).toBe("Plan\nmilk and tea");
  });

  it("a restore refuses once the note changed since the change it would take back", async () => {
    const { ctx, store } = fakeCtx();
    const made = await run("notes.create.v1", { text: "Plan\nmilk" }, ctx);
    vi.setSystemTime(1_000_000 + REVISION_GAP_MS + 1);
    const upd = await run("notes.update.v1", { id: made.id, text: "Plan\nmilk and tea" }, ctx);
    vi.setSystemTime(1_000_000 + 2 * REVISION_GAP_MS + 2);
    await run("notes.update.v1", { id: made.id, text: "Plan\nmilk, tea and bread" }, ctx);
    await expect(runUndo(upd, ctx)).rejects.toThrow(CHANGED_SINCE);
    expect((store.get(`note:${made.id}`) as Note).text).toBe("Plan\nmilk, tea and bread");
  });

  it("offers no undo when no kept version holds the text before", async () => {
    const { ctx } = fakeCtx();
    const made = await run("notes.create.v1", { text: "Plan\nmilk" }, ctx);
    vi.setSystemTime(1_000_000 + REVISION_GAP_MS + 1);
    expect((await run("notes.update.v1", { id: made.id, text: "Plan\nmilk and tea" }, ctx)).undo).toBeDefined();
    // The next save inside the same burst keeps no version, so there is nothing to put back.
    vi.setSystemTime(1_000_000 + REVISION_GAP_MS + 2);
    expect((await run("notes.update.v1", { id: made.id, text: "Plan\nmilk and green tea" }, ctx)).undo).toBeUndefined();
    // Deleting for good has no undo.
    expect((await run("notes.delete.v1", { id: made.id, permanent: true }, ctx)).undo).toBeUndefined();
  });

  it("takes several changes back, the last one first, with a pin and a kind between them, and none that something else came after", async () => {
    const { ctx, store } = fakeCtx(), text = () => (store.get(`note:${made.id}`) as Note).text;
    const made = await run("notes.create.v1", { text: "Plan" }, ctx), later = () => vi.setSystemTime(Date.now() + REVISION_GAP_MS + 1);
    later(); const a = await run("notes.update.v1", { id: made.id, text: "Plan\nmilk" }, ctx);
    const pin = await run("notes.update.v1", { id: made.id, pinned: true }, ctx), kind = await run("notes.update.v1", { id: made.id, kind: "recipe" }, ctx);
    expect(pin.undo).toEqual({ action: "notes.update.v1", input: { id: made.id, pinned: false }, title: "Unpin “Plan” again" });
    expect(kind.undo).toEqual({ action: "notes.update.v1", input: { id: made.id, kind: "note" }, title: "Put the kind of “Plan” back" });
    later(); const b = await run("notes.update.v1", { id: made.id, text: "Plan\nmilk and tea" }, ctx);
    await expect(runUndo(a, ctx)).rejects.toThrow("That note changed since");
    for (const x of [b, kind, pin]) await runUndo(x, ctx);
    expect(store.get(`note:${made.id}`)).toMatchObject({ text: "Plan\nmilk", pinned: false });
    await runUndo(a, ctx);
    expect(text()).toBe("Plan");
    await runUndo(made, ctx);
    expect((store.get(`note:${made.id}`) as Note).trashedAt).toBeDefined();
  });

  it("names only Notes' own actions, and declares the guard it takes", () => {
    const ids = new Set(manifest.actions.map((a) => a.id));
    const n = { id: "n_1", text: "Plan", updatedAt: 5 };
    const u = must(undoText([{ id: "r_1", text: "Old", at: 1, savedAt: 2 }], "Old", n), "undo");
    for (const a of ["notes.delete.v1", "notes.restore.v1", u.action]) expect(ids.has(a)).toBe(true);
    const props = (id: string) => Object.keys((must(manifest.actions.find((a) => a.id === id), id).input as { properties: object }).properties);
    expect(props("notes.delete.v1")).toContain("expectedUpdatedAt");
    expect(props("notes.restore.v1")).toContain("expectedTrashedAt");
    expect(props("notes.revisions.restore.v1")).toContain("expectedUpdatedAt");
    expect(undoText([], "Old", n)).toBeNull();
  });
});
