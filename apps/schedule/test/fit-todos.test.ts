// Dated to-dos from notes in "Fit my tasks": what is taken from Notes' answer, and the block one becomes.
import { describe, expect, it } from "vitest";
import { aboutSaid, aboutTarget, boardTaskOf, isTaskId, taskKeyOf, todoKey } from "../src/about";
import { listBlocks } from "../src/blocksList";
import { LIMITS, eventProblem, isAbout, withoutAbout, type ScheduleEvent } from "../src/model";
import { datedAsk, noteTasks } from "../src/noteTodos";
import { blockSaid, blocksOf, fitBlock, freeable, setAside, slippedBlocks } from "../src/taskBlocks";

const at = (d: number, h: number, m = 0) => new Date(2024, 1, d, h, m).getTime();
const now = at(7, 9), me = { id: "me", name: "You" };
const todo = (o: object = {}) => ({ id: "n1:2", noteId: "n1", note: "Home", text: "Call the bank", due: "2024-02-08", open: "2:Call the bank by Feb 8", ...o });
const tasks = (...todos: unknown[]) => noteTasks({ todos, more: false }) ?? [];
const block = (start = at(8, 10), t = tasks(todo())[0]) => {
  const v = t && fitBlock({ taskId: t.id, todo: t.todo, title: t.title, me, at: { start, end: start + 1_800_000 } });
  if (!v) throw new Error("no block");
  return v;
};
const stored = (value: ScheduleEvent, o: object = {}) => ({ id: "b1", value, private: true, readOnly: false, ...o });

describe("Notes' answer", () => {
  it("is asked for once, from a year back to the last day a time is looked for", () => expect(datedAsk(now)).toEqual({ today: "2024-02-07", from: "2023-02-06", to: "2024-04-07" }));
  it("gives the person's own open tasks, each known by its note and words", () => {
    const [t] = tasks(todo());
    expect(t).toEqual({ id: todoKey("n1", "2:Call the bank by Feb 8", ""), title: "Call the bank", column: "", done: false, mine: true, due: "2024-02-08", todo: { noteId: "n1", at: "2:Call the bank by Feb 8" } });
    expect(isTaskId(t?.id)).toBe(true);
    expect(tasks(todo({ open: "9:Call the bank by Feb 8" }))[0]?.id).toBe(t?.id);
    expect(tasks(todo({ open: "2:Call the bank by Feb 9" }))[0]?.id).not.toBe(t?.id);
  });
  it("leaves out what is odd or there twice, and keeps a long line without its place", () => {
    expect(tasks(todo(), todo({ open: "5:Call the bank by Feb 8" }), todo({ noteId: "a b" }), todo({ due: "soon" }), todo({ text: "" }), null)).toHaveLength(1);
    expect(tasks(todo({ open: `2:${"x".repeat(1200)}` }))[0]?.todo).toEqual({ noteId: "n1" });
    for (const odd of [null, "x", {}, { todos: 3 }]) expect(noteTasks(odd)).toBeNull();
  });
});

describe("the block of a to-do", () => {
  it("is an Only me block that opens the note at the line", () => {
    const v = block();
    expect(v).toMatchObject({ title: "Call the bank", kind: "build", attendees: [], notes: "Set aside for a to-do in Notes with Fit my tasks.", about: { app: "dev.mini.notes", task: "n1", title: "Call the bank", at: "2:Call the bank by Feb 8" } });
    expect(aboutSaid(v.about)).toBe("For a to-do in Notes:");
    expect(v.about && aboutTarget(v.about)).toEqual({ app: "dev.mini.notes", view: "main", params: { noteId: "n1", todo: "2:Call the bank by Feb 8" } });
    expect(aboutTarget({ app: "dev.mini.notes", task: "n1", title: "x" })?.params).toEqual({ noteId: "n1" });
    expect(aboutTarget({ app: "dev.mini.teamboard", task: "t1", title: "x" })).toEqual({ app: "dev.mini.teamboard", view: "main", params: { task: "t1" } });
    expect(aboutTarget({ app: "dev.other.app", task: "t1", title: "x" })).toBeNull();
    expect(withoutAbout(v).about).toBeUndefined(); // nothing of it on a shared schedule
  });
  it("checks the place in the note", () => {
    for (const bad of ["", "x".repeat(1001), "2:a\nb", 4, null]) expect(isAbout({ app: "dev.mini.notes", task: "n1", title: "x", at: bad })).toBe(false);
  });
  it("is still a good event for a Schedule from before to-dos, which checked three fields and named only Board", () => {
    // `isAbout` as it was: an event it refuses would be missing from every list.
    const before = (x: { app: string; task: string; title: string }) => x.app.length <= 100 && /^[a-z0-9]+(?:[.-][a-z0-9]+){1,7}$/.test(x.app) && x.task.length > 0 && x.task.length <= 200 && !/[\p{Cc}\s]/u.test(x.task) && x.title.trim().length > 0 && x.title.length <= LIMITS.title;
    const v = block();
    expect([v.about && before(v.about), eventProblem(v), boardTaskOf(v)]).toEqual([true, null, null]);
  });
  it("is found again by the words when the line has moved, and counts as time set aside", () => {
    const list = blocksOf([stored(block())], false, now), [moved] = tasks(todo({ open: "9:Call the bank by Feb 8" }));
    expect(taskKeyOf(block())).toBe(moved?.id);
    expect(setAside(list, moved?.id ?? "", now)).toHaveLength(1);
    expect(blocksOf([stored(block(), { private: false })], false, now)).toEqual([]);
  });
  it("slips when its time passed with the line still open; one that is ticked is left alone", () => {
    const list = blocksOf([stored(block(at(6, 10)))], false, now), open = tasks(todo());
    expect(slippedBlocks(list, open, now)).toHaveLength(1);
    expect([slippedBlocks(list, [], now), freeable(blocksOf([stored(block())], false, now), [], now)]).toEqual([[], []]);
    expect(blockSaid(block(at(6, 10)), open, now)).toEqual({ done: false, words: "To-do not done" });
    expect(blockSaid(block(at(6, 10)), [], now)).toBeNull();
  });
  it("is not in the list of blocks Focus reads as tasks of the Board", () => {
    expect(JSON.stringify(listBlocks([stored(block(at(7, 10)))], {}, now))).not.toContain("n1");
  });
});
