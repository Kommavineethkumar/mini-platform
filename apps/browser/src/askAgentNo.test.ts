// Labs, Ask from where it asked, round forty-one: when the agent says no to a permission on its own tab, the no is left behind for
// the person (core/agentNo.ts), with where it asked from, until the tab's page changes. It only shows: the answer the engine gets
// and what the agent may answer are unchanged. Against the same fake host.webview as prompts.agent.test.ts.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { createHost } from "./test-support/blockingHost";

const store = new Map<string, unknown>();
type Host = ReturnType<typeof createHost>;
type Handler = (i: unknown) => Promise<unknown>;
const holder: { H: Host } = { H: createHost("webkit") };
const wv = new Proxy({} as Host["wv"], { get: (_t, k) => holder.H.wv[k as keyof Host["wv"]] });
const handlers = new Map<string, Handler>();
const cap = vi.fn(async (..._a: unknown[]): Promise<unknown> => ({}));
const must = <T,>(v: T | null | undefined, what = "value"): T => { if (v == null) throw new Error(`missing ${what}`); return v; };

vi.mock("./webview", () => ({ wv }));
vi.mock("./mini", () => ({
  standalone: false, isVisible: () => true,
  iframeRect: async () => ({ x: 0, y: 0, w: 900, h: 700 }), refreshRect: async () => ({ x: 0, y: 0, w: 900, h: 700 }),
  hostRole: async () => null, viewId: () => "main", viewInstance: () => "i1", viewParams: () => ({}),
  ready: async () => ({ view: { id: "main", instance: "i1", slot: "pane" }, settings: {} }),
  mini: {
    app: { id: "dev.mini.browser" }, handle: (a: string, f: Handler) => handlers.set(a, f), on: () => () => {},
    kv: { get: async (k: string) => store.get(k), set: async (k: string, v: unknown) => { store.set(k, JSON.parse(JSON.stringify(v))); }, delete: async (k: string) => { store.delete(k); }, list: async () => [] },
    ui: { toast: vi.fn(), openView: vi.fn() }, cap, vault: { list: async () => [] },
  },
}));

const P = await import("./pages");
const S = await import("./state");
const A = await import("./agent");
const Auto = await import("./automation");
const Acc = await import("./access");
const Live = await import("./live");
const Reg = await import("./engines/registry");
const PA = await import("./agentPrompts");
const W = await import("./askWhere");
const AE = await import("./askEarly");

const page = () => ({
  url: "https://meet.example/room", title: "Room", documentId: "d1", truncated: false,
  frames: [{ frameId: "main", url: "https://meet.example/room", origin: "https://meet.example", crossOrigin: false }],
  nodes: [{ ref: "e1", role: "button", name: "Join with camera" }],
});
const call = (a: string, i: unknown = {}) => must(handlers.get(a), `handler ${a}`)(i);
const agentTab = () => must(S.tabs.value.tabs.find((t) => t.agent), "agent tab");
const H = () => holder.H;
const tick = () => new Promise((r) => setTimeout(r, 0));

let stop: (() => void)[] = [];
async function boot(on: boolean) {
  for (const s of stop) s();
  stop = [];
  store.clear(); handlers.clear();
  holder.H = createHost("webkit", { scriptTimeoutMs: 5000 });
  holder.H.setPage(page());
  for (const id of Object.keys(P.pages.value)) await P.closePage(id);
  S.settings.value = { ...S.settings.value, labsAskWhere: on };
  S.tabs.value = { tabs: [], groups: [], activeId: null, rev: 0 };
  P.mode.value = "unknown"; P.visible.value = true; P.cover.value = false;
  Reg.engines.value = []; Reg.currentEngine.value = undefined;
  Live.prompts.value = []; Live.agentSteps.value = {}; Live.clearPermits();
  W.agentNoes.value = [];
  Acc.revokeAccess(); Acc.accessRequests.value = [];
  Object.assign(Auto.tuning, { overlayLeadMs: 0, graceMs: 5, pollMs: 5, quietMs: 40 });
  PA.promptTuning.dialogGraceMs = 60;
  const el = document.createElement("div");
  el.getBoundingClientRect = () => ({ left: 0, top: 0, width: 900, height: 600, right: 900, bottom: 600 }) as DOMRect;
  P.setContainer(el);
  stop = P.startPageEffects();
  A.registerAgentActions();
  await call("browser.navigate.v1", { url: "https://meet.example/room" });
  return agentTab();
}
afterEach(() => { AE.resetAskEarlyForTests(); });

