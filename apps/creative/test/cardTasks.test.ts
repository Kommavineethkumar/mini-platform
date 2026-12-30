// @vitest-environment happy-dom
// A task from a card is made once, however many people press, and what the Board says of it is read as it is (cardTasks.ts).
import { beforeEach, describe, expect, it, vi } from "vitest";
import { actionId } from "../src/actionItems";
import { cardTaskId, type CardTask } from "../src/cardTaskItems";
import { cardTaskWords, inPlace, LIST_MAX, makeCardTask, MAKING_MS, nextFree, readBoard, standing, standingSentence, standingWords, taskPlace, tasksOf, type BoardRead, type MakeCardTask, type NewTask, type TaskEntry, type TaskRoom } from "../src/cardTasks";
import { removalOf, validItem, type Entry, type Item } from "../src/model";

const KEY = cardTaskId("c1"), asha = { id: "u1", name: "Asha" }, ben = { id: "u2", name: "Ben" };
const columns = [{ id: "todo", name: "To do" }, { id: "doing", name: "In progress" }, { id: "done", name: "Done" }];
const answer = (tasks: object[], board: object = {}) => ({ board: { columns, ...board }, tasks });
const board = (...tasks: { id: string; title: string; columnId?: string; assignee?: string }[]) => readBoard(answer(tasks.map((t) => ({ columnId: "todo", ...t })))) as BoardRead;
const card: Item = { t: "card", text: "Fix login", lane: "ideas", by: asha, at: 1 };
const taken = (over: object = {}): CardTask => ({ t: "task", card: "c1", title: "Fix login", by: ben, at: 1, state: "making", ...over }) as CardTask;

let held: Map<string, TaskEntry>, seq = 0, now = 0;
const conflict = () => Object.assign(new Error("Changed"), { collabCode: "collab_conflict" });
/** The session's room, which refuses what the app itself would refuse. */
const room = (over: Partial<TaskRoom> = {}): TaskRoom => ({
  status: "live", get: (id) => held.get(id), entries: () => [...held.values()],
  update: async (id, value, o) => {
    if (o?.ifSeq !== undefined && (held.get(id)?.seq ?? 0) !== o.ifSeq) throw conflict();
    expect(validItem(id, value)).toBeNull();
    const e = { id, value, seq: ++seq, at: now };
    held.set(id, e);
    return e;
  },
  remove: async (id, o) => { if (o?.ifSeq !== undefined && held.get(id)?.seq !== o.ifSeq) throw conflict(); held.delete(id); }, ...over,
});
const create = vi.fn(async (_input: NewTask): Promise<unknown> => ({ task: { id: "tsk_1" } })), read = vi.fn(async () => board());
const make = (over: Partial<MakeCardTask> = {}) => makeCardTask({ room: room(), card: "c1", by: asha, input: { title: "Fix login" }, read, create, current: () => true, now: () => now, ...over });
const kept = () => held.get(KEY)?.value;
const err = (code: string, message = code) => Object.assign(new Error(message), { code });
beforeEach(() => {
  held = new Map([["c1", { id: "c1", value: card, seq: 1, at: 1 }]]); seq = 1; now = 1_000_000;
  create.mockReset().mockResolvedValue({ task: { id: "tsk_1" } }); read.mockReset().mockResolvedValue(board());
});

