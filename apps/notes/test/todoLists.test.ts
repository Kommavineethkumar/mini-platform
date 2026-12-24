// Every open to-do (`notes.todos.open.v1`) and the ones ticked in some days (`notes.todos.done.v1`), through the worker.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { Note, Revision } from "../src/core";
import { doneTodos } from "../src/todos/list";
import worker from "../src/worker";
import { fakeCtx } from "./fake-ctx";

const HOUR = 3_600_000, DAY = 24 * HOUR;
const START = Date.UTC(2026, 11, 1, 12);
let now = START;
const to = (ms: number) => { now = ms; vi.setSystemTime(now); };
beforeEach(() => { vi.useFakeTimers(); to(START); });
afterEach(() => { vi.useRealTimers(); });

type Ctx = ReturnType<typeof fakeCtx>["ctx"];
const make = async (text: string, ctx: Ctx) => (await worker["notes.create.v1"]({ text }, ctx)).id;

describe("notes.todos.open.v1", () => {
  it("lists every open one under its note, the notes changed last first, without Trash", async () => {
    const { ctx, calls } = fakeCtx();
    const a = await make("# Launch\n\n- [ ] Write **notes**\n- [x] Done\n```\n- [ ] in code\n```\n- [ ] Ship by 5 Jan", ctx);
    to(START + DAY);
    const b = await make("- [ ] Milk\n- [ ] Eggs", ctx);
    const gone = await make("Gone\n- [ ] Not this", ctx);
    await worker["notes.delete.v1"]({ id: gone }, ctx);
    const writes = calls.filter((c) => c.op === "set").length;
    const got = await worker["notes.todos.open.v1"](undefined, ctx);
    expect(got).toEqual({
      todos: [
        { noteId: b, noteTitle: "Milk", text: "Milk", line: 1, updatedAt: START + DAY },
        { noteId: b, noteTitle: "Milk", text: "Eggs", line: 2, updatedAt: START + DAY },
        { noteId: a, noteTitle: "Launch", text: "Write notes", line: 3, updatedAt: START },
        { noteId: a, noteTitle: "Launch", text: "Ship by 5 Jan", line: 8, due: "2027-01-05", updatedAt: START },
      ],
      count: 4, notes: 2, text: "### Milk\n\n- Milk\n- Eggs\n\n### Launch\n\n- Write notes\n- Ship by 5 Jan",
    });
    expect(calls.filter((c) => c.op === "set")).toHaveLength(writes);
    // Saved as a note, the text brings no to-do back a second time.
    await make(got.text, ctx);
    expect((await worker["notes.todos.open.v1"]({}, ctx)).count).toBe(4);
  });
  it("narrows by age and words, and says how many it left out", async () => {
    const { ctx } = fakeCtx();
    await make("Old\n- [ ] Call Ana\n- [ ] Call Bo", ctx);
    to(START + 10 * DAY);
    await make("New\n- [ ] Call Cy", ctx);
    const words = async (i: object) => (await worker["notes.todos.open.v1"](i, ctx)).todos.map((t) => t.text);
    expect(await words({ olderThanDays: 7 })).toEqual(["Call Ana", "Call Bo"]);
    expect(await words({ olderThanDays: 0 })).toHaveLength(3);
    expect(await words({ query: "old ana" })).toEqual(["Call Ana"]);
    expect(await worker["notes.todos.open.v1"]({ limit: 1 }, ctx)).toMatchObject({ count: 3, notes: 2, text: "### New\n\n- Call Cy\n\nAnd 2 more." });
    expect(await worker["notes.todos.open.v1"]({ query: "nothing" }, ctx)).toEqual({ todos: [], count: 0, notes: 0, text: "No open to-dos." });
  });
  it("says what is wrong with bad input", async () => {
    const { ctx } = fakeCtx();
    await expect(worker["notes.todos.open.v1"]({ olderThanDays: -1 }, ctx)).rejects.toThrow(/"olderThanDays" must be a whole number of days/);
    await expect(worker["notes.todos.open.v1"]({ olderThanDays: "3" as never }, ctx)).rejects.toThrow(/"olderThanDays"/);
    await expect(worker["notes.todos.open.v1"]({ query: 5 as never }, ctx)).rejects.toThrow('"query" must be a string');
    await expect(worker["notes.todos.open.v1"]({ limit: 0 }, ctx)).rejects.toThrow('"limit" must be a positive number');
  });
});

