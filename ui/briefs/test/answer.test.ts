import { describe, expect, it, vi } from "vitest";
import { clip, handed, handedWords, lookFor, mayWriteMessages, mayWriteTasks, mentioned, readable, readersOf, replyBody, replyProblem, sendComment, unclear, type HandedTask, type TaskComment } from "../src/answer";
import { answerAt, forgetAnswers, sendAnswer, setAnswer, takeTask } from "../src/answerStore";
import { giveBackBody, handoverBody, takeBody } from "../src/handover";

const ANA = { id: "ana", name: "Ana" }, BEN = { id: "ben", name: "Ben" };
const said = (id: string, author: { id: string; name: string }, body: string, createdAt: number, parentId?: string): TaskComment => ({ id, author, body, createdAt, from: null, thread: { parentId: parentId ?? null } });
const task = (o: HandedTask = {}): HandedTask => ({ assignee: "user:ben", assigneeLabel: "Ben", assignedBy: "user:ana", ...o });
const failure = (status: number, message: string) => Object.assign(new Error(message), { status });
const lost = () => failure(0, "slow"), refused = () => failure(403, "You may not.");

describe("who may answer", () => {
  const place = (role: string, ws: string, project: string) => ({ role, workspaces: [{ id: "acct/w", name: "W", role: ws, projects: [{ id: "acct/p", name: "P", role: project }] }] });
  it("writes only with a role that writes: viewers, guests and people who no longer see the place do not", () => {
    expect(mayWriteTasks(place("member", "member", "member"), "w", "p")).toBe(true);
    expect(mayWriteTasks(place("member", "", "member"), "w", "p")).toBe(true);
    expect(mayWriteTasks(place("member", "viewer", "member"), "w", "p")).toBe(false);
    expect(mayWriteTasks(place("member", "member", "viewer"), "w", "p")).toBe(false);
    expect(mayWriteTasks(place("member", "viewer", "manager"), "w", "p")).toBe(true);
    expect(mayWriteTasks(place("guest", "member", "member"), "w", "p")).toBe(false);
    expect(mayWriteTasks(place("owner", "", ""), "w", "p")).toBe(true);
    expect(mayWriteTasks(place("member", "member", "member"), "w", "gone")).toBe(false);
    expect(mayWriteTasks(place("member", "member", "member"), null, null)).toBe(false);
    expect(mayWriteMessages(place("member", "", ""), null, null)).toBe(true);
    expect(mayWriteMessages(place("guest", "", ""), null, null)).toBe(false);
    expect(mayWriteMessages(place("member", "viewer", ""), "w", null)).toBe(false);
  });
});

describe("a project another workspace shares", () => {
  const me = (role: string) => ({ role: "member", workspaces: [
    { id: "acct/w", role: "admin", projects: [{ id: "acct/p", role, sharedFrom: "Studio" }, { id: "acct/own", role: "" }] },
  ] });
  it("goes by the role in the project, whichever workspace the writing names", () => {
    for (const ws of ["w", "studio"]) {
      expect(mayWriteTasks(me("viewer"), ws, "p")).toBe(false);
      expect(mayWriteTasks(me("member"), ws, "p")).toBe(true);
    }
    expect(mayWriteTasks(me("member"), "w", "own")).toBe(true);
    expect(mayWriteTasks(me("member"), "studio", "own")).toBe(false);
    expect(mayWriteTasks(me("member"), "studio", null)).toBe(false);
  });
});

describe("words", () => {
  it("says names for ids, and tells whoever is answered", () => {
    expect(readable("@{ben} and @{user:zed} and @{bot:ana/scout}, see mail@x.y", id => id === "ben" ? "Ben" : undefined)).toBe("@Ben and @teammate and @bot, see mail@x.y");
    expect(replyBody("ana", " yes ")).toBe("@{ana} yes");
    expect(replyBody(undefined, "yes")).toBe("yes");
    expect(replyProblem("x".repeat(4001))).toMatch(/4,000/);
    expect(replyProblem("x".repeat(4000))).toBeUndefined();
    expect(clip(`a\n${"b".repeat(200)}`)).toBe(`a ${"b".repeat(138)}…`);
  });
  it("says who reads a message, and where it goes outside", () => {
    expect(readersOf({ kind: "dm", members: ["user:ana", "user:ben"] }, "Ana")).toBe("Ana reads it in your direct messages.");
    expect(readersOf({ kind: "channel", title: "launch", members: ["user:ana", "user:cy@other.example"] }, "Ana")).toBe("Everyone in launch can read it. It also goes to other.example.");
    expect(readersOf({ kind: "channel", title: "canvas:rm_01", members: ["user:ana"] }, "Ana")).toBe("Everyone in the canvas chat can read it.");
  });
});

