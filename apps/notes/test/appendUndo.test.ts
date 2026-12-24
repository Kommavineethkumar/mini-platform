// The way back of "Add to a note" (src/appendUndo.ts): it takes out exactly the lines one append put in, wherever they are now,
// and leaves everything else. What can't be told apart, or was edited, stays.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { appendAsk, appendPut, type AppendInput } from "../src/append";
import { APPEND_UNDO, LINES_CHANGED, LINES_TWICE, linesHint, takeOut } from "../src/appendUndo";
import { CHANGED_SINCE, type Note, type UndoHint } from "../src/core";
import worker from "../src/worker";
import { fakeCtx } from "./fake-ctx";

const must = <T,>(v: T | null | undefined): T => { if (v == null) throw new Error("missing"); return v; };
/** Adds to `text`, and answers the new text with what its undo carries. */
const add = (text: string, input: Partial<AppendInput> & { text: string }) => {
  const put = appendPut(text, appendAsk({ id: "n_1", ...input }));
  return { text: put.text, hint: linesHint(text, put) };
};
const out = (now: string, hint: ReturnType<typeof linesHint>) => takeOut(now, must(hint), false);

describe("taking lines out again", () => {
  it("gives back the very text from before, for every way of adding", () => {
    for (const before of ["", "# Log", "# Log\n", "# Log\n\n- a", "# Log\n\n- a\n\n\n", "# Log\n\nA line.\n\n## Monday\n\n- a\n\n## Tuesday\n\nb\n", "# Log\r\n\r\n- a\r\n", "\n\n# Log\n\n| a |\n| - |"]) {
      for (const ask of [{ text: "- b" }, { text: "\n\nTwo\n\nparts\n\n" }, { text: "top", at: "top" as const }, { text: "- m", heading: "Monday" }, { text: "- m", heading: "Monday", at: "top" as const }, { text: "- n", heading: "New", at: "top" as const }, { text: "| c |" }]) {
        const a = add(before, ask);
        expect(out(a.text, a.hint), JSON.stringify([before, ask])).toEqual({ text: before });
      }
    }
  });

  it("takes only its own lines when others were added after, in any order", () => {
    const a = add("# Log", { text: "- a" }), b = add(a.text, { text: "- b" }), c = add(b.text, { text: "A last word." });
    expect(out(c.text, a.hint)).toEqual({ text: "# Log\n\n- b\n\nA last word." });
    expect(out(c.text, b.hint)).toEqual({ text: "# Log\n\n- a\n\nA last word." });
    expect(out(c.text, c.hint)).toEqual({ text: b.text });
  });

  it("finds them where the person moved them, and leaves the person's edits", () => {
    const a = add("# Log\n\n- mine", { text: "- a\n- b" });
    expect(out("# My log\n\n- a\n- b\n- mine, changed\n\nMore.\n", a.hint)).toEqual({ text: "# My log\n\n- mine, changed\n\nMore.\n" });
  });

  it("leaves lines that were edited, are gone, or are there twice", () => {
    const a = add("# Log", { text: "- a\n- b" });
    expect(out("# Log\n\n- a\n- b!", a.hint)).toEqual({ why: LINES_CHANGED });
    expect(out("# Log\n\n- a\n- mine\n- b", a.hint)).toEqual({ why: LINES_CHANGED });
    expect(out("# Log", a.hint)).toEqual({ why: LINES_CHANGED });
    expect(out("# Log\n\n- a\n- b\n\nand\n\n- a\n- b", a.hint)).toEqual({ why: LINES_TWICE });
  });

  it("never takes the person's own line that says the same: there before, it is told apart only while the note is as it was left", () => {
    const a = add("# Shop\n\n- milk", { text: "- milk" });
    expect(takeOut(a.text, must(a.hint), true)).toEqual({ text: "# Shop\n\n- milk" });
    // The run's line was deleted by hand, or something else was written: whose the one left is can't be said.
    expect(out("# Shop\n\n- milk", a.hint)).toEqual({ why: LINES_TWICE });
  });

  it("keeps a heading it made while there is something else under it", () => {
    const a = add("# Log", { text: "- a", heading: "Today" }), b = add(a.text, { text: "- b", heading: "Today" });
    expect(out(b.text, a.hint)).toEqual({ text: "# Log\n\n## Today\n\n- b" });
    expect(out(a.text, a.hint)).toEqual({ text: "# Log" });
  });

  it("carries none of the words", () => {
    const a = add("# Log", { text: "- the code is 4111 1111 1111 1111" });
    expect(JSON.stringify(a.hint)).not.toContain("4111");
  });
});

