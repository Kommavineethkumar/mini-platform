// Notes' side of a note that runs (src/runs/client.ts): is the engine here, what a failed call means in plain words, and
// that a run, a stop, the history and a schedule go to the exact engine actions with the input given and nothing else.
import { describe, expect, it, vi } from "vitest";
import { createRunsClient, engineIn, failureOf, newRunKey, scheduleFailureOf, type RunsDeps } from "../src/runs/client";

const RUN = { id: "r_1", at: 5, durationMs: 3, status: "ok", summary: "1 of 1 steps ok", steps: [{ action: "recipes.activity.v1", status: "ok" }] };
const NB = { id: "m_1", at: 5, durationMs: 3, status: "ok", cells: [{ index: 1, kind: "script", status: "ok", value: "16", type: "number" }], pass: 0, fail: 0 };

function deps(over: Partial<RunsDeps> = {}): RunsDeps & { calls: [string, unknown][] } {
  const calls: [string, unknown][] = [];
  return {
    calls,
    catalog: vi.fn(async () => ({ actions: [{ id: "recipes.note.run.v1", appId: "dev.mini.recipes" }] })),
    invoke: vi.fn(async (a: string, i: unknown) => { calls.push([a, i]); return { status: "ok" as const, output: { runs: [RUN] } }; }),
    invokeOrWait: vi.fn(async (a: string, i: unknown) => { calls.push([a, i]); return { status: "ok" as const, output: a.startsWith("moldable") ? NB : a.endsWith("stop.v1") ? { stopping: true } : RUN }; }),
    ...over,
  };
}

describe("engineIn", () => {
  it("finds the run action only when the engine app itself declares it", () => {
    expect(engineIn({ actions: [{ id: "recipes.note.run.v1", appId: "dev.mini.recipes" }] }, "recipe")).toBe(true);
    expect(engineIn([{ id: "recipes.note.run.v1", appId: "dev.mini.recipes" }], "recipe")).toBe(true);
    // another app that names the same action is not the engine
    expect(engineIn({ actions: [{ id: "recipes.note.run.v1", appId: "dev.someone.else" }] }, "recipe")).toBe(false);
    expect(engineIn({ actions: [{ id: "recipes.note.run.v1", appId: "dev.mini.recipes" }] }, "notebook")).toBe(false);
    expect(engineIn(null, "recipe")).toBe(false);
    expect(engineIn("nonsense", "notebook")).toBe(false);
  });
});

describe("failureOf", () => {
  it("says each failure in plain words", () => {
    expect(failureOf("recipe", { code: "not_found", message: "x" })).toEqual({ reason: "absent", message: "Recipes is not installed or is switched off here." });
    expect(failureOf("notebook", { code: "forbidden", message: "no", detail: { reason: "action_not_declared" } }).reason).toBe("not_allowed");
    expect(failureOf("recipe", { code: "forbidden", message: "Error: Only you can run a recipe note, from Notes." })).toEqual({ reason: "refused", message: "Only you can run a recipe note, from Notes." });
    expect(failureOf("recipe", { code: "denied_by_rule", message: "" }).reason).toBe("refused");
    expect(failureOf("recipe", { code: "denied_by_rule", message: "A rule blocks recipes.note.run.v1." }).message).toBe("One of your rules blocks this, so nothing ran. You can change it in Settings, under Trust.");
    expect(scheduleFailureOf({ code: "denied_by_rule", message: "A rule blocks recipes.note.schedule.v1." }).message).toBe("One of your rules blocks this, so nothing was scheduled. You can change it in Settings, under Trust.");
    expect(failureOf("recipe", { code: "request_denied" })).toEqual({ reason: "denied", message: "You said no, so nothing ran." });
    expect(failureOf("recipe", { code: "request_expired" }).reason).toBe("denied");
    expect(failureOf("recipe", { code: "timeout" }).reason).toBe("timeout");
    expect(failureOf("recipe", { code: "worker_error", message: "worker_error: Line 9: a step needs an action" })).toEqual({ reason: "invalid", message: "Line 9: a step needs an action" });
    expect(failureOf("recipe", new Error("boom"))).toEqual({ reason: "error", message: "boom" });
    expect(failureOf("recipe", undefined).message).toBe("Something went wrong. Try again.");
    expect(failureOf("recipe", { code: "x", message: "m".repeat(5000) }).message).toHaveLength(400);
  });
});

