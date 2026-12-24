import { expect, it } from "vitest";
import type { WorkerCtx } from "@mini/sdk/worker";
import { goalId, goalValue, parseGoal } from "@mini/types/teamGoals";
import worker from "../src/worker";
import { fakePortal, type FakePortal } from "./fakePortal";

// biome-ignore lint/suspicious/noExplicitAny: answers of two actions, read field by field
type Out = Record<string, any>;
const claude = { actor: { kind: "external", agentId: "a1", name: "Claude" } } as Partial<WorkerCtx>;
const run = (name: string, input: unknown, p: FakePortal): Promise<Out> => (worker as unknown as Record<string, (i: unknown, c: WorkerCtx) => Promise<Out>>)[`platform.team.${name}.v1`](input, p.ctx(claude));
const NONE = { tasks: [], milestones: [], shelf: [] };
const board = { board: { columns: [{ id: "todo", name: "To do" }, { id: "done", name: "Done" }] }, tasks: [
  { id: "t1", title: "Write the page", column: "done" }, { id: "t2", title: "Call the printer", column: "todo", due: "2020-01-02" }, { id: "t3", title: "Post it", column: "todo", milestoneId: "m1" },
  { id: "t4", title: "Twice", column: "todo" }, { id: "t5", title: "twice", column: "todo" },
] };
const milestones = [{ id: "m1", title: "Launch week", status: "open" }, { id: "m2", title: "Beta", status: "open", dueDate: "2999-01-01" }];
const place = (goals: [string, unknown][] = []) => {
  const p = fakePortal({ board, milestones });
  p.rooms.goals = new Map(goals.map(([id, value], i) => [goalId(id), { value, seq: i + 1, by: "u_ben", at: 1 }]));
  return p;
};

it("says how far each goal is by its work, and what is left", async () => {
  const p = place([
    ["b", goalValue({ title: "Later", ...NONE, pos: 2 })],
    ["a", goalValue({ title: "Open the beta", day: "2020-02-01", tasks: ["t1", "t2", "gone"], milestones: ["m1", "m2"], shelf: [], pos: 1, via: "Codex" })],
    ["old", goalValue({ title: "A name", ...NONE, reached: Date.now() - 864e5, pos: 0 })], ["bad", { v: 9 }],
  ]);
  const r = await run("goals", { limit: 2 }, p);
  expect(r.goals).toEqual([
    { goal: "a", title: "Open the beta", due: "2020-02-01", late: true, done: 1, total: 4, left: [{ title: "Call the printer", due: "2020-01-02", late: true, link: expect.stringMatching(/^mini:/) }, { title: "Beta", milestone: true, due: "2999-01-01" }], more: 1, via: "Codex" },
    { goal: "b", title: "Later", done: 0, total: 0, left: [] },
  ]);
  expect(r.reached).toEqual([{ goal: "old", title: "A name", on: expect.any(String) }]);
  expect(r.untrusted).toBeTruthy();
  expect((await run("goals", {}, place())).goals).toEqual([]);
});

it("adds the goal the person was shown, with the agent's name and the work by its titles", async () => {
  const p = place([["a", goalValue({ title: "Open the beta", ...NONE, pos: 4 })]]);
  const r = await run("goal.add", { title: "Print the poster", due: "2027-01-15", work: ["call the  printer", "Launch week"] }, p);
  expect(r).toMatchObject({ added: true, done: 0, total: 2 });
  const e = p.rooms.goals.get(goalId(r.goal));
  expect(parseGoal({ id: goalId(r.goal), seq: 1, by: "", at: 1, value: e?.value })).toMatchObject({ title: "Print the poster", day: "2027-01-15", tasks: ["t2"], milestones: ["m1"], via: "Claude", pos: 5 });
  for (const [input, words] of [
    [{ title: "open the beta" }, /a goal here already/], [{ title: "X", work: ["Nothing"] }, /No task or milestone here is called “Nothing”/], [{ title: "X", work: ["Twice"] }, /More than one/],
    [{ title: "X", due: "2027-02-30" }, /must be a day/], [{ title: "two\nlines" }, /one line/], [{ title: " " }, /one line/],
  ] as const) await expect(run("goal.add", input, p)).rejects.toThrow(words);
  expect(p.rooms.goals.size).toBe(2);
  const full = place(["1", "2", "3", "4", "5"].map((n) => [n, goalValue({ title: `Goal ${n}`, ...NONE, pos: 1 })]));
  await expect(run("goal.add", { title: "One more" }, full)).rejects.toThrow(/5 goals are the most/);
});

it("links more work to the goal the person was shown, and only adds", async () => {
  const p = place([["a", goalValue({ title: "Open the beta", day: "2027-01-15", tasks: ["t1"], milestones: [], shelf: ["s1"], pos: 4, via: "Codex" })], ["r", goalValue({ title: "Old", ...NONE, reached: Date.now(), pos: 1 })]]);
  const ask = { goal: "a", title: "Open the beta" };
  expect(await run("goal.link", { ...ask, work: ["Write the page", "Call the printer", "Beta"] }, p)).toEqual({ linked: 2, goal: "a", done: 1, total: 3 });
  expect(p.rooms.goals.get(goalId("a"))?.value).toEqual({ v: 1, title: "Open the beta", day: "2027-01-15", tasks: ["t1", "t2"], milestones: ["m2"], shelf: ["s1"], via: "Codex", pos: 4 });
  for (const [input, words] of [
    [{ ...ask, work: ["Beta"] }, /linked to this goal already/], [{ ...ask, title: "Open the alpha", work: ["Post it"] }, /is called “Open the beta” now/],
    [{ ...ask, goal: "r", work: ["Post it"] }, /not here, or it is reached/], [{ ...ask, work: ["Nothing"] }, /No task or milestone/],
  ] as const) await expect(run("goal.link", input, p)).rejects.toThrow(words);
});
