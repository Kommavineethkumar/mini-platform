import { describe, it, expect, vi } from "vitest";
import type { WorkerCtx } from "@mini/sdk/worker";
import { parseActivityCall } from "@mini/sdk/activities";
import { watchBlockPress } from "../src/blockPress";
import worker from "../src/worker";
function fake(options: {legacy?: boolean; failGuard?: boolean} = {}) {
 const store=new Map<string,unknown>();
 const notifications: unknown[]=[];
 const ctx:WorkerCtx={actor:{kind:"user"},context:{workspace:"local:one"},settings:{},log(){},invoke:async()=>{throw new Error("unexpected")},async cap(cap,op,args: any):Promise<any>{ if(cap === "notify") { notifications.push(args); return {}; } if(op === "setGuarded" && options.legacy) throw new Error("Unknown capability op storage.kv/setGuarded"); if(op === "setGuarded" && options.failGuard) throw new Error("Workspace changed"); if(op === "compareExchange" && options.legacy) throw new Error("Unknown capability op storage.kv/compareExchange"); if(op === "compareExchange" && options.failGuard) throw new Error("Workspace changed"); if(op === "compareExchange") { const swapped=JSON.stringify(store.get(args.key)) === JSON.stringify(args.expected.value); if(swapped) store.set(args.key,args.replacement.value); return {swapped}; } if(op === "get") return {value:store.get(args.key)}; if(op === "set" || op === "setGuarded") {store.set(args.key,args.value);return {}; } throw new Error("unexpected"); }};
 return Object.assign(ctx,{store,notifications});
}
describe("focus sessions",()=>{
 it("starts, pauses, resumes and completes a linked session",async()=>{vi.useFakeTimers();try{const c=fake(); await worker["focus.session.start.v1"]({minutes:25,title:"Private",linkedHourId:"h",expectedWorkspace:"local:one"},c); vi.advanceTimersByTime(60000); await worker["focus.session.pause.v1"]({},c); vi.advanceTimersByTime(60000); expect(await worker["focus.session.status.v1"]({},c)).toMatchObject({status:"paused",remainingSeconds:1440}); await worker["focus.session.resume.v1"]({},c); await worker["focus.session.complete.v1"]({},c); expect(await worker["focus.session.status.v1"]({},c)).toMatchObject({status:"idle",todayCount:1,session:{linkedHourId:"h",status:"completed"}}); }finally{vi.useRealTimers();}});
 it("rejects invalid duration and workspace and redacts the widget",async()=>{const c=fake(); await expect(worker["focus.session.start.v1"]({minutes:5},c)).rejects.toThrow(); await expect(worker["focus.session.start.v1"]({minutes:25,expectedWorkspace:"wrong"},c)).rejects.toThrow(); await worker["focus.session.start.v1"]({minutes:25,title:"Secret"},c); expect(JSON.stringify(await worker["focus.widget.active.v1"]({},c))).not.toContain("Secret");});
 it("starts a session with the requested duration",async()=>{const c=fake(); expect(await worker["focus.session.start.v1"]({minutes:50},c)).toMatchObject({session:{durationMin:50,status:"active"}});});
 // A designed refusal, not a crash: the `conflict` code makes the host answer 409 with this message instead of a 500.
 it("rejects a second active session",async()=>{const c=fake(); await worker["focus.session.start.v1"]({},c); await expect(worker["focus.session.start.v1"]({},c)).rejects.toMatchObject({code:"conflict",message:"A focus block is already active"});});
 it("preserves paused time",async()=>{vi.useFakeTimers();try{const c=fake();await worker["focus.session.start.v1"]({},c);vi.advanceTimersByTime(60000);await worker["focus.session.pause.v1"]({},c);vi.advanceTimersByTime(60000);expect(await worker["focus.session.status.v1"]({},c)).toMatchObject({status:"paused",remainingSeconds:1440});}finally{vi.useRealTimers();}});
 it("resumes with the remaining duration",async()=>{vi.useFakeTimers();try{const c=fake();await worker["focus.session.start.v1"]({},c);vi.advanceTimersByTime(60000);await worker["focus.session.pause.v1"]({},c);vi.advanceTimersByTime(60000);await worker["focus.session.resume.v1"]({},c);expect(await worker["focus.session.status.v1"]({},c)).toMatchObject({status:"active",remainingSeconds:1440});}finally{vi.useRealTimers();}});
 it("completes expired sessions during a headless status check",async()=>{vi.useFakeTimers();try{const c=fake();await worker["focus.session.start.v1"]({minutes:15},c);vi.advanceTimersByTime(900000);expect(await worker["focus.session.status.v1"]({},c)).toMatchObject({status:"idle",todayCount:1,session:{status:"completed",notifiedAt:expect.any(String)}});}finally{vi.useRealTimers();}});
 it("notifies and counts an expired session only once across concurrent checks",async()=>{vi.useFakeTimers();try{const c=fake();await worker["focus.session.start.v1"]({minutes:15},c);vi.advanceTimersByTime(900000);await Promise.all([worker["focus.session.status.v1"]({},c),worker["focus.session.status.v1"]({},c)]);await worker["focus.session.status.v1"]({},c);expect(c.notifications.filter((n)=>(n as { final?: { title?: string } }).final?.title === "Focus block complete")).toHaveLength(1);expect(await worker["focus.session.status.v1"]({},c)).toMatchObject({todayCount:1});}finally{vi.useRealTimers();}});
 it("saves and lists custom presets",async()=>{const c=fake();const presets=[{title:"Writing",minutes:35}];await worker["focus.presets.save.v1"]({presets},c);expect(await worker["focus.presets.list.v1"]({},c)).toEqual({presets});});
 it("rejects invalid custom presets",async()=>{await expect(worker["focus.presets.save.v1"]({presets:[{title:"Short",minutes:2}]},fake())).rejects.toThrow("Invalid presets");});
 it("falls back when guarded storage is unsupported",async()=>{const c=fake({legacy:true});await worker["focus.session.start.v1"]({expectedWorkspace:"local:one"},c);expect(c.store.has("focus.session")).toBe(true);});
 it("does not fall back on a guarded storage failure",async()=>{const c=fake({failGuard:true});await expect(worker["focus.session.start.v1"]({expectedWorkspace:"local:one"},c)).rejects.toThrow("Workspace changed");expect(c.store.has("focus.session")).toBe(false);});
 it("cancels a session without a completion notification",async()=>{const c=fake();await worker["focus.session.start.v1"]({},c);await worker["focus.session.cancel.v1"]({},c);expect(await worker["focus.session.status.v1"]({},c)).toMatchObject({session:{status:"cancelled"},todayCount:0});expect(c.notifications.filter((n)=>(n as { final?: { title?: string } }).final?.title === "Focus block complete")).toHaveLength(0);expect(c.notifications.at(-1)).toEqual({op:"end",id:"block",dismissAfterMs:0});});
 it("shows the time left as a live entry with its buttons, and follows a pause, more time and a resume",async()=>{vi.useFakeTimers();try{
  const c=fake(), T0=Date.now(), min=60000;
  await worker["focus.session.start.v1"]({minutes:25,title:"Resignation letter"},c);
  expect(c.notifications.at(-1)).toMatchObject({op:"start",id:"block",kind:"timer",title:"Focus",endsAt:T0+25*min,actions:[{id:"pause",label:"Pause"},{id:"more",label:"Add 5 min"}]});
  vi.advanceTimersByTime(5*min);
  await worker["focus.session.pause.v1"]({},c);
  expect(c.notifications.at(-1)).toMatchObject({op:"update",id:"block",title:"Focus is paused",subtitle:"20 min left",endsAt:null,compact:{text:"Paused"},actions:[{id:"resume",label:"Resume"}]});
  await worker["focus.session.extend.v1"]({},c);
  expect(c.notifications.at(-1)).toMatchObject({op:"update",title:"Focus is paused",subtitle:"25 min left"});
  await worker["focus.session.resume.v1"]({},c);
  expect(c.notifications.at(-1)).toMatchObject({op:"update",title:"Focus",endsAt:T0+30*min,compact:null});
  await worker["focus.session.complete.v1"]({},c);
  expect(c.notifications.at(-1)).toMatchObject({op:"end",id:"block",final:{title:"Focus block complete",subtitle:"5 min"}});
  for (const n of c.notifications) expect(parseActivityCall(n)).toMatchObject({ok:true,ignored:[]});
  expect(JSON.stringify(c.notifications)).not.toContain("Resignation");
 }finally{vi.useRealTimers();}});
 it("offers no more time once a block is as long as it may be",async()=>{const c=fake();await worker["focus.session.start.v1"]({minutes:180},c);expect(c.notifications.at(-1)).toMatchObject({actions:[{id:"pause",label:"Pause"}]});});
 it("writes the old line on a Mini without live entries, in the words Mini reads",async()=>{vi.useFakeTimers();try{const c=fake();const cap=c.cap.bind(c);c.cap=(async(id:string,op:string,args:unknown)=>{if(op === "activity") throw new Error("Unknown capability op notify/activity");return cap(id,op,args as never);}) as typeof c.cap;await worker["focus.session.start.v1"]({minutes:25},c);expect(c.notifications.at(-1)).toEqual({state:"working",text:"Focus · 25m left"});vi.advanceTimersByTime(5*60000);await worker["focus.session.pause.v1"]({},c);expect(c.notifications.at(-1)).toEqual({state:"working",text:"Focus · paused"});await worker["focus.session.resume.v1"]({},c);expect(c.notifications.at(-1)).toEqual({state:"working",text:"Focus · 20m left"});await worker["focus.session.cancel.v1"]({},c);expect(c.notifications.at(-1)).toEqual({state:"rest",text:""});}finally{vi.useRealTimers();}});
 it("runs a press on the entry as the same action the app has, and says a refusal",async()=>{
  let press:((e:{id:string;action:string})=>unknown)|undefined;const run=vi.fn(async(_a:string)=>({})),say=vi.fn();
  watchBlockPress({activities:{onAction:(f:never)=>{press=f;return ()=>{};}}} as never,run,say);
  for (const action of ["pause","resume","more","constructor"]) press?.({id:"block",action});
  press?.({id:"other",action:"pause"});
  expect(run.mock.calls.map((x)=>x[0])).toEqual(["focus.session.pause.v1","focus.session.resume.v1","focus.session.extend.v1"]);
  run.mockRejectedValueOnce(new Error("A focus block can be at most 180 minutes long."));
  press?.({id:"block",action:"more"});
  await vi.waitFor(()=>expect(say).toHaveBeenCalledWith("A focus block can be at most 180 minutes long."));
 });
});

