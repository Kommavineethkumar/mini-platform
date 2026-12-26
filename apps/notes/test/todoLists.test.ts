// Every open to-do (`notes.todos.open.v1`), through the worker.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import worker from "../src/worker";
import { fakeCtx } from "./fake-ctx";

const DAY = 86_400_000;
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
        { noteId: b, noteTitle: "Milk", text: "Milk", said: "Milk", line: 1, updatedAt: START + DAY },
        { noteId: b, noteTitle: "Milk", text: "Eggs", said: "Eggs", line: 2, updatedAt: START + DAY },
        { noteId: a, noteTitle: "Launch", text: "Write notes", said: "Write notes", line: 3, updatedAt: START },
        { noteId: a, noteTitle: "Launch", text: "Ship by 5 Jan", said: "Ship by 5 Jan", line: 8, due: "2027-01-05", updatedAt: START },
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
