// What a person never sees until it happens: two runs at the same moment, Mini closing in the middle of a chain, a clock put
// back, and an emoji where a text is cut.
import { afterEach, describe, expect, it, vi } from "vitest";
import { KEY, type RunRecord, stepName } from "../src/core";
import { CUT_OFF, NOT_STARTED } from "../src/cutOff";
import { EVENT_KEY } from "../src/eventStart";
import { FINISHED } from "../src/events";
import { didOf } from "../src/runDid";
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
    // Six recipes: one pressed twice at the same moment is meant once (src/pressedTwice.ts).
    const six = ["r1", "r2", "r3", "r4", "r5", "r6"];
    for (const id of six) await worker["recipes.save.v1"]({ recipe: rec(id) as never }, t.ctx);
    const runs = await Promise.all(six.map((id) => worker["recipes.run.v1"]({ id }, t.ctx)));
    expect(t.recent().map((r) => r.id).sort()).toEqual(runs.map((r) => r.id).sort());
    const person = { ...t.ctx, actor: { kind: "user" } as never };
    // Undone together with one more run: neither takes the other's line away.
    const [undone] = await Promise.all([Promise.all(runs.map((r) => worker["recipes.run.undo.v1"]({ runId: r.id, recipeId: r.recipeId }, person))), worker["recipes.run.v1"]({ id: "a" }, t.ctx)]);
    expect(undone.every((u) => u.undone.length === 1)).toBe(true);
    expect(t.recent()).toHaveLength(7);
    expect(t.recent().filter((r) => r.undone)).toHaveLength(6);
    expect((await worker["recipes.run.undo.v1"]({ runId: runs[0]?.id ?? "", recipeId: runs[0]?.recipeId }, person)).text).toBe("This run was already undone.");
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

it("keeps no password or key in the history, though the next step gets it, and says none in a pop-up", async () => {
  const said = { token: "abc123", headers: [{ name: "Authorization", value: "Basic x" }], content: `${"x".repeat(1990)} password=hunter2secret sk-abcdefghijklmnopqrstuvwx` };
  const t = await rig({ invoke: (_a, i) => { if (i.text === "last") throw new Error("https://me:hunter2secret@x.test: folder: Read-only file system (os error 30)"); return said; } });
  await worker["recipes.save.v1"]({ recipe: rec("s", { steps: [{ action: "notes.append.v1", input: { text: "first" } }, { action: "notes.append.v1", input: { text: "{{steps.0.output.content}}" } }, { action: "notes.append.v1", input: { text: "last" } }] }) as never }, t.ctx);
  const { routine } = await worker["recipes.routine.create.v1"]({ recipeId: "s", daily: "09:00" } as never, t.ctx);
  await worker["recipes.routine.run.v1"]({ id: routine.id }, t.ctx);
  await worker["recipes.routine.fire.v1"]({ routineId: routine.id }, t.ctx);
  expect(t.invoked[1]?.input.text).toContain("hunter2secret");
  const kept = JSON.stringify([t.history(routine.id), t.caps.filter((c) => c.capability === "notify")]);
  expect(t.history(routine.id)[0]?.steps[0]?.output).toBeDefined();
  expect(t.history(routine.id)[0]?.steps[2]?.error).toBe("https://me:(hidden)@x.test: This folder can’t be changed.");
  expect(kept).not.toMatch(/hunter2|abc123|sk-abc|Basic x/);
});

it("says that the app is gone, not that it has no undo, when that is why a step stays", () => {
  const run = { id: "r", recipeId: "a", at: Date.now(), durationMs: 1, via: "manual", status: "ok", summary: "", steps: [{ action: "notes.append.v1", status: "ok", ms: 1, undo: { action: "notes.delete.v1", input: {} } }] } as unknown as RunRecord;
  expect(didOf(run, [{ id: "files.list.v1", appId: "dev.mini.files", sideEffect: "none" }] as never, Date.now())?.changed[0]?.stays).toBe("Notes is turned off or not installed");
});