describe("a block that ran out while Mini was closed", () => {
  it("counts on the day it ended, not on the day Mini was opened again", async () => {
    vi.useFakeTimers();
    try {
      // Friday 5:00 PM, and then nothing until Monday 9:00 AM.
      vi.setSystemTime(new Date(2026, 5, 5, 17));
      const c = fake();
      await worker["focus.session.start.v1"]({ minutes: 50, title: "Spec" }, c);
      vi.setSystemTime(new Date(2026, 5, 8, 9));
      expect(await worker["focus.session.status.v1"]({}, c)).toMatchObject({ status: "idle", todayCount: 0, session: { status: "completed" } });
      const { digests } = await worker["focus.digest.list.v1"]({}, c) as { digests: { completedAt: string; focusedMin: number }[] };
      expect(digests).toMatchObject([{ completedAt: new Date(2026, 5, 5, 17, 50).toISOString(), focusedMin: 50 }]);
      const { days } = await worker["focus.session.digest.v1"]({}, c) as { days: { date: string; focusedMinutes: number }[] };
      expect(days.filter((d) => d.focusedMinutes > 0)).toEqual([{ date: "2026-06-05", completed: 1, focusedMinutes: 50 }]);
    } finally { vi.useRealTimers(); }
  });
});

describe("a paused block that is finished later", () => {
  type Digests = { digests: { completedAt: string; focusedMin: number }[] };
  it("counts on the day it was paused, also when it was given more time meanwhile", async () => {
    vi.useFakeTimers();
    try {
      // New Year's Eve, paused after 40 minutes and finished the next morning.
      vi.setSystemTime(new Date(2026, 11, 31, 17));
      const c = fake();
      await worker["focus.session.start.v1"]({ minutes: 50, title: "Spec" }, c);
      vi.setSystemTime(new Date(2026, 11, 31, 17, 40));
      await worker["focus.session.pause.v1"]({}, c);
      await worker["focus.session.extend.v1"]({ minutes: 5 }, c);
      vi.setSystemTime(new Date(2027, 0, 1, 9));
      await worker["focus.session.complete.v1"]({}, c);
      expect(c.store.get("focus.session")).toMatchObject({ status: "completed", completedAt: new Date(2027, 0, 1, 9).toISOString() });
      expect((await worker["focus.digest.list.v1"]({}, c) as Digests).digests).toMatchObject([{ completedAt: new Date(2026, 11, 31, 17, 40).toISOString(), focusedMin: 40 }]);
      const { days } = await worker["focus.session.digest.v1"]({}, c) as { days: { date: string; focusedMinutes: number }[] };
      expect(days.filter((d) => d.focusedMinutes > 0)).toEqual([{ date: "2026-12-31", completed: 1, focusedMinutes: 40 }]);
      expect(await worker["focus.session.status.v1"]({}, c)).toMatchObject({ todayCount: 0 });
    } finally { vi.useRealTimers(); }
  });

  it("goes by the end it had when an older Focus paused it, and by now once it has gone on", async () => {
    vi.useFakeTimers();
    try {
      vi.setSystemTime(new Date(2026, 11, 30, 17));
      const c = fake();
      await worker["focus.session.start.v1"]({ minutes: 50 }, c);
      vi.setSystemTime(new Date(2026, 11, 30, 17, 40));
      await worker["focus.session.pause.v1"]({}, c);
      const { pausedAt: _new, ...old } = c.store.get("focus.session") as Record<string, unknown>;
      c.store.set("focus.session", old);
      vi.setSystemTime(new Date(2026, 11, 31, 9));
      await worker["focus.session.complete.v1"]({}, c);
      await worker["focus.session.start.v1"]({ minutes: 50 }, c);
      await worker["focus.session.pause.v1"]({}, c);
      vi.setSystemTime(new Date(2027, 0, 1, 9));
      await worker["focus.session.resume.v1"]({}, c);
      vi.setSystemTime(new Date(2027, 0, 1, 9, 10));
      await worker["focus.session.complete.v1"]({}, c);
      expect((await worker["focus.digest.list.v1"]({}, c) as Digests).digests.map((d) => d.completedAt)).toEqual([new Date(2027, 0, 1, 9, 10), new Date(2026, 11, 30, 17, 40)].map((d) => d.toISOString()));
    } finally { vi.useRealTimers(); }
  });
});

