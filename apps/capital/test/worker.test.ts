import { describe, expect, it } from "vitest";
import type { WorkerCtx } from "@mini/sdk/worker";
import worker from "../src/worker";

function fake() {
  const store = new Map<string, unknown>();
  const calls: unknown[] = [];
  const ctx: WorkerCtx = {
    actor: { kind: "user" }, context: { workspace: "local:one" }, settings: {}, log() {},
    invoke: async () => { throw new Error("unexpected invoke"); },
    async cap(capability, op, args: any) {
      if (capability === "actions.invoke") { calls.push(args); return {} as any; }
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
    const backup = {version: 1, exportedAt: "original", extra: {nested: true}, hours: [{id:"a", unknown:{x:1}}], backlog: [], tasks: []};
    await worker["capital.backup.import.v1"]({backup, expectedWorkspace:"local:one"},ctx);
    expect(await worker["capital.backup.export.v1"]({},ctx)).toEqual({...backup, exportedAt: expect.any(String)});
    expect(await worker["capital.backup.import.v1"]({backup, expectedWorkspace:"local:one"},ctx)).toEqual({imported:{hours:0,backlog:0,tasks:0},skipped:{hours:1,backlog:0,tasks:0}});
  });
  it("merges partial backups repeatedly and preserves unknown fields through updates", async () => {
    const {ctx} = fake();
    const first = {version:1, hours:[], backlog:[{id:"b", title:"Old", custom:{nested:true}}], tasks:[{id:"t", title:"Task", future:42}]};
    const second = {version:1, hours:[{id:"h", extra:"yes"}], backlog:[{id:"b", title:"Ignored"}, {id:"c", title:"New"}], tasks:[]};
    await worker["capital.backup.import.v1"]({backup:first},ctx);
    expect(await worker["capital.backup.import.v1"]({backup:second},ctx)).toEqual({imported:{hours:1,backlog:1,tasks:0},skipped:{hours:0,backlog:1,tasks:0}});
    expect(await worker["capital.backup.import.v1"]({backup:second},ctx)).toEqual({imported:{hours:0,backlog:0,tasks:0},skipped:{hours:1,backlog:2,tasks:0}});
    await worker["capital.backlog.update.v1"]({id:"b",title:"Updated"},ctx);
    await worker["capital.task.update.v1"]({id:"t",status:"running"},ctx);
    const result = await worker["capital.backup.export.v1"]({},ctx) as typeof first & {exportedAt:string};
    expect(result.backlog.find(row => row.id === "b")).toMatchObject({title:"Updated",custom:{nested:true}});
    expect(result.tasks[0]).toMatchObject({status:"running",future:42});
    expect(Number.isFinite(Date.parse(result.exportedAt))).toBe(true);
    await worker["capital.task.update.v1"]({id:"t",status:"completed"},ctx);
    await expect(worker["capital.task.update.v1"]({id:"t",status:"invalid"},ctx)).rejects.toThrow(/Invalid status/);
  });
  it("sends only explicitly approved promotion fields", async () => {
    const {ctx,calls} = fake();
    await worker["capital.promote.teamboard.v1"]({title:"Share", notes:"Approved", score:5, focus:4, privateNotes:"secret", expectedWorkspace:"local:one"},ctx);
    expect(calls).toEqual([{action:"teamboard.task.create.v1",input:{title:"Share",notes:"Approved"}}]);
    await expect(worker["capital.promote.teamboard.v1"]({title:"Share",expectedWorkspace:"other"},ctx)).rejects.toThrow(/Workspace changed/);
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
});