describe("createRunsClient", () => {
  it("runs, stops and lists through the exact engine actions", async () => {
    const d = deps();
    const c = createRunsClient(d);
    expect(await c.available("recipe")).toBe("ready");
    expect(await c.available("notebook")).toBe("absent");
    const r = await c.run("recipe", { text: "# A", noteId: "n_1", runKey: "abcdefgh12345678" });
    expect(r).toEqual({ ok: true, run: RUN });
    expect(await c.run("notebook", { text: "x", noteId: "n_1" })).toEqual({ ok: true, run: NB });
    expect(await c.stop("recipe", "abcdefgh12345678")).toBe(true);
    expect(await c.history("recipe", "n_1")).toEqual({ runs: [RUN], schedule: null });
    expect(d.calls.map(([a]) => a)).toEqual(["recipes.note.run.v1", "moldable.notebook.run.v1", "recipes.note.stop.v1", "recipes.note.runs.v1"]);
    expect(d.calls[2]?.[1]).toEqual({ runKey: "abcdefgh12345678" });
    expect(d.calls[3]?.[1]).toEqual({ noteId: "n_1" });
  });

  it("never rejects: a denied answer, a throw, an answer it cannot read and a pending request are failures", async () => {
    const denied = createRunsClient(deps({ invokeOrWait: async () => ({ status: "denied", error: { code: "request_denied" } }) }));
    expect(await denied.run("recipe", {})).toMatchObject({ ok: false, reason: "denied" });
    const thrown = createRunsClient(deps({ invokeOrWait: async () => { throw Object.assign(new Error("gone"), { code: "not_found" }); } }));
    expect(await thrown.run("notebook", {})).toMatchObject({ ok: false, reason: "absent", message: "Moldable is not installed or is switched off here." });
    expect(await thrown.stop("notebook", "k")).toBe(false);
    const odd = createRunsClient(deps({ invokeOrWait: async () => ({ status: "ok", output: { id: "<script>", hello: 1 } }) }));
    expect(await odd.run("recipe", {})).toMatchObject({ ok: false, reason: "error", message: "Recipes answered something Notes cannot show." });
    const pending = createRunsClient(deps({ invokeOrWait: async () => ({ status: "pending", request: "q_1" }) }));
    expect(await pending.run("recipe", {})).toMatchObject({ ok: false, reason: "denied" });
    const noCatalog = createRunsClient(deps({ catalog: async () => { throw new Error("no"); } }));
    expect(await noCatalog.available("recipe")).toBe("unknown");
    const badHistory = createRunsClient(deps({ invoke: async () => { throw new Error("no"); } }));
    expect(await badHistory.history("recipe", "n_1")).toEqual({ runs: [], schedule: null });
    const deniedHistory = createRunsClient(deps({ invoke: async () => ({ status: "denied", error: { code: "forbidden" } }) }));
    expect(await deniedHistory.history("notebook", "n_1")).toEqual({ runs: [], schedule: null });
  });

  it("a run the person stopped while it waited for a decision is cancelled, not an error", async () => {
    const abort = new AbortController();
    const c = createRunsClient(deps({ invokeOrWait: async () => { abort.abort(); throw Object.assign(new Error("Cancelled while waiting for a decision."), { code: "timeout" }); } }));
    expect(await c.run("recipe", {}, abort.signal)).toEqual({ ok: false, reason: "cancelled", message: "Stopped before it started." });
  });

  it("history drops rows it cannot read", async () => {
    const c = createRunsClient(deps({ invoke: async () => ({ status: "ok", output: { runs: [RUN, { id: 5 }, "x", null], schedule: { routineId: "<b>" } } }) }));
    expect(await c.history("recipe", "n_1")).toEqual({ runs: [RUN], schedule: null });
  });

  it("history reads a recipe note's schedule, never a notebook's", async () => {
    const schedule = { routineId: "rt_1", form: { kind: "daily", at: "08:00" }, enabled: true, digest: "abc-1", savedAt: 1, mode: "ask", inputs: {} };
    const c = createRunsClient(deps({ invoke: async () => ({ status: "ok", output: { runs: [], schedule } }) }));
    expect((await c.history("recipe", "n_1")).schedule).toEqual(schedule);
    expect((await c.history("notebook", "n_1")).schedule).toBeNull();
  });

  it("schedules, changes and stops through recipes.note.schedule.v1 only, waiting for the person's OK when a rule asks", async () => {
    const schedule = { routineId: "rt_1", form: { kind: "weekdays", at: "08:00" }, enabled: true, digest: "abc-1", savedAt: 1, mode: "ask", inputs: {} };
    const waits: boolean[] = [];
    const d = deps({ invokeOrWait: vi.fn(async (a: string, i: unknown, _s?: AbortSignal, waiting?: (now: boolean) => void) => {
      d.calls.push([a, i]);
      waiting?.(true); waiting?.(false);
      return { status: "ok" as const, output: { schedule: (i as { stop?: boolean }).stop ? null : schedule } };
    }) });
    const c = createRunsClient(d);
    const request = { noteId: "n_1", text: "# A", schedule: { kind: "weekdays" as const, at: "08:00" }, inputs: {}, tzOffsetMinutes: 60 };
    expect(await c.schedule(request, (now) => waits.push(now))).toEqual({ ok: true, schedule });
    expect(await c.schedule({ noteId: "n_1", stop: true })).toEqual({ ok: true, schedule: null });
    expect(d.calls).toEqual([["recipes.note.schedule.v1", request], ["recipes.note.schedule.v1", { noteId: "n_1", stop: true }]]);
    expect(waits).toEqual([true, false]);
  });

  it("a schedule that fails never rejects and says why about scheduling", async () => {
    const thrown = createRunsClient(deps({ invokeOrWait: async () => { throw Object.assign(new Error("This version of Mini cannot run routines."), { code: "not_found" }); } }));
    expect(await thrown.schedule({ noteId: "n_1", stop: true })).toEqual({ ok: false, reason: "error", message: "This version of Mini cannot run routines." });
    const odd = createRunsClient(deps({ invokeOrWait: async () => ({ status: "ok", output: { schedule: { routineId: 3 } } }) }));
    expect(await odd.schedule({ noteId: "n_1", stop: true })).toMatchObject({ ok: false, reason: "error" });
    expect(scheduleFailureOf({ code: "forbidden", detail: { reason: "action_not_declared" } }).message).toBe("Notes may not schedule a note in Recipes yet. Update Notes and allow what it asks for.");
    expect(scheduleFailureOf({ code: "request_denied" }).message).toBe("You said no, so nothing was scheduled.");
    expect(scheduleFailureOf({ code: "not_found", message: "gone" }).reason).toBe("absent");
  });
});

describe("newRunKey", () => {
  it("is 16 letters and digits, as the engines accept", () => {
    const k = newRunKey();
    expect(k).toMatch(/^[a-z0-9]{16}$/);
    expect(newRunKey()).not.toBe(k);
    expect(newRunKey(() => new Uint8Array(16))).toBe("a".repeat(16));
  });
});
