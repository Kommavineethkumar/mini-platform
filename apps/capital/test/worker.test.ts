import { describe, expect, it } from "vitest";
import type { WorkerCtx } from "@mini/sdk/worker";
import worker from "../src/worker";

function fake() {
  const store = new Map<string, unknown>();
  const calls: unknown[] = [];
  const ctx: WorkerCtx = {
    actor: { kind: "user" }, context: { workspace: "local:one" }, settings: {}, log() {},
    async invoke(action, input) { calls.push({ action, input }); return {} as never; },
    async cap(capability, op, args: any) {
      if (capability === "actions.invoke") return { status: "pending", request: "r" } as never; // as the host answers when a rule asks first
      if (capability !== "storage.kv") throw new Error("unexpected capability");
      if (op.endsWith("Guarded") && args.expectedWorkspace !== ctx.context.workspace) throw new Error("workspace changed");
      switch (op.replace(/Guarded$/, "")) {
        case "get": return {value: structuredClone(store.get(args.key) ?? null)} as any;
        case "set": store.set(args.key, structuredClone(args.value)); return {} as any;
        case "delete": store.delete(args.key); return {} as any;
        case "list": return {keys: [...store.keys()].filter(k => k.startsWith(args.prefix))} as any;
        default: throw new Error("unexpected operation");
      }
    },
  };
  return {ctx, calls};
}

