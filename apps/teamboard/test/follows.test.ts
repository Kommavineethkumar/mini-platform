import { expect, it, vi } from "vitest";
import type { Comment, Person, Task } from "../src/core";
import { followKey, followNotice, followNotices, followOf, followProblem, followWords, followsByTask, hearing, plain, type Heard } from "../src/follows";
import type { BoardApi } from "../src/portal";

const person = (id: string, name: string): Person => ({ id, name, email: `${id}@x.test`, role: "member" }) as Person;
const people = [person("ana", "Ana"), person("asha", "Asha"), person("priya", "Priya"), person("ben", "Ben")];
const board = { columns: [{ id: "todo", name: "To do" }, { id: "doing", name: "Doing" }, { id: "done", name: "Done" }] };
const task = (over: Partial<Task> = {}): Task => ({ id: "t1", title: "Launch page", boardId: "b1", workspaceId: "ws_1", projectId: "prj_1", column: "todo", order: 0, notes: "", assignee: null, assigneeLabel: null, due: null, labels: [], fields: {},
  createdBy: { id: "u1", name: "Teammate" }, via: null, createdAt: 1, updatedAt: 1, commentCount: 0, ...over }) as Task;
const entry = (id: string, who: string, at = 1, by = who) => ({ id: followKey(id, who), value: followOf(id, who, at), by });
const follows = (...who: string[]) => followsByTask(who.map((w, i) => entry("t1", w, i))).get("t1") ?? [];
const notice = (h: Heard, who = ["priya"]) => followNotice(h, { board, follows: follows(...who), people, meId: "ana", scope: { workspaceId: "acct/ws_1", projectId: "acct/prj_1" } });
const comment = (body: string): Heard => ({ task: task(), comment: { id: "c1", taskId: "t1", body } as Comment });

it("reads only whole entries that a person wrote for themselves", () => {
  const good = entry("t1", "priya");
  expect([...followsByTask([good, entry("t1", "asha", 1, "ana"), entry("t2", "ana", 1, "acct/ana")])].map(([id, l]) => [id, l.map((f) => f.person)])).toEqual([["t1", ["priya"]], ["t2", ["ana"]]]);
  for (const bad of [null, "f", {}, { ...good.value, v: 2 }, { ...good.value, at: "1" }, { ...good.value, task: "t 1" }, { ...good.value, person: "asha" }]) {
    expect(followProblem(good.id, bad)).not.toBeNull();
    expect(followsByTask([{ ...good, value: bad }]).size).toBe(0);
  }
  expect(followOf("has:colon", "priya", 1)).toBeNull();
});

it("says who follows, people still on the board only", () => {
  const words = (who: string[], me = "ana") => followWords(follows(...who), people, me);
  expect([words([]), words(["priya"]), words(["ana"]), words(["priya", "ana"]), words(["priya", "asha", "ben"]), words(["priya", "ana", "asha", "ben"]), words(["gone"])])
    .toEqual(["", "Priya follows this", "You follow this", "You and Priya follow this", "Priya, Asha and Ben follow this", "You, Priya and 2 more follow this", ""]);
});

it("puts one saved change in a few words, with the followers named after it, or one follower before it, and a link to the task", () => {
  const all = notice({ task: task({ column: "done", due: "2026-03-04", assignee: "user:ben", assigneeLabel: "Ben" }), was: task({ due: "2026-03-01", assignee: "user:asha", assigneeLabel: "Asha" }), sent: { column: "done", due: "2026-03-04", assignee: "user:ben" } }, ["priya", "asha"]);
  expect(all?.channel).toBe("the task “Launch page”");
  expect(all?.body.split("\n")[0]).toBe("Finished: moved from To do to Done. Now with Ben, was with Asha. Due 4 March 2026, was 1 March 2026. For those who follow this task: @{user:priya} @{user:asha}");
  expect(all?.body.split("\n")[1]).toMatch(/^mini:\/\/open.*task/);
  expect(notice({ task: task(), was: task({ assignee: "user:asha", assigneeLabel: "Asha", due: "2026-03-01" }), sent: { assignee: null, due: null } })?.body).toMatch(/^@\{user:priya\}: Nobody has it now, was with Asha\. The due date was taken away, was 1 March 2026\.\n/);
});

it("says nothing of what stayed the same, or of what a teammate changed meanwhile", () => {
  expect(notice({ task: task({ order: 4 }), was: task(), sent: { column: "todo" } })).toBeNull();
  expect(notice({ task: task({ column: "done", assignee: "user:ben", assigneeLabel: "Ben", due: "2026-03-04" }), was: task(), sent: {} })).toBeNull();
  expect(notice({ task: task({ assignee: "user:ben", assigneeLabel: "Ben" }), was: task(), sent: { assignee: "user:asha", column: "doing" } })).toBeNull();
});

