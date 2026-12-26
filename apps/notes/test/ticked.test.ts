// To-dos ticked lately (`notes.todos.ticked.v1`): only what the kept versions of a note prove, never a guess.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { Revision } from "../src/core";
import { tickedSince } from "../src/todos/ticked";
import worker from "../src/worker";
import { fakeCtx } from "./fake-ctx";

const TODAY = "2026-12-24";
const version = (text: string, savedAt: number, at = savedAt - 1000): Revision => ({ id: `r_${savedAt}`, text, at, savedAt });
const note = (text: string) => ({ id: "n_1", text });
const words = (text: string, revisions: Revision[], since: number) => tickedSince(note(text), revisions, since, TODAY).map((t) => t.text);

describe("what a note's versions prove", () => {
  const open = "Launch plan\n\n- [ ] Send the slides 24 Dec\n- [ ] Book the room\n- [x] Pick a date";

  it("names a line that was open in a version set aside since, and is ticked now", () => {
    const now = open.replace("[ ] Send", "[x] Send");
    expect(tickedSince(note(now), [version(open, 500)], 400, TODAY)).toEqual([{ id: "n_1:2", noteId: "n_1", note: "Launch plan", text: "Send the slides" }]);
  });
  it("leaves out what was ticked before, what is still open and what no version since shows open", () => {
    expect(words(open, [version(open, 500)], 400)).toEqual([]); // "Pick a date" was ticked already
    expect(words(open.replace("[ ] Book", "[x] Book"), [version(open, 300)], 400)).toEqual([]); // set aside before: it cannot tell
    expect(words(`${open}\n- [x] Order lunch`, [version(open, 500)], 400)).toEqual([]); // written and ticked at once
    expect(words(open.replace("[ ] Book the room", "[x] Book the big room"), [version(open, 500)], 400)).toEqual([]); // reworded
  });
  it("tells two lines with the same words apart by how many are ticked", () => {
    const two = "- [x] Call the bank\n- [ ] Call the bank";
    expect(words(two, [version(two, 500)], 400)).toEqual([]);
    expect(words("- [x] Call the bank\n- [x] Call the bank", [version(two, 500)], 400)).toEqual(["Call the bank"]);
  });
  it("passes over code blocks and reads words without their marks", () => {
    const code = "```\n- [ ] Not a to-do\n```\n- [ ] **Sign** the [contract](https://example.com)";
    expect(words(code.replaceAll("[ ]", "[x]"), [version(code, 500)], 400)).toEqual(["Sign the contract"]);
  });
});

describe("notes.todos.ticked.v1", () => {
  beforeEach(() => { vi.useFakeTimers(); vi.setSystemTime(new Date(2026, 11, 24, 9)); });
  afterEach(() => { vi.useRealTimers(); });

  it("answers what was ticked after the moment asked about, through Notes' own saves", async () => {
    const { ctx } = fakeCtx();
    const { id } = await worker["notes.create.v1"]({ text: "Plan\n- [ ] Before\n- [ ] After\n- [ ] Still open" }, ctx);
    vi.advanceTimersByTime(3_600_000);
    await worker["notes.update.v1"]({ id, text: "Plan\n- [x] Before\n- [ ] After\n- [ ] Still open" }, ctx);
    vi.advanceTimersByTime(3_600_000);
    const since = Date.now();
    expect(await worker["notes.todos.ticked.v1"]({ since }, ctx)).toEqual({ todos: [], more: false });
    vi.advanceTimersByTime(3_600_000);
    await worker["notes.update.v1"]({ id, text: "Plan\n- [x] Before\n- [x] After\n- [ ] Still open" }, ctx);
    expect((await worker["notes.todos.ticked.v1"]({ since }, ctx)).todos.map((t) => t.text)).toEqual(["After"]);
    // Unticked again, or its note in Trash: nothing to tell.
    await worker["notes.delete.v1"]({ id }, ctx);
    expect((await worker["notes.todos.ticked.v1"]({ since }, ctx)).todos).toEqual([]);
  });
  it("refuses a moment that is not one, and changes nothing", async () => {
    const { ctx, calls } = fakeCtx();
    await expect(worker["notes.todos.ticked.v1"]({ since: "today" as never }, ctx)).rejects.toThrow(/"since" must be a time/);
    await worker["notes.todos.ticked.v1"]({ since: 0 }, ctx);
    expect(calls.some((c) => /set|delete|exchange/i.test(c.op))).toBe(false);
  });
});
