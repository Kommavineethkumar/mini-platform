// "Add to a note" (`notes.append.v1`): where the text goes (append.ts) and the action through the worker.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { LINES_CHANGED } from "../src/appendUndo";
import { appendAsk, appendText, newRunningNote, NOTE_FULL, notYetIn } from "../src/append";
import { AGENTS_ONLY_READ, CHANGED_SINCE, MAX_TEXT, REVISION_GAP_MS, type Note, type UndoHint } from "../src/core";
import worker from "../src/worker";
import { fakeCtx } from "./fake-ctx";

const add = (note: string, text: string, more: { heading?: string; at?: "end" | "top" } = {}) => appendText(note, appendAsk({ id: "n_1", text, ...more }));

describe("where the text goes", () => {
  it("adds at the end after a blank line, and keeps one list one list", () => {
    expect(add("# Log\n\nFirst", "Second")).toBe("# Log\n\nFirst\n\nSecond");
    expect(add("# Log\n\n- one\n\n\n", "- two\n- three\n")).toBe("# Log\n\n- one\n- two\n- three");
    expect(add("# T\n\n| a |\n| - |\n| 1 |", "| 2 |")).toBe("# T\n\n| a |\n| - |\n| 1 |\n| 2 |");
    expect(add("", "Hello")).toBe("Hello");
  });
  it("adds at the top under the title, never above it", () => {
    expect(add("# Log\n\n- one", "- zero", { at: "top" })).toBe("# Log\n\n- zero\n- one");
    expect(add("Log\nwords", "New", { at: "top" })).toBe("Log\n\nNew\n\nwords");
  });
  const NOTE = "# Log\n\nWhat this is.\n\n## Monday\n\n- a\n\n### Detail\n\nx\n\n## Tuesday\n\n- b";
  it("puts text under a heading, above the headings below it", () => {
    expect(add(NOTE, "- a2", { heading: " MONDAY " })).toBe(NOTE.replace("- a\n", "- a\n- a2\n"));
    expect(add(NOTE, "- a0", { heading: "## Monday", at: "top" })).toBe(NOTE.replace("- a\n", "- a0\n- a\n"));
    expect(add(NOTE, "- b2", { heading: "Tuesday" })).toBe(`${NOTE}\n- b2`);
  });
  it("makes a missing heading on the level of the others, last or first", () => {
    expect(add(NOTE, "- c", { heading: "Wednesday" })).toBe(`${NOTE}\n\n## Wednesday\n\n- c`);
    expect(add(NOTE, "- c", { heading: "Wednesday", at: "top" })).toBe(NOTE.replace("## Monday", "## Wednesday\n\n- c\n\n## Monday"));
    expect(add("Log\n\n# One\n\nx", "y", { heading: "Two" })).toBe("Log\n\n# One\n\nx\n\n# Two\n\ny");
    expect(add("# Log", "y", { heading: "One", at: "top" })).toBe("# Log\n\n## One\n\ny");
  });
  it("takes the last of two headings with the same words at the end, the first at the top", () => {
    const two = "# Log\n\n## Day\n\na\n\n## Day\n\nb";
    expect(add(two, "z", { heading: "Day" })).toBe(`${two}\n\nz`);
    expect(add(two, "z", { heading: "Day", at: "top" })).toBe("# Log\n\n## Day\n\nz\n\na\n\n## Day\n\nb");
  });
  it("does not take a line in a code block for a heading, or C# for C", () => {
    const code = "# Log\n\n```\n## Monday\n```";
    expect(add(code, "x", { heading: "Monday" })).toBe(`${code}\n\n## Monday\n\nx`);
    expect(add("# Log\n\n## C#\n\na", "b", { heading: "C#" })).toBe("# Log\n\n## C#\n\na\n\nb");
  });
  it("keeps the note's line ends", () => {
    expect(add("Log\r\n\r\n- a", "- b\n- c")).toBe("Log\r\n\r\n- a\r\n- b\r\n- c");
    expect(add("Log\r\na\nb", "c")).toBe("Log\r\na\nb\n\nc");
  });
  it("a new running note is the title, then the text", () => {
    expect(newRunningNote({ title: "Work log", text: "- a", at: "end" })).toBe("# Work log\n\n- a");
    expect(newRunningNote({ title: "Work log", text: "- a", heading: "Monday", at: "top" })).toBe("# Work log\n\n## Monday\n\n- a");
  });
  it("says what is wrong with what it was given", () => {
    const bad: [unknown, RegExp][] = [
      [undefined, /"text" must be a string/], [{ title: "A", text: " \n" }, /nothing to add/], [{ title: "A", text: "x".repeat(MAX_TEXT + 1) }, /"text" is too long/],
      [{ text: "x" }, /"id" or "title"/], [{ text: "x", id: "n_1", title: "A" }, /"id" or "title"/],
      [{ text: "x", title: " " }, /"title" must have words/], [{ text: "x", title: "#" }, /"title" must have words/], [{ text: "x", title: "a\nb" }, /"title" must be one line/], [{ text: "x", title: 4 }, /"title" must be a string/],
      [{ text: "x", title: "a".repeat(201) }, /"title" is too long/], [{ text: "x", id: "n_1", heading: "##" }, /"heading" must have words/], [{ text: "x", id: "n_1", at: "middle" }, /"at" must be end or top/],
      [{ text: "x", id: "n_1", once: 1 }, /"once" must be true or false/], [{ text: "x", id: "n_1", heading: "A", once: true, replace: true }, /one of them/],
    ];
    for (const [input, says] of bad) expect(() => appendAsk(input), JSON.stringify(input)?.slice(0, 80)).toThrow(says);
    expect(() => add("a".repeat(MAX_TEXT - 2), "xyz")).toThrow(NOTE_FULL);
  });
});

