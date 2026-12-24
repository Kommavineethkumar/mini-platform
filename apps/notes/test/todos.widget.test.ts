import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { checkWidgetData } from "@mini/sdk";
import { redactWidgetOutput } from "@mini/types/redaction";
import manifest from "../manifest.json";
import worker from "../src/worker";
import { dayOf, todosIn } from "../src/todos/model";
import { wordsWithDay } from "../src/todos/move";
import { TODO_CHANGED, byUrgency, tickIn, todoWords, todosWidget, type TodoRemove, withTodo, withoutTodo } from "../src/todos/widget";
import { fakeCtx } from "./fake-ctx";

const TODAY = "2026-12-24";
const text = "Launch\n- [ ] No day\n- [ ] Ship 2026-12-20\n- [ ] Call Ana 24 Dec\n- [ ] Book it 29 Dec\n- [ ] Old 1 Dec\n- [ ] Pack 25 Dec\n- [x] Done 24 Dec";

beforeEach(() => { vi.useFakeTimers({ toFake: ["Date"] }); vi.setSystemTime(new Date(2026, 11, 24, 10)); });
afterEach(() => { vi.useRealTimers(); });

describe("To-dos in notes, the widget", () => {
  it("puts today's first, then the overdue latest first, then what is ahead, then the rest", () => {
    const w = todosWidget(todosIn([{ id: "n_a", text }], TODAY), TODAY);
    expect(checkWidgetData(w)).toBeNull();
    expect(w.items?.map((i) => [i.title, i.subtitle, i.tint])).toEqual([
      ["Call Ana", "Due today · Launch", "warn"], ["Ship", "Overdue 4 days · Launch", "danger"], ["Old", "Overdue 3 weeks · Launch", "danger"],
      ["Pack", "Due tomorrow · Launch", undefined], ["Book it", "Due 29 Dec · Launch", undefined], ["No day", "Launch", undefined],
    ]);
    expect(w).toMatchObject({ value: 6, subtitle: "to-dos, 3 due", glance: { text: "3 due, 6 open", tint: "warn" } });
    expect(w.items?.every((i) => i.private)).toBe(true);
    expect(w.items?.[0]?.open.params).toEqual({ noteId: "n_a", todo: "3:Call Ana 24 Dec" });
    expect(byUrgency([], TODAY)).toEqual([]);
  });
  it("says so when there is nothing to do, still with the box, and never claims notes it did not read", () => {
    const none = todosWidget([], TODAY);
    expect(checkWidgetData(none)).toBeNull();
    expect([none.kind, none.add.id]).toEqual(["empty", "notes.todo.add.v1"]);
    expect(todosWidget([], TODAY, { more: true }).empty?.text).toBe("No open to-dos in the notes you edited last.");
    expect(todosWidget(todosIn([{ id: "n_a", text: "- [ ] One" }], TODAY), TODAY, { more: true }).glance.text).toBe("1+ open to-do");
  });
  it("shows a very long line cut short, without a button that would carry it", () => {
    const [row] = todosWidget(todosIn([{ id: "n_a", text: `- [ ] ${"word ".repeat(400)}` }], TODAY), TODAY).items ?? [];
    expect(row?.title.length).toBe(160);
    expect(row?.action).toBeUndefined();
    expect(row?.open.params).toEqual({ noteId: "n_a" });
  });
  it("names only actions Notes declares, and its glances fit", () => {
    const ids = new Set(manifest.actions.map((a) => a.id));
    const w = todosWidget(todosIn([{ id: "n_a", text }], TODAY), TODAY);
    for (const id of [w.add.id, ...(w.items ?? []).flatMap((i) => (i.action ? [i.action.id, i.action.undo.id] : []))]) expect(ids.has(id), id).toBe(true);
    const many = todosWidget(todosIn([{ id: "n_a", text: "- [ ] Ship 2026-12-20\n".repeat(2000) }], TODAY), TODAY, { more: true });
    expect(many.glance.text.length).toBeLessThanOrEqual(24);
  });
});

