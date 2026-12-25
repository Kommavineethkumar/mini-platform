// Capital's own ways back (src/undo.ts): every change answers with `undo`, one of Capital's own actions that takes it
// back (CONTRACT "Undo from the bar"), so the bar's Undo and the Agent's Replay can offer it on a press. Each way back
// names the record as the change left it and the workspace, so one changed since, or another workspace, is left alone.
import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import type { WorkerCtx } from "@mini/sdk/worker";
import worker from "../src/worker";
import { CHANGED_SINCE, UNDO_INPUT_MAX } from "../src/undo";

type Undo = { action: string; input: Record<string, unknown>; title: string };
type Answer = { undo?: Undo; deleted?: boolean; restored?: boolean; hour: { id: string; updatedAt: string; createdAt: string }; item: { id: string } };
type KvArgs = { key: string; value: unknown; prefix: string; expectedWorkspace?: string };
const must = <T,>(v: T | null | undefined): T => { if (v == null) throw new Error("missing value"); return v; };

function fake() {
  const store = new Map<string, unknown>();
  const ctx: WorkerCtx = {
    actor: { kind: "user" }, context: { workspace: "local:one" }, settings: {}, log() {},
    invoke: async () => { throw new Error("unexpected invoke"); },
    async cap<T>(capability: string, op: string, raw?: unknown): Promise<T> {
      const args = raw as KvArgs;
      if (capability !== "storage.kv") throw new Error("unexpected capability");
      if (op.endsWith("Guarded") && args.expectedWorkspace !== ctx.context.workspace) throw new Error("workspace changed");
      switch (op.replace(/Guarded$/, "")) {
        case "get": return {value: structuredClone(store.get(args.key) ?? null)} as T;
        case "set": store.set(args.key, structuredClone(args.value)); return {} as T;
        case "delete": store.delete(args.key); return {} as T;
        case "list": return {keys: [...store.keys()].filter(k => k.startsWith(args.prefix))} as T;
        default: throw new Error("unexpected operation");
      }
    },
  };
  const run = (action: string, input: Record<string, unknown>) => must((worker as Record<string, (i: Record<string, unknown>, c: WorkerCtx) => Promise<unknown>>)[action])(input, ctx) as Promise<Answer>;
  /** Run an answer's way back, as the bar or Replay would: the named action with the named input, once. */
  const back = (a: Answer) => { if (!a.undo) throw new Error("no way back"); return run(a.undo.action, a.undo.input); };
  return {ctx, store, run, back};
}

const manifest = JSON.parse(readFileSync(new URL("../manifest.json", import.meta.url), "utf8")) as { actions: { id: string; sideEffect: string; input: { properties: Record<string, unknown>; required?: string[] } }[] };
const plan = {intention: "Write the Q3 summary", category: "Learning", workMode: "human", date: "2026-12-12", startTime: "14:00"};
const item = {title: "Read the vendor notes", category: "Learning", energy: "Low", minutes: 30};

/** What the Agent's Replay and the bar check before they offer a way back: a plain id of Capital's own action, listed, local, small. */
function offerable(u: Undo | undefined) {
  expect(u).toBeDefined();
  const v = must(u);
  const found = manifest.actions.find(x => x.id === v.action);
  expect(found, v.action).toBeDefined();
  const a = must(found);
  expect(v.action.split(".")[0]).toBe("capital");
  expect(a.sideEffect).not.toBe("external");
  for (const k of Object.keys(v.input)) expect(Object.keys(a.input.properties), `${v.action} takes ${k}`).toContain(k);
  for (const k of a.input.required ?? []) expect(v.input).toHaveProperty(k);
  expect(new TextEncoder().encode(JSON.stringify(v.input)).length).toBeLessThanOrEqual(UNDO_INPUT_MAX);
  expect([...v.title].length).toBeLessThanOrEqual(80);
}

