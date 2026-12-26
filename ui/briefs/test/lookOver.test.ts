// Looking over finished work: which column it goes back to, the order of the two writes, and what is said when one of them fails.
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import type { TaskComment } from "../src/answer";
import { answerAt, checkAnswer, forgetAnswers, setAnswer } from "../src/answerStore";
import { finishedBody, looksGoodBody, notYetBody } from "../src/handover";
import { backColumn, dropLook, lookAt, sayLooksGood, sayNotYet, type LookInput, type LookTask } from "../src/lookOver";

const asha = { id: "a", name: "Asha" }, ben = { id: "b", name: "Ben" };
const K = "k", BOARD = { columns: [{ id: "todo", name: "To do" }, { id: "doing", name: "Doing" }, { id: "review", name: "Review" }, { id: "done", name: "Done" }], doneColumn: "done" };
const lost = () => Object.assign(new Error("Timed out"), { status: 408 }), refused = (status: number, message: string) => Object.assign(new Error(message), { status });

let clock: number, task: LookTask, comments: TaskComment[], calls: string[], trouble: (call: string) => undefined | "lost";
const say = (author: typeof asha, body: string) => { const c: TaskComment = { id: `c${++clock}`, author, body, createdAt: clock }; comments.push(c); return c; };
const did = <T,>(call: string, run: () => T): Promise<T> => Promise.resolve().then(() => {
  calls.push(call);
  const t = trouble(call), out = run();
  if (t === "lost") throw lost();
  return out;
});
let input: LookInput<LookTask>;
const words = (text: string) => setAnswer(K, { open: "missing", text });
const writes = () => calls.filter((c) => c === "move" || c === "say");
beforeEach(() => {
  clock = 0; calls = []; comments = []; trouble = () => undefined;
  task = { id: "t", column: "done", assignee: "user:b", assigneeLabel: "Ben", assignedBy: "user:a" };
  const note = say(ben, finishedBody(["a"], "Two images"));
  input = { meId: "a", seen: { holder: ben, note: note.id }, ports: {
    read: () => did("read", () => ({ task: { ...task }, comments: [...comments] })), board: async () => BOARD,
    move: (was, column) => did("move", () => {
      if (was.column !== task.column || was.assignee !== task.assignee) throw refused(409, "A teammate changed it.");
      task = { ...task, column };
      return { ...task };
    }),
    comments: () => did("look", () => [...comments]), comment: (body) => did("say", () => say(asha, body)),
  } };
});
afterEach(() => { dropLook(K); forgetAnswers(); });

describe("where it stands", () => {
  it("waits for whoever gave it, says the answer, and shows what is missing only while the task is open", () => {
    expect(lookAt(task, comments, true)).toMatchObject({ is: "waiting", what: "Two images", holder: ben, giver: { id: "a" } });
    expect(lookAt(task, comments, false)).toBeUndefined();
    say(asha, notYetBody("b", "The caption"));
    expect(lookAt(task, comments, false)).toMatchObject({ is: "missing", missing: "The caption", giver: asha });
    expect(lookAt(task, comments, true)).toBeUndefined();
    say(ben, finishedBody(["a"]));
    say(asha, looksGoodBody("b"));
    expect(lookAt(task, comments, true)).toMatchObject({ is: "good", giver: asha });
  });
  it("says nothing of a task that nobody gave, that a bot has, or that has no note", () => {
    expect(lookAt({ ...task, assignedBy: "user:b" }, comments, true)).toBeUndefined();
    expect(lookAt({ ...task, assignee: "bot:a/helper" }, comments, true)).toBeUndefined();
    expect(lookAt(task, [], true)).toBeUndefined();
  });
  it("goes back to where work is under way, never to a check, a wait or Done", () => {
    const at = (...names: string[]) => backColumn({ columns: names.map((name) => ({ id: name, name })), doneColumn: names.at(-1) })?.name;
    expect(at("To do", "Doing", "Review", "Done")).toBe("Doing");
    expect(at("Backlog", "To do", "In progress", "In review", "Done")).toBe("In progress");
    expect(at("Ideas", "Writing", "Waiting for client", "Approval", "Published")).toBe("Writing");
    expect(at("Review", "Done")).toBe("Review");
    expect(at("Done")).toBeUndefined();
  });
});

describe("looks good", () => {
  it("tells the holder once for two presses", async () => {
    await Promise.all([sayLooksGood(K, input), sayLooksGood(K, input)]);
    expect(writes()).toEqual(["say"]);
    expect(comments.at(-1)?.body).toBe("Looks good. @{b}");
    expect(answerAt(K)).toMatchObject({ phase: "done", decided: undefined });
  });
  it.each([
    ["was opened again", () => { task = { ...task, column: "doing" }; }, "This task was opened again since, so nothing was sent."],
    ["went to somebody else", () => { task = { ...task, assignee: "user:c", assigneeLabel: "Cy" }; }, "Cy has this task now, so nothing was sent."],
    ["went to nobody", () => { task = { ...task, assignee: null, assigneeLabel: null }; }, "Nobody has this task now, so nothing was sent."],
    ["was given out by somebody else", () => { task = { ...task, assignedBy: "user:c" }; }, "Somebody else gave this task out since, so nothing was sent."],
    ["was answered in another window", () => { say(asha, looksGoodBody("b")); }, "You already said that it looks good."],
    ["has a newer note", () => { say(ben, finishedBody(["a"], "And a caption")); }, "Ben wrote something new about it. Read it, then answer."],
  ])("sends nothing when the task %s meanwhile, and says so", async (_, change, notice) => {
    change();
    await sayLooksGood(K, input);
    words("The caption");
    await sayNotYet(K, input);
    expect(writes()).toEqual([]);
    expect(answerAt(K)).toMatchObject({ phase: "idle", notice, text: "The caption" });
  });
  it("does not send again before it has looked, when the answer was lost", async () => {
    trouble = (c) => (c === "say" ? "lost" : undefined);
    await sayLooksGood(K, input);
    expect(answerAt(K).phase).toBe("done");
    expect(comments).toHaveLength(2);
  });
});