describe("how far the widget looks", () => {
  it("stops at a bounded amount of text, newest notes first, and says there is more", async () => {
    const { ctx } = fakeCtx();
    for (let i = 0; i < 6; i++) { vi.setSystemTime(new Date(2026, 11, 24, 10, i)); await worker["notes.create.v1"]({ text: `Note ${i}\n- [ ] To-do ${i}\n${"words ".repeat(8000)}` }, ctx); }
    const w = await worker["notes.widget.todos.v1"](undefined, ctx);
    expect(w.items?.map((i) => i.title)).toEqual(["To-do 5", "To-do 4", "To-do 3"]);
    expect(w.glance.text).toBe("3+ open to-dos");
  });
});

describe("what the widget does to a note", () => {
  it("ticks a to-do, takes it back, and leaves a note alone that no longer has it", async () => {
    const { ctx } = fakeCtx();
    const { id } = await worker["notes.create.v1"]({ text }, ctx);
    const w = await worker["notes.widget.todos.v1"](undefined, ctx);
    const tick = w.items?.[0]?.action;
    if (!tick) throw new Error("no tick box");
    const on = await worker["notes.todo.set.v1"](tick.input, ctx);
    expect(on.note.text).toBe(text.replace("- [ ] Call Ana", "- [x] Call Ana"));
    expect(on.undo).toMatchObject({ action: "notes.todo.set.v1", input: { id, done: false }, title: "Untick a to-do in “Launch”" });
    // Pressed twice (a widget that had not refreshed yet): the second one changes nothing.
    await expect(worker["notes.todo.set.v1"](tick.input, ctx)).rejects.toThrow(TODO_CHANGED);
    // A line written above it since: the undo still finds its words.
    await worker["notes.update.v1"]({ id, text: on.note.text.replace("Launch\n", "Launch\nA new line\n") }, ctx);
    const off = await worker["notes.todo.set.v1"](tick.undo.input, ctx);
    expect(off.note.text).toContain("A new line\n- [ ] No day\n- [ ] Ship 2026-12-20\n- [ ] Call Ana 24 Dec");
    await worker["notes.update.v1"]({ id, text: off.note.text.replace("Call Ana", "Write to Ana") }, ctx);
    await expect(worker["notes.todo.set.v1"](tick.input, ctx)).rejects.toThrow(TODO_CHANGED);
    await worker["notes.delete.v1"]({ id }, ctx);
    await expect(worker["notes.todo.set.v1"](tick.input, ctx)).rejects.toThrow(/Trash/);
    await expect(worker["notes.todo.set.v1"]({ ...tick.input, id: "n_gone" }, ctx)).rejects.toThrow(/no longer here/);
  });
  it("is refused for an agent on a note the person marked read-only", async () => {
    const { ctx } = fakeCtx();
    const { id } = await worker["notes.create.v1"]({ text: "List\n- [ ] Milk" }, ctx);
    await worker["notes.update.v1"]({ id, agentAccess: "read" }, ctx);
    ctx.actor = { kind: "agent", appId: "dev.mini.agent" } as never;
    await expect(worker["notes.todo.set.v1"]({ id, line: 1, text: "Milk" }, ctx)).rejects.toThrow();
    ctx.actor = { kind: "user" } as never;
    expect((await worker["notes.todo.set.v1"]({ id, line: 1, text: "Milk" }, ctx)).note.text).toBe("List\n- [x] Milk");
  });
  it("checks what it is given", () => {
    expect(() => tickIn("- [ ] A", { id: "n_a", line: -1, text: "A" })).toThrow(/line/);
    // Pressed twice: the other line with the same words is not the one that was pressed.
    const twice = "Week\n- [ ] Water the plants\n- [ ] Water the plants";
    const once = tickIn(twice, { id: "n_a", line: 1, text: "Water the plants" });
    expect(once).toBe("Week\n- [x] Water the plants\n- [ ] Water the plants");
    expect(() => tickIn(once, { id: "n_a", line: 1, text: "Water the plants" })).toThrow(TODO_CHANGED);
    expect(tickIn(once, { id: "n_a", line: 1, text: "Water the plants", done: false })).toBe(twice);
    expect(() => tickIn("- [ ] A", { id: "n_a", line: 0, text: "" })).toThrow(/text/);
    expect(() => todoWords("  - [ ] ")).toThrow(/what there is to do/);
    expect(todoWords(" - [ ]  Milk\nand eggs ")).toBe("Milk and eggs");
    expect(todoWords("2026 plans")).toBe("2026 plans");
  });
  it("adds to one To-dos note, after the last to-do there, and starts a new one when that is in Trash", async () => {
    const { ctx } = fakeCtx();
    const a = await worker["notes.todo.add.v1"]({ text: "Milk" }, ctx);
    expect(a.note.text).toBe("To-dos\n\n- [ ] Milk");
    const b = await worker["notes.todo.add.v1"]({ text: "Call Ana 24 Dec" }, ctx);
    expect([b.note.id, b.note.text]).toEqual([a.note.id, "To-dos\n\n- [ ] Milk\n- [ ] Call Ana 24 Dec"]);
    expect((await worker["notes.widget.todos.v1"](undefined, ctx)).items?.map((i) => i.title)).toEqual(["Call Ana", "Milk"]);
    await worker["notes.delete.v1"]({ id: a.note.id }, ctx);
    expect((await worker["notes.widget.todos.v1"](undefined, ctx)).kind).toBe("empty");
    const c = await worker["notes.todo.add.v1"]({ text: "Bread" }, ctx);
    expect(c.note.id).not.toBe(a.note.id);
  });
  it("writes a day into the words the way a list reads it, with the year or first where it would mean another day", async () => {
    const { ctx } = fakeCtx();
    const day = (n: number) => { const d = new Date(); d.setDate(d.getDate() + n); return dayOf(d); };
    const { note } = await worker["notes.todo.add.v1"]({ text: "Pay rent", day: day(1) }, ctx);
    expect(todosIn([note], day(0)).map((t) => [t.text.startsWith("Pay rent "), t.due])).toEqual([[true, day(1)]]);
    const today = "2026-12-24";
    expect(wordsWithDay("Pay rent", "2026-12-25", today)).toBe("Pay rent 25 Dec");
    expect(wordsWithDay("Renew the pass", "2027-12-03", today)).toBe("Renew the pass 3 Dec 2027");
    expect(wordsWithDay("Return the 5 Jan book", "2026-12-28", today)).toBe("28 Dec 2026: Return the 5 Jan book");
    await expect(worker["notes.todo.add.v1"]({ text: "Pay rent", day: "2026-02-30" }, ctx)).rejects.toThrow(/date like/);
  });
  it("takes what was added out again, several in a row too, and leaves the rest of the note", async () => {
    const { ctx } = fakeCtx();
    const take = (o: { undo?: { action: string; input: unknown } }) => { expect(o.undo?.action).toBe("notes.todo.remove.v1"); return worker["notes.todo.remove.v1"](o.undo?.input as TodoRemove, ctx); };
    const text = async (id: string) => (await worker["notes.get.v1"]({ id }, ctx)).note;
    const first = [await worker["notes.todo.add.v1"]({ text: "Milk" }, ctx), await worker["notes.todo.add.v1"]({ text: "Eggs" }, ctx), await worker["notes.todo.add.v1"]({ text: "Milk" }, ctx)];
    const id = first[0]?.note.id ?? "";
    for (const o of [...first].reverse().slice(0, 2)) await take(o);
    expect((await text(id))?.text).toBe("To-dos\n\n- [ ] Milk");
    // One ticked or changed since is left alone.
    await worker["notes.todo.set.v1"]({ id, line: 2, text: "Milk", done: true }, ctx);
    if (first[0]) await expect(take(first[0])).rejects.toThrow(TODO_CHANGED);
    await worker["notes.todo.set.v1"]({ id, line: 2, text: "Milk", done: false }, ctx);
    // The note was made for the first one, so it goes with it: to Trash, and the next one starts another.
    if (first[0]) await take(first[0]);
    expect((await worker["notes.widget.todos.v1"](undefined, ctx)).kind).toBe("empty");
    expect((await worker["notes.todo.add.v1"]({ text: "Bread" }, ctx)).note.id).not.toBe(id);
    expect(withTodo("A\n- [ ] One\n  its details\nLater", "Two")).toBe("A\n- [ ] One\n  its details\n- [ ] Two\nLater");
    // Exactly what was there, the empty lines at its end too.
    for (const was of ["A\n- [ ] One\n\n", "A\n- [ ] One\n  more of it\n\nLater\n", "A\n\nWords"]) {
      const added = withTodo(was, "Two"), line = added.split("\n").indexOf("- [ ] Two");
      expect(withoutTodo(added, { id: "n", line, text: "Two" }).text).toBe(was);
    }
    expect(withoutTodo("A\r\n- [ ] One\r\n- [ ] Two\r\n\r\nLater", { id: "n", line: 1, text: "One" }).text).toBe("A\r\n- [ ] Two\r\n\r\nLater");
  });
  it("keeps the words around the list, line endings and code", () => {
    expect(withTodo("A\r\n- [x] One\r\n\r\nLater", "Two")).toBe("A\r\n- [x] One\r\n- [ ] Two\r\n\r\nLater");
    expect(withTodo("A\n```\n- [ ] not one\n```\n", "Two")).toBe("A\n```\n- [ ] not one\n```\n\n- [ ] Two");
    expect(withTodo("", "Two")).toBe("- [ ] Two");
  });
});