describe("more time for a block", () => {
  it("counts the added minutes when the block ends, and asks to be woken at the new end", async () => {
    vi.useFakeTimers();
    try {
      const c = fake();
      await worker["focus.session.start.v1"]({ minutes: 15 }, c);
      await worker["focus.session.extend.v1"]({ minutes: 5 }, c);
      vi.advanceTimersByTime(15 * 60_000);
      expect(await worker["focus.session.status.v1"]({}, c)).toMatchObject({ status: "active", remainingSeconds: 300 });
      vi.advanceTimersByTime(5 * 60_000);
      expect(await worker["focus.session.status.v1"]({}, c)).toMatchObject({ status: "idle", todayCount: 1, lastDigest: { plannedMin: 20, focusedMin: 20 } });
    } finally { vi.useRealTimers(); }
  });

  it("refuses with no block on, a number it cannot use, a block that would be too long, and a timer that changed", async () => {
    const c = fake();
    await expect(worker["focus.session.extend.v1"]({}, c)).rejects.toThrow("No active focus block");
    await worker["focus.session.start.v1"]({ minutes: 178 }, c);
    for (const minutes of [0, 2.5, 61, "5"]) await expect(worker["focus.session.extend.v1"]({ minutes }, c)).rejects.toThrow("Minutes must be between 1 and 60.");
    await expect(worker["focus.session.extend.v1"]({}, c)).rejects.toMatchObject({ code: "conflict", message: "A focus block can be at most 180 minutes long." });
    await expect(worker["focus.session.extend.v1"]({ minutes: 1, expectedTimer: { startedAt: "x" } }, c)).rejects.toMatchObject({ code: "conflict" });
    await expect(worker["focus.session.extend.v1"]({ minutes: 1, expectedWorkspace: "local:two" }, c)).rejects.toThrow("Workspace changed; reopen Focus.");
  });
});

