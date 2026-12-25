// @vitest-environment happy-dom
import { expect, it, vi } from "vitest";
import { h, render } from "preact";
import { act } from "preact/test-utils";
import { Inspector } from "../src/ui/Inspector";
import type { Goal } from "../src/core/types";
import { Controller } from "../src/ui/controller";

function stub() {
  const data = new Map<string, unknown>();
  const listeners = new Map<string, Set<(v: unknown) => void>>();
  const views: unknown[] = [];
  const mini = {
    context: { workspace: "test" }, settings: {},
    on(ev: string, cb: (v: unknown) => void) {
      let set = listeners.get(ev);
      if (!set) { set = new Set(); listeners.set(ev, set); }
      const mine = set;
      mine.add(cb);
      return () => mine.delete(cb);
    },
    kv: { get: async (k: string) => data.get(k), set: async (k: string, v: unknown) => void data.set(k, structuredClone(v)), delete: async (k: string) => void data.delete(k) },
    model: { models: async (): Promise<{ id: string; provider: string; name?: string; default?: boolean }[]> => [{ id: "fake", provider: "test", default: true }, { id: "deep", name: "Deep", provider: "test" }] },
    cap: async (cap: string, op: string, arg: any) => {
      if (cap === "storage.kv" && op === "compareExchange") {
        const expected = arg.expected.present ? arg.expected.value : undefined;
        if (JSON.stringify(data.get(arg.key)) !== JSON.stringify(expected)) return { swapped: false };
        if (arg.replacement.present) data.set(arg.key, structuredClone(arg.replacement.value)); else data.delete(arg.key);
        return { swapped: true };
      }
      return { actions: [] };
    },
    capStream: async function* () { yield { type: "text", text: "On it." }; yield { type: "done", stopReason: "end_turn", usage: { inputTokens: 1, outputTokens: 1 } }; },
    actions: { list: async () => [] },
    activity: { list: async () => [] },
    ui: { setTitle() {}, island() {}, toast() {}, openView(v: unknown) { views.push(v); } },
    invoke: async () => ({ status: "ok", output: {} }),
  };
  return { mini, data, views };
}

const init = { settings: {}, token: "fake", hostUrl: "http://invalid", app: { id: "dev.mini.agent", version: "1" }, view: { id: "main", instance: "i", slot: "pane" }, context: { workspace: "test" }, theme: "light" } as never;


it("keeps a goal paused when the available default has the same label but another provider", async () => {
  const { mini } = stub();
  const first = { id:"same-model", name:"Fixture Model", provider:"fixture_route_A", default:true };
  const other = { ...first, provider:"fixture_route_B" };
  let catalogue = [first];
  mini.model.models = async () => catalogue;
  let release!: () => void, started!: () => void;
  const firstTurn = new Promise<void>(resolve => { release = resolve; });
  const calling = new Promise<void>(resolve => { started = resolve; });
  const scripted = mini.capStream;
  const stream = vi.fn(async function* () {
    started();
    await firstTurn;
    yield* scripted();
  });
  mini.capStream = stream;
  const c = new Controller(mini as never, init);
  try {
    await c.load();
    expect(c.state.model).toBe("fixture_route_A::same-model");
    await c.send("/goal Review this synthetic report");
    await calling;
    expect(await c.send("/goal pause")).toBe(true);
    release();
    await c.session.idle();
    expect(c.state.conv?.goal?.status).toBe("paused");
    expect(stream).toHaveBeenCalledTimes(1);
    catalogue = [other];
    await c.loadModels();
    expect(c.state.models[0]?.name).toBe("Fixture Model");
    expect(stream).toHaveBeenCalledTimes(1);
    await c.send("/goal resume");
    await c.session.idle();
    expect({ status:c.state.conv?.goal?.status, streams:stream.mock.calls.length }).toEqual({ status:"paused", streams:1 });
    expect(c.state.error).toContain("Select its original model and provider");

    catalogue = [first];
    await c.loadModels();
    await c.send("/goal resume");
    await c.session.idle();
    expect(c.state.conv?.goal?.status).toBe("active");
    expect(stream.mock.calls.length).toBeGreaterThan(1);
  } finally { release(); c.dispose(); }
});

it("does not dispatch a goal if the reviewed provider disappears while waiting for a slot", async () => {
  const { mini } = stub();
  const first = { id:"same-model", name:"Fixture Model", provider:"fixture_route_A", default:true };
  const other = { ...first, provider:"fixture_route_B" };
  let catalogue = [first];
  mini.model.models = async () => catalogue;
  let releaseFirst!: () => void, started!: () => void;
  const firstTurn = new Promise<void>(resolve => { releaseFirst = resolve; });
  const calling = new Promise<void>(resolve => { started = resolve; });
  const scripted = mini.capStream;
  const stream = vi.fn(async function* () {
    started();
    await firstTurn;
    yield* scripted();
  });
  mini.capStream = stream;
  const c = new Controller(mini as never, init);
  const releaseSlots: (() => void)[] = [];
  try {
    await c.load();
    await c.send("/goal Review this synthetic report");
    await calling;
    expect(await c.send("/goal pause")).toBe(true);
    releaseFirst();
    await c.session.idle();
    expect(c.state.conv?.goal?.status).toBe("paused");
    for (let i = 0; i < c.state.slots.limit; i++) releaseSlots.push((await c.slots.acquire(`fixture-${i}`))!);
    await c.send("/goal resume");
    await vi.waitFor(() => expect(c.session.snapshot.waiting).toBe(true));
    catalogue = [other];
    await c.loadModels();
    expect(c.state.model).toBe("fixture_route_B::same-model");
    releaseSlots.splice(0).forEach(release => { release(); });
    await c.session.idle();
    expect({ status:c.state.conv?.goal?.status, streams:stream.mock.calls.length }).toEqual({ status:"paused", streams:1 });
  } finally {
    releaseFirst();
    releaseSlots.forEach(release => { release(); });
    c.dispose();
  }
});