describe("notes.todos.done.v1", () => {
  const save = (id: string, text: string, ctx: Ctx) => worker["notes.update.v1"]({ id, text }, ctx);
  it("lists what was seen being ticked in the time asked for, and not what was ticked before", async () => {
    const { ctx } = fakeCtx();
    const id = await make("Week\n- [ ] Early\n- [ ] Late\n- [ ] Open", ctx);
    to(START + DAY);
    await save(id, "Week\n- [x] Early\n- [ ] Late\n- [ ] Open", ctx);
    to(START + 10 * DAY);
    await save(id, "Week\n- [x] Early\n- [x] Late\n- [ ] Open", ctx);
    to(START + 11 * DAY);
    expect(await worker["notes.todos.done.v1"](undefined, ctx)).toEqual({
      todos: [{ noteId: id, noteTitle: "Week", text: "Late", doneAt: START + 10 * DAY }], count: 1, notes: 1, unsure: 0, text: "### Week\n\n- Late",
    });
    const all = await worker["notes.todos.done.v1"]({ days: 30 }, ctx);
    expect(all.todos.map((t) => t.text)).toEqual(["Early", "Late"]);
    expect((await worker["notes.todos.done.v1"]({ sinceMs: START, untilMs: START + 2 * DAY }, ctx)).todos.map((t) => t.text)).toEqual(["Early"]);
  });
  it("counts, and never lists, what no kept version shows being ticked", async () => {
    const { ctx } = fakeCtx();
    await make("New\n- [x] Written as done", ctx);
    const got = await worker["notes.todos.done.v1"]({}, ctx);
    expect(got).toMatchObject({ todos: [], count: 0, notes: 0, unsure: 1 });
    expect(got.text).toBe("No to-dos were seen being ticked in this time.\n\n1 more ticked to-do may belong here: Notes keeps no earlier version that shows when.");
  });
  it("does not list one unticked again, keeps one whose line went later, and leaves Trash out", async () => {
    const { ctx } = fakeCtx();
    const id = await make("A\n- [ ] Back\n- [ ] Gone after", ctx);
    to(START + HOUR);
    await save(id, "A\n- [x] Back\n- [x] Gone after", ctx);
    to(START + 2 * HOUR);
    await save(id, "A\n- [ ] Back", ctx);
    expect((await worker["notes.todos.done.v1"]({}, ctx)).todos.map((t) => t.text)).toEqual(["Gone after"]);
    await worker["notes.delete.v1"]({ id }, ctx);
    expect((await worker["notes.todos.done.v1"]({}, ctx)).count).toBe(0);
  });
  it("a tick that may be from before the time asked for is unsure", () => {
    const note = { id: "n_1", text: "A\n- [x] Maybe", createdAt: 0, updatedAt: 900 };
    const revs: Revision[] = [{ id: "r_1", text: "A\n- [ ] Maybe", at: 0, savedAt: 100 }];
    expect(doneTodos(note, revs, { since: 500, until: 1000 })).toEqual({ todos: [], unsure: 1 });
    expect(doneTodos(note, revs, { since: 100, until: 1000 }).todos).toHaveLength(1);
    expect(doneTodos(note, revs, { since: 901, until: 1000 })).toEqual({ todos: [], unsure: 0 });
  });
  it("tells two lines with the same words apart by how many are ticked", () => {
    const note: Pick<Note, "id" | "text" | "createdAt" | "updatedAt"> = { id: "n_1", text: "- [x] Water\n- [x] Water\n- [ ] Water", createdAt: 0, updatedAt: 200 };
    expect(doneTodos(note, [{ id: "r_1", text: "- [x] Water\n- [ ] Water\n- [ ] Water", at: 0, savedAt: 190 }], { since: 100, until: 300 }).todos).toHaveLength(1);
  });
  it("says what is wrong with bad input", async () => {
    const { ctx } = fakeCtx();
    await expect(worker["notes.todos.done.v1"]({ days: 0 }, ctx)).rejects.toThrow(/"days" must be a whole number of days, 1 or more/);
    await expect(worker["notes.todos.done.v1"]({ days: 1, sinceMs: 5 }, ctx)).rejects.toThrow(/not both/);
    await expect(worker["notes.todos.done.v1"]({ sinceMs: "x" as never }, ctx)).rejects.toThrow(/"sinceMs" must be a time/);
    await expect(worker["notes.todos.done.v1"]({ sinceMs: 10, untilMs: 5 }, ctx)).rejects.toThrow(/"untilMs"/);
  });
});