describe("the agent's no on its own tab, with the switch on", () => {
  beforeEach(async () => { await boot(true); });

  it("is kept with the run's name and the control the agent used, and the engine still gets a plain no", async () => {
    // What was pressed as the request arrived (askEarly.ts): the engine's page layer names the agent's own press.
    AE.startAskEarly({ run: async () => null, engine: async () => ({ armed: true, kind: "element", box: { x: 10, y: 10, w: 120, h: 30 }, name: "Join with camera", vw: 900, vh: 600 }) });
    H().emit({ event: "permission", requestId: "r1", permission: "camera", origin: "https://meet.example" });
    await tick(); await tick();
    const r = await call("browser.prompt.dismiss.v1", { tabId: agentTab().id, promptId: "r1", runName: "Book the room" });
    expect(r).toMatchObject({ ok: true, result: "blocked" });
    expect(wv.answerPermission).toHaveBeenLastCalledWith("wv1", "r1", false);
    await tick(); await tick();
    expect(W.agentNoesOf(agentTab().id)).toEqual([expect.objectContaining({ origin: "https://meet.example", permission: "camera", by: "Book the room", url: "https://meet.example/room", from: { kind: "control", name: "Join with camera", agent: true } })]);
    // It is never an answer: no task answer, no once answer, nothing remembered for the site.
    expect(W.taskAnswers.value).toEqual([]);
    expect(W.onceAnswers.value).toEqual([]);
    expect(Live.rememberedAnswer("https://meet.example", "camera")).toBeFalsy();
  });

  it("names nothing it could not find, and says an embedded frame asked when one did", async () => {
    H().emit({ event: "permission", requestId: "r1", permission: "geolocation", origin: "https://maps.example" });
    await call("browser.prompt.answer.v1", { tabId: agentTab().id, promptId: "r1", allow: false });
    await tick();
    expect(W.agentNoesOf(agentTab().id)).toEqual([expect.objectContaining({ origin: "https://maps.example", permission: "geolocation", by: "The agent", from: { kind: "frame", site: "maps.example" } })]);
    H().emit({ event: "permission", requestId: "r2", permission: "notifications", origin: "https://meet.example" });
    await call("browser.prompt.dismiss.v1", { tabId: agentTab().id, promptId: "r2" });
    await tick();
    expect(W.agentNoesOf(agentTab().id).find((x) => x.permission === "notifications")?.from).toBeUndefined();
  });

  it("stays after the run lets go and goes when the tab's page changes", async () => {
    H().emit({ event: "permission", requestId: "r1", permission: "camera", origin: "https://meet.example" });
    await call("browser.prompt.dismiss.v1", { tabId: agentTab().id, promptId: "r1" });
    await tick();
    const id = agentTab().id;
    expect(W.agentNoesOf(id)).toHaveLength(1);
    W.endFinishedTasks(S.tabs.value.tabs);
    expect(W.agentNoesOf(id)).toHaveLength(1);
    W.endFinishedTasks(S.tabs.value.tabs.map((t) => (t.id === id ? { ...t, url: "https://meet.example/other" } : t)));
    expect(W.agentNoesOf(id)).toEqual([]);
  });

  it("a refusal to allow (handed over) leaves nothing behind", async () => {
    H().emit({ event: "permission", requestId: "r1", permission: "camera", origin: "https://meet.example" });
    await call("browser.prompt.answer.v1", { tabId: agentTab().id, promptId: "r1", allow: true, runId: "run_1", runName: "Book the room" }).catch(() => {});
    await tick();
    expect(W.agentNoes.value).toEqual([]);
    expect(wv.answerPermission).not.toHaveBeenCalledWith("wv1", "r1", true);
  });
});

describe("with the switch off", () => {
  beforeEach(async () => { await boot(false); });

  it("the agent's no is sent as before and nothing is kept", async () => {
    H().emit({ event: "permission", requestId: "r1", permission: "camera", origin: "https://meet.example" });
    const r = await call("browser.prompt.dismiss.v1", { tabId: agentTab().id, promptId: "r1" });
    expect(r).toMatchObject({ ok: true, result: "blocked" });
    expect(wv.answerPermission).toHaveBeenLastCalledWith("wv1", "r1", false);
    await tick();
    expect(W.agentNoes.value).toEqual([]);
  });

  it("turning the switch off forgets what was kept", async () => {
    S.settings.value = { ...S.settings.value, labsAskWhere: true };
    H().emit({ event: "permission", requestId: "r1", permission: "camera", origin: "https://meet.example" });
    await call("browser.prompt.dismiss.v1", { tabId: agentTab().id, promptId: "r1" });
    await tick();
    expect(W.agentNoes.value).toHaveLength(1);
    S.settings.value = { ...S.settings.value, labsAskWhere: false };
    expect(W.agentNoes.value).toEqual([]);
  });
});