describe("one comment, once", () => {
  const next = { body: "@{ana} yes", parentId: "c1", known: ["c1", "old"] };
  const there = said("c9", BEN, "@{ana} yes", 50, "c1"), before = said("old", BEN, "@{ana} yes", 5, "c1");
  it("believes the portal's own answer, and a refusal is final", async () => {
    expect(await sendComment({ comment: async () => there, comments: vi.fn() }, "ben", next)).toEqual({ kind: "sent", at: 50 });
    const comments = vi.fn();
    expect(await sendComment({ comment: async () => { throw refused(); }, comments }, "ben", next)).toEqual({ kind: "refused", reason: "You may not." });
    expect(comments).not.toHaveBeenCalled();
  });
  it("reads the task after a lost answer: there, not there, or not known", async () => {
    const comment = async () => { throw lost(); };
    expect(await sendComment({ comment, comments: async () => [before, there] }, "ben", next)).toEqual({ kind: "sent", at: 50 });
    expect(await sendComment({ comment, comments: async () => [before] }, "ben", next)).toEqual({ kind: "absent" });
    expect(await sendComment({ comment, comments: async () => { throw lost(); } }, "ben", next)).toEqual({ kind: "unclear" });
  });
  it("looks for a slow earlier try before it sends again, and sends nothing when that arrived or cannot be told", async () => {
    const comment = vi.fn(async () => there);
    expect(await sendComment({ comment, comments: async () => [there] }, "ben", next, next)).toEqual({ kind: "sent", at: 50, earlier: true });
    expect(await sendComment({ comment, comments: async () => { throw lost(); } }, "ben", next, next)).toMatchObject({ kind: "unclear", earlier: true });
    expect(comment).not.toHaveBeenCalled();
    expect(await sendComment({ comment, comments: async () => [before] }, "ben", next, next)).toEqual({ kind: "sent", at: 50 });
    expect(comment).toHaveBeenCalledOnce();
  });
  it("never takes somebody else's comment, a bot's, or one under another comment for this one", async () => {
    const rows = [said("x", ANA, next.body, 50, "c1"), { ...said("y", BEN, next.body, 50, "c1"), from: "bot:ben/scout" }, said("z", BEN, next.body, 50, "c2")];
    expect(await lookFor({ comments: async () => rows }, "ben", next)).toEqual({ kind: "absent" });
  });
});

describe("a mention", () => {
  it("names who is told, finds an earlier reply, and says when the comment is gone", () => {
    const rows = [said("c1", ANA, "@{ben} ready?", 1), said("c2", BEN, "@{ana} soon", 2, "c1")];
    expect(mentioned(rows, "c1", "ben")).toMatchObject({ kind: "here", to: ANA, mine: "@{ana} soon", known: ["c1", "c2"] });
    expect(mentioned(rows, "c7", "ben")).toEqual({ kind: "gone" });
    expect(mentioned([said("c1", { id: "", name: "A bot" }, "hi", 1)], "c1", "ben")).not.toHaveProperty("to");
  });
});

describe("a task handed over", () => {
  const o = { meId: "ben", sender: "Ana", givenAt: 100 };
  const gave = said("h", ANA, handoverBody("ben", { stands: "Draft is written", next: "Check the prices" }), 101);
  it("shows the note of whoever gave it, and answers it", () => {
    expect(handed({ task: task(), comments: [gave] }, o)).toEqual({ kind: "yours", giver: ANA, stands: "Draft is written", next: "Check the prices", note: "h", taken: false, known: ["h"] });
    expect(handed({ task: task(), comments: [] }, o)).toMatchObject({ kind: "yours", giver: ANA, stands: "", taken: false });
  });
  it("leaves out a note from an earlier round by somebody else, and an “I have this” from before it was given", () => {
    const old = said("h0", { id: "cy", name: "Cy" }, handoverBody("ben", { stands: "Old words" }), 5), took = said("k", BEN, takeBody("cy"), 6);
    const now = handed({ task: task(), comments: [old, took] }, o);
    expect(now).toMatchObject({ kind: "yours", giver: ANA, stands: "", taken: false });
    expect(now).not.toHaveProperty("note");
    expect(handed({ task: task(), comments: [gave, said("k2", BEN, takeBody("ana"), 120)] }, o)).toMatchObject({ taken: true });
  });
  it("says that it moved on, that it is finished, and tells nobody when a bot or the reader gave it", () => {
    expect(handed({ task: task({ assignee: "user:cy", assigneeLabel: "Cy" }), comments: [gave, said("b", BEN, giveBackBody("ana"), 130)] }, o)).toEqual({ kind: "moved", holder: "Cy" });
    expect(handed({ task: task({ assignee: null, assigneeLabel: null }), comments: [] }, o)).toEqual({ kind: "moved", holder: null });
    expect(handed({ task: task(), comments: [] }, { ...o, done: true })).toEqual({ kind: "finished" });
    expect(handed({ task: task({ assignedBy: "bot:ana/scout" }), comments: [] }, o)).not.toHaveProperty("giver");
    expect(handed({ task: task({ assignedBy: "user:ben" }), comments: [] }, o)).not.toHaveProperty("giver");
  });
});