describe("making a task once", () => {
  it("makes one when two people press at the same moment", async () => {
    expect(await Promise.all([make(), make({ by: ben })])).toEqual([{ is: "made", task: "tsk_1", found: false }, { is: "taken" }]);
    expect(create).toHaveBeenCalledTimes(1);
    expect(kept()).toEqual({ t: "task", card: "c1", title: "Fix login", by: asha, at: now, state: "made", task: "tsk_1" });
  });

  it("does not make a second one while the first is on the Board or the Board cannot be read, and does once it was deleted", async () => {
    await make();
    read.mockResolvedValue(board({ id: "tsk_1", title: "Fix login" }));
    expect(await make()).toEqual({ is: "taken" });
    read.mockRejectedValue(err("network_error"));
    expect(await make()).toEqual({ is: "taken" });
    // A list cut at its limit does not say that a task is gone.
    read.mockResolvedValue({ ...board(), whole: false });
    expect(await make()).toEqual({ is: "taken" });
    read.mockResolvedValue(board());
    create.mockResolvedValue({ task: { id: "tsk_2" } });
    expect(await make()).toEqual({ is: "made", task: "tsk_2", found: false });
  });

  it("takes over from someone who closed Mini in the middle, with the task that was made after all", async () => {
    await room().update(KEY, taken({ title: "Fix the login" }));
    expect(nextFree([...held.values()], now)).toBe(now + MAKING_MS);
    now += MAKING_MS - 1;
    expect(await make()).toEqual({ is: "taken" });
    expect(tasksOf([...held.values()], now).has("c1")).toBe(true);
    now += 1;
    expect(tasksOf([...held.values()], now).has("c1")).toBe(false);
    read.mockResolvedValue(board({ id: "tsk_9", title: "fix the  login" }));
    expect(await make()).toEqual({ is: "made", task: "tsk_9", found: true });
    expect(create).not.toHaveBeenCalled();
  });

  it("makes one task where the second person's clock is ahead by more than the time a card stays taken", async () => {
    const start = now;
    // Asha's Board takes ten seconds. Ben presses after one, on a computer that is three minutes ahead.
    let answer: (v: unknown) => void = () => {};
    create.mockReturnValueOnce(new Promise((done) => { answer = done; }));
    const first = make({ now: () => start });
    await vi.waitFor(() => expect(create).toHaveBeenCalledTimes(1));
    now = start + 1000;
    expect(await make({ by: ben, now: () => now + 3 * 60_000 })).toEqual({ is: "taken" });
    expect(kept()).toMatchObject({ state: "making", by: asha });
    now = start + 10_000;
    answer({ task: { id: "tsk_1" } });
    expect(await first).toEqual({ is: "made", task: "tsk_1", found: false });
    expect([create.mock.calls.length, kept()]).toMatchObject([1, { state: "made", task: "tsk_1", by: asha }]);
  });

  it("finds the task whose answer was lost, never one that was there before or that another card has", async () => {
    create.mockRejectedValue(err("timeout"));
    held.set(cardTaskId("c2"), { id: cardTaskId("c2"), value: taken({ card: "c2", state: "made", task: "tsk_7" }), seq: 9, at: 1 });
    read.mockResolvedValueOnce(board({ id: "tsk_5", title: "Fix login" })).mockResolvedValue(board({ id: "tsk_5", title: "Fix login" }, { id: "tsk_7", title: "Fix login" }, { id: "tsk_8", title: "Fix login" }));
    expect(await make()).toEqual({ is: "made", task: "tsk_8", found: false });
  });

  it("gives the card back when no task was made, and says when that is not known", async () => {
    create.mockRejectedValue(err("invalid_input", "Priority is required"));
    expect(await make()).toEqual({ is: "refused", why: "No task was made. Priority is required." });
    expect(kept()).toBeUndefined();
    create.mockRejectedValue(err("timeout"));
    expect(await make()).toEqual({ is: "refused", why: "Mini could not confirm the task. Look on the Board before you try again." });
    expect(kept()).toBeUndefined();
  });

  it("makes none for a card whose action item was sent before a card had one task, until that task is deleted", async () => {
    const item = (task: string | null): Item => ({ t: "todo", card: "c1", owner: null, due: null, by: ben, at: 1, task: task ? { id: task, by: ben, at: 5 } : null });
    held.set(actionId("c1"), { id: actionId("c1"), value: item("tsk_4"), seq: 2, at: 5 });
    expect(tasksOf([...held.values()], now).get("c1")).toEqual({ t: "task", card: "c1", title: "Fix login", by: ben, at: 5, state: "made", task: "tsk_4" });
    read.mockResolvedValue(board({ id: "tsk_4", title: "Fix login" }));
    expect(await make()).toEqual({ is: "taken" });
    read.mockRejectedValueOnce(err("network_error"));
    expect(await make()).toEqual({ is: "taken" });
    expect([create.mock.calls.length, kept()]).toEqual([0, undefined]);
    read.mockResolvedValue(board());
    expect(await make()).toEqual({ is: "made", task: "tsk_1", found: false });
    // The card's own link counts from then on, and an item that was never sent is no task.
    expect(tasksOf([...held.values()], now).get("c1")).toMatchObject({ task: "tsk_1" });
    held.delete(KEY); held.set(actionId("c1"), { id: actionId("c1"), value: item(null), seq: 9, at: 5 });
    expect(tasksOf([...held.values()], now).size).toBe(0);
  });

  it("makes the spare one only when the Board said no for certain", async () => {
    const spare = { title: "Fix login", notes: "For Priya." };
    create.mockRejectedValueOnce(err("worker_error", "Not on this board"));
    expect(await make({ input: { title: "Fix login", assignee: "user:u9" }, spare })).toEqual({ is: "made", task: "tsk_1", found: false, spare: true });
    expect(create.mock.calls).toEqual([[{ title: "Fix login", assignee: "user:u9" }], [spare]]);
    held.delete(KEY); create.mockReset().mockRejectedValue(err("timeout"));
    expect((await make({ input: { title: "Fix login", assignee: "user:u9" }, spare })).is).toBe("refused");
    expect(create).toHaveBeenCalledTimes(1);
  });

  it("makes none offline, for a card that is gone, or after the person left the session", async () => {
    expect((await make({ room: room({ status: "offline" }) })).is).toBe("refused");
    const real = room();
    expect((await make({ room: { ...real, update: async (id, v, o) => ({ ...(await real.update(id, v, o)), pending: true }) } })).is).toBe("refused");
    expect(kept()).toBeUndefined();
    let here = true;
    expect(await make({ current: () => here, room: { ...real, update: async (id, v, o) => { here = false; return real.update(id, v, o); } } })).toEqual({ is: "gone" });
    expect(kept()).toBeUndefined();
    held.delete("c1");
    expect(await make()).toEqual({ is: "gone" });
    expect(create).not.toHaveBeenCalled();
  });
});

