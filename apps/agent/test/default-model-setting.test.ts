// A new default model saved while the Agent is open (Settings › Models › Agent harness, flow AGT-57) is what the next chat
// starts on, without reopening the app; the model list is read again so an agent just turned on is found in it.
import { afterEach, describe, expect, it } from "vitest";
import { Controller } from "../src/ui/controller";

function stub() {
  const listeners = new Map<string, ((v: unknown) => void)[]>();
  const data = new Map<string, unknown>();
  let catalog: unknown[] = [{ id: "fast", provider: "prov_1", default: true }];
  const mini = {
    context: { workspace: "test" }, settings: {},
    on: (ev: string, cb: (v: unknown) => void) => { listeners.set(ev, [...(listeners.get(ev) ?? []), cb]); return () => {}; },
    kv: { get: async (k: string) => data.get(k), set: async (k: string, v: unknown) => void data.set(k, structuredClone(v)), delete: async (k: string) => void data.delete(k) },
    model: { models: async () => catalog },
    cap: async () => ({ actions: [] }),
    actions: { list: async () => [] },
    activity: { list: async () => [] },
    ui: { setTitle() {}, island() {}, toast() {}, openView() {} },
    invoke: async () => ({ status: "ok", output: {} }),
  };
  const emit = (ev: string, v: unknown) => { for (const cb of listeners.get(ev) ?? []) cb(v); };
  return { mini, emit, setCatalog: (c: unknown[]) => { catalog = c; } };
}

const init = { settings: {}, token: "fake", hostUrl: "http://invalid", app: { id: "dev.mini.agent", version: "1" }, view: { id: "main", instance: "i", slot: "pane" }, context: { workspace: "test" }, theme: "light" } as never;
const settle = async () => { for (let i = 0; i < 10; i++) await new Promise((r) => setTimeout(r, 0)); };

const controllers: Controller[] = [];
afterEach(() => { for (const c of controllers.splice(0)) c.dispose(); });

describe("the default model setting while the Agent is open", () => {
  it("moves the composer to the new default, found in the list read again", async () => {
    const s = stub();
    const c = new Controller(s.mini as never, init);
    controllers.push(c);
    await c.load();
    expect(c.state.model).toBe("prov_1::fast");
    s.setCatalog([{ id: "fast", provider: "prov_1", default: true }, { id: "sonnet", provider: "acp_1" }]);
    s.emit("settings", { defaultModel: "acp_1::sonnet" });
    await settle();
    expect(c.state.model).toBe("acp_1::sonnet");
  });

  it("leaves a model picked in the composer alone when other settings change", async () => {
    const s = stub();
    const c = new Controller(s.mini as never, init);
    controllers.push(c);
    await c.load();
    c.setModel("prov_1::smart");
    s.emit("settings", { maxRuns: 2 });
    await settle();
    expect(c.state.model).toBe("prov_1::smart");
  });
});