it("renames only the block that is on, with the way back", async () => {
  const c = fake(), rename = worker["focus.session.rename.v1"];
  await expect(rename({ title: "Spec" }, c)).rejects.toThrow("No active focus block");
  await worker["focus.session.start.v1"]({ title: "Deep block", linkedTaskId: "t1" }, c);
  await expect(rename({}, c)).rejects.toMatchObject({ code: "invalid_input" });
  await expect(rename({ title: "Spec", expectedTimer: { startedAt: "x" } }, c)).rejects.toMatchObject({ code: "conflict" });
  await expect(rename({ title: "Spec", expectedWorkspace: "local:two" }, c)).rejects.toThrow("Workspace changed; reopen Focus.");
  const done = await rename({ title: " Spec\nfor Ana " }, c) as { undo: { action: string; input: Record<string, unknown>; title: string } };
  expect(c.store.get("focus.session")).toMatchObject({ title: "Spec for Ana", linkedTaskId: "t1", status: "active" });
  expect(done.undo).toMatchObject({ action: "focus.session.rename.v1", title: "Name it “Deep block” again" });
  await rename(done.undo.input, c);
  expect(c.store.get("focus.session")).toMatchObject({ title: "Deep block" });
});

it("claims an idle Focus session once across concurrent worker callers", async () => {
  const c = fake();
  const start = worker["focus.session.start.v1"];
  const results = await Promise.allSettled([
    start({ title: "First view's plan", minutes: 25, expectedWorkspace: "local:one" }, c),
    start({ title: "Second view's plan", minutes: 50, expectedWorkspace: "local:one" }, c),
  ]);
  expect(results.filter(r => r.status === "fulfilled")).toHaveLength(1);
  expect(results.filter(r => r.status === "rejected")).toEqual([
    { status: "rejected", reason: expect.objectContaining({ code: "conflict", message: "A focus block is already active" }) },
  ]);
  const winner = results.find(r => r.status === "fulfilled");
  expect(c.store.get("focus.session")).toEqual((winner?.value as { session: unknown } | undefined)?.session);
  expect(c.notifications).toHaveLength(1);
});

