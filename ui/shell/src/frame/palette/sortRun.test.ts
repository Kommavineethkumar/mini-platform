// Putting the parts in their apps, moving one and taking one back, against small stand-ins for the apps that answer as the real ones do.
import { describe, expect, it } from "vitest";
import type { ActionInfo, InvokeResponse } from "@mini/types";
import type { SortAnswer } from "./sortAsk";
import { PLACES, readSort, type SortPart } from "./sortRead";
import { startSort, type SortDeps, type SortSession } from "./sortRun";

const now = new Date(2026, 11, 24, 11, 20).getTime();
const APP: Record<string, string> = { schedule: "dev.mini.schedule", platform: "dev.mini.platform", notes: "dev.mini.notes", cookbook: "dev.mini.cookbook", spending: "dev.mini.spending", teamboard: "dev.mini.teamboard" };
const ids = [...Object.values(PLACES).map((p) => p.action), "schedule.event.undo.v1", "platform.reminder.remove.v1", "notes.todo.remove.v1", "notes.update.v1", "notes.delete.v1", "cookbook.undo.v1", "spending.delete.v1"];
const ACTIONS = ids.map((id) => ({ id, appId: APP[id.split(".")[0] ?? ""], title: id, sideEffect: id.startsWith("teamboard") ? "external" : id === "notes.delete.v1" ? "destructive" : "local", input: { type: "object", properties: { at: {} } } }) as unknown as ActionInfo);

/** The apps, with what each holds now. `no`: what an action answers with instead. */
function apps(no: Record<string, string | InvokeResponse> = {}, left: readonly string[] = []) {
  const holds = new Map<string, string>(), notes = new Map<string, { text: string; updatedAt: number }>(), calls: string[] = [];
  let n = 0, running = 0, most = 0;
  const invoke = async ({ action, input }: { action: string; input: Record<string, unknown> }): Promise<InvokeResponse> => {
    calls.push(action);
    most = Math.max(most, ++running);
    await new Promise((r) => setTimeout(r, 1));
    running--;
    const refused = no[action];
    if (typeof refused === "string") throw new Error(refused);
    if (refused) return refused;
    const ok = (output: unknown) => ({ status: "ok", invocation: "i", output }) as InvokeResponse;
    const id = `i${++n}`, take = (action: string, input: Record<string, unknown>) => ({ undo: { action, input, title: "Take it back" } });
    switch (action) {
      case "schedule.event.create.v1": holds.set(id, `Calendar: ${String(input.title)} ${String(input.date)} ${String(input.time)}`); return ok({ created: true, id, ...take("schedule.event.undo.v1", { id, version: 1 }) });
      case "platform.reminder.set.v1": holds.set(id, `Reminders: ${String(input.text)}`); return ok({ id, text: input.text });
      case "notes.todo.add.v1": holds.set(id, `To-dos: ${String(input.text)}`); return ok({ note: { id: "todos" }, ...take("notes.todo.remove.v1", { id, line: 1, text: input.text }) });
      case "cookbook.shopping.add.v1": holds.set(id, `Shopping: ${String(input.text).replace(/\n/g, " + ")}`); return ok(take("cookbook.undo.v1", { id }));
      case "spending.add.v1": holds.set(id, `Spending: ${String(input.text)}`); return ok({ entry: { id, amount: 12, currency: "USD", category: "Food" }, ...take("spending.delete.v1", { id }) });
      case "teamboard.task.create.v1": holds.set(id, `Board: ${String(input.title)}`); return ok({ task: { id } });
      case "notes.create.v1": notes.set(id, { text: String(input.text), updatedAt: n }); return ok({ id, note: { id, updatedAt: n } });
      case "notes.update.v1": case "notes.delete.v1": {
        const note = notes.get(String(input.id));
        if (!note || note.updatedAt !== input.expectedUpdatedAt) throw new Error("That note was changed since.");
        if (action === "notes.delete.v1") { notes.delete(String(input.id)); return ok({ deleted: true }); }
        notes.set(String(input.id), { text: String(input.text), updatedAt: n });
        return ok({ note: { id: input.id, updatedAt: n } });
      }
      default: { const there = holds.delete(String(input.id)); return ok({ removed: there }); }
    }
  };
  const find = (id: string) => (left.includes(id) ? undefined : ACTIONS.find((a) => a.id === id));
  return { deps: { find, host: { invoke }, now: () => now } satisfies SortDeps, calls, most: () => most, notes, there: () => [...holds.values(), ...[...notes.values()].map((x) => `Notes: ${x.text}`)].sort() };
}
const TEXT = "buy milk, call Sam tomorrow 3pm, spent 12 on lunch\nThe key is under the mat\nI like blue";
const read = (t = TEXT) => readSort(t, { now, order: "mdy" });
const rows = (s: SortSession) => s.rows.peek().map((r) => [r.part.title, r.kind, r.state]);
const idOf = (s: SortSession, title: string) => s.rows.peek().find((r) => r.part.title === title)?.part.id ?? -1;
const row = (s: SortSession, title: string) => s.rows.peek().find((r) => r.part.title === title);
const EVERYTHING = ["Calendar: Call Sam 2026-12-25 15:00", "Notes: The key is under the mat\n\nI like blue", "Shopping: Milk", "Spending: 12 lunch"];

