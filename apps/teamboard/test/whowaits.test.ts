import { describe, expect, it, vi } from "vitest";
import type { Comment, Person, Task } from "../src/core";
import { tellOnce, type TellApi } from "../src/tellOnce";
import { askBody, holderOf, holderWords, inWords, waitingOn, whoToTell } from "../src/whoWaits";

const people: Person[] = [["u-me", "Asha"], ["u-ben", "Ben"], ["u-cy", "Cy"], ["u-dee", "Dee"]].map(([id, name]) => ({ id: id as string, name: name as string, email: `${name}@x.test`, role: "member" }));
const task = (o: Partial<Task>): Task => ({ id: "t", boardId: "b", workspaceId: "w", projectId: "p", title: "Ship it", notes: "", column: "todo", order: 0, due: null, labels: [], fields: {},
  assignee: null, assigneeLabel: null, createdBy: { id: "u-me", name: "Asha" }, via: null, createdAt: 1, updatedAt: 1, commentCount: 0, ...o });
const waits = (id: string, who: string | null, o: Partial<Task> = {}) => task({ id, title: id, assignee: (who ? `user:${who}` : null) as Task["assignee"], blockedBy: [{ id: "t", title: "Ship it" }], ...o });

describe("who waits on a task", () => {
  it("finds the open tasks that depend on it, and not itself, finished ones or ones that wait on something else", () => {
    const rows = [task({}), waits("a", "u-ben"), waits("b", "u-cy", { column: "done" }), waits("c", null, { blockedBy: [{ id: "x", title: "X" }] }), waits("d", null)];
    expect(waitingOn(rows, "t", "done").map((t) => t.id)).toEqual(["a", "d"]);
  });

  it("tells who assigned it, who made it and who waits, each once and never the reader, a bot or somebody who left", () => {
    const done = task({ column: "done", createdBy: { id: "u-ben", name: "Ben" }, assignedBy: "user:u-cy" as Task["assignedBy"] });
    const rows = [done, waits("a", "u-ben"), waits("b", "u-dee"), waits("c", "u-me"), waits("d", "u-gone"), waits("e", null, { assignee: "bot:u-ben/helper" as Task["assignee"], assigneeLabel: "Helper" })];
    expect(whoToTell(done, rows, people, "u-me", "done").map((t) => t.name)).toEqual(["Cy", "Ben", "Dee"]);
    expect(whoToTell(task({ column: "done", assignedBy: "bot:u-ben/lead" as Task["assignedBy"] }), [], people, "u-me", "done")).toEqual([]);
    expect(whoToTell(done, rows, people, "", "done")).toEqual([]); // not known yet who the reader is
  });

  it("says who has a task, tells two people of one name apart, and only offers somebody of the board to ask", () => {
    const two = [...people, { id: "u-ben2", name: "Ben", email: "ben2@x.test", role: "member" }];
    const words = (o: Partial<Task>, list = people) => holderWords(holderOf(task(o), list, "u-me"));
    expect(words({})).toBe("Nobody has it yet");
    expect(words({ assignee: "user:u-me" as Task["assignee"], assigneeLabel: "Asha" })).toBe("You have it");
    expect(words({ assignee: "user:u-ben2" as Task["assignee"] }, two)).toBe("Ben · ben2@x.test has it");
    expect(holderOf(task({ assignee: "user:u-left" as Task["assignee"], assigneeLabel: "Zed" }), people, "u-me")).toEqual({ kind: "other", name: "Zed" });
    expect(holderOf(task({ assignee: "bot:u-ben/helper" as Task["assignee"], assigneeLabel: "Helper" }), people, "u-me")).toEqual({ kind: "other", name: "Helper" });
  });

  it("writes a question that mentions its holder alone, whatever the waiting task is called", () => {
    const body = askBody("u-ben", " When is it ready? ", "Ping @Cy and\n@{u-dee} soon");
    expect(body.split("\n")).toHaveLength(2);
    expect(body.replace(/\u2060/g, "")).toBe("@{u-ben} When is it ready?\nAsked about: Ping @Cy and @{u-dee} soon");
    expect(body.match(/@[\w{]+/g)).toEqual(["@{u"]); // the portal reads no second mention
  });

  it("joins names the way people say them", () => {
    expect([["Asha"], ["Asha", "Cy"], ["Asha", "Ben", "Cy"]].map(inWords)).toEqual(["Asha", "Asha and Cy", "Asha, Ben and Cy"]);
  });
});

describe("sending something once", () => {
  const note = { taskId: "t", body: "Finished. @{u-ben}", meId: "u-me", since: 1_000_000, check: false };
  const row = (o: Partial<Comment> = {}): Comment => ({ id: "c1", taskId: "t", author: { id: "u-me", name: "Asha" }, via: null, body: note.body, createdAt: 1_000_500, ...o });
  const api = (add: () => Promise<unknown>, list: () => Promise<unknown>) => ({ addComment: vi.fn(add), comments: vi.fn(list) }) as unknown as TellApi & { addComment: ReturnType<typeof vi.fn>; comments: ReturnType<typeof vi.fn> };
  const lost = async () => { throw Object.assign(new Error("gone"), { code: "timeout" }); };

  it("is sent when the portal answers with it", async () => {
    expect(await tellOnce(api(async () => row(), async () => []), note)).toEqual({ ok: true });
  });
  it("says why when the portal turns it down, and does not look any further", async () => {
    const a = api(async () => { throw Object.assign(new Error("You can only read this."), { code: "forbidden" }); }, async () => []);
    expect(await tellOnce(a, note)).toEqual({ ok: false, unsure: false, error: "You can only read this." });
    expect(a.comments).not.toHaveBeenCalled();
  });
  it("finds a comment whose answer was lost, and never takes an older one or another person's for it", async () => {
    expect(await tellOnce(api(lost, async () => [row()]), note)).toEqual({ ok: true });
    for (const other of [row({ createdAt: 1 }), row({ author: { id: "u-ben", name: "Ben" } }), row({ body: "Finished." }), row({ from: "bot:u-me/x" as Comment["from"] })])
      expect(await tellOnce(api(lost, async () => [other]), note)).toMatchObject({ ok: false, unsure: true });
  });
  it("looks before it sends again, and sends nothing while it cannot look", async () => {
    const there = api(async () => row(), async () => [row()]);
    expect(await tellOnce(there, { ...note, check: true })).toEqual({ ok: true });
    expect(there.addComment).not.toHaveBeenCalled();
    const blind = api(async () => row(), lost);
    expect(await tellOnce(blind, { ...note, check: true })).toMatchObject({ ok: false, unsure: true });
    expect(blind.addComment).not.toHaveBeenCalled();
    const absent = api(async () => row(), async () => []);
    expect(await tellOnce(absent, { ...note, check: true })).toEqual({ ok: true });
    expect(absent.addComment).toHaveBeenCalledTimes(1);
  });
});
