import { beforeEach, describe, expect, it } from "vitest";
import type { TaskComment } from "../src/answer";
import { answerAt, forgetAnswers, setAnswer } from "../src/answerStore";
import { askHow, moveDue, tellHow, type GoingPorts, type GoingRead } from "../src/going";
import { askHowBody, stuckBody, trackBody } from "../src/handover";

const asha = { id: "usr_a", name: "Asha" }, ben = { id: "usr_b", name: "Ben" };
const DAY = 86_400_000, old = Date.now() - 10 * DAY;
const lost = { status: 0, message: "No answer" }, refused = Object.assign(new Error("You can no longer change it."), { status: 403, code: "forbidden" });
let comments: TaskComment[], task: { assignee: string; assigneeLabel: string; due: string | null; updatedAt: number; columnName: string }, writes: string[], last: GoingRead | undefined, n = 0;
/** Before a write or a read: throw to refuse it, or answer "lost" to do it and lose the answer. */
let on: (call: "read" | "due" | "say") => "lost" | undefined;
const say = (author: typeof asha, body: string, at = Date.now(), parentId?: string) => {
  const c: TaskComment = { id: `c${++n}`, author, from: null, body, createdAt: at, thread: { parentId: parentId ?? null } };
  comments.push(c);
  return c;
};
const portal = (me: typeof asha): GoingPorts => ({
  read: async () => { on("read"); return structuredClone({ task, comments }); },
  comments: async () => { on("read"); return structuredClone(comments); },
  comment: async (body, parentId) => { const how = on("say"); writes.push(body); const c = say(me, body, Date.now(), parentId); if (how) throw lost; return c; },
  setDue: async (due, from) => {
    const how = on("due");
    if (task.due !== from && task.due !== due) throw { status: 409, code: "conflict", message: "A teammate changed due." };
    writes.push(`due ${due}`);
    task = { ...task, due, updatedAt: Date.now() };
    if (how) throw lost;
    return task;
  },
});
const seen = (r: GoingRead) => { last = r; };
const ask = () => askHow("k", { ports: portal(asha), meId: asha.id, holder: ben, seen });
const mine = { meId: ben.id, seen, parentId: "q" };
const move = (from: string | null = "2027-01-04", to = "2027-01-08") => moveDue("k", { ...mine, ports: portal(ben), asker: asha, from, to });
const MOVED = "@{usr_a} Slower than planned: moved to Friday 8 January, was Monday 4\nNew due date: 8 January 2027\nStatus: Doing";

beforeEach(() => { forgetAnswers(); comments = []; writes = []; last = undefined; on = () => undefined; task = { assignee: "user:usr_b", assigneeLabel: "Ben", due: "2027-01-04", updatedAt: old, columnName: "Doing" }; });

describe("asking how it is going", () => {
  it("sends one question for two presses", async () => {
    await Promise.all([ask(), ask()]);
    expect(writes).toEqual([askHowBody(ben.id)]);
    expect(answerAt("k")).toMatchObject({ phase: "done", notice: "" });
  });
  it("sends none when it was asked from another window, or answered a moment ago, and hands back what was read", async () => {
    say(asha, askHowBody(ben.id));
    await ask();
    comments = [];
    say(ben, trackBody(asha.id));
    await ask();
    expect(writes).toEqual([]);
    expect(answerAt("k").phase).toBe("idle");
    expect(last?.comments).toHaveLength(1);
  });
  it("says who has the task when it moved on, and asks nobody", async () => {
    task = { ...task, assignee: "user:usr_c", assigneeLabel: "Cy" };
    await ask();
    expect(writes).toEqual([]);
    expect(answerAt("k")).toMatchObject({ phase: "idle", notice: "Cy has this task now, so Ben was not asked." });
  });
  it("never claims a question that was refused, and finds one whose answer was lost", async () => {
    on = c => { if (c === "say") throw refused; return undefined; };
    await ask();
    expect(answerAt("k")).toMatchObject({ phase: "idle", notice: "Not sent. You can no longer change it." });
    on = c => (c === "say" ? "lost" : undefined);
    await ask();
    expect(writes).toHaveLength(1);
    expect(answerAt("k").phase).toBe("done");
  });
});

describe("answering", () => {
  it("replies to the question once, only while the task is still with this person", async () => {
    const go = () => tellHow("k", { ...mine, ports: portal(ben), body: place => stuckBody(asha.id, "no paper", place) });
    await Promise.all([go(), go()]);
    expect(writes).toEqual([stuckBody(asha.id, "no paper", "Doing")]);
    expect(comments[0]?.thread?.parentId).toBe("q");
    forgetAnswers(); writes = []; task = { ...task, assignee: "user:usr_a", assigneeLabel: "Asha" };
    setAnswer("k", { open: "stuck", text: "no paper" });
    await go();
    expect(writes).toEqual([]);
    expect(answerAt("k")).toMatchObject({ phase: "idle", text: "no paper", notice: "Nothing was sent. Asha has this task now." });
  });
  it("moves the date first, then tells both days", async () => {
    await Promise.all([move(), move()]);
    expect(writes).toEqual(["due 2027-01-08", MOVED]);
    expect(last?.task.due).toBe("2027-01-08");
  });
  it("leaves a date alone that somebody changed meanwhile, says so, and goes from the new one the next time", async () => {
    task = { ...task, due: "2027-01-06" };
    await move();
    expect(writes).toEqual([]);
    expect(answerAt("k").notice).toBe("Somebody changed the due date while you were choosing. It is Wednesday 6 January now, and Asha was not told. Choose again.");
    await move("2027-01-06");
    expect(writes).toEqual(["due 2027-01-08", "@{usr_a} Slower than planned: moved to Friday 8 January, was Wednesday 6\nNew due date: 8 January 2027\nStatus: Doing"]);
  });
  it("is told by the portal when that happens between the look and the change", async () => {
    on = c => { if (c === "due") task = { ...task, due: null }; return undefined; };
    await move();
    expect(writes).toEqual([]);
    expect(answerAt("k").notice).toContain("It has none now, and Asha was not told.");
  });
  it("says nothing was changed when the change is refused", async () => {
    on = c => { if (c === "due") throw refused; return undefined; };
    await move();
    expect(answerAt("k")).toMatchObject({ phase: "idle", notice: "Nothing was changed. You can no longer change it." });
    expect(comments).toEqual([]);
  });
  it("goes on when only the answer to the change was lost", async () => {
    on = c => (c === "due" ? "lost" : undefined);
    await move();
    expect(writes).toEqual(["due 2027-01-08", MOVED]);
  });
  it("keeps the words when the date moved and the telling failed, then sends those and moves nothing again", async () => {
    on = c => { if (c === "say") throw refused; return undefined; };
    await move();
    expect(answerAt("k")).toMatchObject({ phase: "idle", moved: MOVED });
    on = () => undefined;
    task = { ...task, due: "2027-01-20" };
    await move();
    expect(writes).toEqual(["due 2027-01-08", MOVED]);
    expect(answerAt("k")).toMatchObject({ phase: "done", moved: undefined });
  });
});