describe("changing a planned hour", () => {
  it("renames and moves it, keeps what was left out, and can be taken back", async () => {
    const {store, run, back} = fake();
    const {hour} = await run("capital.hour.plan.v1", {...plan, expectedOutput: "A draft"});
    const moved = await run("capital.hour.update.v1", {id: hour.id, intention: " Write the Q4 summary ", date: "2026-12-13", startTime: "09:30"});
    expect(moved.hour).toMatchObject({id: hour.id, createdAt: hour.createdAt, intention: "Write the Q4 summary", date: "2026-12-13", startTime: "09:30", category: "Learning", workMode: "human", expectedOutput: "A draft", status: "planned"});
    expect(store.get(`capital.hours.${hour.id}`)).toEqual(moved.hour);
    offerable(moved.undo);
    expect((await back(moved)).hour).toMatchObject(plan);
    const kind = await run("capital.hour.update.v1", {id: hour.id, category: "Work & Domain Depth", workMode: "agent", expectedOutput: ""});
    expect(kind.hour).toMatchObject({intention: plan.intention, date: plan.date, category: "Work & Domain Depth", workMode: "agent", expectedOutput: ""});
  });

  it("refuses an unknown id, a wrong value, nothing to change, another workspace and an hour that is done", async () => {
    const {store, run} = fake();
    await expect(run("capital.hour.update.v1", {id: "nope", intention: "x"})).rejects.toMatchObject({code: "not_found"});
    const {hour} = await run("capital.hour.plan.v1", plan);
    for (const bad of [{}, {intention: " "}, {category: "Fun"}, {workMode: "robot"}, {date: "tomorrow"}, {startTime: "25:00"}, {expectedOutput: 3}]) {
      await expect(run("capital.hour.update.v1", {id: hour.id, ...bad}), JSON.stringify(bad)).rejects.toMatchObject({code: "invalid_input"});
    }
    await expect(run("capital.hour.update.v1", {id: hour.id, intention: "x", expectedWorkspace: "local:two"})).rejects.toMatchObject({code: "conflict"});
    expect(store.get(`capital.hours.${hour.id}`)).toEqual(hour);
    const done = await run("capital.hour.done.v1", {id: hour.id});
    await expect(run("capital.hour.update.v1", {id: hour.id, intention: "x"})).rejects.toMatchObject({code: "conflict"});
    expect(store.get(`capital.hours.${hour.id}`)).toEqual(done.hour);
  });
});

describe("a planned hour's way back", () => {
  it("takes the hour off the plan, then puts it back, then takes it off again", async () => {
    const {store, run, back} = fake();
    const made = await run("capital.hour.plan.v1", plan);
    offerable(made.undo);
    expect(made.undo).toMatchObject({action: "capital.hour.delete.v1", input: {id: made.hour.id, expectedUpdatedAt: made.hour.updatedAt, expectedWorkspace: "local:one"}, title: "Take “Write the Q3 summary” at 14:00 on 2026-12-12 off the plan"});
    const gone = await back(made);
    expect(gone.deleted).toBe(true);
    expect(store.size).toBe(0);
    offerable(gone.undo);
    expect(must(gone.undo).title).toBe("Put “Write the Q3 summary” at 14:00 on 2026-12-12 back on the plan");
    const again = await back(gone);
    expect(again).toMatchObject({restored: true, hour: {id: made.hour.id, intention: "Write the Q3 summary", createdAt: made.hour.createdAt}});
    expect(store.size).toBe(1);
    offerable(again.undo);
    expect((await back(again)).deleted).toBe(true);
    expect(store.size).toBe(0);
  });

  it("leaves an hour closed since as it is", async () => {
    const {store, run, back} = fake();
    const made = await run("capital.hour.plan.v1", plan);
    await run("capital.hour.close.v1", {id: made.hour.id, actualActivity: "Wrote it", score: 4, focus: 4, energy: "High", interruptions: 0});
    await expect(back(made)).rejects.toThrow(CHANGED_SINCE);
    expect(store.size).toBe(1);
  });

  it("says it changed nothing when the hour is already gone", async () => {
    const {run, back} = fake();
    const made = await run("capital.hour.plan.v1", plan);
    await run("capital.hour.delete.v1", {id: made.hour.id});
    expect(await back(made)).toEqual({deleted: false});
  });

  it("refuses in another workspace", async () => {
    const {ctx, store, run, back} = fake();
    const made = await run("capital.hour.plan.v1", plan);
    ctx.context.workspace = "local:two";
    await expect(back(made)).rejects.toThrow(/Workspace changed/);
    expect(store.size).toBe(1);
  });
});