describe("not finished yet", () => {
  it("moves the task first, then tells the holder, once for two presses", async () => {
    words(" The caption ");
    await Promise.all([sayNotYet(K, input), sayNotYet(K, input)]);
    expect(writes()).toEqual(["move", "say"]);
    expect(task).toMatchObject({ column: "doing", assignee: "user:b" });
    expect(comments.at(-1)?.body).toBe("Not finished yet. @{b}\nThe caption");
    expect(answerAt(K)).toMatchObject({ phase: "done", decided: "rejected" });
  });
  it("does nothing without a line on what is missing", async () => {
    words("  ");
    await sayNotYet(K, input);
    expect(calls).toEqual([]);
  });
  it("tells nobody when the move is refused, and keeps the words", async () => {
    trouble = (c) => { if (c === "move") throw refused(403, "You can view this board but not change it."); return undefined; };
    words("The caption");
    await sayNotYet(K, input);
    expect(writes()).toEqual(["move"]);
    expect(answerAt(K)).toMatchObject({ phase: "idle", text: "The caption", notice: "The task was not moved, and Ben was not told. You can view this board but not change it." });
  });
  it("says who has it when a teammate is faster by a moment", async () => {
    trouble = (c) => { if (c === "move") task = { ...task, assignee: "user:c", assigneeLabel: "Cy" }; return undefined; };
    words("The caption");
    await sayNotYet(K, input);
    expect(writes()).toEqual(["move"]);
    expect(answerAt(K).notice).toBe("Cy has this task now, so nothing was sent.");
  });
  it("goes on when the move went through but its answer was lost", async () => {
    trouble = (c) => (c === "move" ? "lost" : undefined);
    words("The caption");
    await sayNotYet(K, input);
    expect(writes()).toEqual(["move", "say"]);
    expect(answerAt(K).phase).toBe("done");
  });
  it("does nothing twice when it could not tell whether the task went", async () => {
    let cut = false;
    trouble = (c) => { if (c === "move") { cut = true; return "lost"; } if (cut) throw lost(); return undefined; };
    words("The caption");
    await sayNotYet(K, input);
    expect(answerAt(K)).toMatchObject({ phase: "idle", text: "The caption", notice: "Mini could not confirm that the task went back, so Ben was not told. Try again: nothing is done twice." });
    trouble = () => undefined;
    await sayNotYet(K, input);
    expect(writes()).toEqual(["move", "say"]);
    expect(answerAt(K).phase).toBe("done");
  });
  it("knows that the task went and its words did not: the next press sends the words alone", async () => {
    trouble = (c) => { if (c === "say") throw refused(400, "Too many comments."); return undefined; };
    words("The caption");
    await sayNotYet(K, input);
    expect(task.column).toBe("doing");
    expect(answerAt(K)).toMatchObject({ phase: "idle", decided: "rejected", text: "The caption", notice: "Not sent. Too many comments." });
    trouble = () => undefined;
    await sayNotYet(K, input);
    expect(writes()).toEqual(["move", "say", "say"]);
    expect(comments).toHaveLength(2);
    expect(answerAt(K).phase).toBe("done");
  });
  it.each([
    ["somebody else has the task", () => { task = { ...task, assignee: "user:c", assigneeLabel: "Cy" }; }, "Somebody else has this task now, so Ben was not told."],
    ["it is in Done again", () => { task = { ...task, column: "done" }; }, "This task is in Done again, so Ben was not told."],
  ])("does not send the late words once %s", async (_, change, notice) => {
    trouble = (c) => { if (c === "say") throw refused(400, "No."); return undefined; };
    words("The caption");
    await sayNotYet(K, input);
    trouble = () => undefined;
    change();
    await sayNotYet(K, input);
    expect(comments).toHaveLength(1);
    expect(answerAt(K).notice).toBe(notice);
  });
  it("finds words that arrived after all instead of sending them again", async () => {
    let cut = false;
    trouble = (c) => { if (c === "say") { cut = true; return "lost"; } if (cut) throw lost(); return undefined; };
    words("The caption");
    await sayNotYet(K, input);
    expect(answerAt(K)).toMatchObject({ phase: "unclear", decided: "rejected" });
    trouble = () => undefined;
    await checkAnswer(K, input.ports, "a");
    expect(answerAt(K).phase).toBe("done");
    expect(comments).toHaveLength(2);
  });
});
