// @vitest-environment happy-dom
import { expect, it, vi } from "vitest";
import { Controller } from "../src/ui/controller";

function stub() {
  const data = new Map<string, unknown>();
  const listeners = new Map<string, Set<(v: any) => void>>();
  const views: any[] = [];
  const mini = {
    context: { workspace: "test" }, settings: {},
    on(ev: string, cb: (v: any) => void) {
      if (!listeners.has(ev)) listeners.set(ev, new Set());
      listeners.get(ev)!.add(cb);
      return () => listeners.get(ev)!.delete(cb);
    },
    kv: { get: async (k: string) => data.get(k), set: async (k: string, v: unknown) => void data.set(k, structuredClone(v)), delete: async (k: string) => void data.delete(k) },
    model: { models: async () => [{ id: "fake", provider: "test", default: true }, { id: "deep", name: "Deep", provider: "test" }] },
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
  } finally { release(); c.dispose(); }
});