it.each(["pause", "resume", "cancel"] as const)("does not apply a delayed %s to a replaced Focus block", async (action) => {
  const c = fake();
  await worker["focus.session.start.v1"]({ title: "Old block" }, c);
  if (action === "resume") await worker["focus.session.pause.v1"]({}, c);
  const newer = {
    title: "New block", startedAt: new Date(Date.now() + 1000).toISOString(),
    endsAt: new Date(Date.now() + 26 * 60000).toISOString(), durationMin: 25, status: "active",
  };
  const original = c.cap.bind(c);
  let replaced = false;
  const spy = vi.spyOn(c, "cap").mockImplementation(async (id, op, args) => {
    const snapshot = await original(id, op, args);
    if (!replaced && id === "storage.kv" && op === "get" && (args as { key?: string }).key === "focus.session") {
      c.store.set("focus.session", newer);
      replaced = true;
    }
    return snapshot;
  });
  await expect(worker[`focus.session.${action}.v1`]({ expectedWorkspace: "local:one" }, c))
    .rejects.toMatchObject({ code: "conflict", message: "The focus block changed. Check the timer and try again." });
  expect(replaced).toBe(true);
  expect(c.store.get("focus.session")).toEqual(newer);
  expect(spy.mock.calls.filter(([id]) => id === "schedule" || id === "notify")).toHaveLength(0);
});

