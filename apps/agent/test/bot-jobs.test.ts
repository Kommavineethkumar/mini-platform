// A longer job a bot carries over days (core/bot-jobs.ts): kept whole each time, stopped only by the person, and gone on with by
// its looks (core/bot-look-run.ts) when a day came, its own step is next, or something changed.
import { describe, expect, it } from "vitest";
import { type BotJob, botJobsKey, JOB_LIMITS, jobDueNow, jobNow, jobsBlock, jobsOf, keepJob, readBotJobs, stopJob } from "../src/core/bot-jobs";
import { type LookDeps, type LookState, lookStateKey, runLook } from "../src/core/bot-look-run";
import { type BotLooks, lookPrompt } from "../src/core/bot-looks";
import { K, MemoryKv, convKeys } from "../src/core/store";
import type { Conversation, ModelInfo } from "../src/core/types";

const NOW = Date.UTC(2026, 11, 24, 10, 0), QUARTER = 15 * 60_000;
// biome-ignore lint/suspicious/noExplicitAny: stand-ins for hosts and models, whose replies are untyped here
type Loose = any;
let n = 0;
const newId = (p: string) => `${p}_${++n}`;
const STEPS = [{ text: "Write to both suppliers", who: "me" }, { text: "Wait for the answers", who: "wait" }, { text: "Choose one", who: "you" }];
const terms: BotLooks = { v: 1, level: "prepare", model: "p::small", apps: ["notes"], days: "every", from: 0, to: 1440, startedAt: 1 };
const bot = { id: "b1", title: "Boxes", bot: true, botRole: "Gets the boxes", items: [], history: [], createdAt: 0, updatedAt: 0, botLooks: terms } as unknown as Conversation;
const keep = async (kv: MemoryKv, input: unknown, at = NOW): Promise<BotJob> => {
  const r = await keepJob(kv, "b1", input, at, newId);
  if ("error" in r) throw new Error(r.error);
  return r.job;
};

describe("keeping a job", () => {
  it("starts one, changes it whole, and ends it when every step is done", async () => {
    const kv = new MemoryKv();
    const a = await keep(kv, { title: " Get 500 boxes\nhere ", steps: STEPS, due: "2026-04-02" });
    expect(a).toMatchObject({ title: "Get 500 boxes here", state: "going", due: "2026-04-02", startedAt: NOW });
    expect(jobNow(a)?.text).toBe("Write to both suppliers");
    expect((await keep(kv, { title: "get 500 boxes here", steps: STEPS })).id).toBe(a.id); // sent twice: still one job
    const b = await keep(kv, { id: a.id, title: a.title, steps: STEPS.map((s, i) => ({ ...s, done: i === 0 })), lookOn: "2026-12-27" }, NOW + 1);
    expect(b).toMatchObject({ id: a.id, startedAt: NOW, updatedAt: NOW + 1, lookOn: "2026-12-27" });
    const c = await keep(kv, { id: a.id, title: a.title, steps: STEPS.map((s) => ({ ...s, done: true })), lookOn: "2026-12-27" }, NOW + 2);
    expect(c).toMatchObject({ state: "done", endedAt: NOW + 2 });
    expect(c.lookOn).toBeUndefined();
    expect(await readBotJobs(kv, "b1")).toHaveLength(1);
    expect(jobsBlock(await readBotJobs(kv, "b1"))).toBe("");
  });

  it("says plainly what is wrong with one it cannot keep, and writes nothing", async () => {
    const kv = new MemoryKv();
    for (const bad of [{}, { title: "x" }, { title: "x", steps: [STEPS[0]] }, { title: "x", steps: [{ text: "a", who: "them" }, { text: "b", who: "me" }] }, { title: "x", steps: STEPS, due: "Friday" }, { title: "x", steps: STEPS, id: "gone" }]) expect(await keepJob(kv, "b1", bad, NOW, newId)).toHaveProperty("error");
    expect(await keepJob(kv, "b1", { title: "x", steps: STEPS }, NOW, newId, { change: true })).toHaveProperty("error"); // a look starts no job
    expect(await readBotJobs(kv, "b1")).toEqual([]);
    for (let i = 0; i < JOB_LIMITS.going; i++) await keep(kv, { title: `Job ${i}`, steps: STEPS });
    expect(await keepJob(kv, "b1", { title: "One more", steps: STEPS }, NOW, newId)).toHaveProperty("error");
  });

  it("stays stopped once the person stopped it, and takes keys out of its words", async () => {
    const kv = new MemoryKv();
    const key = `sk-ant-api03-${"a1B2".repeat(20)}`;
    const a = await keep(kv, { title: "Boxes", steps: [{ ...STEPS[0], note: `with ${key}` }, STEPS[1]] });
    expect(JSON.stringify(await kv.get(botJobsKey("b1")))).not.toContain(key.slice(0, 60));
    await stopJob(kv, "b1", a.id, NOW + 1);
    expect(await keepJob(kv, "b1", { id: a.id, title: "Boxes", steps: STEPS }, NOW + 2, newId)).toHaveProperty("error");
    expect((await readBotJobs(kv, "b1"))[0]).toMatchObject({ state: "stopped" });
    expect(jobsOf({ v: 1, list: [{ id: 1 }, null, { id: "x", title: "y", steps: [] }] })).toEqual([]);
  });

  it("goes with the bot when the bot is deleted", () => {
    expect(K.botJobs("b1")).toBe(botJobsKey("b1"));
    expect(convKeys("b1")).toContain(botJobsKey("b1"));
  });
});