describe("putting", () => {
  it("puts each part in its app, one at a time, and what is not clear in one note", async () => {
    const a = apps(), s = startSort(read(), a.deps);
    await s.done;
    expect(a.there()).toEqual(EVERYTHING);
    expect(a.most()).toBe(1);
    expect(rows(s)).toEqual([["Milk", "shopping", "there"], ["Call Sam", "event", "there"], ["Lunch", "spending", "there"], ["The key is under the mat", "note", "there"], ["I like blue", "note", "there"]]);
    expect(row(s, "Lunch")?.says).toContain("Food");
    expect(row(s, "I like blue")?.open?.params).toEqual({ noteId: expect.any(String) });
    expect(s.busy.peek()).toBe(false);
  });
  it("keeps in Notes, with the reason, what an app refuses", async () => {
    const a = apps({ "spending.add.v1": "Amounts here are in rupees.", "schedule.event.create.v1": { status: "ok", invocation: "i", output: { created: false, message: "That time has passed." } } as InvokeResponse }), s = startSort(read(), a.deps);
    await s.done;
    expect(a.there()).toEqual(["Notes: call Sam tomorrow 3pm\n\nspent 12 on lunch\n\nThe key is under the mat\n\nI like blue", "Shopping: Milk"]);
    expect(row(s, "Lunch")).toMatchObject({ kind: "note", state: "there", why: "Kept in Notes. Amounts here are in rupees." });
    expect(row(s, "Call Sam")?.why).toBe("Kept in Notes. That time has passed.");
  });
  it("says so when not even Notes takes it, and tries again on a press", async () => {
    const no: Record<string, string> = { "notes.create.v1": "The disk is full." }, a = apps(no), s = startSort(read("The key is under the mat\nbuy milk"), a.deps);
    await s.done;
    expect(row(s, "The key is under the mat")).toMatchObject({ state: "failed", why: "The disk is full." });
    delete no["notes.create.v1"];
    await s.redo(idOf(s, "The key is under the mat"));
    expect(a.there()).toEqual(["Notes: The key is under the mat", "Shopping: Milk"]);
  });
  it("leaves an event that was there already where it is, and does not offer to take it out as its own", async () => {
    const a = apps({ "schedule.event.create.v1": { status: "ok", invocation: "i", output: { created: false, message: "That is already on your schedule." } } as InvokeResponse }), s = startSort(read("call Sam tomorrow 3pm, buy milk"), a.deps);
    await s.done;
    expect(row(s, "Call Sam")).toMatchObject({ kind: "event", state: "there", why: "That is already on your schedule." });
    expect(row(s, "Call Sam")?.fixed).toBe(true);
    await s.undo(idOf(s, "Call Sam"));
    expect(row(s, "Call Sam")).toMatchObject({ state: "there", why: "Open Calendar to take it out there." });
  });
});