describe("a card made from a Board task", () => {
  const from = (task: string, over: object = {}): Item => ({ ...card, source: { app: "dev.mini.teamboard", title: "Fix login", back: { view: "main", params: { task } } }, ...over }) as Item;
  const at = (id: string, value: Item): TaskEntry => ({ id, value, seq: 1, at: 1 });
  const of = (...entries: TaskEntry[]) => [...tasksOf(entries, now)].map(([id, t]) => [id, t.state === "made" ? t.task : t.state, t.from === true]);

  it("has that task from the start, unless one was made from it", () => {
    expect(of(at("c1", from("t1")), at("c2", card))).toEqual([["c1", "t1", true]]);
    // The one made from it wins, whichever the room names first.
    const made = at(KEY, taken({ state: "made", task: "t2" }));
    expect([of(at("c1", from("t1")), made), of(made, at("c1", from("t1")))]).toEqual([[["c1", "t2", false]], [["c1", "t2", false]]]);
    expect(of(at("c1", from("t1")), at(KEY, taken({ state: "made", task: "t1" })))).toEqual([["c1", "t1", true]]);
    // Someone is making one now; a place that was taken and never finished counts for nothing.
    expect(of(at("c1", from("t1")), { ...at(KEY, taken()), at: now })).toEqual([["c1", "making", false]]);
    expect(of(at("c1", from("t1")), at(KEY, taken()))).toEqual([["c1", "t1", true]]);
    expect(of(made)).toEqual([]);
  });

  it("calls the task by its own name, else by the card's first line", () => {
    const title = (source?: string) => tasksOf([at("c1", from("t1", { text: "Sign in\nOnly on Safari", source: { app: "dev.mini.teamboard", ...(source ? { title: source } : {}), back: { view: "main", params: { task: "t1" } } } }))], now).get("c1")?.title;
    expect([title("Fix login"), title()]).toEqual(["Fix login", "Sign in"]);
  });

  it("is not taken for one that somebody started and lost", async () => {
    await room().update(KEY, taken());
    held.set("c2", at("c2", from("tsk_7")));
    now += MAKING_MS;
    read.mockResolvedValue(board({ id: "tsk_7", title: "Fix login" }));
    expect(await make()).toEqual({ is: "made", task: "tsk_1", found: false });
  });
});