it("reviews a same-label replacement without sending and refuses a stale review", async () => {
  const root = document.createElement("div");
  document.body.append(root);
  const { mini } = stub();
  const route = (provider:string) => ({ id:"same-model", name:"Fixture Model", provider, default:true });
  const first = route("fixture_A"), other = route("fixture_B"), third = route("fixture_C");
  let catalogue = [first];
  mini.model.models = async () => catalogue;
  let releaseFirst!: () => void, started!: () => void;
  const firstTurn = new Promise<void>(resolve => { releaseFirst = resolve; });
  const calling = new Promise<void>(resolve => { started = resolve; });
  const scripted = mini.capStream;
  const stream = vi.fn(async function* () { started(); await firstTurn; yield* scripted(); });
  mini.capStream = stream;
  const c = new Controller(mini as never, init);
  const button = (label: string) => [...root.querySelectorAll("button")].find(b => b.textContent?.trim() === label);
  const click = (label: string) => act(async () => { button(label)!.click(); });
  const dialog = () => root.querySelector('[role="dialog"]');
  try {
    await c.load();
    await c.send("/goal Review a synthetic report");
    await calling;
    await c.send("/goal pause");
    releaseFirst();
    await c.session.idle();
    catalogue = [other];
    await c.loadModels();
    c.toggleInspector(true, "plan");
    await act(() => render(h(Inspector, { c, s:c.state }), root));
    await click("Review model change");
    await vi.waitFor(() => expect(dialog()?.textContent).toContain("fixture_A"));
    expect(dialog()?.textContent).toContain("fixture_B");
    expect(dialog()?.textContent).toContain("Billing isn't verified");
    expect(c.state.conv?.goal?.status).toBe("paused");
    expect(stream).toHaveBeenCalledTimes(1);
    await click("Cancel");
    expect(dialog()).toBeNull();
    expect(stream).toHaveBeenCalledTimes(1);

    await click("Review model change");
    await vi.waitFor(() => expect(dialog()).toBeTruthy());
    catalogue = [third];
    await c.loadModels();
    await click("Resume with reviewed model");
    await vi.waitFor(() => expect(c.state.error).toContain("Open a fresh review"));
    expect(stream).toHaveBeenCalledTimes(1);
    expect(c.state.conv?.goal?.status).toBe("paused");

    catalogue = [other];
    await c.loadModels();
    await click("Review model change");
    await vi.waitFor(() => expect(dialog()).toBeTruthy());
    await click("Resume with reviewed model");
    await vi.waitFor(() => expect(c.state.conv?.goal?.status).toBe("active"));
    await c.session.idle();
    const saved = await c.store.getConversation(c.state.conv!.id);
    const run = await c.store.getRun(saved!.lastRunId!);
    expect(run).toMatchObject({ provider:"fixture_B", model:"same-model", mode:"read" });
    expect(saved?.goal?.status).toBe("active");
  } finally { releaseFirst(); await act(() => render(null, root)); root.remove(); c.dispose(); }
});

it.each(["Pause", "Clear"] as const)("does not use a stale Goal card to %s its replacement", async label => {
  const root = document.body.appendChild(document.createElement("div"));
  const { mini } = stub();
  mini.model.models = async () => [];
  const stream = vi.fn(mini.capStream);
  mini.capStream = stream;
  const c = new Controller(mini as never, init);
  const request = vi.spyOn(c, "goalCommand");
  const original: Goal = { id: "original-goal", objective: "Review the draft", successCriteria: [],
    status: "active", createdAt: 1, updatedAt: 1, limits: { maxContinuations: 1 }, usage: { tokens: 0, ms: 0, continuations: 0 } };
  const replacement: Goal = { ...original, id: "current-goal", objective: "Review the finished report" };
  const chatId = "fixture-goal-chat";
  const draw = () => act(() => render(h(Inspector, { c, s: c.state }), root));
  const click = () => act(async () => {
    const control = [...root.querySelectorAll("button")].find(b => b.textContent === label);
    expect(control).toBeDefined();
    control!.click();
    await request.mock.results.at(-1)?.value;
  });
  try {
    await c.load();
    await c.store.saveConversation({ id: chatId, title: "Fixture chat", createdAt: 1, updatedAt: 1,
      items: [], history: [], goal: original, goalRevision: "initial-revision" });
    expect(await c.open(chatId)).toBe(true);
    c.toggleInspector(true, "plan");
    await draw();
    expect(root.textContent).toContain(original.objective);

    // Another pane replaces the goal before this pane sees the change.
    await c.store.modifyConversation(chatId, chat => {
      chat.goal = replacement;
      chat.goalRevision = "replacement-revision";
    });
    await click();
    expect(await c.store.getConversation(chatId)).toMatchObject({ goal: replacement, goalRevision: "replacement-revision" });
    expect(c.state.error).toContain("The goal changed.");
    expect(c.state.conv?.goal).toEqual(replacement);
    expect(stream).not.toHaveBeenCalled();

    // A deliberate action on the freshly displayed goal still works.
    await draw();
    expect(root.textContent).toContain(replacement.objective);
    await click();
    const saved = await c.store.getConversation(chatId);
    if (label === "Pause") expect(saved?.goal).toMatchObject({ id: replacement.id, status: "paused" });
    else expect(saved?.goal).toBeUndefined();
    expect(saved?.goalRevision).not.toBe("replacement-revision");
    expect(stream).not.toHaveBeenCalled();
  } finally {
    await act(() => render(null, root));
    root.remove();
    c.dispose();
  }
});
