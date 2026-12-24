// What a person never sees until it happens: two runs at the same moment, Mini closing in the middle of a chain, a clock put
// back, and an emoji where a text is cut.
import { afterEach, describe, expect, it, vi } from "vitest";
import { KEY, type RunRecord } from "../src/core";
import { CUT_OFF, NOT_STARTED } from "../src/cutOff";
import { EVENT_KEY } from "../src/eventStart";
import { FINISHED } from "../src/events";
import worker from "../src/worker";
import { type FakeOpts, fakeCtx } from "./fake-ctx";

const MIN = 60_000, HALF = /[\ud800-\udbff](?![\udc00-\udfff])|(?<![\ud800-\udbff])[\udc00-\udfff]/;
const actions = [{ id: "notes.append.v1", appId: "dev.mini.notes", sideEffect: "local" }, { id: "notes.delete.v1", appId: "dev.mini.notes", sideEffect: "local" }];
const rec = (id: string, o: object = {}) => ({ id, title: id, mode: "ask", apps: [], prompt: "", inputs: [], actions: ["notes.append.v1"], steps: [{ action: "notes.append.v1", input: { title: "Log", text: id } }], ...o });
async function rig(o: FakeOpts = {}) {
  const f = fakeCtx({ actions, invoke: () => ({ id: "n_1", undo: { action: "notes.delete.v1", input: { id: "n_1" } } }), ...o });
  for (const id of ["a", "b"]) await worker["recipes.save.v1"]({ recipe: rec(id) as never }, f.ctx);
  const recent = () => (f.store.get(KEY.recent) ?? []) as RunRecord[];
  const history = (id: string) => (f.store.get(KEY.history + id) ?? []) as RunRecord[];
  const after = async (recipeId: string, more: object = {}) => (await worker["recipes.routine.create.v1"]({ recipeId, triggerOnEvent: FINISHED, after: { recipeId: "a" }, ...more } as never, f.ctx)).routine;
  return { ...f, recent, history, after };
}
afterEach(() => { vi.useRealTimers(); });

describe("two at the same moment", () => {
  it("keeps every run, and each can be undone", async () => {
    const t = await rig();
    const runs = await Promise.all([1, 2, 3, 4, 5, 6].map((n) => worker["recipes.run.v1"]({ id: n % 2 ? "a" : "b" }, t.ctx)));
    expect(t.recent().map((r) => r.id).sort()).toEqual(runs.map((r) => r.id).sort());
    const person = { ...t.ctx, actor: { kind: "user" } as never };
    // Undone together with one more run: neither takes the other's line away.
    const [undone] = await Promise.all([Promise.all(runs.map((r) => worker["recipes.run.undo.v1"]({ runId: r.id, recipeId: r.recipeId }, person))), worker["recipes.run.v1"]({ id: "a" }, t.ctx)]);
    expect(undone.every((u) => u.undone.length === 1)).toBe(true);
    expect(t.recent()).toHaveLength(7);
    expect(t.recent().filter((r) => r.undone)).toHaveLength(6);
    expect((await worker["recipes.run.undo.v1"]({ runId: runs[0]!.id, recipeId: runs[0]!.recipeId }, person)).text).toBe("This run was already undone.");
  });
});

