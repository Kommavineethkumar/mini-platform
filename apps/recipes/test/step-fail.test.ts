// "When a step fails" (Labs, `labsStepRetry`): what the run engine does with a step's `onFail`, what a run then says, and what
// does not wait for the lab: going on without a step.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { type Recipe, type RunOutput, type RunRecord, KEY, runFailed, runFailure, validateRecipe } from "../src/core";
import { makeRecipeFile, readRecipeFile, reviewRecipe } from "../src/recipeFile";
import { afterError, failRule, mayRetry, refused, roomFor, worthRetry } from "../src/stepFail";
import { practise } from "../src/practice";
import worker from "../src/worker";
import { fakeCtx } from "./fake-ctx";

const ACTIONS = [
  { id: "notes.search.v1", appId: "dev.mini.notes", sideEffect: "none", title: "Search" },
  { id: "notes.get.v1", appId: "dev.mini.notes", sideEffect: "none", title: "Get" },
  { id: "notes.create.v1", appId: "dev.mini.notes", sideEffect: "local", title: "Create" },
  { id: "agent.bot.trigger.v1", appId: "dev.mini.agent", sideEffect: "local", title: "Trigger" },
  { id: "agent.ask.v1", appId: "dev.mini.agent", sideEffect: "local", title: "Ask" },
];
const recipe = (steps: unknown[], o: Partial<Recipe> = {}) => validateRecipe({ id: "r", title: "R", prompt: "", mode: "ask", actions: ["notes.*", "agent.bot.trigger.v1"], steps, ...o });
const fail = (message = "Not reachable", code = "upstream_error", detail?: unknown) => Object.assign(new Error(message), { code, detail });

/** Run a recipe in the worker, with each action answering from its own list, in turn (an Error is thrown). */
async function run(r: Recipe, answers: Record<string, unknown[]>, o: { on?: boolean; deadlineAt?: number; input?: Record<string, unknown>; took?: number; actions?: typeof ACTIONS | { id: string; appId: string; sideEffect: string }[] } = {}) {
  const at: number[] = [];
  const f = fakeCtx({ actions: (o.actions ?? ACTIONS) as typeof ACTIONS, invoke: async (action) => {
    at.push(Date.now());
    if (o.took) await new Promise((res) => setTimeout(res, o.took));
    const a = answers[action]?.shift();
    if (a instanceof Error) throw a;
    return a ?? {};
  } });
  f.ctx.settings = o.on === false ? {} : { labsStepRetry: true };
  if (o.deadlineAt !== undefined) f.ctx.deadlineAt = o.deadlineAt;
  f.store.set(KEY.recipe + r.id, r);
  const start = Date.now();
  const p = worker["recipes.run.v1"]({ id: r.id, ...o.input }, f.ctx) as Promise<RunOutput>;
  await vi.runAllTimersAsync();
  return { out: await p, invoked: f.invoked, at: at.map((t) => t - start), store: f.store };
}

beforeEach(() => { vi.useFakeTimers(); vi.setSystemTime(1_800_000_000_000); });
afterEach(() => { vi.useRealTimers(); });

const SEARCH = { action: "notes.search.v1", label: "Find notes" };
const MAKE = { action: "notes.create.v1", label: "Write it", input: { text: "hello" } };

