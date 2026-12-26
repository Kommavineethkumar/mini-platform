// "Add to-dos to Board": what a line becomes, which lines Board has already, and that one line never makes two tasks.
import { describe, expect, it, vi } from "vitest";
import type { InvokeResponse } from "@mini/sdk";
import { coreOf, fromNote, matchSent, needValue, needsOf, peopleOf, readLine, rowsOf, sentOf, taskInput, taskLines, tasksOf, titleWith, type BoardNow, type Sent } from "../src/board/model";
import { addOne, boardKey, readBoard, readSent, sentKey, settleOpen, why, type Adding, type BoardDeps } from "../src/board/send";
import worker from "../src/worker";
import { fakeCtx } from "./fake-ctx";

const TODAY = "2026-12-24";
const PEOPLE = [{ id: "u1", name: "Maya Lindqvist", email: "maya@example.com" }, { id: "u2", name: "Theo Marsh" }, { id: "u3", name: "Theo Brandt" }, { id: "u4", name: "Inés Ortega" }];
const at = (over: Partial<Parameters<typeof readLine>[1]> = {}) => ({ people: PEOPLE, me: "u4", personal: false, today: TODAY, ...over });
const NOW: BoardNow = { personal: false, name: "Launch", people: PEOPLE, tasks: [], whole: true, needs: [] };
const sent = (words: string, over: Partial<Sent> = {}): Sent => ({ key: words, board: "ws/", words, title: words, id: "tsk_1", at: 1, ...over });
const NOTE = "# Design review\n\nAttendees: Maya, Theo\n\n- [ ] Maya: send the guest list by 12 January\n- [ ] Book the room\n- [x] Order lunch\n";

describe("reading a line", () => {
  it("takes the name and the date off the title when it is sure of both", () => {
    expect(readLine("Maya: send the guest list by 12 January", at())).toMatchObject({ bare: "Send the guest list", who: "u1", due: "2027-01-12", hint: null });
    expect(readLine("Book the photographer @ines", at())).toMatchObject({ bare: "Book the photographer", who: "u4" });
    expect(readLine("Call the **venue** 2027-02-03", at())).toMatchObject({ named: "Call the venue", who: null, due: "2027-02-03" });
    expect(readLine("Me: water the plants", at())).toMatchObject({ who: "u4", bare: "Water the plants" });
  });
  it("keeps a name nobody has, or that two people have, and says so", () => {
    expect(readLine("Priya: print the badges", at())).toMatchObject({ named: "Priya: print the badges", who: null, hint: "Nobody here is called “Priya”, so the name stays in the title." });
    expect(readLine("Theo: print the badges", at()).hint).toBe("More than one person here is called “Theo”. Choose who it is for.");
    expect(readLine("Theo Marsh: print the badges", at())).toMatchObject({ who: "u2" });
    expect(readLine("Maya: send it", at({ personal: true, people: [{ id: "me", name: "You" }], me: "me" }))).toMatchObject({ named: "Maya: send it", who: null, hint: null });
  });
  it("leaves a date inside a sentence, and one that is not a day, in the title", () => {
    expect(readLine("Book it for 5 Jan", at())).toMatchObject({ named: "Book it for 5 Jan", due: "2027-01-05" });
    expect(readLine("Move the 12/01 call", at())).toMatchObject({ named: "Move the 12/01 call", due: null });
  });
  it("counts a day said in words from the day the note was made, keeps the words, and leaves what is not certain", () => {
    // 24 December 2026 is a Thursday.
    const due = (text: string, made?: string) => readLine(text, at({ made })).due;
    expect(readLine("Maya: book the photo room by Friday", at())).toMatchObject({ bare: "Book the photo room by Friday", who: "u1", due: "2026-12-25" });
    expect([due("Print it, due Mon"), due("Pay by the end of tuesday"), due("Call Ben tomorrow"), due("Send it today.")]).toEqual(["2026-12-28", "2026-12-29", "2026-12-25", "2026-12-24"]);
    expect(["Send Asha the brief tomorrow", "Pay the rent, today", "Send it by tomorrow to Ben", "Tomorrow"].map((t) => readLine(t, at()).named)).toEqual(["Send Asha the brief", "Pay the rent", "Send it to Ben", "Tomorrow"]);
    expect(due("Send it by Saturday", "2026-12-21")).toBe("2026-12-26");
    // A note of Monday means Tuesday the 22nd, which is over; its "tomorrow" may be any day's; a date in figures wins.
    expect([due("Send it by Tuesday", "2026-12-21"), due("Call Ben tomorrow", "2026-12-23"), due("Send it by Thursday")]).toEqual([null, null, null]);
    expect(due("Send Friday's list by 5 Jan")).toBe("2027-01-05");
    for (const text of ["After Friday", "Send it by next Friday", "Write up Friday", "Tomorrow's slides", "By Monday-ish", "Ask by sunset", "Look at `by Friday`"]) expect(due(text), text).toBeNull();
  });
  it("puts the name back when the person is taken off, and never over words that were typed", () => {
    const read = readLine("Theo: print the badges", at());
    expect(titleWith(read, "Theo: print the badges", null, "u2")).toBe("Print the badges");
    expect(titleWith(read, "Print the badges", "u2", null)).toBe("Theo: print the badges");
    expect(titleWith(read, "Print 40 badges", "u2", null)).toBe("Print 40 badges");
  });
  it("cuts a title at what Board takes, and never inside an emoji", () => {
    const { named } = readLine(`${"x".repeat(199)}🎉 party`, at());
    expect(named).toBe("x".repeat(199));
  });
});

