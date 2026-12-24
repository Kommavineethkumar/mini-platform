// "One note": the card of one note (src/onenote/widget.ts), what its box adds, and what the worker answers for it.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { checkWidgetData } from "@mini/sdk";
import { redactWidgetOutput } from "@mini/types/redaction";
import manifest from "../manifest.json";
import worker from "../src/worker";
import type { Note } from "../src/core";
import { leadLines, lineLike, oneNoteChoices, oneNoteWidget } from "../src/onenote/widget";
import { fakeCtx } from "./fake-ctx";

const TODAY = "2026-12-24";
const text = "# Moving house\n\nKeys on **Monday**\n## Before\n- van from nine\n- [ ] Label the boxes 24 Dec\n- [x] Book the van\n- [ ] Return the keys";
const note = (t = text, over: Partial<Note> = {}): Note => ({ id: "n_a", text: t, pinned: false, createdAt: 1, updatedAt: 1, ...over });
const card = (n: Note | null, asked = true) => { const w = oneNoteWidget(n, asked, TODAY); expect(checkWidgetData(w)).toBeNull(); return w; };

beforeEach(() => { vi.useFakeTimers({ toFake: ["Date"] }); vi.setSystemTime(new Date(2026, 11, 24, 10)); });
afterEach(() => { vi.useRealTimers(); });

describe("the card of one note", () => {
  it("shows its first lines and its open to-dos, each to tick, and nothing that is not private", () => {
    const w = card(note());
    expect(w.items?.map((i) => [i.title, i.action?.icon])).toEqual([["Keys on Monday", undefined], ["van from nine", undefined], ["Label the boxes", "check"], ["Return the keys", "check"]]);
    expect(w.items?.every((i) => i.private)).toBe(true);
    expect([w.chosen, w.subtitle, w.glance?.text]).toEqual([{ text: "Moving house" }, "2 open to-dos, 1 due", "1 due, 2 open"]);
    expect(w.add).toMatchObject({ id: "notes.line.add.v1", input: { id: "n_a" }, field: "text" });
    const seen = JSON.stringify(redactWidgetOutput(w, "private", { presenting: true }));
    expect(seen).not.toMatch(/Moving|Monday|boxes/);
  });
  it("a note without to-dos shows more of itself; one with only a title says so", () => {
    expect(leadLines("T\na\n```\ncode\n```\n---\nb\n| x | y |\n- [ ] no", 8)).toEqual(["a", "b", "x, y"]);
    expect(card(note(`T\n${"line\n".repeat(20)}`)).items).toHaveLength(8);
    const w = card(note("Only this"));
    expect([w.kind, w.empty?.text, !!w.add]).toEqual(["empty", "Only a title so far. Add a line below.", true]);
  });
  it("a recipe, a notebook or a transcript has no box: a line at its end would change what it is", () => {
    for (const kind of ["recipe", "notebook", "transcript"] as const) expect(card(note(text, { kind })).add).toBeUndefined();
  });
  it("asks to choose one, and says when it is gone", () => {
    expect([card(null, false).chosen, card(null).chosen]).toEqual([{ ask: "note" }, { ask: "note", gone: "note" }]);
  });
  it("offers the pinned ones first", () => {
    expect(oneNoteChoices([note("One"), note("- [ ] Two", { id: "b", pinned: true })])).toEqual([{ value: "b", label: "Two", hint: "Pinned" }, { value: "n_a", label: "One" }]);
  });
  it("has a preview Mini can draw", () => {
    const w = manifest.widgets.find((x) => x.id === "one");
    expect(checkWidgetData(w?.preview)).toBeNull();
    expect(w?.preview.items.every((i) => "private" in i && i.private)).toBe(true);
  });
});

describe("the line its box adds", () => {
  it("is written as the one it follows", () => {
    expect([
      lineLike("T\n- [x] a\n", "b"), lineLike("T\n  * [ ] a", "b"), lineLike("T\n- a", "b"), lineLike("T\n9. a", "b"), lineLike("T\n2) [x] a", "b"),
      lineLike("T\nwords", "b"), lineLike("- [ ] a", "b"), lineLike("T\n```\n- a", "b"), lineLike("T\n- a", "- b"),
    ]).toEqual(["- [ ] b", "  * [ ] b", "- b", "10. b", "2) [ ] b", "b", "b", "b", "- b"]);
  });
  it("is saved in that note, ticked and put back from the card", async () => {
    const { ctx } = fakeCtx();
    const { note: made } = await worker["notes.create.v1"]({ text: "Shopping\n- [ ] Milk" }, ctx);
    const read = () => worker["notes.widget.one.v1"]({ note: made.id }, ctx);
    const add = (await read()).add;
    await worker["notes.line.add.v1"]({ ...(add?.input as { id: string }), text: "  Bread\n" }, ctx);
    expect((await worker["notes.get.v1"]({ id: made.id }, ctx)).note?.text).toBe("Shopping\n- [ ] Milk\n- [ ] Bread");
    const row = (await read()).items?.find((i) => i.title === "Bread");
    await worker["notes.todo.set.v1"](row?.action?.input as never, ctx);
    expect((await read()).items?.map((i) => i.title)).toEqual(["Milk"]);
    await worker["notes.todo.set.v1"](row?.action?.undo?.input as never, ctx);
    expect((await read()).items).toHaveLength(2);
    expect((await worker["notes.widget.notes.v1"]({}, ctx)).choices).toEqual([{ value: made.id, label: "Shopping" }]);
    await worker["notes.delete.v1"]({ id: made.id }, ctx);
    expect((await read()).chosen).toEqual({ ask: "note", gone: "note" });
    await expect(worker["notes.line.add.v1"]({ id: made.id, text: "x" }, ctx)).rejects.toThrow(/Trash/);
    expect((await worker["notes.widget.notes.v1"]({}, ctx)).none).toMatch(/^Write a note/);
  });

  it("lists the hundred edited last, says there are more, and finds any of them by typed words", async () => {
    const { ctx } = fakeCtx();
    const old = (await worker["notes.create.v1"]({ text: "Packing for Goa\n- [ ] Sun cream" }, ctx)).note;
    const notes = () => worker["notes.widget.notes.v1"]({}, ctx);
    expect((await notes()).more).toBeUndefined();
    for (let i = 0; i < 104; i++) await worker["notes.create.v1"]({ text: `Reading ${i}\n\nA chapter.` }, ctx);
    const all = await notes();
    expect([all.choices.length, all.more]).toEqual([100, true]);
    expect((await worker["notes.widget.notes.v1"]({ find: "goa" }, ctx)).choices).toEqual([{ value: old.id, label: "Packing for Goa" }]);
    // For the to-dos widget only the notes that have an open one.
    expect((await worker["notes.widget.todoNotes.v1"]({ find: "goa" }, ctx)).choices).toEqual([{ value: old.id, label: "Packing for Goa", hint: "1 open" }]);
    expect((await worker["notes.widget.todoNotes.v1"]({ find: "reading" }, ctx)).choices).toEqual([]);
  });
});