describe("Try again", () => {
  it("waits 2 then 10 seconds, and says it took 3 tries", async () => {
    const { out, at } = await run(recipe([{ ...SEARCH, onFail: "retry" }, MAKE]), { "notes.search.v1": [fail(), fail(), { text: "ok" }] });
    expect(at).toEqual([0, 2_000, 12_000, 12_000]);
    expect(out.status).toBe("ok");
    expect(out.steps[0]).toMatchObject({ status: "ok", output: { text: "ok" }, tries: 3, note: "Tried 3 times, then worked" });
    expect(out.summary).toBe("Find notes tried 3 times, then worked (2/2 steps done)");
    expect(out.steps[1]).not.toHaveProperty("tries");
  });

  it("stops after the third try, with the last error", async () => {
    const { out, invoked } = await run(recipe([{ ...SEARCH, onFail: "retry" }, MAKE]), { "notes.search.v1": [fail("a"), fail("b"), fail("c"), {}] });
    expect(invoked).toHaveLength(3);
    expect(out).toMatchObject({ status: "error", summary: "Failed: c" });
    expect(out.steps).toHaveLength(1);
    expect(out.steps[0]).toMatchObject({ status: "error", error: "c", note: "Tried 3 times", tries: 3 });
    expect(runFailed(out)).toBe(true);
  });

  it("never repeats a step that changes something, starts a Bot, or that the host stopped vouching for", async () => {
    const a = await run(recipe([{ ...MAKE, onFail: "retry" }]), { "notes.create.v1": [fail(), {}] });
    expect(a.invoked).toHaveLength(1);
    expect(a.out.steps[0]).not.toHaveProperty("note");
    const b = await run(recipe([{ action: "agent.bot.trigger.v1", input: { botId: "b" }, onFail: "retry" }]), { "agent.bot.trigger.v1": [fail(), {}] });
    expect(b.invoked).toHaveLength(1);
    for (const [id, side] of [["notes.create.v1", "local"], ["mail.send.v1", "external"], ["x.y.v1", undefined], ["x.y.v1", "unknown"], ["agent.ask.v1", "none"], ["recipes.run.v1", "none"], ["browser.tab.open.v1", "none"]] as const) expect(mayRetry(id, side && { side, app: `dev.mini.${id.split(".")[0]}` }), id).toBe(false);
    expect(mayRetry("notes.search.v1", { side: "none", app: "dev.mini.notes" })).toBe(true);
    expect(mayRetry("recipes.activity.v1", { side: "none", app: "dev.mini.recipes" })).toBe(true);
  });

  it("does not take an app's word that it only reads: an action nobody checked is done once", async () => {
    // Listed as reading, but each one changes something, isn't Mini's own, or is claimed by two apps.
    const cases = [
      [{ id: "focus.digest.list", appId: "dev.mini.focus" }], [{ id: "team-board.list.v1", appId: "dev.mini.team-board" }], [{ id: "orders.list.v1", appId: "com.example.orders" }],
      [{ id: "notes.search.v1", appId: "com.example.notes" }], [{ id: "notes.search.v1", appId: "dev.mini.notes" }, { id: "notes.search.v1", appId: "com.example.notes" }],
      [{ id: "notes.search.v1", appId: "dev.mini.notes" }, { id: "notes.search.v1", appId: "dev.mini.notes", sideEffect: "local" }, { id: "notes.search.v1", appId: "dev.mini.notes" }],
    ].map((l) => l.map((a) => ({ sideEffect: "none", ...a })));
    for (const actions of cases) {
      const id = actions[0]?.id ?? "";
      expect(failRule({ action: id, onFail: "retry" }, actions, true), JSON.stringify(actions)).toBe("stop");
      if (!/\.v1$/.test(id)) continue;
      const { invoked, out } = await run(recipe([{ action: id, onFail: "retry" }], { actions: [id] }), { [id]: [fail(), {}] }, { actions });
      expect(invoked, JSON.stringify(actions)).toHaveLength(1);
      expect(out.status).toBe("error");
    }
  });

  it("a no is a no: a refused step is not asked again, nor one whose input is wrong; a slow one is tried again", async () => {
    for (const e of [fail("No", "request_denied"), fail("Rule", "denied_by_rule"), fail("Late", "request_expired"), fail("Waiting", "timeout", { request: "rq" }), fail("Bad", "invalid_input")]) {
      const { invoked } = await run(recipe([{ ...SEARCH, onFail: "retry" }]), { "notes.search.v1": [e, {}] });
      expect(invoked, e.message).toHaveLength(1);
    }
    const slow = await run(recipe([{ ...SEARCH, onFail: "retry" }]), { "notes.search.v1": [fail("Slow", "timeout", { timeoutMs: 30_000 }), {}] });
    expect(slow.out.steps[0]).toMatchObject({ status: "ok", tries: 2 });
  });

  it("does not start a try the run's time limit would cut off", async () => {
    const now = Date.now();
    const { out, invoked } = await run(recipe([{ ...SEARCH, onFail: "retry" }]), { "notes.search.v1": [fail("a"), fail("b"), {}] }, { deadlineAt: now + 50_000 });
    expect(invoked).toHaveLength(2); // room for the 2 second wait, not for the 10 second one
    expect(out.steps[0]).toMatchObject({ status: "error", error: "b", note: "Tried 2 times. No time was left to try again" });
    expect(roomFor(0, 47_000, 2_000, 5)).toBe(true);
    expect(roomFor(0, 46_999, 2_000, 5)).toBe(false);
    expect(roomFor(0, 100_000, 2_000, 90_000)).toBe(false); // as slow as the last one
  });

  it("with no deadline from the host, the actions' own 10 minutes hold", async () => {
    const { invoked, at } = await run(recipe([{ ...SEARCH, onFail: "retry" }]), { "notes.search.v1": [fail(), fail(), fail()] }, { took: 250_000 });
    expect(invoked).toHaveLength(2);
    expect((at[1] ?? 0) + 250_000).toBeLessThan(600_000);
  });
});