describe("Mini closes in the middle", () => {
  it("says that a run was cut off once its time is up, and not before", async () => {
    vi.useFakeTimers({ toFake: ["Date"] });
    const t = await rig();
    const b = await t.after("b");
    const at = Date.now();
    t.store.set(`${KEY.running}run_x`, { runId: "run_x", recipeId: "b", routineId: b.id, via: "manual", at, until: at + 10 * MIN });
    t.store.set(`${KEY.running}run_y`, { runId: "run_y", recipeId: "a", via: "manual", at, until: at + 10 * MIN });
    t.store.set(`${KEY.running}run_z`, { runId: "run_z", recipeId: "a", routineId: "rt_gone", at, until: at + 10 * MIN });
    vi.setSystemTime(at + 10 * MIN);
    await worker["recipes.routine.list.v1"]({}, t.ctx);
    expect([t.history(b.id), t.recent()]).toEqual([[], []]);
    vi.setSystemTime(at + 12 * MIN);
    await worker["recipes.routine.list.v1"]({}, t.ctx);
    await worker["recipes.routine.list.v1"]({}, t.ctx);
    expect(t.history(b.id)).toMatchObject([{ id: "run_x", status: "error", summary: CUT_OFF, at }]);
    expect(t.recent()).toMatchObject([{ id: "run_y", status: "error", summary: CUT_OFF }]);
    expect([...t.store.keys()].filter((k) => k.startsWith(KEY.running) || k === `${KEY.history}rt_gone`)).toEqual([]);
  });

  it("says it at once when the routine runs again, in the order they ran", async () => {
    const t = await rig();
    const b = await t.after("b");
    t.store.set(`${KEY.running}run_x`, { runId: "run_x", recipeId: "b", routineId: b.id, at: Date.now() - MIN, until: Date.now() + 9 * MIN });
    await worker["recipes.routine.fire.v1"]({ routineId: b.id }, t.ctx);
    expect(t.history(b.id).map((r) => [r.status, r.id === "run_x"])).toEqual([["ok", false], ["error", true]]);
  });

  it("says that the next one in a chain never started, and lets it start the next time", async () => {
    vi.useFakeTimers({ toFake: ["Date"] });
    const t = await rig(); // this host says it started, and never fires: it was closed
    const b = await t.after("b");
    const out = await worker["recipes.run.v1"]({ id: "a" }, t.ctx);
    expect(out.started).toEqual([{ id: b.id, label: "b" }]);
    expect(t.store.has(EVENT_KEY + b.id)).toBe(true);
    vi.setSystemTime(Date.now() + 5 * MIN);
    await worker["recipes.routine.list.v1"]({}, t.ctx);
    expect(t.history(b.id)).toMatchObject([{ status: "error", summary: NOT_STARTED, event: FINISHED, after: { title: "a", runId: out.id } }]);
    await worker["recipes.run.v1"]({ id: "a" }, t.ctx);
    await worker["recipes.routine.fire.v1"]({ routineId: b.id }, t.ctx);
    expect(t.history(b.id).map((r) => r.status)).toEqual(["ok", "error"]);
  });

  it("leaves nothing of what happened behind a routine that is deleted", async () => {
    const t = await rig();
    const b = await t.after("b");
    await worker["recipes.run.v1"]({ id: "a" }, t.ctx);
    await worker["recipes.routine.delete.v1"]({ id: b.id }, t.ctx);
    expect(t.store.has(EVENT_KEY + b.id)).toBe(false);
  });
});

describe("a clock put back", () => {
  it("does not keep a routine from starting, or a run from being undone, until the clock catches up", async () => {
    vi.useFakeTimers({ toFake: ["Date"] });
    const t = await rig();
    const b = await t.after("b");
    const day = 24 * 60 * MIN, now = Date.now();
    t.store.set(`event-cooldown:${b.id}`, now + day);
    t.store.set(EVENT_KEY + b.id, { event: FINISHED, payload: {}, from: "", by: "you", at: now + day });
    const out = await worker["recipes.run.v1"]({ id: "a" }, t.ctx);
    expect(out.started).toHaveLength(1);
    t.store.set(`undoing-run:${out.id}`, now + day);
    expect((await worker["recipes.run.undo.v1"]({ runId: out.id, recipeId: "a" }, { ...t.ctx, actor: { kind: "user" } as never })).undone).toEqual([0]);
  });
});

it("never hands the host half an emoji where a text is cut, or the run would not be kept", async () => {
  const t = await rig({ invoke: () => ({ text: `a${"😀".repeat(3000)}` }) });
  await worker["recipes.save.v1"]({ recipe: rec("c", { inputs: [{ name: "t", label: "T", type: "text" }], steps: [{ action: "notes.append.v1", input: { title: "Log", text: "{{t}}" } }] }) as never }, t.ctx);
  const out = await worker["recipes.run.v1"]({ id: "c", inputs: { t: `a${"😀".repeat(3000)}` } }, t.ctx);
  const { routine } = await worker["recipes.routine.create.v1"]({ recipeId: "c", daily: "09:00", label: `${"y".repeat(79)}😀 log` } as never, t.ctx);
  expect(routine.label).toBe("y".repeat(79));
  for (const v of [out, routine, ...t.store.values(), ...t.invoked.map((i) => i.input)]) for (const s of texts(v)) expect(HALF.test(s)).toBe(false);
  expect(t.recent()[0]?.id).toBe(out.id);
});
const texts = (v: unknown): string[] => (typeof v === "string" ? [v] : v && typeof v === "object" ? Object.values(v).flatMap(texts) : []);
