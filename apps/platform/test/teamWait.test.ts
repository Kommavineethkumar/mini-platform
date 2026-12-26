// Waiting for a teammate's answer: what counts as one, when it returns, and what it gives to go on with.
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import type { WorkerCtx } from "@mini/sdk/worker";
import { QUESTION_SUBJECT, pickId, pickValue, questionBody } from "@mini/types/itemQuestion";
import { discussionTitle } from "@mini/types/itemDiscussion";
import worker from "../src/worker";
import { fakePortal, type FakePortal } from "./fakePortal";

// biome-ignore lint/suspicious/noExplicitAny: read field by field
type Out = Record<string, any>;
const wait = (p: FakePortal, input: unknown): Promise<Out> => (worker as unknown as Record<string, (i: unknown, c: WorkerCtx) => Promise<Out>>)["platform.team.wait.v1"](input, p.ctx());
beforeEach(() => { vi.useFakeTimers({ now: 1_800_000_000_000 }); });
afterEach(() => { vi.useRealTimers(); });

/** The wait's answer, and how long it took. */
async function took(p: FakePortal, input: unknown, during: [number, () => void][] = []): Promise<Out & { ms: number }> {
  const from = Date.now();
  let out: Out | undefined, failed: unknown, ms = 0;
  void wait(p, input).then((r) => { out = r; ms = Date.now() - from; }, (e) => { failed = e; });
  for (const [at, what] of during) setTimeout(what, at);
  await vi.advanceTimersByTimeAsync(70_000);
  if (failed) throw failed;
  return { ...out, ms };
}
const dm = (p: FakePortal) => {
  const c = Object.assign(p.channel("", ["u_asha", "u_ben"]), { kind: "dm" as const });
  p.say(c, "u_ben", "Earlier");
  p.say(c, "u_asha", "Which colour?", { via: "Claude" });
  return c;
};

it("returns as soon as the teammate writes, and gives what to go on with", async () => {
  const p = fakePortal({}), c = dm(p);
  const r = await took(p, { conversation: c.id, after: 2 }, [[9000, () => p.say(c, "u_ben", "Blue, @{user:u_asha}")]]);
  expect(r).toMatchObject({ answered: true, messages: [{ seq: 3, from: "Ben", text: "Blue, @Asha" }], after: 3, untrusted: { source: "your team" } });
  expect(r.messages).toHaveLength(1);
  expect(r.ms).toBeGreaterThanOrEqual(9000);
  expect(r.ms).toBeLessThan(15_000);
  // Nothing new since: it ends by itself, in time for a client that gives up after a minute.
  const again = await took(p, { conversation: c.id, after: r.after });
  expect(again).toMatchObject({ answered: false, messages: [], after: 3 });
  expect(again.ms).toBeGreaterThan(38_000);
  expect(again.ms).toBeLessThanOrEqual(45_000);
  expect((await took(p, { conversation: c.id, after: 3, seconds: 5 })).ms).toBeLessThanOrEqual(5000);
  expect(p.sent).toEqual([]);
});

it("counts neither what an agent wrote for the person nor what was taken back, but what the person writes", async () => {
  const p = fakePortal({}), c = dm(p);
  const r = await took(p, { conversation: c.id, after: 2 }, [
    [1000, () => p.say(c, "u_asha", "One more thing", { via: "Claude" })],
    [2000, () => p.say(c, "u_ben", "", { removed: 5 })],
    [12_000, () => p.say(c, "u_asha", "Never mind, blue it is")],
  ]);
  expect(r).toMatchObject({ answered: true, messages: [{ seq: 5, mine: true, text: "Never mind, blue it is" }], after: 5 });
});

it("waits for one teammate on an item, whatever the others say", async () => {
  const p = fakePortal({}), c = p.channel(discussionTitle("dev.mini.canvas", "b1"), ["u_asha", "u_ben", "u_vic"]);
  p.say(c, "u_asha", "Ben, is it ready?", { via: "Claude" });
  const r = await took(p, { app: "dev.mini.canvas", key: "b1", after: 1, from: "Ben" }, [[1000, () => p.say(c, "u_vic", "I hope so")], [8000, () => p.say(c, "u_ben", "Yes")]]);
  expect(r.messages.map((m: Out) => m.text)).toEqual(["Yes"]);
  await expect(took(p, { app: "dev.mini.canvas", key: "nobody", after: 1 })).rejects.toThrow(/has not opened this discussion/);
});