describe("what leaves the note", () => {
  it("is the title, the person, the day and which note it is from, and nothing else", () => {
    const [row] = rowsOf(NOTE, NOW, [], { me: null, today: TODAY }).rows;
    if (!row) throw new Error("no row");
    expect(taskInput(row, fromNote(NOTE), {})).toEqual({ title: "Send the guest list", assignee: "user:u1", due: "2027-01-12", notes: "From Design review" });
    expect(taskInput({ title: "  Book   the room ", who: null, due: null }, null, { p1: "o1" })).toEqual({ title: "Book the room", fields: { p1: "o1" } });
  });
  it("does not say a note is from itself when its first line is one of its to-dos", () => {
    expect(fromNote("- [ ] Milk\n- [ ] Bread")).toBeNull();
    expect(fromNote("\n# Shopping\n- [ ] Milk")).toBe("Shopping");
    expect(fromNote("")).toBeNull();
  });
});

describe("what another app answers is checked", () => {
  it("reads tasks, people and required fields, and drops what is odd", () => {
    const got = tasksOf({ board: { workspace: "Studio", project: null, columns: [{ id: "a", name: "To do" }, { id: "z", name: "Done" }] }, tasks: [{ id: "tsk_1", title: "One", column: "Done", columnId: "z" }, { id: 4 }, null, { id: "bad id" }] }, 500);
    expect(got).toEqual({ name: "Studio", whole: true, tasks: [{ id: "tsk_1", title: "One", column: "Done", done: true, who: null }] });
    expect(tasksOf({ board: { columns: [{ id: "a" }, { id: "b" }, { id: "z" }], doneColumn: "b" }, tasks: [{ id: "t1", title: "x", columnId: "z" }] }, 1)).toMatchObject({ whole: false, tasks: [{ done: false }] });
    expect(tasksOf({ tasks: [] }, 5)).toBeNull();
    expect(tasksOf("nope", 5)).toBeNull();
    expect(peopleOf({ people: [{ id: "u1", name: " Maya " }, { id: "u2" }, 3] })).toEqual([{ id: "u1", name: "Maya" }]);
    const needs = needsOf({ fields: [{ id: "f1", name: "Area", type: "multiselect", required: true, options: [{ id: "o1", label: "Print" }, 4] }, { id: "f2", name: "Notes", type: "text" }, { id: "f3", name: "Helper", type: "agent", required: true }] });
    expect(needs).toEqual([{ id: "f1", name: "Area", type: "select", many: true, options: [{ id: "o1", label: "Print" }] }, { id: "f3", name: "Helper", type: null, many: false, options: [] }]);
    expect(needs[0] && needValue(needs[0], "o1")).toEqual(["o1"]);
    expect(sentOf({ lines: [{ key: "k" }, null, { key: "k", board: "b", words: "w", title: "t", id: "../x" }, { key: "k", board: "b", words: "w", title: "t", id: "t1" }] })).toEqual([{ key: "k", board: "b", words: "w", title: "t", id: null, at: 0 }]);
  });
});