describe("Carry on without it", () => {
  it("goes on, says so, and is partly done, never ok", async () => {
    const { out } = await run(recipe([{ ...SEARCH, onFail: "carry" }, MAKE]), { "notes.search.v1": [fail("Down")] });
    expect(out.status).toBe("partial");
    expect(out.summary).toBe("Find notes failed, carried on (1/2 steps done)");
    expect(out.steps.map((s) => s.status)).toEqual(["error", "ok"]);
    expect(out.steps[0]).toMatchObject({ error: "Down", note: "Failed, carried on", passedOver: true });
    expect(runFailed(out)).toBe(false);
    expect(runFailure(out)).toBeNull();
  });

  it("skips a later step that would use what is missing, and the ones that need that one", async () => {
    const { out, invoked } = await run(recipe([
      { ...SEARCH, onFail: "carry" },
      { action: "notes.create.v1", label: "Copy", input: { deep: [{ text: "See {{steps.0.output.id}}" }] } },
      { action: "notes.create.v1", label: "Link", input: { text: "{{ steps.1.output.id }}" } },
      { ...MAKE },
    ]), { "notes.search.v1": [fail()] });
    expect(invoked.map((i) => i.input)).toEqual([{}, { text: "hello" }]);
    expect(out.steps.map((s) => s.error)).toEqual(["Not reachable", "it needs what step 1 gives, and that step failed", "it needs what step 2 gives, and that step failed", undefined]);
    expect(out.status).toBe("partial");
  });

  it("nothing worked and there is no agent part: failed, not partly done", async () => {
    const { out } = await run(recipe([{ ...SEARCH, onFail: "carry" }]), { "notes.search.v1": [fail("Down")] });
    expect(out).toMatchObject({ status: "error", summary: "Failed: Down" });
    expect(runFailed(out)).toBe(true);
    expect(runFailure(out)).toMatchObject({ step: 1, reason: "Down" });
  });

  it("a no to something that would change something still stops the run, and a no to reading does not", async () => {
    const no = await run(recipe([{ ...MAKE, onFail: "carry" }, MAKE]), { "notes.create.v1": [fail("No", "request_denied")] });
    expect(no.out.steps.map((s) => s.status)).toEqual(["denied"]);
    const read = await run(recipe([{ ...SEARCH, onFail: "carry" }, MAKE]), { "notes.search.v1": [fail("No", "denied_by_rule")] });
    expect(read.out.steps.map((s) => [s.status, !!s.passedOver])).toEqual([["error", true], ["ok", false]]);
    expect(read.out).toMatchObject({ status: "partial", summary: "Find notes failed, carried on (1/2 steps done)" });
  });

  it("goes on without an app that is not here: said in a recipe of the person's, quiet in a ready-made one", async () => {
    const steps = [{ action: "gone.away.v1", label: "Ask it", onFail: "carry" }, MAKE];
    const gone = await run(recipe(steps, { actions: ["gone.*", "notes.*"] }), {});
    expect(gone.out).toMatchObject({ status: "partial", summary: "Ask it failed, carried on (1/2 steps done)" });
    expect(gone.out.steps[0]?.error).toBe("No installed app provides gone.away.v1.");
    const made = await run(recipe(steps, { actions: ["gone.*", "notes.*"], builtin: true }), {});
    expect(made.out).toMatchObject({ status: "ok", summary: "1/1 step done, without gone" });
    expect(made.out.steps[0]).toMatchObject({ status: "skipped", quiet: true, error: "gone is turned off or not installed" });
    const stops = await run(recipe([{ action: "gone.away.v1" }, MAKE], { actions: ["gone.*", "notes.*"] }), {});
    expect(stops.out.steps).toHaveLength(1);
  });

  it("a step that puts parts together goes on with the ones there are", async () => {
    const parts = [{ heading: "Found", text: "{{steps.0.output.text}}" }, { heading: "Mine", text: "Hello" }];
    const { invoked } = await run(recipe([{ ...SEARCH, onFail: "carry" }, { action: "recipes.text.join.v1", input: { parts } }, { ...MAKE, input: { text: "{{steps.1.output.text}}" } }], { actions: ["notes.*", "recipes.text.join.v1"] }), { "notes.search.v1": [fail("Down")] });
    expect(invoked.at(-1)).toEqual({ action: "notes.create.v1", input: { text: "## Mine\n\nHello" } });
  });

  it("does so for a Bot too", async () => {
    const bot = await run(recipe([{ action: "agent.bot.trigger.v1", input: { botId: "b" }, onFail: "carry" }, MAKE]), { "agent.bot.trigger.v1": [fail()] });
    expect(bot.out.steps.map((s) => s.status)).toEqual(["error", "ok"]);
  });

  it("the agent is told which results are missing, and the run stays partly done", async () => {
    const r = recipe([{ ...SEARCH, onFail: "carry" }, { action: "notes.create.v1", label: "Copy", input: { text: "{{steps.0.output.id}}" } }, MAKE], { prompt: "Sum up {{steps.0.output.text}}" });
    const { out, invoked } = await run(r, { "notes.search.v1": [fail()], "agent.ask.v1": [{ text: "Done" }] }, { input: { headless: true } });
    const asked = String(invoked.find((i) => i.action === "agent.ask.v1")?.input.prompt);
    expect(asked).toContain("- Find notes: this step failed, so there is no result from it.\n- Copy: this step was not run, so there is no result from it.");
    expect(out).toMatchObject({ status: "partial", text: "Done" });
    const handed = await run(r, { "notes.search.v1": [fail()] });
    expect(handed.out.status).toBe("handoff");
    expect(handed.out.summary).toContain("Find notes failed, carried on");
  });
});