describe("taking back and moving", () => {
  it("undoes one and leaves the others, and puts it back", async () => {
    const a = apps(), s = startSort(read(), a.deps);
    await s.done;
    await s.undo(idOf(s, "Call Sam"));
    expect(a.there()).toEqual(EVERYTHING.slice(1));
    expect(row(s, "Call Sam")?.state).toBe("back");
    await s.redo(idOf(s, "Call Sam"));
    expect(a.there()).toEqual(EVERYTHING);
  });
  it("moves one out of its app into another", async () => {
    const a = apps(), s = startSort(read(), a.deps);
    await s.done;
    await s.move(idOf(s, "Call Sam"), "reminder");
    await s.move(idOf(s, "Milk"), "todo");
    expect(a.there()).toEqual([EVERYTHING[1], "Reminders: Call Sam", "Spending: 12 lunch", "To-dos: Milk"]);
    await s.undo(idOf(s, "Call Sam"));
    expect(a.there()).not.toContain("Reminders: Call Sam");
  });
  it("moves one part out of the note, and throws the note away with its last", async () => {
    const a = apps(), s = startSort(read(), a.deps);
    await s.done;
    await s.move(idOf(s, "I like blue"), "todo");
    expect(a.there()).toContain("Notes: The key is under the mat");
    await s.undo(idOf(s, "The key is under the mat"));
    expect(a.notes.size).toBe(0);
    await s.redo(idOf(s, "The key is under the mat"));
    expect(a.there()).toContain("Notes: The key is under the mat");
  });
  it("puts it back where it was when the new place refuses", async () => {
    const a = apps({ "platform.reminder.set.v1": "Reminders are off." }), s = startSort(read(), a.deps);
    await s.done;
    await s.move(idOf(s, "Call Sam"), "reminder");
    expect(a.there()).toEqual(EVERYTHING);
    expect(row(s, "Call Sam")).toMatchObject({ kind: "event", state: "there", why: "It stays where it was. Reminders are off." });
  });
  it("leaves a note the person has written in since, and moves nothing twice", async () => {
    const a = apps(), s = startSort(read(), a.deps);
    await s.done;
    for (const n of a.notes.values()) { n.text += "\nmine"; n.updatedAt = 999; }
    await s.move(idOf(s, "I like blue"), "todo");
    expect(a.there()).toContain("Notes: The key is under the mat\n\nI like blue\nmine");
    expect(a.there().some((x) => x.startsWith("To-dos"))).toBe(false);
    expect(row(s, "I like blue")?.why).toContain("It stays where it is.");
  });
  it("does two quick presses once, and undoes all of it", async () => {
    const a = apps(), s = startSort(read(), a.deps);
    await s.done;
    await Promise.all([s.undo(idOf(s, "Milk")), s.undo(idOf(s, "Milk"))]);
    expect(a.calls.filter((c) => c === "cookbook.undo.v1")).toHaveLength(1);
    await s.undoAll();
    expect(a.there()).toEqual([]);
    expect(s.rows.peek().every((r) => r.state === "back")).toBe(true);
  });
  it("takes a day and a time given for it", async () => {
    const a = apps(), s = startSort(read(), a.deps);
    await s.done;
    const p = row(s, "I like blue")?.part as SortPart;
    await s.move(p.id, "event", { ...p, title: "Paint", at: new Date(2026, 11, 28, 9).getTime() });
    expect(a.there()).toContain("Calendar: Paint 2026-12-28 09:00");
  });
});

describe("with a model for what is not clear", () => {
  const answered = (change: (p: SortPart[]) => SortPart[]) => { let go = () => {}; const gate = new Promise<void>((r) => { go = r; }); return { go, ask: (async (_id: string, parts: readonly SortPart[]): Promise<SortAnswer> => { await gate; return { parts: change([...parts]), model: "m" }; }) as unknown as SortDeps["ask"] }; };
  it("puts what is clear at once, then the rest as it was read, and a press in between waits its turn", async () => {
    const a = apps(), m = answered((ps) => ps.map((p) => (p.title === "The key is under the mat" ? { ...p, sure: true, kind: "todo", title: "Key" } : p)));
    const s = startSort(read(), { ...a.deps, agentId: "x", ask: m.ask });
    await new Promise((r) => setTimeout(r, 30));
    expect(a.there()).toEqual(["Calendar: Call Sam 2026-12-25 15:00", "Shopping: Milk", "Spending: 12 lunch"]);
    expect(row(s, "I like blue")?.state).toBe("reading");
    const pressed = s.undo(idOf(s, "Milk"));
    m.go();
    await s.done; await pressed;
    expect(a.there()).toEqual(["Calendar: Call Sam 2026-12-25 15:00", "Notes: I like blue", "Spending: 12 lunch", "To-dos: Key"]);
    expect(rows(s).map(([t]) => t)).toEqual(["Milk", "Call Sam", "Lunch", "Key", "I like blue"]);
    expect(s.note.peek()).toBe("Read with AI (m). Check what matters.");
  });
  it("does not wait longer than the person does", async () => {
    const a = apps(), s = startSort(read(), { ...a.deps, agentId: "x", ask: answered((p) => p).ask });
    s.skip();
    await s.done;
    expect(a.there()).toEqual(EVERYTHING);
    expect(s.note.peek()).toBe("What was not clear is in Notes.");
  });
  it("keeps everything when the call fails", async () => {
    const a = apps(), s = startSort(read(), { ...a.deps, agentId: "x", ask: (async () => { throw new Error("no"); }) as unknown as SortDeps["ask"] });
    await s.done;
    expect(a.there()).toEqual(EVERYTHING);
  });
});