describe("knowing a line again", () => {
  const lines = (md: string) => taskLines(md);
  it("by its words, then without its date, capitals and small words", () => {
    const m = matchSent(lines("- [ ] Maya: SEND guest list by 20 January\n- [ ] Book the room"), [sent("Maya: send the guest list by 12 January"), sent("Book the room", { key: "b" })], TODAY);
    expect(m.get(0)).toMatchObject({ sure: true, sent: { key: "Maya: send the guest list by 12 January" } });
    expect(m.get(1)).toMatchObject({ sure: true, sent: { key: "b" } });
  });
  it("is not sure of a line that only shares most of its words, or is for someone else", () => {
    expect(matchSent(lines("- [ ] Send the final guest list to the venue"), [sent("Send the guest list to the venue")], TODAY).get(0)?.sure).toBe(false);
    expect(matchSent(lines("- [ ] Theo: call the bank"), [sent("Maya: call the bank")], TODAY).get(0)?.sure).toBe(false);
    expect(matchSent(lines("- [ ] Water the plants"), [sent("Book the room")], TODAY).size).toBe(0);
  });
  it("uses each remembered line once, and a ticked line still holds its own", () => {
    const two = matchSent(lines("- [ ] Call\n- [ ] Call"), [sent("Call")], TODAY);
    expect(two.size).toBe(1);
    const ticked = matchSent(lines("- [x] Send the list to Maya\n- [ ] Send the list to Inés"), [sent("Send the list to Maya")], TODAY);
    expect(ticked.get(0)?.sure).toBe(true);
    expect(ticked.has(1)).toBe(false);
    expect(coreOf("Send THE list, please")).toBe("send list");
  });
});

describe("the sheet's rows", () => {
  const c = { me: null, today: TODAY };
  const task = (id: string, title: string, done = false) => ({ id, title, column: done ? "Done" : "To do", done, who: null });
  it("offers open to-dos, ticked, and shows those Board has", () => {
    const { rows } = rowsOf(NOTE, { ...NOW, tasks: [task("tsk_1", "Book the room", true)] }, [sent("Book the room")], c);
    expect(rows.map((r) => [r.is, r.on, r.title, r.task?.done])).toEqual([["add", true, "Send the guest list", undefined], ["there", false, "Book the room", true]]);
  });
  it("leaves out, with a reason, a line that may be on Board already", () => {
    const row = (tasks: ReturnType<typeof task>[], s: Sent[], whole = true) => rowsOf("# N\n- [ ] Book the room", { ...NOW, tasks, whole }, s, c).rows[0];
    expect(row([task("tsk_9", "Book room")], [])).toMatchObject({ is: "add", on: false, hint: "A task on Board already has this title.", task: { id: "tsk_9" } });
    expect(row([task("tsk_9", "Book the room", true)], [])).toMatchObject({ on: false, hint: "A finished task on Board has this title." });
    expect(row([], [sent("Book the room")])).toMatchObject({ is: "add", on: false, hint: "This was on Board and is not there any more." });
    expect(row([], [sent("Book the room")], false)).toMatchObject({ is: "there" });
    expect(row([], [sent("Book the room", { id: null })])).toMatchObject({ is: "add", on: false, sent: { id: null } });
    expect(row([task("tsk_1", "Book the big room")], [sent("Book the big room")])).toMatchObject({ is: "add", on: false, sent: null, hint: "Looks like “Book the big room”, which is already on Board." });
  });
  it("offers 50 at once, says how many wait, and says once that names stay on a personal board", () => {
    const many = rowsOf(`# N\n${Array.from({ length: 53 }, (_, i) => `- [ ] Thing ${i}`).join("\n")}`, NOW, [], c);
    expect([many.rows.length, many.more]).toEqual([50, 3]);
    const own = rowsOf("# N\n- [ ] Maya: call", { ...NOW, personal: true, people: [{ id: "me", name: "You" }] }, [], { me: "me", today: TODAY });
    expect(own).toMatchObject({ namesStay: true, rows: [{ title: "Maya: call", hint: null }] });
  });
});

// ---------------------------------------------------------------- sending