it("keeps a card's task strictly, at its own place only", () => {
  const made = taken({ state: "made", task: "tsk_1" });
  expect([validItem(KEY, taken()), validItem(KEY, made)]).toEqual([null, null]);
  for (const [id, v] of [
    [KEY, taken({ state: "made" })], [KEY, taken({ task: "tsk_1" })], [KEY, taken({ title: " " })], [KEY, taken({ title: "x".repeat(201) })], [KEY, taken({ votes: 3 })],
    [KEY, taken({ by: undefined })], [KEY, taken({ card: "c2" })], ["task1", made], [KEY, card],
  ] as const) expect(validItem(id, v), JSON.stringify([id, v])).not.toBeNull();
});

it("lets the link go and come back with its card", () => {
  const entries: Entry<Item>[] = [{ id: "c1", value: card }, { id: KEY, value: taken() }, { id: cardTaskId("c2"), value: taken({ card: "c2" }) }];
  const gone = [{ op: "del", id: "c1" }, { op: "del", id: KEY }];
  expect(removalOf(entries, "c1")).toEqual(gone);
  expect(removalOf(new Set(entries), "c1")).toEqual(gone);
});

it("turns a card's words into a task: the first line, then the rest and the session it came from", () => {
  expect(cardTaskWords("  Fix   login \n- on Safari\n- on iPad", "Offsite  ideas")).toEqual({ title: "Fix login", notes: "- on Safari\n- on iPad\n\nFrom the session “Offsite ideas”.", more: true });
  expect(cardTaskWords("Fix login", "Retro")).toEqual({ title: "Fix login", notes: "From the session “Retro”.", more: false });
  const long = cardTaskWords("word ".repeat(100), "Retro");
  expect(long.title.length).toBeLessThanOrEqual(200);
  expect(long.title.endsWith("…") && long.notes.startsWith("word word") && long.more).toBe(true);
});

it("reads where a task stands, and never takes silence for a deleted task", () => {
  const b = readBoard(answer([{ id: "a", title: "A", columnId: "doing", assignee: "Priya" }, { id: "b", title: "B", columnId: "todo" }, { id: "c", title: "C", columnId: "done", assignee: "Priya" }, { id: "d", title: "D", columnId: "todo", assignee: "bot:u1/b2" }]), ["a", "gone"]) as BoardRead;
  expect(["a", "b", "c", "d", "gone", "new"].map((t) => standingWords(standing(b, t)))).toEqual(["Priya · In progress", "To do", "Done", "A bot · To do", "Task", "Task"]);
  expect([standing(b, "gone").is, standing(b, "new").is, standing(null, "a").is]).toEqual(["gone", "unknown", "unknown"]);
  expect(["a", "b", "c", "new"].map((t) => standingSentence(standing(b, t)))).toEqual(["Priya has it, in In progress.", "In To do.", "Done.", ""]);
  const dated = readBoard(answer([{ id: "a", title: "A", columnId: "doing", assignee: "Priya", due: "2027-01-05" }, { id: "b", title: "B", columnId: "todo", due: "2026-12-15" }, { id: "c", title: "C", columnId: "done", due: "2027-01-05" }, { id: "d", title: "D", columnId: "todo", due: "soon" }]));
  expect(["a", "b", "c", "d"].map((t) => standingWords(standing(dated, t), "2027-01-01"))).toEqual(["Priya · In progress · Tue", "To do · Was due Dec 15", "Done", "To do"]);
  expect(standingSentence(standing(dated, "a"))).toBe("Priya has it, in In progress. Due Tuesday, January 5.");
  expect(standing(readBoard(answer(Array.from({ length: LIST_MAX }, (_, i) => ({ id: `t${i}` }))), ["x"]), "x").is).toBe("unknown");
  expect([readBoard(null), readBoard({ tasks: [] })]).toEqual([null, null]);
});

it("names the session's own Board, and none on a personal workspace", () => {
  const at = (o: object) => taskPlace({ key: "k", workspaceId: "ws_1", ...o } as Parameters<typeof taskPlace>[0]);
  expect(inPlace(at({ kind: "project", account: "acc", orgId: "org", projectId: "prj" }) ?? { key: "" })).toEqual({ context: { account: "acc", org: "org", workspace: "ws_1", project: "prj" } });
  expect(at({ kind: "personal" })).toEqual({ key: "k" });
  expect([at({ kind: "workspace" }), taskPlace(undefined)]).toEqual([undefined, undefined]);
});