it("names a step nobody named by what it does and its app, never by the action's id", () => {
  expect([stepName({ action: "notes.todo.add.v1" }), stepName({ action: "bills.nothing.v1", label: " " }), stepName({ action: "notes.append.v1", label: "Write it" })]).toEqual(["Todo add (Notes)", "Nothing (Bills)", "Write it"]);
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

describe("what an app could not do", () => {
  const FILES = [{ id: "files.write.many.v1", appId: "dev.mini.files", sideEffect: "local" }, { id: "files.write.many.undo.v1", appId: "dev.mini.files", sideEffect: "local" }];
  const wrote = { path: "B", text: "Wrote 8 files in “B”.\n22 files could not be written:", written: 8, skippedCount: 22, skipped: [{ name: "n8.md", reason: "There is no space left on the disk." }], undo: { action: "files.write.many.undo.v1", input: { id: "x" } } };
  const save = (t: Awaited<ReturnType<typeof rig>>) => worker["recipes.save.v1"]({ recipe: rec("w", { actions: ["files.write.many.v1"], steps: [{ action: "files.write.many.v1", label: "Save them", input: {} }] }) as never }, t.ctx);

  it("a backup that some files are missing from is partly done, says so, and starts nothing after it", async () => {
    const t = await rig({ actions: FILES, invoke: () => wrote });
    await save(t);
    const { routine } = await worker["recipes.routine.create.v1"]({ recipeId: "w", daily: "09:00", label: "Backup", notify: "when-needed" } as never, t.ctx);
    await worker["recipes.routine.create.v1"]({ recipeId: "a", triggerOnEvent: FINISHED, after: { routineId: routine.id } } as never, t.ctx);
    await worker["recipes.routine.fire.v1"]({ routineId: routine.id }, t.ctx);
    const says = "Wrote 8 files in “B”. 22 were left out, first “n8.md”: There is no space left on the disk.";
    expect(t.history(routine.id)[0]).toMatchObject({ status: "partial", summary: says, steps: [{ status: "ok", missed: 22 }] });
    expect(t.history(routine.id)[0]?.started).toBeUndefined();
    expect(t.caps.find((c) => c.capability === "notify" && c.op === "toast")?.args.text).toBe(`Backup did not finish: ${says}`);
  });

  it("an undo that left some of it says which, and is not called undone", async () => {
    let left = { putAway: 5, leftCount: 3, left: [{ name: "a.md", reason: "It was changed since" }] };
    const t = await rig({ actions: FILES, invoke: (a) => (a === "files.write.many.v1" ? wrote : left) });
    await save(t);
    const run = await worker["recipes.run.v1"]({ id: "w" }, t.ctx), person = { ...t.ctx, actor: { kind: "user" } as never };
    const undo = () => worker["recipes.run.undo.v1"]({ runId: run.id, recipeId: "w" }, person);
    expect(await undo()).toMatchObject({ undone: [], left: [{ step: 0, partly: true, why: "3 files stayed, first “a.md”: It was changed since." }] });
    left = { putAway: 3, leftCount: 0, left: [] };
    expect((await undo()).undone).toEqual([0]);
  });
});

it("two things that happen at the same moment: one starts it, with its own words, and the other is told to come again", async () => {
  let fired = 0;
  const t = await rig({ schedule: { onRun: () => (fired++ ? { started: false, skipped: true } : { started: true }) } });
  await worker["recipes.save.v1"]({ recipe: rec("h", { inputs: [{ name: "what", label: "What", type: "text", required: true }], steps: [{ action: "notes.append.v1", input: { title: "Log", text: "{{what}}" } }] }) as never }, t.ctx);
  const { routine } = await worker["recipes.routine.create.v1"]({ recipeId: "h", triggerOnEvent: "platform.item.handed", eventInputs: { what: "title" } } as never, t.ctx);
  const tell = (title: string) => worker["recipes.trigger.event.v1"]({ event: "platform.item.handed", payload: { title } }, { ...t.ctx, actor: { kind: "user" } as never });
  const out = await Promise.all([tell("one"), tell("two"), tell("three")]);
  expect(out.map((o) => [o.started, (o as { busy?: number }).busy ?? 0])).toEqual([[1, 0], [0, 1], [0, 1]]);
  await worker["recipes.routine.fire.v1"]({ routineId: routine.id }, t.ctx);
  expect(t.invoked.map((i) => i.input.text)).toEqual(["one"]);
});