describe("notes.append.v1 and its undo", () => {
  type Ctx = ReturnType<typeof fakeCtx>["ctx"];
  let now = 1_000_000;
  const later = (ms = 1000) => { now += ms; vi.setSystemTime(now); };
  beforeEach(() => { vi.useFakeTimers(); now = 1_000_000; vi.setSystemTime(now); });
  afterEach(() => { vi.useRealTimers(); });
  const press = (undo: UndoHint | undefined, ctx: Ctx) => { const u = must(undo); return (worker[u.action as keyof typeof worker] as (i: unknown, c: unknown) => Promise<unknown>)(u.input, ctx); };
  const text = (store: Map<string, unknown>, id: string) => (store.get(`note:${id}`) as Note).text;

  it("three appends within one minute are all taken back, and the note the first one made goes to Trash", async () => {
    const { ctx, store } = fakeCtx();
    const runs = [];
    for (const t of ["- a", "- b", "- c"]) { runs.push(await worker["notes.append.v1"]({ title: "Log", text: t }, ctx)); later(); }
    expect(runs[2]?.undo).toMatchObject({ action: APPEND_UNDO, title: "Take 1 line back out of “Log”" });
    for (const r of runs.reverse()) { await press(r.undo, ctx); later(); }
    expect((store.get(`note:${runs[0]?.id}`) as Note).trashedAt).toBeTruthy();
  });

  it("a note it made stays once it says anything else, or was pinned", async () => {
    const { ctx, store } = fakeCtx();
    const a = await worker["notes.append.v1"]({ title: "Log", text: "- a" }, ctx);
    later();
    await worker["notes.update.v1"]({ id: a.id, pinned: true }, ctx);
    await expect(press(a.undo, ctx)).rejects.toMatchObject({ code: "conflict", message: CHANGED_SINCE });
    await worker["notes.update.v1"]({ id: a.id, pinned: false, text: "# Log\n\n- a\n- mine" }, ctx);
    await expect(press(a.undo, ctx)).rejects.toMatchObject({ code: "conflict" });
    expect((store.get(`note:${a.id}`) as Note).trashedAt).toBeUndefined();
  });

  it("keeps what the person wrote since, and says why when it leaves the lines", async () => {
    const { ctx, store } = fakeCtx();
    const { id } = await worker["notes.create.v1"]({ text: "# Log" }, ctx);
    const a = await worker["notes.append.v1"]({ id, text: "- a" }, ctx), b = await worker["notes.append.v1"]({ id, text: "- b" }, ctx);
    later();
    await worker["notes.update.v1"]({ id, text: "# Log\n\nMine.\n\n- a\n- b, edited" }, ctx);
    await expect(press(b.undo, ctx)).rejects.toMatchObject({ code: "conflict", message: LINES_CHANGED });
    await press(a.undo, ctx);
    expect(text(store, id)).toBe("# Log\n\nMine.\n\n- b, edited");
  });

  it("never touches a note in Trash, one that is gone, or one the person keeps from agents and apps", async () => {
    const { ctx, store } = fakeCtx();
    const { id } = await worker["notes.create.v1"]({ text: "# Log" }, ctx);
    const a = await worker["notes.append.v1"]({ id, text: "- a" }, ctx);
    await worker["notes.update.v1"]({ id, agentAccess: "read" }, ctx);
    const recipes = { ...ctx, actor: { kind: "app", appId: "dev.mini.recipes" } } as unknown as Ctx;
    await expect(press(a.undo, recipes)).rejects.toThrow(/marked this note/);
    await worker["notes.delete.v1"]({ id }, ctx);
    const trashed = JSON.stringify(store.get(`note:${id}`));
    await expect(press(a.undo, ctx)).rejects.toThrow(/in Trash/);
    expect(JSON.stringify(store.get(`note:${id}`))).toBe(trashed);
    await worker["notes.delete.v1"]({ id, permanent: true }, ctx);
    await expect(press(a.undo, ctx)).rejects.toThrow("That note is no longer here.");
  });

  it("refuses an input that is not one of its own", async () => {
    const { ctx } = fakeCtx();
    const { id } = await worker["notes.create.v1"]({ text: "# Log\n\n- a" }, ctx);
    for (const bad of [{ id }, { id, lines: 0, chars: 0, mark: "x" }, { id, lines: 1, chars: 3, mark: 4 }]) await expect(worker["notes.append.undo.v1"](bad as never, ctx)).rejects.toThrow(/undo/);
  });
});
