import { describe, expect, it, vi } from "vitest";
import { askerOf, checkDecision, decideTask, keepPlace, mayDecideTask, reasonProblem, sentBackBody, type TaskRead } from "./answerHere";
import { PortalError } from "./host";

const ANA = { id: "ana", name: "Ana" };
const task = (o: Partial<TaskRead["task"]> = {}): TaskRead["task"] => ({ id: "t", title: "Launch page", workspaceId: "w", projectId: "p", assignee: "user:ben", assigneeLabel: "Ben", assignedBy: "user:ana", updatedAt: 10, ...o }) as TaskRead["task"];
const lost = () => new PortalError("timeout", "slow", 0), refused = () => new PortalError("forbidden", "You may not.", 403);

describe("who may decide", () => {
  const place = (role: string, ws: string, project: string) => ({ role, workspaces: [{ id: "acct/w", name: "W", role: ws, projects: [{ id: "acct/p", name: "P", role: project }] }] });
  it("decides an approval as the portal allows: owner, admin, approver, workspace admin, project manager, never a guest", () => {
    for (const role of ["owner", "admin", "approver"]) expect(mayDecideTask(place(role, "", ""), "w", "p")).toBe(true);
    expect(mayDecideTask(place("member", "admin", ""), "w", "p")).toBe(true);
    expect(mayDecideTask(place("member", "member", "manager"), "w", "p")).toBe(true);
    expect(mayDecideTask(place("developer", "member", "member"), "w", "p")).toBe(false);
    expect(mayDecideTask(place("guest", "admin", "manager"), "w", "p")).toBe(false);
  });
});

describe("words", () => {
  it("says why a task came back, and asks for a reason", () => {
    expect(sentBackBody("ana", "No budget yet")).toBe("Sent back. @{ana}\nNo budget yet");
    expect(reasonProblem("  ")).toMatch(/Say why/);
    expect(reasonProblem("x".repeat(1001))).toMatch(/1,000/);
    expect(reasonProblem("fine")).toBeUndefined();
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