describe("a closed hour's way back", () => {
  it("puts the hour back as planned, and Undo closes it again", async () => {
    const {store, run, back} = fake();
    const made = await run("capital.hour.plan.v1", plan);
    const closed = await run("capital.hour.close.v1", {id: made.hour.id, actualActivity: "Wrote it", score: 5, focus: 4, energy: "High", interruptions: 1});
    offerable(closed.undo);
    expect(closed.undo).toMatchObject({action: "capital.hour.restore.v1", input: {expectedUpdatedAt: closed.hour.updatedAt}, title: "Put “Write the Q3 summary” at 14:00 on 2026-12-12 back as it was"});
    const reopened = await back(closed);
    const row = store.get(`capital.hours.${made.hour.id}`) as Record<string, unknown>;
    expect(row).toMatchObject({status: "planned", intention: "Write the Q3 summary"});
    expect(row.actualActivity).toBeUndefined();
    expect(row.updatedAt).not.toBe(closed.hour.updatedAt);
    // Undo of the undo: closed again, exactly as it was.
    await back(reopened);
    expect(store.get(`capital.hours.${made.hour.id}`)).toMatchObject({status: "completed", actualActivity: "Wrote it", score: 5});
  });

  it("takes several changes back, the last one first, and refuses once a new one came", async () => {
    const {store, run, back} = fake(), now = () => store.get(`capital.hours.${made.hour.id}`) as Record<string, unknown>;
    const made = await run("capital.hour.plan.v1", plan), id = made.hour.id;
    const later = await run("capital.hour.update.v1", {id, startTime: "15:00"}), renamed = await run("capital.hour.update.v1", {id, intention: "Write it all"}), done = await run("capital.hour.done.v1", {id}), again = await run("capital.hour.reopen.v1", {id});
    await expect(back(done)).rejects.toThrow(CHANGED_SINCE);
    await back(again);
    expect(now()).toMatchObject({status: "completed"});
    await back(done);
    await back(renamed);
    expect(now()).toMatchObject({status: "planned", startTime: "15:00", intention: "Write the Q3 summary"});
    await run("capital.hour.update.v1", {id, expectedOutput: "A page"});
    await expect(back(later)).rejects.toThrow(CHANGED_SINCE);
  });

  it("makes the same once when an assistant asks twice, and twice when the person does", async () => {
    const {ctx, store, run} = fake(), item = {title: "Blog", category: "Learning", energy: "Low", minutes: 30};
    ctx.actor = {kind: "agent", runId: "r1", appId: "dev.mini.agent"} as never;
    for (const _ of [1, 2]) { await run("capital.hour.plan.v1", plan); await run("capital.backlog.add.v1", item); }
    expect(store.size).toBe(2);
    expect(await run("capital.backlog.add.v1", item)).toMatchObject({already: true, undo: null});
    ctx.actor = {kind: "user"} as never;
    await run("capital.hour.plan.v1", plan); await run("capital.backlog.add.v1", item);
    expect(store.size).toBe(4);
  });

  it("refuses when the hour changed after the close, and when it is gone", async () => {
    const {run, back} = fake();
    const made = await run("capital.hour.plan.v1", plan);
    const closed = await run("capital.hour.close.v1", {id: made.hour.id, actualActivity: "Wrote it", score: 5, focus: 4, energy: "High", interruptions: 1});
    await run("capital.hour.close.v1", {id: made.hour.id, actualActivity: "Rewrote it", score: 3, focus: 3, energy: "Low", interruptions: 2});
    await expect(back(closed)).rejects.toThrow(CHANGED_SINCE);
    await run("capital.hour.delete.v1", {id: made.hour.id});
    await expect(back(closed)).rejects.toThrow(/gone now/);
  });

  it("does not put a deleted hour over one that has its place, and says so", async () => {
    const {store, run, back} = fake();
    const made = await run("capital.hour.plan.v1", plan);
    const gone = await run("capital.hour.delete.v1", {id: made.hour.id});
    await back(gone);
    const twice = await back(gone);
    expect(twice.restored).toBe(false);
    expect(twice.undo).toBeUndefined();
    expect(store.size).toBe(1);
  });
});

