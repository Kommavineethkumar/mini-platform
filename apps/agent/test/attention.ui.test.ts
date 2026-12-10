// @vitest-environment happy-dom
// The Agent view tells the shell when a run settles while the view is parked or hidden, and says nothing while it is shown.
import { afterEach, describe, expect, it } from "vitest";
import type { Run } from "../src/core/types";
import { Controller } from "../src/ui/controller";

const init = { settings: {}, token: "fake", hostUrl: "http://invalid", app: { id: "dev.mini.agent", version: "1" }, view: { id: "main", instance: "i", slot: "pane" }, context: { workspace: "test" }, theme: "light" } as never;

function stub() {
  const data = new Map<string, unknown>();
  const listeners = new Map<string, Set<(v: unknown) => void>>();
  const toasts: string[] = [];
  const errors: string[] = [];
  const mini = {
    context: { workspace: "test" }, settings: {},
    on(ev: string, cb: (v: unknown) => void) {
      if (!listeners.has(ev)) listeners.set(ev, new Set());
      listeners.get(ev)!.add(cb);
      return () => listeners.get(ev)!.delete(cb);
    },
    kv: { get: async (k: string) => data.get(k), set: async (k: string, v: unknown) => void data.set(k, structuredClone(v)), delete: async (k: string) => void data.delete(k) },
    model: { models: async () => [{ id: "fake", provider: "test", default: true }] },
    cap: async () => ({ actions: [] }),
    capStream: async function* () {},
    actions: { list: async () => [] },
    activity: { list: async () => [] },
    ui: { setTitle() {}, island() {}, toast: (t: string) => void toasts.push(t), toastError: (t: string) => void errors.push(t) },
    invoke: async () => ({ status: "ok", output: {} }),
  };
  return { mini, toasts, errors, emit: (ev: string, v: unknown) => listeners.get(ev)?.forEach((cb) => cb(v)) };
}

const controllers: Controller[] = [];
afterEach(() => controllers.splice(0).forEach((c) => c.dispose()));

const run = (o: Partial<Run>) => ({ id: "r1", conversationId: "c1", title: "Book a table", status: "running", startedAt: 0, steps: [], segments: [], ...o }) as unknown as Run;

async function setup() {
  const s = stub();
  const c = new Controller(s.mini as never, init);
  controllers.push(c);
  await c.load();
  const send = (r: Run) => (c as unknown as { onEvent(e: unknown): void }).onEvent({ type: "run", run: r });
  return { ...s, send };
}

describe("a run that settles while the view is out of sight", () => {
  it("toasts a failure once, as an error, and a long finish as done", async () => {
    const s = await setup();
    s.emit("visibility", false);
    s.send(run({}));
    s.send(run({ status: "error", endedAt: 5 }));
    s.send(run({ status: "error", endedAt: 5 }));
    expect(s.errors).toEqual(["Book a table failed. Open the chat to see why."]);
    s.send(run({ id: "r2" }));
    s.send(run({ id: "r2", status: "done", endedAt: 45_000 }));
    expect(s.toasts).toEqual(["Book a table is done."]);
  });

  it("says nothing while the view is shown", async () => {
    const s = await setup();
    s.send(run({}));
    s.send(run({ status: "error", endedAt: 5 }));
    expect(s.errors).toEqual([]);
    expect(s.toasts).toEqual([]);
  });
});