type Ctx = ReturnType<typeof fakeCtx>["ctx"];
const must = <T,>(v: T | null | undefined): T => { if (v == null) throw new Error("missing"); return v; };
const press = (undo: UndoHint | undefined, ctx: Ctx) => { const u = must(undo); return (worker[u.action as keyof typeof worker] as (i: unknown, c: unknown) => Promise<unknown>)(u.input, ctx); };

describe("notes.append.v1", () => {
  const START = 1_000_000;
  let now = START;
  const later = (ms = REVISION_GAP_MS + 1) => { now += ms; vi.setSystemTime(now); };
  beforeEach(() => { vi.useFakeTimers(); now = START; vi.setSystemTime(now); });
  afterEach(() => { vi.useRealTimers(); });
  const make = (text: string, ctx: Ctx, kind?: Note["kind"]) => worker["notes.create.v1"]({ text, ...(kind ? { kind } : {}) }, ctx);
  const text = (store: Map<string, unknown>, id: string) => (store.get(`note:${id}`) as Note).text;

  it("adds to a note by id, keeps the text before, and its undo puts that back", async () => {
    const { ctx, store } = fakeCtx();
    const { id } = await make("# Log\n\n- a", ctx);
    later();
    const got = await worker["notes.append.v1"]({ id, text: "- b" }, ctx);
    expect(got).toMatchObject({ id, created: false, note: { text: "# Log\n\n- a\n- b", title: "Log", updatedAt: now }, undo: { action: "notes.append.undo.v1", input: { id, updatedAt: now, lines: 1 } } });
    expect((await worker["notes.revisions.list.v1"]({ id }, ctx)).revisions.map((r) => r.text)).toEqual(["# Log\n\n- a"]);
    later();
    await press(got.undo, ctx);
    expect(text(store, id)).toBe("# Log\n\n- a");
  });

  it("its undo leaves the note alone once the line is no longer there", async () => {
    const { ctx, store } = fakeCtx();
    const { id } = await make("# Log", ctx);
    later();
    const got = await worker["notes.append.v1"]({ id, text: "- b" }, ctx);
    later();
    await worker["notes.update.v1"]({ id, text: "# Log\n\nmine" }, ctx);
    await expect(press(got.undo, ctx)).rejects.toThrow(LINES_CHANGED);
    expect(text(store, id)).toBe("# Log\n\nmine");
  });

  it("makes the note when no note has the title, then adds to that one; its undo moves it to Trash, unless edited since", async () => {
    const { ctx, store } = fakeCtx();
    const first = await worker["notes.append.v1"]({ title: "Work log", text: "- a", heading: "Monday" }, ctx);
    expect(first).toMatchObject({ created: true, note: { text: "# Work log\n\n## Monday\n\n- a", kind: "note" }, undo: { action: "notes.delete.v1", input: { id: first.id, expectedUpdatedAt: START } } });
    later();
    const second = await worker["notes.append.v1"]({ title: "  work   LOG ", text: "- b", heading: "monday" }, ctx);
    expect(second).toMatchObject({ id: first.id, created: false });
    expect(text(store, first.id)).toBe("# Work log\n\n## Monday\n\n- a\n- b");
    await expect(press(first.undo, ctx)).rejects.toThrow(CHANGED_SINCE);
    const other = await worker["notes.append.v1"]({ title: "Other", text: "x" }, ctx);
    await press(other.undo, ctx);
    expect((store.get(`note:${other.id}`) as Note).trashedAt).toBe(now);
    // One in Trash is not found by its title: a new note is made.
    later();
    expect(await worker["notes.append.v1"]({ title: "Other", text: "y" }, ctx)).toMatchObject({ created: true });
  });

  it("among notes with the title, takes the plain one changed last, by its whole first line only", async () => {
    const { ctx } = fakeCtx();
    const old = await make("Journal\nold", ctx);
    later();
    const newest = await make("# Journal", ctx);
    later();
    await make("Journal", ctx, "clip");
    await make("Journal of 2025", ctx);
    await make("Something\nJournal", ctx);
    expect((await worker["notes.append.v1"]({ title: "journal", text: "x" }, ctx)).id).toBe(newest.id);
    later();
    await worker["notes.update.v1"]({ id: old.id, text: "Journal\nolder, changed now" }, ctx);
    expect((await worker["notes.append.v1"]({ title: "journal", text: "x" }, ctx)).id).toBe(old.id);
  });

  it("refuses what an update refuses, and writes nothing", async () => {
    const { ctx, store, calls } = fakeCtx();
    const { id } = await make("# Plan", ctx);
    await worker["notes.update.v1"]({ id, agentAccess: "read" }, ctx);
    const gone = await make("Gone", ctx);
    await worker["notes.delete.v1"]({ id: gone.id }, ctx);
    const writes = () => calls.filter((c) => c.op.startsWith("set")).length;
    const before = writes();
    const agent = { ...ctx, actor: { kind: "agent", appId: "dev.mini.agent" } } as unknown as Ctx;
    await expect(worker["notes.append.v1"]({ id, text: "x" }, agent)).rejects.toThrow(AGENTS_ONLY_READ);
    // By title too: it does not make a second "Plan" beside the one it may not change.
    await expect(worker["notes.append.v1"]({ title: "Plan", text: "x" }, agent)).rejects.toThrow(AGENTS_ONLY_READ);
    await expect(worker["notes.append.v1"]({ id: gone.id, text: "x" }, ctx)).rejects.toThrow(/in Trash/);
    await expect(worker["notes.append.v1"]({ id: "n_none", text: "x" }, ctx)).rejects.toThrow("No note with id n_none");
    await expect(worker["notes.append.v1"]({ id: "bad id", text: "x" }, ctx)).rejects.toThrow(/"id" must be a note id/);
    await expect(worker["notes.append.v1"]({ id, text: "x", expectedWorkspace: "local:other" }, ctx)).rejects.toThrow(/Workspace changed/);
    expect(writes()).toBe(before);
    expect(text(store, id)).toBe("# Plan");
  });

  it("with once, adds only the lines the note does not have, and leaves a note that has them all as it is", async () => {
    const { ctx, store, calls } = fakeCtx();
    const { id } = await make("# Log\r\n\r\n- a\r\n- b", ctx);
    expect(notYetIn("# Log\r\n\r\n- a  ", "- a\n- b")).toBe("- b");
    later();
    await worker["notes.append.v1"]({ id, text: "- b\n- c", once: true }, ctx);
    expect(text(store, id)).toBe("# Log\r\n\r\n- a\r\n- b\r\n- c");
    const writes = () => calls.filter((c) => c.op.startsWith("set")).length, before = writes();
    expect(await worker["notes.append.v1"]({ id, text: "- b\n- c", once: true }, ctx)).toMatchObject({ id, created: false, note: { id } });
    expect(writes()).toBe(before);
    await worker["notes.append.v1"]({ id, text: "- c" }, ctx);
    expect(text(store, id)).toMatch(/- c\r\n- c$/);
    await worker["notes.delete.v1"]({ id }, ctx);
    await expect(worker["notes.append.v1"]({ id, text: "- c", once: true }, ctx)).rejects.toThrow(/in Trash/);
  });

  it("when someone else saves in between, adds to what the note says now", async () => {
    const { ctx, store } = fakeCtx();
    const { id } = await make("# Log\n\n- a", ctx);
    later();
    let reads = 0;
    const racing: Ctx = { ...ctx, async cap(capability, op, args) {
      const got = await ctx.cap(capability, op, args);
      // Straight after the append's first read of the note, the person's own save lands.
      if (op === "get" && (args as { key: string }).key === `note:${id}` && ++reads === 1) store.set(`note:${id}`, { ...(store.get(`note:${id}`) as Note), text: "# Log\n\n- a\n- mine", updatedAt: now - 1 });
      return got as never;
    } };
    await worker["notes.append.v1"]({ id, text: "- b" }, racing);
    expect(text(store, id)).toBe("# Log\n\n- a\n- mine\n- b");
  });

  it("of many at once that name a note that is not there yet, makes one note, with a line of each", async () => {
    vi.useRealTimers();
    const { ctx, store } = fakeCtx(), notes = () => [...store].flatMap(([k, v]) => (k.startsWith("note:") ? [v as Note] : []));
    const all = await Promise.all(Array.from({ length: 12 }, (_, i) => worker["notes.append.v1"]({ title: "Page changes", at: "top", text: `- page ${i}.` }, ctx)));
    expect(notes()).toHaveLength(1);
    for (let i = 0; i < 12; i++) expect(notes()[0]?.text.split(`- page ${i}.`)).toHaveLength(2);
    expect(all.filter((r) => r.created)).toHaveLength(1);
    // In Trash right after: the next one starts a new note, and leaves that one there.
    await worker["notes.delete.v1"]({ id: notes()[0]?.id as string }, ctx);
    expect(await worker["notes.append.v1"]({ title: "Page changes", text: "- later" }, ctx)).toMatchObject({ created: true });
    expect(notes()).toHaveLength(2);
  });

  it("of many to-dos added at once, keeps every one, in one note", async () => {
    vi.useRealTimers();
    const { ctx, store } = fakeCtx(), notes = () => [...store].flatMap(([k, v]) => (k.startsWith("note:") ? [v as Note] : []));
    const add12 = () => Promise.all(Array.from({ length: 12 }, (_, i) => worker["notes.todo.add.v1"]({ text: `thing ${i}.` }, ctx)));
    await add12(); await add12(); // the first round makes the note, the second finds it
    expect(notes()).toHaveLength(1);
    for (let i = 0; i < 12; i++) expect(notes()[0]?.text.split(`thing ${i}.`)).toHaveLength(3);
  });
});