it.each(["pause", "resume", "cancel", "complete"] as const)("refuses %s from a view still showing a replaced block", async (action) => {
  const c = fake();
  await worker["focus.session.start.v1"]({ title: "Same title" }, c);
  if (action === "resume") await worker["focus.session.pause.v1"]({}, c);
  const reviewed = c.store.get("focus.session") as { startedAt: string; endsAt: string; status: string; remainingMs?: number };
  const newer = { ...reviewed, startedAt: new Date(Date.parse(reviewed.startedAt) + 1).toISOString() };
  c.store.set("focus.session", newer);
  const spy = vi.spyOn(c, "cap");
  await expect(worker[`focus.session.${action}.v1`]({ expectedWorkspace: "local:one",
    expectedTimer: { startedAt: reviewed.startedAt, endsAt: reviewed.endsAt, status: reviewed.status, remainingMs: reviewed.remainingMs } }, c))
    .rejects.toMatchObject({ code: "conflict", message: "The focus block changed. Check the timer and try again." });
  expect(c.store.get("focus.session")).toEqual(newer);
  expect(spy.mock.calls.filter(([id, op]) => id === "schedule" || id === "notify" || op === "compareExchange")).toHaveLength(0);
});

it("lets only one preset list change win if two views loaded the same list", async () => {
  const c = fake();
  const { presets: reviewed } = await worker["focus.presets.list.v1"]({}, c) as { presets: { title: string; minutes: number }[] };
  const first = { title: "First window", minutes: 35 }, second = { title: "Second window", minutes: 55 };
  const save = worker["focus.presets.save.v1"];
  const results = await Promise.allSettled([
    save({ presets: [...reviewed, first], expectedPresets: reviewed, expectedWorkspace: "local:one" }, c),
    save({ presets: [...reviewed, second], expectedPresets: reviewed, expectedWorkspace: "local:one" }, c),
  ]);
  expect(results.map(r => r.status)).toEqual(["fulfilled", "rejected"]);
  expect(results[1]).toMatchObject({ reason: { code: "conflict" } });
  expect(c.store.get("focus.presets")).toEqual([...reviewed, first]);
  const { presets: rebased } = await worker["focus.presets.list.v1"]({}, c) as { presets: unknown[] };
  await save({ presets: [...rebased, second], expectedPresets: rebased, expectedWorkspace: "local:one" }, c);
  expect(c.store.get("focus.presets")).toEqual([...reviewed, first, second]);
});

it("does not overwrite newer presets or fall back to an unguarded write", async () => {
  const c = fake({ legacy: true });
  const original = [{ title: "Saved elsewhere", minutes: 30 }];
  c.store.set("focus.presets", original);
  const save = worker["focus.presets.save.v1"];
  await expect(save({ presets: [], expectedPresets: [], expectedWorkspace: "local:one" }, c)).rejects.toMatchObject({ code: "conflict" });
  await expect(save({ presets: [], expectedPresets: original, expectedWorkspace: "local:one" }, c)).rejects.toThrow(/Update Mini/);
  expect(c.store.get("focus.presets")).toEqual(original);
});