describe("I have this, once", () => {
  const gave = said("h", ANA, handoverBody("ben", { next: "Check the prices" }), 101);
  const o = (rows: TaskComment[], more: { task?: HandedTask; comment?: (body: string, parent?: string) => Promise<TaskComment>; read?: () => Promise<never> } = {}) => {
    const comment = vi.fn(more.comment ?? (async (body: string, parent?: string) => said("k", BEN, body, 120, parent)));
    const seen = vi.fn();
    return { comment, seen, meId: "ben", sender: "Ana", givenAt: 100, ports: { comments: async () => rows, comment }, read: more.read ?? (async () => ({ task: more.task ?? task(), comments: rows })) };
  };
  it("answers the hand-over note and names the giver; a second press sends nothing", async () => {
    forgetAnswers();
    const t = o([gave]);
    await Promise.all([takeTask("a", t), takeTask("a", t)]);
    await takeTask("a", t);
    expect(t.comment.mock.calls).toEqual([[takeBody("ana"), "h"]]);
    expect(answerAt("a")).toMatchObject({ phase: "done", doneAt: 120 });
  });
  it("tells nobody when the task moved on, was given back, or was taken meanwhile, and shows how it is now", async () => {
    forgetAnswers();
    const moved = o([gave], { task: task({ assignee: "user:cy", assigneeLabel: "Cy" }) });
    await takeTask("a", moved);
    expect(moved.seen.mock.calls[0]?.[0]).toEqual({ kind: "moved", holder: "Cy" });
    expect(handedWords({ kind: "moved", holder: "Cy" })).toBe("Cy has this task now.");
    const taken = o([gave, said("k", BEN, takeBody("ana"), 110)]);
    await takeTask("b", taken);
    expect([moved.comment.mock.calls.length, taken.comment.mock.calls.length]).toEqual([0, 0]);
    expect(answerAt("a").phase).toBe("idle");
  });
  it("says why when the task cannot be read, and sends nothing", async () => {
    forgetAnswers();
    const t = o([], { read: async () => { throw refused(); } });
    await takeTask("a", t);
    expect(answerAt("a")).toMatchObject({ phase: "idle", notice: "Nothing was sent. You may not." });
    expect(t.comment).not.toHaveBeenCalled();
  });
  it("finds a try whose answer was lost instead of sending a second one", async () => {
    forgetAnswers();
    const rows = [gave];
    let off = true;
    const t = o(rows, { comment: async (body, parent) => { rows.push(said("k", BEN, body, 120, parent)); throw lost(); } });
    t.ports.comments = async () => { if (off) throw lost(); return rows; };
    await takeTask("a", t);
    expect(answerAt("a").phase).toBe("unclear");
    off = false;
    await takeTask("a", t);
    expect(answerAt("a").phase).toBe("done");
    expect(t.comment).toHaveBeenCalledOnce();
  });
});

describe("a reply that fails", () => {
  it("keeps the words, says the caller's reason, and may be sent again", async () => {
    forgetAnswers();
    setAnswer("r", { open: "reply", text: "Thursday" });
    const comment = vi.fn(async (body: string): Promise<TaskComment> => said("k", BEN, body, 9)).mockRejectedValueOnce(refused());
    const ports = { comments: async () => [], comment, reason: () => "Ask for access." };
    await sendAnswer("r", ports, "ben", { body: "Thursday", known: [] });
    expect(answerAt("r")).toMatchObject({ open: "reply", text: "Thursday", phase: "idle", notice: "Not sent. Ask for access." });
    await sendAnswer("r", ports, "ben", { body: "Thursday", known: [] });
    expect(answerAt("r")).toMatchObject({ phase: "done", text: "" });
  });
  it("treats no answer, a timeout and a failure on the other side as not known", () => {
    expect([undefined, new TypeError("fetch"), failure(408, ""), failure(502, "")].map(unclear)).toEqual([true, true, true, true]);
    expect([400, 403, 404, 409].map(s => unclear(failure(s, "")))).toEqual([false, false, false, false]);
  });
});