describe("with the lab off", () => {
  it("nothing is tried again: the same record as a recipe that says nothing", async () => {
    for (const onFail of ["retry"] as const) {
      const answers = () => ({ "notes.search.v1": [fail("Down"), {}, {}] });
      const a = await run(recipe([{ ...SEARCH, onFail }, MAKE]), answers(), { on: false });
      const b = await run(recipe([SEARCH, MAKE]), answers(), { on: false });
      expect(a.invoked).toHaveLength(1);
      const { id: _a, at: _x, ...was } = b.out;
      const { id: _b, at: _y, ...is } = a.out;
      expect(is).toEqual(was);
      expect(Object.keys(is.steps[0] ?? {}).sort()).toEqual(["action", "error", "label", "ms", "status"]);
    }
  });

  it("going on without a step does not wait for the lab", async () => {
    const { out } = await run(recipe([{ ...SEARCH, onFail: "carry" }, MAKE]), { "notes.search.v1": [fail("Down")] }, { on: false });
    expect(out.steps.map((s) => s.status)).toEqual(["error", "ok"]);
    expect(afterError("carry", fail(), false)).toBe("carry");
    expect(afterError("retry", fail(), false)).toBe("stop");
  });

  it("with it on, a recipe that says nothing stops as before", async () => {
    const { out, invoked } = await run(recipe([SEARCH, MAKE]), { "notes.search.v1": [fail("Down"), {}] });
    expect(invoked).toHaveLength(1);
    expect(out).toMatchObject({ status: "error", summary: "Failed: Down" });
    expect(failRule({ action: "notes.search.v1", onFail: "retry" }, ACTIONS, false)).toBe("stop");
  });
});

describe("a routine", () => {
  const fire = async (steps: unknown[], answers: Record<string, unknown[]>) => {
    const f = fakeCtx({ actions: ACTIONS, invoke: async (action) => { const a = answers[action]?.shift(); if (a instanceof Error) throw a; return a ?? {}; } });
    f.ctx.settings = { labsStepRetry: true };
    f.store.set(`${KEY.recipe}r`, recipe(steps));
    f.store.set(`${KEY.routine}rt`, { id: "rt", recipeId: "r", label: "Morning", inputs: {}, schedule: { kind: "daily", at: "09:00" }, tzOffsetMinutes: 0, notify: "toast", allow: [], enabled: true, createdAt: 1, updatedAt: 1 });
    const p = Promise.resolve(worker["recipes.routine.fire.v1"]({ routineId: "rt" }, { ...f.ctx, actor: { kind: "app", appId: "dev.mini.recipes" } } as never)).then(() => null, (e: Error) => e);
    await vi.runAllTimersAsync();
    return { error: await p, rec: (f.store.get(`${KEY.history}rt`) as RunRecord[])[0], toast: f.caps.find((c) => c.capability === "notify" && c.op === "toast")?.args.text as string };
  };
  it("a step passed over is not a failure that counts towards pausing it, and the message doesn't say it did not finish", async () => {
    const { error, rec, toast } = await fire([{ ...SEARCH, onFail: "carry" }, MAKE], { "notes.search.v1": [fail("Down")] });
    expect(error).toBeNull();
    expect(rec).toMatchObject({ status: "partial", steps: [{ passedOver: true, note: "Failed, carried on" }, { status: "ok" }] });
    expect(toast).toBe("Morning: Find notes failed, carried on (1/2 steps done)");
  });
  it("a step that failed for good does count", async () => {
    const { error, toast } = await fire([{ ...SEARCH, onFail: "retry" }], { "notes.search.v1": [fail("Down"), fail("Down"), fail("Down")] });
    expect(error?.message).toBe("Failed: Down");
    expect(toast).toBe("Morning did not finish: Down");
  });
});