type Input = { title: string; [key: string]: unknown };
/** Board and Notes' storage, in memory. `answer` decides what a create does; it may add the task and still fail. */
function world(answer?: (input: Input, add: () => string) => InvokeResponse | Promise<InvokeResponse>) {
  const tasks: { id: string; title: string; columnId: string; column: string }[] = [];
  const kv = new Map<string, unknown>();
  const creates: Input[] = [];
  const ok = (output: unknown): InvokeResponse => ({ status: "ok", output, invocation: "inv" });
  const deps: BoardDeps = {
    async call(action, sentInput) {
      const input = sentInput as Input;
      if (action === "teamboard.tasks.list.v1") return ok({ board: { workspace: "Studio", project: null, columns: [{ id: "todo" }, { id: "done" }] }, tasks: structuredClone(tasks) });
      if (action === "teamboard.project.people.v1") return ok({ people: PEOPLE });
      if (action === "teamboard.fields.list.v1") throw new Error("no fields today");
      creates.push(input);
      const add = () => { const id = `tsk_${tasks.length + 1}`; tasks.push({ id, title: input.title, columnId: "todo", column: "To do" }); return id; };
      return answer ? answer(input, add) : ok({ task: { id: add() } });
    },
    kv: {
      get: async (k) => structuredClone(kv.get(k)),
      swap: async (k, was, next) => { if (JSON.stringify(kv.get(k)) !== JSON.stringify(was)) return false; kv.set(k, structuredClone(next)); return true; },
      set: async (k, v) => { kv.set(k, v); },
    },
    now: () => 7,
  };
  const go = (over: Partial<Adding> = {}) => addOne(deps, { noteId: "n_1", board: "ws/", today: TODAY, words: "Book the room", input: { title: "Book the room" }, seen: new Set(), instead: null, tasks: [], ...over });
  const lines = () => readSent(deps, "n_1", "ws/");
  return { deps, tasks, kv, creates, go, lines, ok };
}
const denied = (code: string, message = "no"): InvokeResponse => ({ status: "denied", error: { code, message } as never, invocation: "inv" });