describe("going on with a job", () => {
  const say = (o: unknown) => [{ type: "text", text: JSON.stringify(o) }, { type: "done", stopReason: "end_turn", usage: { inputTokens: 1000, outputTokens: 50 } }];
  function rig() {
    const kv = new MemoryKv();
    const s = { now: NOW, asked: [] as Loose[], runs: [] as Loose[], busy: false };
    const deps: LookDeps = {
      kv, now: () => s.now, offset: async () => 0, settings: { backgroundDailyBudgetUsd: 5, modelPrices: { small: { input: 1, output: 5 } } },
      models: async () => [{ id: "small", provider: "p", kind: "openai", name: "Small", contextWindow: 200_000, pricing: { input: 1, output: 5 } } as ModelInfo],
      read: async (a) => (a === "notes.list.v1" ? { notes: [{ id: "n1", title: "Boxes", text: "" }] } : { todos: [] }),
      complete: async function* (req: Loose) { s.asked.push(req); yield* say({ worth: false, about: "" }) as Loose[]; } as Loose,
      run: async (r) => { if (s.busy) throw Object.assign(new Error("busy"), { code: "conflict" }); s.runs.push(r); return { runId: "r", ok: true, usd: 0.01 }; },
      mayTell: async () => true, tell: async () => undefined, newId,
    };
    return { kv, s, look: async () => (await runLook(deps, bot)).outcome, state: () => kv.get<LookState>(lookStateKey("b1")) };
  }

  it("goes on with its own step though nothing changed, a few times a day at most", async () => {
    const r = rig();
    await r.look(); // the day's first glance, with no job yet
    r.s.now += QUARTER;
    expect(await r.look()).toBe("nothing_new");
    await keep(r.kv, { title: "Boxes", steps: STEPS });
    for (let i = 0; i < 4; i++) { r.s.now += QUARTER; expect(await r.look()).toBe("looked"); }
    r.s.now += QUARTER;
    expect(await r.look()).toBe("nothing_new");
    expect(r.s.asked).toHaveLength(1);
    expect(r.s.runs[0].payload.lookInto).toContain("Write to both suppliers");
    expect(r.s.runs[0].prompt).toContain("keep_job");
    expect((await r.state())!.jobTurns).toBe(4);
  });

  it("does not count a turn it could not take because the bot was busy", async () => {
    const r = rig();
    await r.look();
    await keep(r.kv, { title: "Boxes", steps: STEPS });
    r.s.busy = true;
    for (let i = 0; i < 5; i++) { r.s.now += QUARTER; expect(await r.look()).toBe("busy"); }
    r.s.busy = false;
    r.s.now += QUARTER;
    expect(await r.look()).toBe("looked");
  });

  it("leaves one that waits for somebody until its day comes, and tells the short question about it", async () => {
    const r = rig();
    const j = await keep(r.kv, { title: "Boxes", steps: STEPS.map((s, i) => ({ ...s, done: i === 0 })), lookOn: "2026-12-26" });
    expect(jobDueNow(j, "2026-12-24")).toBe(false);
    expect(await r.look()).toBe("not_worth");
    expect(JSON.parse(r.s.asked[0].messages[0].content[0]?.text ?? r.s.asked[0].messages[0].content)).toMatchObject({ carrying: [{ job: "Boxes", now: "Wait for the answers", whose: "wait" }] });
    r.s.now += QUARTER;
    expect(await r.look()).toBe("nothing_new");
    r.s.now = Date.UTC(2026, 11, 26, 9);
    expect(await r.look()).toBe("looked");
    expect(r.s.asked).toHaveLength(1);
  });

  it("does not take up one the person stopped", async () => {
    const r = rig();
    const j = await keep(r.kv, { title: "Boxes", steps: STEPS });
    await stopJob(r.kv, "b1", j.id, NOW);
    expect(await r.look()).toBe("not_worth");
    expect(r.s.runs).toHaveLength(0);
  });

  it("says nothing of jobs to a bot that carries none", () => {
    expect(lookPrompt(terms)).not.toContain("keep_job");
  });
});