describe("Capital worker", () => {
  it("uses guarded operations, falling back only for unsupported operations", async () => {
    const {ctx} = fake();
    const original = ctx.cap.bind(ctx);
    const ops: string[] = [];
    let unsupported = false;
    ctx.cap = async (capability, op, args) => {
      ops.push(op);
      if (unsupported && op.endsWith("Guarded")) throw new Error(`Unknown capability op storage.kv/${op}`);
      return original(capability, op, args);
    };
    const input = {title:"Task", category:"Learning", energy:"Low", minutes:15, expectedWorkspace:"local:one"};
    const first = await worker["capital.backlog.add.v1"](input, ctx) as {item:{id:string}};
    expect(ops).toEqual(["setGuarded"]);
    ops.length = 0;
    unsupported = true;
    await worker["capital.backlog.update.v1"]({id:first.item.id, title:"Updated", expectedWorkspace:"local:one"}, ctx);
    await worker["capital.backlog.delete.v1"]({id:first.item.id, expectedWorkspace:"local:one"}, ctx);
    expect(ops).toEqual(["getGuarded", "get", "setGuarded", "set", "getGuarded", "get", "deleteGuarded", "delete"]);
    ops.length = 0;
    await expect(worker["capital.backlog.add.v1"]({...input, expectedWorkspace:"other"}, ctx)).rejects.toThrow(/Workspace changed/);
    expect(ops).toEqual([]);
    ctx.cap = async () => { throw new Error("storage unavailable"); };
    await expect(worker["capital.backlog.add.v1"](input, ctx)).rejects.toThrow("storage unavailable");
  });
  it("rechecks the workspace before falling back", async () => {
    const {ctx} = fake();
    const ops: string[] = [];
    ctx.cap = async (_capability, op) => {
      ops.push(op);
      ctx.context.workspace = "other";
      throw new Error(`Unknown capability op storage.kv/${op}`);
    };
    await expect(worker["capital.backlog.add.v1"]({title:"Task", category:"Learning", energy:"Low", minutes:15, expectedWorkspace:"local:one"},ctx)).rejects.toThrow(/Workspace changed/);
    expect(ops).toEqual(["setGuarded"]);
  });
  it("preserves unknown backup fields and skips existing IDs", async () => {
    const {ctx} = fake();
    const backup = {version: 1, exportedAt: "original", extra: {nested: true}, hours: [{id:"a", unknown:{x:1}}], backlog: [], tasks: [], reviews: [], projects: []};
    await worker["capital.backup.import.v1"]({backup, expectedWorkspace:"local:one"},ctx);
    expect(await worker["capital.backup.export.v1"]({},ctx)).toEqual({...backup, exportedAt: expect.any(String)});
    expect(await worker["capital.backup.import.v1"]({backup, expectedWorkspace:"local:one"},ctx)).toEqual({imported:{hours:0,backlog:0,tasks:0,reviews:0},skipped:{hours:1,backlog:0,tasks:0,reviews:0}});
  });
  it("merges partial backups repeatedly and preserves unknown fields through updates", async () => {
    const {ctx} = fake();
    const first = {version:1, hours:[], backlog:[{id:"b", title:"Old", custom:{nested:true}}], tasks:[{id:"t", title:"Task", future:42}]};
    const second = {version:1, hours:[{id:"h", extra:"yes"}], backlog:[{id:"b", title:"Ignored"}, {id:"c", title:"New"}], tasks:[]};
    await worker["capital.backup.import.v1"]({backup:first},ctx);
    expect(await worker["capital.backup.import.v1"]({backup:second},ctx)).toEqual({imported:{hours:1,backlog:1,tasks:0,reviews:0},skipped:{hours:0,backlog:1,tasks:0,reviews:0}});
    expect(await worker["capital.backup.import.v1"]({backup:second},ctx)).toEqual({imported:{hours:0,backlog:0,tasks:0,reviews:0},skipped:{hours:1,backlog:2,tasks:0,reviews:0}});
    await worker["capital.backlog.update.v1"]({id:"b",title:"Updated"},ctx);
    await worker["capital.task.update.v1"]({id:"t",status:"running"},ctx);
    const result = await worker["capital.backup.export.v1"]({},ctx) as typeof first & {exportedAt:string};
    expect(result.backlog.find(row => row.id === "b")).toMatchObject({title:"Updated",custom:{nested:true}});
    expect(result.tasks[0]).toMatchObject({status:"running",future:42});
    expect(Number.isFinite(Date.parse(result.exportedAt))).toBe(true);
    await worker["capital.task.update.v1"]({id:"t",status:"completed"},ctx);
    await expect(worker["capital.task.update.v1"]({id:"t",status:"invalid"},ctx)).rejects.toThrow(/status must be one of/);
  });
  it("changes what a task for the Agent says, and takes each change back while nothing came after it", async () => {
    const {ctx} = fake();
    type Task = {task: Record<string, unknown>; undo: {action: "capital.task.update.v1"; input: {id: string}}};
    const run = (input: Record<string, unknown>) => worker["capital.task.update.v1"](input,ctx) as Promise<Task>;
    const {task} = await worker["capital.task.queue.v1"]({title:"Sort mail",instructions:"By sender"},ctx) as Task, id = String(task.id);
    const words = await run({id,title:"Sort the mail",instructions:""});
    expect(words.task).toMatchObject({title:"Sort the mail",instructions:"",status:"inbox"});
    expect((await run(words.undo.input)).task).toMatchObject({title:"Sort mail",instructions:"By sender",status:"inbox"});
    const over = await run({id,status:"cancelled"});
    await run({id,title:"Sort all mail"});
    await expect(run(over.undo.input)).rejects.toMatchObject({code:"conflict"});
    await expect(run({id})).rejects.toMatchObject({code:"invalid_input"});
    await expect(run({id,title:" "})).rejects.toMatchObject({code:"invalid_input"});
  });
  it("sends only explicitly approved promotion fields", async () => {
    const {ctx,calls} = fake();
    await worker["capital.promote.teamboard.v1"]({title:"Share", notes:"Approved", score:5, focus:4, privateNotes:"secret", expectedWorkspace:"local:one"},ctx);
    expect(calls).toEqual([{action:"teamboard.task.create.v1",input:{title:"Share",notes:"Approved"}}]);
    await expect(worker["capital.promote.teamboard.v1"]({title:"Share",expectedWorkspace:"other"},ctx)).rejects.toThrow(/Workspace changed/);
  });
  it("does not answer as if it was shared when Board was not allowed or nobody has decided", async () => {
    const {ctx} = fake();
    for (const code of ["request_denied", "timeout"]) {
      ctx.invoke = async () => { throw Object.assign(new Error("no"), { code }); };
      await expect(worker["capital.promote.teamboard.v1"]({title:"Share"},ctx)).rejects.toMatchObject({ code });
    }
  });
  it("guards updates and deletes against workspace changes", async () => {
    const {ctx} = fake();
    const result = await worker["capital.backlog.add.v1"]({title:"Try",category:"Learning",energy:"Low",minutes:15},ctx) as {item:{id:string}};
    await expect(worker["capital.backlog.delete.v1"]({id:result.item.id,expectedWorkspace:"other"},ctx)).rejects.toThrow(/Workspace changed/);
    await worker["capital.backlog.update.v1"]({id:result.item.id,minutes:30,expectedWorkspace:"local:one"},ctx);
    expect((await worker["capital.backlog.list.v1"]({},ctx) as {backlog: {minutes:number}[]}).backlog[0].minutes).toBe(30);
    await worker["capital.backlog.delete.v1"]({id:result.item.id,expectedWorkspace:"local:one"},ctx);
    expect(await worker["capital.backlog.list.v1"]({},ctx)).toEqual({backlog:[]});
  });
  it("reads every record, also past what one read of the host returns", async () => {
    const store = new Map<string, unknown>(), {ctx} = fake();
    // The host's own limits: 500 rows unless a limit is given, at most 2,000, in key order; 500 keys to a getMany.
    const answer = (op: string, args: {prefix?: string; limit?: number; keys?: string[]}): unknown => {
      const keys = [...store.keys()].filter(k => k.startsWith(args.prefix ?? "")).sort(), asked = args.keys ?? [];
      if (op === "getPrefix") return {entries: keys.slice(0, Math.min(args.limit ?? 500, 2000)).map(key => ({key, value: store.get(key)}))};
      if (op === "list") return {keys};
      if (op === "getMany") { if (asked.length > 500) throw new Error("too many keys"); return {values: Object.fromEntries(asked.map(k => [k, store.get(k)]))}; }
      if (op === "get") return {value: null};
      throw new Error(`unexpected ${op}`);
    };
    ctx.cap = async <T,>(_capability: string, op: string, args: unknown) => answer(op, args as {prefix?: string}) as T;
    const fill = (n: number) => { store.clear(); for (let i = 0; i < n; i++) { const id = `h${String(i).padStart(5, "0")}`; store.set(`capital.hours.${id}`, {id, date: "2026-07-14", startTime: "09:00", status: "completed"}); } };
    for (const n of [501, 1460, 2000, 3200]) {
      fill(n);
      const {hours} = await worker["capital.hour.list.v1"]({limit: 5000}, ctx) as {hours: {id: string}[]};
      expect(new Set(hours.map(h => h.id)).size).toBe(n);
      expect((await worker["capital.analytics.weekly.v1"]({date: "2026-07-14"}, ctx) as {count: number}).count).toBe(n);
      expect((await worker["capital.backup.export.v1"]({}, ctx) as {hours: unknown[]}).hours.length).toBe(n);
    }
  });
  it("closing an hour keeps the notes taken while it was worked on, unless others are given", async () => {
    const {ctx} = fake();
    const plan = async () => (await worker["capital.hour.plan.v1"]({date:"2026-03-02", startTime:"09:00", intention:"Draft", category:"Learning", workMode:"human"}, ctx) as {hour:{id:string}}).hour.id;
    const answers = {actualActivity:"Drafted", score:4, focus:4, energy:"High", interruptions:0}, id = await plan();
    await worker["capital.hour.update.v1"]({id, notes:"Ask Priya"}, ctx);
    expect(await worker["capital.hour.close.v1"]({id, ...answers}, ctx)).toMatchObject({hour:{notes:"Ask Priya", output:"", followUp:""}});
    expect(await worker["capital.hour.close.v1"]({id, ...answers, notes:""}, ctx)).toMatchObject({hour:{notes:""}});
    await expect(worker["capital.hour.close.v1"]({id:"gone", ...answers}, ctx)).rejects.toMatchObject({code:"not_found"});
  });
  it("a day it cannot read is said to be one, not answered with an empty list", async () => {
    const {ctx} = fake();
    for (const input of [{date:"tomorrow"}, {date:"2027-02-30"}, {to:"next week"}, {date:5}]) await expect(worker["capital.hour.list.v1"](input, ctx)).rejects.toMatchObject({code:"invalid_input", message: expect.stringMatching(/^(date|to) must be a day/)});
    expect(await worker["capital.hour.list.v1"]({date:"2027-02-28", to:"2027-02-28"}, ctx)).toEqual({hours:[]});
    await expect(worker["capital.review.restore.v1"]({from:"2026-12-28", was:null, expected:null}, ctx)).rejects.toMatchObject({code:"conflict"});
  });
});
