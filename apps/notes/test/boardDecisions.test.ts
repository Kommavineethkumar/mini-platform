// A note's decisions in "Add to Board": which lines are one, the day and the words that go along, that one never becomes two
// tasks, and who may ask where a decision on Board came from.
import { describe, expect, it } from "vitest";
import type { InvokeResponse } from "@mini/sdk";
import { decidedDay, decidedWords, decisionLines } from "../src/board/decided";
import { finishedLines, rowsOf, taskInput, type BoardNow, type Sent } from "../src/board/model";
import { addOne, readSent, sentKey, type BoardDeps } from "../src/board/send";
import worker from "../src/worker";
import { fakeCtx } from "./fake-ctx";

const TODAY = "2026-12-24";
const NOTE = "Design review, 24 December 2026\n\n10:00 – 10:45 with Maya\n\n## Decisions\n\n- **Open** on Saturday 6 March\n  - Maya has the keys\n- Theo runs the [door](https://example.com/door)\n\n## To-dos\n\n- [ ] Maya: send the guest list\n- [ ] Book the room\n";
const NOW: BoardNow = { personal: true, name: null, people: [], tasks: [], whole: true, needs: [] };
const task = (id: string, title: string, done = false) => ({ id, title, column: done ? "Done" : "To do", done, who: null });
const sent = (words: string, over: Partial<Sent> = {}): Sent => ({ key: words, board: "ws/", words, title: words, id: "tsk_1", at: 1, decision: true, ...over });
const rows = (md: string, now: Partial<BoardNow> = {}, was: Sent[] = []) => rowsOf(md, { ...NOW, ...now }, was, { me: null, today: TODAY }).rows;

describe("which lines are decisions", () => {
  it("are those the note says were decided, without the points under one of them", () => {
    expect(decisionLines(NOTE).map((d) => [d.line, d.text])).toEqual([[6, "**Open** on Saturday 6 March"], [8, "Theo runs the [door](https://example.com/door)"]]);
    expect(decisionLines("# N\nDecision: ship on Monday\nWe agreed to skip May\nWho decides next?").map((d) => d.text)).toEqual(["Ship on Monday", "We agreed to skip May"]);
    expect(decisionLines("# Shopping\n- [ ] Milk")).toEqual([]);
  });
  it("are listed after the to-dos and not ticked, with every word kept", () => {
    expect(rows(NOTE).map((r) => [r.decision, r.on, r.title, r.who, r.due])).toEqual([
      [false, true, "Maya: send the guest list", null, null], [false, true, "Book the room", null, null],
      [true, false, "Open on Saturday 6 March", null, null], [true, false, "Theo runs the door", null, null]]);
  });
  it("a to-do under the Decisions heading stays a to-do", () => {
    expect(rows("# N\n## Decisions\n- [ ] Ask about March\n- Open in March").map((r) => [r.decision, r.title])).toEqual([[false, "Ask about March"], [true, "Open in March"]]);
  });
});

describe("the day it was decided", () => {
  const ms = (day: string) => new Date(`${day}T10:00:00`).getTime();
  const day = (md: string, over: { createdAt?: number; updatedAt?: number } = {}, meetings: unknown = null, today = TODAY) => decidedDay(md, { id: "n_1", ...over }, meetings, today);
  const book = (key: string, start: string) => ({ meetings: [{ key, start: ms(start), at: 1, noteId: "n_1" }, { key: "other", start: ms("2026-01-01"), at: 2, noteId: "n_2" }] });
  it("is the meeting's day, also when the note was made before it or changed long after", () => {
    const old = { createdAt: ms("2026-12-01"), updatedAt: ms("2026-12-24") };
    expect(day(NOTE, old, book("me:ev1", "2026-12-03"))).toBe("2026-12-03");
    expect(day(NOTE, old, book("ev1@2026-12-02", "2026-12-03"))).toBe("2026-12-02");
  });
  it("is else what the note says of itself, else the day it was made", () => {
    expect(day("# Sync\nDate: 2 December 2026", { createdAt: ms("2026-12-05"), updatedAt: ms("2026-12-05") })).toBe("2026-12-02");
    expect(day("# Sync, 4 Dec", { createdAt: ms("2026-12-04"), updatedAt: ms("2026-12-24") })).toBe("2026-12-04");
    expect(day("# Sync", { createdAt: ms("2026-12-20"), updatedAt: ms("2026-12-21") })).toBe("2026-12-20");
    // A title may name the day of something else.
    expect(day("# Party on 12 December", { createdAt: ms("2026-12-05"), updatedAt: ms("2026-12-05") })).toBe("2026-12-05");
  });
  it("is not made up: a note kept for weeks has none, and a day to come is never one", () => {
    expect(day("# House rules", { createdAt: ms("2026-03-01"), updatedAt: ms("2026-12-24") })).toBeNull();
    expect(day("# House rules")).toBeNull();
    expect(day("# Sync", { createdAt: ms("2026-12-23"), updatedAt: ms("2026-12-23") }, book("ev1", "2027-01-04"))).toBe("2026-12-23");
  });
  it("is said with the note's title without a second date, and without the title for others", () => {
    expect(decidedWords("2026-12-24", "Design review, 24 December 2026", TODAY, "en-US")).toBe("Decided on Dec 24 in Design review");
    expect(decidedWords("2025-12-24", null, TODAY, "en-US")).toBe("Decided on Dec 24, 2025");
    expect(decidedWords(null, "House rules", TODAY)).toBe("Decided in House rules");
    expect(decidedWords(null, null, TODAY)).toBeNull();
  });
});