it("returns when somebody picks an answer, and then waits for one more", async () => {
  const p = fakePortal({}), c = p.channel(discussionTitle("dev.mini.canvas", "b1"), ["u_asha", "u_ben", "u_vic"]);
  const m = p.say(c, "u_asha", questionBody({ text: "Blue or green?", answers: ["Blue", "Green"], several: false }), { subject: QUESTION_SUBJECT, at: Date.now(), via: "Claude" });
  const pick = (who: string, n: number) => p.rooms.picks.set(pickId(m.id, who), { value: pickValue(m as never, [n]), seq: 50 + p.rooms.picks.size, by: who, at: Date.now() });
  p.rooms.picks ??= new Map();
  const on = { app: "dev.mini.canvas", key: "b1", after: 1 };
  const first = await took(p, on, [[1000, () => pick("u_asha", 0)], [7000, () => pick("u_ben", 1)]]);
  expect(first).toMatchObject({ answered: true, messages: [], after: 1, people: 1, question: { text: "Blue or green?", answers: [{ text: "Blue", by: ["You"] }, { text: "Green", by: ["Ben"] }], open: true } });
  expect((await took(p, { ...on, people: 1 })).answered).toBe(false);
  expect(await took(p, { ...on, people: 1 }, [[3000, () => pick("u_vic", 1)]])).toMatchObject({ answered: true, people: 2 });
});

it("names somebody who joined only to answer", async () => {
  const p = fakePortal({ namesOfMembers: true }), c = p.channel(discussionTitle("dev.mini.canvas", "b1"), ["u_asha"]);
  p.say(c, "u_asha", "Anyone?", { via: "Claude" });
  expect(await took(p, { app: "dev.mini.canvas", key: "b1", after: 1 }, [[4000, () => { c.members.push("u_vic"); p.say(c, "u_vic", "Me"); }]])).toMatchObject({ messages: [{ from: "Vic", text: "Me" }] });
});

it("waits for a word on a task, or for the task to be done", async () => {
  const said = (id: string, author: string, body: string, createdAt: number, from: string | null = null) => ({ id, author: { id: author, name: author === "u_ben" ? "Ben" : "Asha" }, body, createdAt, from });
  const t1 = { comments: [said("1", "u_ben", "Old", 100), said("2", "u_asha", "@{u_ben} How is it?", 200)] as unknown[], done: false }, p = fakePortal({ tasks: { t1 } });
  const r = await took(p, { task: "t1", after: 200 }, [[1000, () => t1.comments.push(said("3", "u_ben", "A report", 300, "bot:u_ben/b"))], [6000, () => t1.comments.push(said("4", "u_ben", "Friday, @{u_asha}", 400))]]);
  expect(r).toMatchObject({ answered: true, after: 400, messages: [{ from: "Ben", text: "Friday, @Asha" }] });
  expect(r.messages).toHaveLength(1);
  expect(await took(p, { task: "t1", after: 400 }, [[4000, () => { t1.done = true; }]])).toMatchObject({ answered: true, done: true, messages: [] });
});

it("rides out a Portal that is away for a moment, and not one that refuses", async () => {
  const p = fakePortal({}), c = dm(p), real = p.ctx();
  let down = 2;
  const ctx = { ...real, cap: async (cap: string, op: string, args: { path?: string }) => (args.path?.includes("/messages") && down-- > 0 ? { status: 503, body: {} } : real.cap(cap, op, args as never)) } as unknown as WorkerCtx;
  p.say(c, "u_ben", "Blue");
  let out: Out | undefined;
  void (worker as unknown as Record<string, (i: unknown, c: WorkerCtx) => Promise<Out>>)["platform.team.wait.v1"]({ conversation: c.id, after: 2 }, ctx).then((r) => { out = r; });
  await vi.advanceTimersByTimeAsync(10_000);
  expect(out).toMatchObject({ answered: true, messages: [{ text: "Blue" }] });
  await expect(took(p, { task: "gone", after: 1 })).rejects.toThrow(/No tasks\/gone here/);
  await expect(took(p, { after: 1 })).rejects.toThrow(/where the answer comes/);
  await expect(took(p, { conversation: c.id, task: "t1", after: 1 })).rejects.toThrow(/where the answer comes/);
  await expect(took(p, { conversation: c.id, after: -1 })).rejects.toThrow(/after must be/);
  await expect(took(p, { conversation: c.id, after: 1, from: "Asha" })).rejects.toThrow(/who you work for/);
});
