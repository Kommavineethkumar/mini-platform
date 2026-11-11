import { defineWorker, type WorkerCtx } from "@mini/sdk/worker";

type Input = Record<string, unknown>;
type Action = { input: Input; output: unknown };
type Actions = Record<"focus.session.start.v1" | "focus.session.status.v1" | "focus.session.pause.v1" | "focus.session.resume.v1" | "focus.session.complete.v1" | "focus.session.cancel.v1" | "focus.presets.list.v1" | "focus.presets.save.v1" | "focus.widget.active.v1", Action>;
type Session = { title: string; linkedHourId?: string; category?: string; startedAt: string; endsAt: string; durationMin: number; status: "active" | "paused" | "completed" | "cancelled"; remainingMs?: number; completedAt?: string; notifiedAt?: string };
const defaults = [{minutes:25,title:"Deep block"},{minutes:50,title:"Maker hour"},{minutes:60,title:"Capital hour"},{minutes:15,title:"Quick finish"}];
function guard(i: Input, c: WorkerCtx) { if (i.expectedWorkspace !== undefined && i.expectedWorkspace !== c.context.workspace) throw new Error("Workspace changed; reopen Focus."); }
async function get<T>(c: WorkerCtx, key: string): Promise<T | undefined> { return (await c.cap<{value?: T}>("storage.kv", "get", {key}))?.value; }
async function set(c: WorkerCtx, key: string, value: unknown, i: Input) {
  guard(i,c);
  if (i.expectedWorkspace === undefined) return c.cap("storage.kv", "set", {key,value});
  try { return await c.cap("storage.kv", "setGuarded", {key,value,expectedWorkspace:i.expectedWorkspace}); }
  catch (e) { if (!(e instanceof Error) || !/Unknown capability op storage\.kv\/setGuarded/i.test(e.message)) throw e; guard(i,c); return c.cap("storage.kv", "set", {key,value}); }
}
function remaining(s: Session) { return Math.max(0, s.status === "paused" ? s.remainingMs ?? 0 : Date.parse(s.endsAt) - Date.now()); }
async function finish(c: WorkerCtx, s: Session, i: Input) {
 const now = new Date().toISOString();
 const next: Session = {...s, status:"completed", completedAt:now, notifiedAt:now};
 guard(i,c);
 try {
  const result=await c.cap<{swapped:boolean}>("storage.kv","compareExchange",{key:"focus.session",expected:{present:true,value:s},replacement:{present:true,value:next},expectedWorkspace:c.context.workspace});
  if (!result.swapped) return undefined;
 } catch(e) {
  if (!(e instanceof Error) || !/Unknown capability op storage\.kv\/compareExchange/i.test(e.message)) throw e;
  await set(c,"focus.session",next,i);
 }
 const k=`focus.count.${new Date().toLocaleDateString()}`;
 await set(c,k,(await get<number>(c,k) ?? 0)+1,i);
 await c.cap("notify","island",{state:"done",text:"Focus block complete"}).catch(()=>{});
 return next;
}
async function status(c: WorkerCtx, completeExpired = true) {
 let session = await get<Session>(c,"focus.session");
 if (completeExpired && session?.status === "active" && remaining(session) === 0) {
  await finish(c,session,{expectedWorkspace:c.context.workspace});
  session = await get<Session>(c,"focus.session");
 }
 const ms = session && (session.status === "active" || session.status === "paused") ? remaining(session) : 0;
 const active = !!session && (session.status === "active" || session.status === "paused") && ms > 0;
 const today = new Date().toLocaleDateString();
 const count = await get<number>(c,`focus.count.${today}`) ?? 0;
 return {status: active ? session!.status : "idle", session, remainingSeconds:Math.ceil(ms/1000), progress:session ? Math.min(1,Math.max(0,1-ms/(session.durationMin*60000))) : 0, todayCount:count};
}
async function update(i: Input,c: WorkerCtx, op: "pause"|"resume"|"complete"|"cancel") {
 guard(i,c); const s=await get<Session>(c,"focus.session"); if (!s || (s.status !== "active" && s.status !== "paused")) throw new Error("No active focus block");
 const ms=remaining(s); let next: Session;
 if(op === "pause") { if(s.status !== "active" || !ms) throw new Error("Cannot pause this block"); next={...s,status:"paused",remainingMs:ms}; }
 else if(op === "resume") { if(s.status !== "paused") throw new Error("Block is not paused"); next={...s,status:"active",endsAt:new Date(Date.now()+ms).toISOString(),remainingMs:undefined}; }
 else if(op === "complete") { const session=await finish(c,s,i); if(!session) throw new Error("Focus block changed; try again"); return {session}; }
 else { next={...s,status:"cancelled",completedAt:new Date().toISOString()}; }
 await set(c,"focus.session",next,i);
 return {session:next};
}
export default defineWorker<Actions>({
 async "focus.session.start.v1"(i,c) { guard(i,c); const minutes=i.minutes === undefined ? 25 : i.minutes; if(typeof minutes !== "number" || !Number.isInteger(minutes) || minutes<15 || minutes>180) throw new Error("Minutes must be between 15 and 180"); const current=await status(c); if(current.status !== "idle") throw new Error("A focus block is already active"); const now=Date.now(); const session:Session={title:typeof i.title === "string" ? i.title : "", ...(typeof i.linkedHourId === "string" && i.linkedHourId ? {linkedHourId:i.linkedHourId}:{}), ...(typeof i.category === "string" ? {category:i.category}:{}),startedAt:new Date(now).toISOString(),endsAt:new Date(now+minutes*60000).toISOString(),durationMin:minutes,status:"active"}; await set(c,"focus.session",session,i); await c.cap("notify","island",{state:"working",text:`Focus · ${minutes}m left`}).catch(()=>{}); return {session}; },
 async "focus.session.status.v1"(_i,c) { return status(c); },
 async "focus.session.pause.v1"(i,c) { return update(i,c,"pause"); },
 async "focus.session.resume.v1"(i,c) { return update(i,c,"resume"); },
 async "focus.session.complete.v1"(i,c) { return update(i,c,"complete"); },
 async "focus.session.cancel.v1"(i,c) { return update(i,c,"cancel"); },
 async "focus.presets.list.v1"(_i,c) { return {presets:await get(c,"focus.presets") ?? defaults}; },
 async "focus.presets.save.v1"(i,c) { if(!Array.isArray(i.presets) || !i.presets.every(p=>p && typeof p.title === "string" && Number.isInteger(p.minutes) && p.minutes>=15 && p.minutes<=180)) throw new Error("Invalid presets"); await set(c,"focus.presets",i.presets,i); return {presets:i.presets}; },
 async "focus.widget.active.v1"(_i,c) { const s=await status(c,false); return {kind:"markdown",title:"Focus",markdown:s.status === "idle" ? "Focus · Idle" : `Focus · ${Math.ceil(s.remainingSeconds/60)}m left`,private:true}; },
});