describe("a record from an old backup", () => {
  it("offers no way back for a record it could not put back", async () => {
    const {store, run} = fake();
    store.set("capital.hours.old", {id: "old", date: "2026-01-01", intention: "From an old backup", status: "planned"});
    expect(await run("capital.hour.delete.v1", {id: "old"})).toEqual({deleted: true});
  });
});

describe("a backlog item's way back", () => {
  it("covers add, update, complete and delete", async () => {
    const {store, run, back} = fake();
    const added = await run("capital.backlog.add.v1", item);
    offerable(added.undo);
    expect(must(added.undo).title).toBe("Take “Read the vendor notes” off the backlog");
    const key = `capital.backlog.${added.item.id}`;

    const renamed = await run("capital.backlog.update.v1", {id: added.item.id, title: "Read the vendor contract", minutes: 45});
    offerable(renamed.undo);
    expect(must(renamed.undo).title).toBe("Put “Read the vendor notes” back as it was");
    const unrenamed = await back(renamed);
    expect(store.get(key)).toMatchObject({title: "Read the vendor notes", minutes: 30});
    await back(unrenamed);
    expect(store.get(key)).toMatchObject({title: "Read the vendor contract", minutes: 45});

    const done = await run("capital.backlog.complete.v1", {id: added.item.id});
    offerable(done.undo);
    await back(done);
    expect(store.get(key)).toMatchObject({status: "open"});

    const gone = await run("capital.backlog.delete.v1", {id: added.item.id});
    offerable(gone.undo);
    expect(must(gone.undo).title).toBe("Put “Read the vendor contract” back on the backlog");
    expect(store.has(key)).toBe(false);
    await back(gone);
    expect(store.get(key)).toMatchObject({title: "Read the vendor contract", status: "open"});
  });

  it("refuses to take back an add once the item changed", async () => {
    const {store, run, back} = fake();
    const added = await run("capital.backlog.add.v1", item);
    await run("capital.backlog.complete.v1", {id: added.item.id});
    await expect(back(added)).rejects.toThrow(CHANGED_SINCE);
    expect(store.size).toBe(1);
  });
});

describe("putting a record back", () => {
  it("takes only a record of the right shape", async () => {
    const {run, store} = fake();
    await expect(run("capital.hour.restore.v1", {hour: {id: "x"}})).rejects.toThrow("Invalid hour");
    await expect(run("capital.hour.restore.v1", {hour: {...plan, id: "../x", status: "planned"}})).rejects.toThrow("Invalid hour");
    await expect(run("capital.hour.restore.v1", {hour: {...plan, id: "h1", status: "planned", startTime: "25:00"}})).rejects.toThrow("Invalid hour");
    await expect(run("capital.backlog.restore.v1", {item: {...item, id: "b1", status: "open", minutes: 0}})).rejects.toThrow("Invalid item");
    await expect(run("capital.backlog.restore.v1", {item: [item]})).rejects.toThrow("Invalid item");
    expect(store.size).toBe(0);
  });

  it("offers no way back an app could not carry", async () => {
    const {run} = fake();
    const made = await run("capital.hour.plan.v1", {...plan, expectedOutput: "x".repeat(UNDO_INPUT_MAX)});
    const gone = await run("capital.hour.delete.v1", {id: made.hour.id});
    expect(gone).toEqual({deleted: true});
  });

  it("keeps a plain delete as it was", async () => {
    const {run} = fake();
    await expect(run("capital.hour.delete.v1", {id: "nope"})).rejects.toThrow("Record not found");
  });
});