it("never tells who did it, who left, or whom the Portal tells already", () => {
  const moved: Heard = { task: task({ column: "doing" }), was: task(), sent: { column: "doing" } };
  expect(notice(moved, ["ana", "gone"])).toBeNull();
  expect(notice(moved, ["ana", "priya"])?.people.map((p) => p.id)).toEqual(["priya"]);
  expect(notice({ task: task({ assignee: "user:priya", assigneeLabel: "Priya" }), was: task(), sent: { assignee: "user:priya" } })).toBeNull();
  expect(notice(comment("@{priya} please look"))).toBeNull();
});

it("quotes a comment without telling anybody else through it", () => {
  const n = notice(comment("Ask @{ben} or @Asha\nabout   it"));
  expect(n?.body.split("\n")[0]).toBe("@{user:priya}: New comment: “Ask Ben or Asha about it”");
  expect(notice(comment("Done"), ["priya", "asha"])?.body.split("\n")[0]).toBe("New comment: “Done”. For those who follow this task: @{user:priya} @{user:asha}");
  expect([...plain("a".repeat(500), 200)]).toHaveLength(200);
  expect(notice({ task: task({ title: "Ask @everyone", column: "doing" }), was: task(), sent: { column: "doing" } })?.channel).toBe("the task “Ask everyone”");
});

it("tells who follows a task what was linked to it, as words that tell nobody else", () => {
  const n = notice({ task: task(), link: { title: "Plan for @{asha} and @ben" } });
  expect(n?.body.split("\n")[0]).toBe("@{user:priya}: Linked “Plan for Asha and ben”.");
});

it("asks whoever asked for it with a form whether it is what they needed, once it is finished, and nobody else", () => {
  const done: Heard = { task: task({ column: "done" }), was: task({ column: "doing" }), sent: { column: "done" } };
  const all = (h: Heard, asker: string | undefined, who: string[], role = "member") => followNotices(h, { board, follows: follows(...who), people: people.map((p) => (p.id === asker ? { ...p, role } : p)), meId: "ana", scope: { workspaceId: "acct/ws_1", projectId: "acct/prj_1" }, asker })
    .map((n) => [n.asker ?? false, n.body.split("\n")[0]]);
  const asked = "@{user:priya}: Finished: moved from Doing to Done. Is this what you needed?";
  // Whether they follow it or not, and in a message of their own.
  expect(all(done, "priya", [])).toEqual([[true, asked]]);
  expect(all(done, "priya", ["priya", "asha"])).toEqual([[true, asked], [false, "@{user:asha}: Finished: moved from Doing to Done."]]);
  // Somebody who can only view has nothing to answer with; whoever finished their own request is told nothing.
  expect(all(done, "priya", ["priya"], "viewer")).toEqual([[true, "@{user:priya}: Finished: moved from Doing to Done."]]);
  expect(all(done, "ana", ["ana"])).toEqual([]);
  expect(all(done, "gone", ["asha"])).toHaveLength(1);
  // Nor is somebody who has the task asked to judge their own work; they still hear that it is finished.
  const own: Heard = { ...done, task: task({ column: "done", assignee: "user:priya" as Task["assignee"] }) };
  expect(all(own, "priya", [])).toEqual([[true, "@{user:priya}: Finished: moved from Doing to Done."]]);
  expect(all({ ...own, task: { ...own.task, assignee: "user:asha" as Task["assignee"] } }, "priya", [])).toEqual([[true, asked]]);
  // Any other change is told to who follows it, as before.
  expect(all({ task: task({ column: "doing" }), was: task(), sent: { column: "doing" } }, "priya", [])).toEqual([]);
  expect(all({ task: task({ column: "doing" }), was: task(), sent: { column: "doing" } }, "priya", ["priya"])).toEqual([[false, "@{user:priya}: Moved from To do to Doing."]]);
});

it("hears a change once it is saved, and never holds it up", async () => {
  const saved = task({ column: "doing" }), hear = vi.fn(() => { throw new Error("no"); });
  const inner = { moveTask: vi.fn(async () => saved), updateTask: vi.fn(async () => { throw new Error("refused"); }), addComment: vi.fn(async () => ({ id: "c1", taskId: "t1", body: "Hi" })) } as unknown as BoardApi;
  const api = hearing(inner, (id) => (id === "t1" ? task() : undefined), hear);
  await expect(api.moveTask("t1", { column: "doing", index: 0 })).resolves.toBe(saved);
  expect(hear).toHaveBeenLastCalledWith({ task: saved, was: task(), sent: { column: "doing" } });
  await expect(api.updateTask("t1", { due: null })).rejects.toThrow("refused");
  await api.moveTask("t9", "doing");
  expect(hear).toHaveBeenCalledTimes(1);
  await api.addComment("t1", "Hi");
  expect(hear).toHaveBeenCalledTimes(2);
});