describe("To-dos of one note", () => {
  it("shows the chosen note's to-dos, says which, and adds to that note", async () => {
    const { ctx } = fakeCtx();
    const { id } = await worker["notes.create.v1"]({ text: "Launch plan\n- [ ] Ship it" }, ctx);
    await worker["notes.create.v1"]({ text: "Home\n- [ ] Milk" }, ctx);
    const w = await worker["notes.widget.todos.v1"]({ note: id }, ctx);
    expect(checkWidgetData(w)).toBeNull();
    expect(w).toMatchObject({ value: 1, chosen: { text: "Launch plan" }, add: { input: { id }, done: "Added to the note" } });
    expect(w.items?.map((i) => i.title)).toEqual(["Ship it"]);
    // The title is the note's own words: it stands in no part that a glance or a notice shows.
    expect(JSON.stringify([w.glance, w.add])).not.toContain("Launch plan");
    expect(JSON.stringify(redactWidgetOutput(w, "private", { presenting: true }))).not.toContain("Launch plan");
    const { note } = await worker["notes.todo.add.v1"]({ text: "Tell Ana", id }, ctx);
    expect(note.text).toBe("Launch plan\n- [ ] Ship it\n- [ ] Tell Ana");
  });

  it("offers the notes that have open to-dos, and the chosen one also when it has none", async () => {
    const { ctx } = fakeCtx();
    const { id } = await worker["notes.create.v1"]({ text: "Quiet" }, ctx);
    const home = await worker["notes.create.v1"]({ text: "Home\n- [ ] Milk\n- [ ] Bread" }, ctx);
    expect((await worker["notes.widget.todoNotes.v1"]({}, ctx)).choices).toEqual([{ value: home.id, label: "Home", hint: "2 open" }]);
    expect((await worker["notes.widget.todoNotes.v1"]({ note: id }, ctx)).choices[0]).toEqual({ value: id, label: "Quiet", hint: "0 open" });
    expect(await worker["notes.widget.todos.v1"]({ note: id }, ctx)).toMatchObject({ kind: "empty", empty: { text: "No open to-dos in this note." }, chosen: { text: "Quiet" } });
  });

  it("goes back to every note when the chosen one is in Trash, says so, and adds nothing there", async () => {
    const { ctx } = fakeCtx();
    const { id } = await worker["notes.create.v1"]({ text: "Old\n- [ ] Ship it" }, ctx);
    await worker["notes.create.v1"]({ text: "Home\n- [ ] Milk" }, ctx);
    await worker["notes.delete.v1"]({ id }, ctx);
    const w = await worker["notes.widget.todos.v1"]({ note: id }, ctx);
    expect(w).toMatchObject({ value: 1, chosen: { gone: "note" }, items: [{ title: "Milk" }] });
    expect(w.add.input).toBeUndefined();
    await expect(worker["notes.todo.add.v1"]({ text: "Late", id }, ctx)).rejects.toThrow();
  });
});