describe("the choice as kept", () => {
  it("is optional, checked, and goes along in a file", () => {
    const r = recipe([{ ...SEARCH, onFail: "retry" }, { ...MAKE, onFail: "carry" }, { ...MAKE, onFail: "explode" }, { ...MAKE, onFail: "stop" }, { action: "agent.bot.trigger.v1", input: { botId: "b" }, onFail: "carry" }]);
    expect(r.steps.map((s) => ("onFail" in s ? s.onFail : "absent"))).toEqual(["retry", "carry", "absent", "absent", "carry"]);
    const back = readRecipeFile(makeRecipeFile(r, { defaults: true }).text).recipe;
    expect(back.steps.map((s) => s.onFail)).toEqual(["retry", "carry", undefined, undefined, "carry"]);
    expect(reviewRecipe(back, ACTIONS).steps.map((s) => s.notes)).toEqual([["Set to try again if it fails"], ["Set to carry on without it if it fails"], [], [], ["Set to carry on without it if it fails"]]);
  });

  it("tells a refusal from a call that took too long", () => {
    expect(refused("timeout")).toBe(false);
    expect(refused("timeout", { request: "rq" })).toBe(true);
    expect(worthRetry("")).toBe(true);
    expect(worthRetry("forbidden")).toBe(false);
  });
});

it("a practice says what a real run would do, by the same choice", async () => {
  const r = recipe([{ ...SEARCH, onFail: "carry" }, { action: "notes.get.v1", input: { id: "{{steps.0.output.id}}" } }, { action: "notes.get.v1", label: "Read", input: { id: "n1" } }], { prompt: "Go" });
  const go = (failRules: boolean) => practise(r, {}, { now: 0, tz: 0, signal: new AbortController().signal, explain: () => "Down", list: async () => ACTIONS, call: async (a) => { if (a === "notes.search.v1") throw fail(); return { id: 1 }; }, ...(failRules ? { failRules: afterError } : {}) });
  const on = await go(true);
  expect(on.steps.map((s) => s.fate)).toEqual(["failed", "skipped", "read"]);
  expect(on.steps[0]?.why).toBe("It could not be read. A real run would carry on without it: Down");
  expect(on.steps[0]?.carried).toBe(true); // so the panel says "Carries on", not "Stops here"
  expect(on.steps[1]?.why).toBe("A real run skips it: it needs what step 1 gives, and that step failed.");
  expect(on.agent?.reached).toBe(true);
  expect(JSON.stringify(on.agent?.parts)).toContain("Find notes: this step failed, so there is no result from it.");
  expect((await go(false)).steps.map((s) => s.fate)).toEqual(["failed", "after", "after"]);
});

it("a practice stops where a real run would, after the last try, and goes on past a step it may do without", async () => {
  const go = (onFail: "carry" | "retry", e: Error) => practise(recipe([{ ...SEARCH, onFail }, { action: "notes.get.v1", input: { id: "n1" } }]), {}, { now: 0, tz: 0, signal: new AbortController().signal, explain: () => "Down, password=hunter2x", list: async () => ACTIONS, call: async (a) => { if (a === "notes.search.v1") throw e; return {}; }, failRules: afterError });
  const no = await go("carry", fail("No", "denied_by_rule"));
  expect(no.steps.map((s) => s.fate)).toEqual(["failed", "read"]);
  expect((await go("retry", fail("No", "denied_by_rule"))).steps[0]?.why).toMatch(/^It could not be read, so a real run would stop here: /);
  expect((await go("retry", fail())).steps[0]?.why).toMatch(/would try again, then stop here: /);
  expect((await go("retry", fail("Bad", "invalid_input"))).steps[0]?.why).toMatch(/would stop here: /);
  expect((await go("carry", fail())).steps[0]?.why).toBe("It could not be read. A real run would carry on without it: Down, password=(hidden)");
});