describe("adding", () => {
  it("writes the line down before it is sent, and the task's id after", async () => {
    const w = world(async (_i, add) => { expect((await w.lines())[0]).toMatchObject({ words: "Book the room", id: null }); return w.ok({ task: { id: add() } }); });
    expect(await w.go()).toEqual({ is: "added", id: "tsk_1", title: "Book the room" });
    expect(await w.lines()).toMatchObject([{ words: "Book the room", id: "tsk_1", at: 7 }]);
    expect(await readSent(w.deps, "n_1", "other/")).toEqual([]);
  });
  it("does nothing when another window has sent the same line, however it is worded", async () => {
    const w = world();
    await w.go();
    expect(await w.go({ words: "book room by 3 March" })).toEqual({ is: "there" });
    expect(w.creates).toHaveLength(1);
  });
  it("two windows at the same moment make one task", async () => {
    const w = world();
    const got = await Promise.all([w.go(), w.go()]);
    expect(got.map((g) => g.is).sort()).toEqual(["added", "there"]);
    expect(w.tasks).toHaveLength(1);
  });
  it("two lines with the same words in one note are two tasks when both are asked for", async () => {
    const w = world(), seen = new Set<string>();
    await w.go({ seen }); await w.go({ seen });
    expect(w.tasks).toHaveLength(2);
  });
  it("a refusal says why, forgets the line and can be tried again", async () => {
    let yes = false;
    const w = world((_i, add) => (yes ? w.ok({ task: { id: add() } }) : denied("request_denied")));
    expect(await w.go()).toEqual({ is: "failed", why: "You chose not to allow it." });
    expect(await w.lines()).toEqual([]);
    yes = true;
    expect((await w.go()).is).toBe("added");
    expect(w.tasks).toHaveLength(1);
  });
  it("Stop while it waits for an OK ends the wait, and nothing is remembered", async () => {
    const w = world(), stop = new AbortController(), call = w.deps.call;
    w.deps.call = (action, input, waiting, signal) => (action !== "teamboard.task.create.v1" ? call(action, input) : new Promise((_ok, no) => {
      waiting?.(true); signal?.addEventListener("abort", () => no(Object.assign(new Error("Cancelled"), { code: "timeout" })));
    }));
    const got = w.go({ signal: stop.signal });
    await new Promise((r) => setTimeout(r, 0)); stop.abort();
    expect(await got).toEqual({ is: "failed", why: "You stopped before it was allowed." });
    expect(await w.lines()).toEqual([]);
  });
  it("a lost answer is looked for on Board and never sent twice", async () => {
    const w = world((_i, add) => { add(); throw Object.assign(new Error("gone"), { code: "network_error" }); });
    expect(await w.go()).toMatchObject({ is: "added", id: "tsk_1" });
    expect(w.creates).toHaveLength(1);
    expect(await w.lines()).toMatchObject([{ id: "tsk_1" }]);
  });
  it("an answer that comes later is found by the next try, which sends nothing", async () => {
    const w = world(() => { throw Object.assign(new Error("slow"), { code: "timeout" }); });
    const first = await w.go();
    expect(first).toMatchObject({ is: "failed", unsure: { id: null } });
    w.tasks.push({ id: "tsk_7", title: "Book the room", columnId: "todo", column: "To do" });
    expect(await w.go({ instead: first.is === "failed" ? first.unsure ?? null : null })).toMatchObject({ is: "added", id: "tsk_7" });
    expect(w.creates).toHaveLength(1);
  });
  it("a task that had this title before is not taken for the new one", async () => {
    const w = world(() => { throw Object.assign(new Error("slow"), { code: "timeout" }); });
    w.tasks.push({ id: "tsk_old", title: "Book the room", columnId: "done", column: "Done" });
    const got = await w.go({ tasks: [{ id: "tsk_old", title: "Book the room", column: "Done", done: true, who: null }] });
    expect(got.is).toBe("failed");
    expect(await settleOpen(w.deps, "n_1", await w.lines(), [{ id: "tsk_old", title: "Book the room", column: "Done", done: true, who: null }])).toMatchObject([{ id: null }]);
  });
  it("a line left unconfirmed is settled when the sheet opens next", async () => {
    const w = world(() => { throw Object.assign(new Error("slow"), { code: "timeout" }); });
    await w.go();
    const done = await settleOpen(w.deps, "n_1", await w.lines(), [{ id: "tsk_3", title: "Book the room", column: "To do", done: false, who: null }]);
    expect(done).toMatchObject([{ id: "tsk_3" }]);
    expect(await w.lines()).toMatchObject([{ id: "tsk_3" }]);
  });
  it("sends nothing when the record cannot be written", async () => {
    const w = world();
    w.deps.kv.swap = async () => { throw new Error("disk full"); };
    expect(await w.go()).toEqual({ is: "failed", why: "It was not sent, because Notes could not check first. disk full" });
    expect(w.creates).toEqual([]);
  });
  it("reads the board without the parts that fail, but not without its tasks", async () => {
    const w = world();
    expect(await readBoard(w.deps, true)).toMatchObject({ personal: true, name: "Studio", needs: [], people: [{ id: "u1" }, {}, {}, {}] });
    w.deps.call = vi.fn(async () => denied("denied_by_rule", "A rule blocks teamboard.tasks.list.v1."));
    await expect(readBoard(w.deps, true)).rejects.toMatchObject({ code: "denied_by_rule" });
  });
  it("says what went wrong without codes or ids", () => {
    expect(why({ code: "denied_by_rule", message: "A rule blocks teamboard.task.create.v1." })).toBe("One of your rules does not let Notes do this on Board.");
    expect(why({ code: "not_found", message: "No installed app provides teamboard.task.create.v1 here." })).toBe("Board is not installed or is switched off here.");
    expect(why({ code: "worker_error", message: "Error: This board is full (2000 tasks)." })).toBe("This board is full (2000 tasks).");
    expect(why(undefined)).toBe("Board did not say why.");
    expect(boardKey({ workspace: "w", project: "p" })).toBe("w/p");
  });
});

it("a note deleted for good takes its record with it, and one in Trash keeps it", async () => {
  const f = fakeCtx(), run = worker as unknown as Record<"notes.create.v1" | "notes.delete.v1", (input: unknown, ctx: unknown) => Promise<{ id: string }>>;
  const { id } = await run["notes.create.v1"]({ text: NOTE }, f.ctx);
  f.store.set(sentKey(id), { v: 1, lines: [] });
  await run["notes.delete.v1"]({ id }, f.ctx);
  expect(f.store.has(sentKey(id))).toBe(true);
  await run["notes.delete.v1"]({ id, permanent: true }, f.ctx);
  expect(f.store.has(sentKey(id))).toBe(false);
});
