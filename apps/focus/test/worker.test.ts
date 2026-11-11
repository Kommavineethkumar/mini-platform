import { describe, it, expect, vi } from "vitest";
import type { WorkerCtx } from "@mini/sdk/worker";
import worker from "../src/worker";
function fake() {
 const store=new Map<string,unknown>();
 const ctx:WorkerCtx={actor:{kind:"user"},context:{workspace:"local:one"},settings:{},log(){},invoke:async()=>{throw new Error("unexpected")},async cap(cap,op,args: any):Promise<any>{ if(cap === "notify") return {}; if(op === "get") return {value:store.get(args.key)}; if(op === "set" || op === "setGuarded") {store.set(args.key,args.value);return {}; } throw new Error("unexpected"); }};
 return ctx;
}
describe("focus sessions",()=>{
 it("starts, pauses, resumes and completes a linked session",async()=>{vi.useFakeTimers();try{const c=fake(); await worker["focus.session.start.v1"]({minutes:25,title:"Private",linkedHourId:"h",expectedWorkspace:"local:one"},c); vi.advanceTimersByTime(60000); await worker["focus.session.pause.v1"]({},c); vi.advanceTimersByTime(60000); expect(await worker["focus.session.status.v1"]({},c)).toMatchObject({status:"paused",remainingSeconds:1440}); await worker["focus.session.resume.v1"]({},c); await worker["focus.session.complete.v1"]({},c); expect(await worker["focus.session.status.v1"]({},c)).toMatchObject({status:"idle",todayCount:1,session:{linkedHourId:"h",status:"completed"}}); }finally{vi.useRealTimers();}});
 it("rejects invalid duration and workspace and redacts the widget",async()=>{const c=fake(); await expect(worker["focus.session.start.v1"]({minutes:5},c)).rejects.toThrow(); await expect(worker["focus.session.start.v1"]({minutes:25,expectedWorkspace:"wrong"},c)).rejects.toThrow(); await worker["focus.session.start.v1"]({minutes:25,title:"Secret"},c); expect(JSON.stringify(await worker["focus.widget.active.v1"]({},c))).not.toContain("Secret");});
});
