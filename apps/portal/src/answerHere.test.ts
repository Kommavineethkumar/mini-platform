import { describe, expect, it, vi } from "vitest";
import { giveBackBody, handoverBody, takeBody } from "@mini/briefs/handover";
import { askerOf, checkDecision, decideTask, handed, keepPlace, lookFor, mayDecideTask, mayWriteMessages, mayWriteTasks, mentioned, readable, reasonProblem, replyBody, sendComment, sentBackBody, type TaskComment, type TaskRead } from "./answerHere";
import { PortalError } from "./host";

const ANA = { id: "ana", name: "Ana" }, BEN = { id: "ben", name: "Ben" };
const said = (id: string, author: { id: string; name: string }, body: string, createdAt: number, parentId?: string): TaskComment => ({ id, author, body, createdAt, from: null, thread: { parentId: parentId ?? null } });
const task = (o: Partial<TaskRead["task"]> = {}): TaskRead["task"] => ({ id: "t", title: "Launch page", workspaceId: "w", projectId: "p", assignee: "user:ben", assigneeLabel: "Ben", assignedBy: "user:ana", updatedAt: 10, ...o }) as TaskRead["task"];
const lost = () => new PortalError("timeout", "slow", 0), refused = () => new PortalError("forbidden", "You may not.", 403);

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
  it("decides an approval as the portal allows: owner, admin, approver, workspace admin, project manager, never a guest", () => {
    for (const role of ["owner", "admin", "approver"]) expect(mayDecideTask(place(role, "", ""), "w", "p")).toBe(true);
    expect(mayDecideTask(place("member", "admin", ""), "w", "p")).toBe(true);
    expect(mayDecideTask(place("member", "member", "manager"), "w", "p")).toBe(true);
    expect(mayDecideTask(place("developer", "member", "member"), "w", "p")).toBe(false);
    expect(mayDecideTask(place("guest", "admin", "manager"), "w", "p")).toBe(false);
  });
});

describe("words", () => {
  it("says names for ids, and tells whoever is answered", () => {
    expect(readable("@{ben} and @{user:zed} and @{bot:ana/scout}, see mail@x.y", id => id === "ben" ? "Ben" : undefined)).toBe("@Ben and @teammate and @bot, see mail@x.y");
    expect(replyBody("ana", " yes ")).toBe("@{ana} yes");
    expect(replyBody(undefined, "yes")).toBe("yes");
    expect(sentBackBody("ana", "No budget yet")).toBe("Sent back. @{ana}\nNo budget yet");
    expect(reasonProblem("  ")).toMatch(/Say why/);
    expect(reasonProblem("x".repeat(1001))).toMatch(/1,000/);
    expect(reasonProblem("fine")).toBeUndefined();
  });
});

describe("one comment, once", () => {
  const next = { body: "@{ana} yes", parentId: "c1", known: ["c1", "old"] };
  const there = said("c9", BEN, "@{ana} yes", 50, "c1"), before = said("old", BEN, "@{ana} yes", 5, "c1");
  it("believes the portal's own answer, and a refusal is final", async () => {
    expect(await sendComment({ comment: async () => there, comments: vi.fn() }, "ben", next)).toEqual({ kind: "sent", at: 50 });
    const comments = vi.fn();
    expect(await sendComment({ comment: async () => { throw refused(); }, comments }, "ben", next)).toMatchObject({ kind: "refused" });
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

describe("a decision", () => {
  const o = { id: "t", verdict: "approved" as const, seen: 10, meId: "ben" };
  const reads = (over: Partial<TaskRead["task"]>) => async () => ({ task: task(over), comments: [] });
  it("sends the version that was read, and says when the task changed or was decided first", async () => {
    const decide = vi.fn(async () => task({ approvalStatus: "approved", approvedBy: "ben", updatedAt: 12 }));
    expect(await decideTask({ decide, read: vi.fn() }, { ...o, note: " why " })).toEqual({ kind: "done", at: 12 });
    expect(decide).toHaveBeenCalledWith("t", "approved", { note: "why", expectedUpdatedAt: 10 });
    for (const status of [409, 400]) expect(await decideTask({ decide: async () => { throw new PortalError("conflict", "changed", status); }, read: vi.fn() }, o)).toEqual({ kind: "changed" });
    expect(await decideTask({ decide: async () => { throw refused(); }, read: vi.fn() }, o)).toMatchObject({ kind: "refused" });
  });
  it("reads the task after a lost answer, and never claims another person's decision", async () => {
    const decide = async () => { throw lost(); };
    expect(await decideTask({ decide, read: reads({ approvalStatus: "approved", approvedBy: "ben", updatedAt: 12 }) }, o)).toEqual({ kind: "done", at: 12 });
    expect(await decideTask({ decide, read: reads({ approvalStatus: "approved", approvedBy: "ana", updatedAt: 12 }) }, o)).toEqual({ kind: "changed" });
    expect(await decideTask({ decide, read: reads({ approvalStatus: "pending" }) }, o)).toEqual({ kind: "absent" });
    expect(await checkDecision({ read: decide }, o)).toEqual({ kind: "unclear" });
  });
  it("tells an asker only when the name is one person", () => {
    const read = { task: task({ createdBy: ANA }), comments: [] };
    expect(askerOf("Ana", [{ userId: "ana", name: "Ana" }, { userId: "ben", name: "Ben" }], read, "ben")).toEqual(ANA);
    expect(askerOf("Ana", [{ userId: "ana", name: "Ana" }, { userId: "ana2", name: "Ana" }], read, "ben")).toBeUndefined();
    expect(askerOf("Ana", null, read, "ben")).toEqual(ANA);
    // Nobody asked: a high-risk task waits from the moment it is made.
    expect(askerOf(undefined, null, read, "ben")).toEqual(ANA);
    expect(askerOf(undefined, null, read, "ana")).toBeUndefined();
  });
});

it("keeps rows that are being answered where they were, with their newest words, also after the feed dropped them", () => {
  const row = (key: string, v = 1) => ({ key, v }), kept = new Map([["b", { item: row("b"), index: 1 }], ["x", { item: row("x"), index: 0 }]]);
  expect(keepPlace([row("a"), row("c"), row("d"), row("b", 2)], kept)).toEqual([row("x"), row("b", 2), row("a"), row("c"), row("d")]);
  expect(keepPlace([row("a")], new Map())).toEqual([row("a")]);
});