it("what leaves the note is the title, Board's mark for a decision and those words, and nothing else", () => {
  const [, , open, door] = rows(NOTE);
  if (!open || !door) throw new Error("no row");
  expect(taskInput(open, "Design review", {}, "Decided on Dec 24")).toEqual({ title: "Open on Saturday 6 March", labels: ["Decision"], notes: "Decided on Dec 24" });
  expect(taskInput(door, "Design review", { p1: "o1" }, null)).toEqual({ title: "Theo runs the door", labels: ["Decision"], fields: { p1: "o1" } });
});

describe("knowing a decision again", () => {
  const md = "# N\n## Decisions\n- Open on 6 March";
  it("by its words; another day or name makes it another decision that looks like it", () => {
    const board = { tasks: [task("tsk_1", "Open on 6 March")] };
    expect(rows(md, board, [sent("Open on 6 March")])).toMatchObject([{ is: "there", decision: true }]);
    expect(rows("# N\n## Decisions\n- open ON 6 March.", board, [sent("Open on 6 March")])).toMatchObject([{ is: "there" }]);
    expect(rows("# N\n## Decisions\n- Open on 13 March", board, [sent("Open on 6 March")])).toMatchObject([{ is: "add", on: false, sent: null, hint: "Looks like “Open on 6 March”, which is already on Board." }]);
  });
  it("a to-do and a decision of the same words are two lines", () => {
    const both = "# N\n- [ ] Open on 6 March\n\n## Decisions\n- Open on 6 March", board = { tasks: [task("tsk_1", "Open on 6 March")] };
    expect(rows(both, board, [sent("Open on 6 March")]).map((r) => [r.decision, r.is])).toEqual([[false, "add"], [true, "there"]]);
  });
  it("a decision finished on Board ticks no to-do of the same words", () => {
    const both = "# N\n- [ ] Open on 6 March\n\n## Decisions\n- Open on 6 March", done = [{ id: "tsk_1", title: "Open on 6 March", done: true }];
    expect(finishedLines(both, done, [sent("Open on 6 March")], TODAY)).toEqual([]);
    expect(finishedLines(both, done, [], TODAY).map((l) => l.line)).toEqual([1]);
  });
  it("the record says it was a decision, and two presses at once make one task", async () => {
    const kv = new Map<string, unknown>();
    let made = 0;
    const deps: BoardDeps = {
      call: async (action): Promise<InvokeResponse> => ({ status: "ok", invocation: "i", output: action === "teamboard.task.create.v1" ? { task: { id: `tsk_${++made}` } } : { board: { columns: [] }, tasks: [] } }),
      kv: { get: async (k) => structuredClone(kv.get(k)), set: async () => {}, swap: async (k, was, next) => { if (JSON.stringify(kv.get(k)) !== JSON.stringify(was)) return false; kv.set(k, structuredClone(next)); return true; } },
    };
    const go = (decision: boolean) => addOne(deps, { noteId: "n_1", board: "ws/", today: TODAY, words: "Open on 6 March", decision, input: { title: "Open on 6 March" }, seen: new Set(), instead: null, tasks: [] });
    expect((await Promise.all([go(true), go(true)])).map((g) => g.is).sort()).toEqual(["added", "there"]);
    expect(await readSent(deps, "n_1", "ws/")).toMatchObject([{ id: "tsk_1", decision: true }]);
    expect(await go(false)).toMatchObject({ is: "added", id: "tsk_2" });
  });
});

describe("where a decision on Board came from", () => {
  const ask = "notes.board.source.v1";
  const world = async () => {
    const f = fakeCtx(), { id } = await worker["notes.create.v1"]({ text: NOTE }, f.ctx);
    f.store.set(sentKey(id), { v: 1, lines: [sent("Open on 6 March", { id: "tsk_7" }), sent("Book the room", { id: "tsk_8", decision: undefined as never })] });
    f.ctx.actor = { kind: "app", appId: "dev.mini.teamboard" };
    return { f, id };
  };
  it("is the note's id and title, only for a decision that was added from it", async () => {
    const { f, id } = await world();
    expect(await worker[ask]({ task: "tsk_7", expectedWorkspace: "local:ws_1" }, f.ctx)).toEqual({ note: { noteId: id, title: "Design review, 24 December 2026" } });
    expect(await worker[ask]({ task: "tsk_8" }, f.ctx)).toEqual({});
    expect(await worker[ask]({ task: "tsk_9" }, f.ctx)).toEqual({});
    f.ctx.actor = { kind: "user" };
    await worker["notes.delete.v1"]({ id }, f.ctx);
    expect(await worker[ask]({ task: "tsk_7" }, f.ctx)).toEqual({});
  });
  it("is told to nobody but Board and the person, and not in another workspace", async () => {
    const { f } = await world();
    await expect(worker[ask]({ task: "tsk_7", expectedWorkspace: "local:ws_2" }, f.ctx)).rejects.toThrow("Workspace changed");
    await expect(worker[ask]({ task: "../note:" }, f.ctx)).rejects.toThrow("must be the id");
    for (const change of [{ actor: { kind: "app", appId: "dev.mini.chat" } }, { actor: { kind: "agent" } }, { actor: { kind: "app", appId: "dev.mini.teamboard" }, task: "run_1" }]) {
      await expect(worker[ask]({ task: "tsk_7" }, { ...f.ctx, ...change } as never)).rejects.toMatchObject({ code: "forbidden" });
    }
  });
});

it("the sheet shares no class name with the tables Notes draws, whose styles would pull it apart", async () => {
  const { readFileSync } = await import("node:fs");
  const names = (file: string) => new Set(readFileSync(new URL(file, import.meta.url), "utf8").match(/\.[a-z]{2}-[a-z-]+/g));
  const theirs = names("../../../ui/tables/src/view/tables.css");
  expect(theirs.size).toBeGreaterThan(20);
  expect([...names("../src/board/board.css")].filter((c) => theirs.has(c))).toEqual([]);
});
