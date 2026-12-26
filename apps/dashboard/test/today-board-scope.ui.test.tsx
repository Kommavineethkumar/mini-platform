// @vitest-environment happy-dom
import { afterAll, beforeAll, expect, it, vi } from "vitest";
import { render } from "preact";
import { act } from "preact/test-utils";
import { redactWidgetOutput } from "@mini/types/redaction";
import type { HostApi, HostWidget } from "../src/client";
import type { Doc, WidgetDecl } from "../src/core/types";
const h = vi.hoisted(() => ({
  context: { account: "alice-fixture", org: "org-fixture", workspace: "alice-fixture/ws-shared", project: "project-a" },
  listeners: new Map<string, Set<(x: unknown) => void>>(),
  host: null as unknown, doc: null as unknown, reads: [] as string[], write: vi.fn(), person: vi.fn(), open: vi.fn(),
}));
vi.mock("@mini/sdk", () => ({ mini: {
  ready: async () => ({}), settings: {}, audience: {}, handle: () => () => {}, ui: {}, onActive: () => () => {}, activeInterval: () => () => {},
  get context() { return h.context; },
  kv: { async get(key: string) { return key === "dashboard.v1" ? structuredClone(h.doc) : null; }, set: h.write, async list() { return []; } },
  on: (event: string, fn: (x: unknown) => void) => {
    const set = h.listeners.get(event) ?? new Set();
    h.listeners.set(event,set); set.add(fn); return () => set.delete(fn);
  },
  redactWidget: (d: unknown, privacy: string | undefined) => redactWidgetOutput(d, privacy, { surface: "dashboard" }),
} }));
vi.mock("../src/host", () => ({ createHost: () => h.host }));
vi.mock("../src/bridge", async (orig) => ({ ...(await orig<typeof import("../src/bridge")>()),
  createBridge: () => ({ onLibrary: () => {}, onStarted: () => () => {}, onDashWrite: () => () => {}, send: () => {} }),
}));
vi.mock("../src/startPublisher", () => ({watchStart: () => () => {}}));
vi.mock("../src/ui/Suggested", async (orig) => ({ ...(await orig<typeof import("../src/ui/Suggested")>()),
  watchSuggestions: () => {}, wireSuggestions: () => {},
}));
const due: WidgetDecl = {appId:"dev.mini.teamboard",appName:"Team Board",id:"due-soon",
  title:"Due soon",action:"teamboard.widget.due.v1",sizes:["s","m","l"],defaultSize:"m",refreshSec:300,privacy:"private"};
const doc: Doc = {v:1,items:[{id:"today-only",ref:{t:"builtin",id:"today"},size:"xl"}],customs:{},edited:true,seeded:[]};
const list = (): HostWidget => {
  const alpha = h.context.project === "project-a";
  const task = alpha ? { id: "tsk_alpha", title: "Project A fixture task" } : { id: "tsk_beta", title: "Project B fixture task" };
  return { status:"ok",updatedAt:Date.now(),data:{kind:"list",items:[{...task,open:{app:"dev.mini.teamboard",view:"main",params:{task:task.id}}}],footer:{text:"One due"}} };
};
const hosts: HostApi = {
  async widgets() { return {decls:[due],source:"widgets"}; },
  async actions() { return []; },
  async invokeRead() { return {}; },
  invokePerson:h.person,
  async activity() { return []; },
  async requests() { return {ok:true,requests:[]}; },
  async summary() { return { count:0,apps:[],sessions:null,source:"actions" }; },
  async policy() { return null; }, async orgConfig() { return {values:{}}; },
  async widgetRead(app, widget) {
    expect([app,widget]).toEqual(["dev.mini.teamboard","due-soon"]);
    h.reads.push(h.context.project);
    return list();
  },
  appIconUrl:()=>"",openView:h.open,toast:()=>{},async askAgent(){return "intent";},
};
h.doc=doc;h.host=hosts;
const emit=(kind:string,data?:unknown)=>{ for (const fn of h.listeners.get(kind) ?? []) fn(data); };
const settle=()=> act(async()=>{await vi.advanceTimersByTimeAsync(0);});
const button=(s: string)=>[...document.querySelectorAll<HTMLButtonElement>(".td-item")].find(x=>x.textContent?.includes(s));
const required=(s: string)=>{ const b = button(s); if (!b) throw new Error("Expected task row"); return b; };
const horizon = window as typeof window & { __dash?: { dispose: () => void } };
beforeAll(async()=>{
  vi.useFakeTimers({toFake:["Date","setTimeout","clearTimeout","setInterval","clearInterval"]});
  document.body.innerHTML='<div id="app"></div>';
  await import("../src/main");
  await vi.waitFor(async()=>{await settle();expect(button("Project A fixture task")).toBeTruthy();});
  await vi.advanceTimersByTimeAsync(500);
  h.write.mockClear(); // the boot-time layout normalization has already settled in the fake host
});
// The page is taken down before the test's window is: a frame it still waited for would otherwise come after it.
afterAll(async()=>{horizon.__dash?.dispose();await act(()=>render(null,document.getElementById("app")!));vi.clearAllTimers();vi.useRealTimers();});
it("keeps the current Board task across an ordinary parked change within one workspace",async()=>{
  expect(h.reads).toEqual(["project-a"]);
  await act(()=>required("Project A fixture task").click());
  expect(h.open).toHaveBeenCalledExactlyOnceWith({app:"dev.mini.teamboard",view:"main",params:{task:"tsk_alpha"}});
  h.open.mockClear();
  // A same-context resume must keep using the existing read without hiding the task.
  emit("visibility",false); await settle();
  emit("context",h.context);
  emit("visibility",true); await settle();
  expect(button("Project A fixture task")).toBeTruthy();
  expect(h.reads).toEqual(["project-a"]);

  emit("visibility",false);await settle();
  h.context={...h.context,project:"project-b"};
  emit("context",h.context);await vi.advanceTimersByTimeAsync(1000);
  emit("visibility",true);await settle();await settle();
  const staleOnNormalResume = !!button("Project A fixture task");
  expect(h.reads).toEqual(["project-a"]);
  expect(h.open).not.toHaveBeenCalled();
  // The ordinary dashboard Refresh button is a positive control, not an added read by the scope switch.
  const refresh = document.querySelector<HTMLButtonElement>('button[aria-label="Refresh all widgets"]');
  if (!refresh) throw new Error("Missing Dashboard Refresh");
  await act(()=>refresh.click());
  await vi.waitFor(async()=>{await settle();expect(button("Project B fixture task")).toBeTruthy();});
  expect(button("Project A fixture task")).toBeFalsy();
  await act(()=>required("Project B fixture task").click());
  expect(h.open).toHaveBeenCalledExactlyOnceWith({app:"dev.mini.teamboard",view:"main",params:{task:"tsk_beta"}});
  expect(h.reads).toEqual(["project-a","project-b"]);
  expect(h.person).not.toHaveBeenCalled();
  for (const args of h.write.mock.calls) expect(args).toEqual(["dashboard.v1",doc,h.context.workspace]);
  expect(staleOnNormalResume).toBe(false);
});