describe("another end for a block, before a meeting", () => {
  it("ends a running block sooner, keeps the minutes really focused, and moves its alarm", async () => {
    vi.useFakeTimers({ now: new Date("2026-06-03T10:17:40Z") });
    try {
      const c = fake(), alarms: Record<string, unknown>[] = [], cap = c.cap.bind(c);
      c.cap = (async (id: string, op: string, args: Record<string, unknown>) => { if (id === "schedule" && op === "set") alarms.push(args); return id === "schedule" ? {} : cap(id, op, args); }) as typeof c.cap;
      const started = await worker["focus.session.start.v1"]({ title: "Spec", minutes: 50 }, c) as { session: { startedAt: string; endsAt: string; status: string } };
      vi.advanceTimersByTime(12 * 60_000);
      const { startedAt, endsAt, status } = started.session;
      const r = await worker["focus.session.extend.v1"]({ endsAt: "2026-06-03T10:55:00Z", expectedTimer: { startedAt, endsAt, status }, expectedWorkspace: "local:one" }, c) as { undo: { action: string; input: Record<string, unknown>; title: string } };
      expect(await worker["focus.session.status.v1"]({}, c)).toMatchObject({ status: "active", remainingSeconds: 25 * 60 + 20, session: { startedAt, endsAt: "2026-06-03T10:55:00.000Z", durationMin: 37 } });
      expect(alarms.at(-1)).toMatchObject({ every: 26, input: { startedAt, endsAt: "2026-06-03T10:55:00.000Z" } });
      expect(r.undo).toMatchObject({ action: "focus.session.extend.v1", title: "End “Spec” when it would have ended before", input: { endsAt } });
      // The way back, then the same end again.
      await worker["focus.session.extend.v1"](r.undo.input, c);
      expect(await worker["focus.session.status.v1"]({}, c)).toMatchObject({ session: { endsAt, durationMin: 50 } });
      await worker["focus.session.extend.v1"]({ endsAt: "2026-06-03T10:55:00Z" }, c);
      vi.advanceTimersByTime(26 * 60_000);
      expect(await worker["focus.session.status.v1"]({}, c)).toMatchObject({ status: "idle", lastDigest: { plannedMin: 37, focusedMin: 37 } });
    } finally { vi.useRealTimers(); }
  });

  it("refuses a time that is no time, too near, too far, both ways at once, while paused, and for a timer that changed", async () => {
    vi.useFakeTimers({ now: new Date("2026-06-03T10:00:00Z") });
    try {
      const c = fake(), end = worker["focus.session.extend.v1"];
      await expect(end({ endsAt: "2026-06-03T10:20:00Z" }, c)).rejects.toThrow("No active focus block");
      await worker["focus.session.start.v1"]({ minutes: 50 }, c);
      await expect(end({ endsAt: "tomorrow" }, c)).rejects.toMatchObject({ code: "invalid_input" });
      await expect(end({ endsAt: 12 }, c)).rejects.toMatchObject({ code: "invalid_input" });
      await expect(end({ endsAt: "2026-06-03T10:20:00Z", minutes: 5 }, c)).rejects.toMatchObject({ code: "invalid_input" });
      await expect(end({ endsAt: "2026-06-03T10:00:30Z" }, c)).rejects.toMatchObject({ code: "conflict" });
      await expect(end({ endsAt: "2026-06-03T09:00:00Z" }, c)).rejects.toMatchObject({ code: "conflict", message: "That time has passed, so the block stays as it is." });
      await expect(end({ endsAt: "2026-06-03T13:30:00Z" }, c)).rejects.toThrow("at most 180 minutes long");
      await expect(end({ endsAt: "2026-06-03T10:20:00Z", expectedTimer: { startedAt: "x" } }, c)).rejects.toMatchObject({ code: "conflict" });
      await expect(end({ endsAt: "2026-06-03T10:20:00Z", expectedWorkspace: "local:two" }, c)).rejects.toThrow("Workspace changed; reopen Focus.");
      await worker["focus.session.pause.v1"]({}, c);
      await expect(end({ endsAt: "2026-06-03T10:20:00Z" }, c)).rejects.toThrow("Resume the block first, then choose when it ends.");
      expect(await worker["focus.session.status.v1"]({}, c)).toMatchObject({ status: "paused", session: { durationMin: 50 } });
    } finally { vi.useRealTimers(); }
  });
});
