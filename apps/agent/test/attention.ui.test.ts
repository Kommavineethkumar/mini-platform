// @vitest-environment happy-dom
// The Agent view tells the shell when a run settles while the view is parked or hidden, and says nothing while it is shown.
import { afterEach, describe, expect, it } from "vitest";
import type { Run } from "../src/core/types";
import { DONE_TOAST_MIN_MS } from "../src/ui/attention";
import { Controller } from "../src/ui/controller";

const init = { settings: {}, token: "fake", hostUrl: "http://invalid", app: { id: "dev.mini.agent", version: "1" }, view: { id: "main", instance: "i", slot: "pane" }, context: { workspace: "test" }, theme: "light" } as never;

function stub() {
  const data = new Map<string, unknown>();
  const listeners = new Map<string, Set<(v: unknown) => void>>();
  const toasts: string[] = [];
  const errors: string[] = [];
  const opened: unknown[] = [];
  const mini = {
    context: { workspace: "test" }, settings: {},
    on(ev: string, cb: (v: unknown) => void) {
      const set = listeners.get(ev) ?? new Set<(v: unknown) => void>();
      listeners.set(ev, set);
      set.add(cb);
      return () => set.delete(cb);
    },
    kv: { get: async (k: string) => data.get(k), set: async (k: string, v: unknown) => void data.set(k, structuredClone(v)), delete: async (k: string) => void data.delete(k) },
    model: { models: async () => [{ id: "fake", provider: "test", default: true }] },
    cap: async () => ({ actions: [] }),
    capStream: async function* () {},
    actions: { list: async () => [] },
    activity: { list: async () => [] },
    ui: { setTitle() {}, island() {}, toast: (t: string) => void toasts.push(t), toastError: (t: string) => void errors.push(t) },
    notify: { toast: async (o: unknown) => void opened.push(o) },
    invoke: async () => ({ status: "ok", output: {} }),
  };
  return { mini, toasts, errors, opened, emit: (ev: string, v: unknown) => { for (const cb of listeners.get(ev) ?? []) cb(v); } };
}

const controllers: Controller[] = [];
afterEach(() => { for (const c of controllers.splice(0)) c.dispose(); });

const run = (o: Partial<Run>) => ({ id: "r1", conversationId: "c1", title: "Book a table", status: "running", startedAt: 0, steps: [], segments: [], ...o }) as unknown as Run;

async function setup() {
  const s = stub();
  const c = new Controller(s.mini as never, init);
  controllers.push(c);
  await c.load();
  const send = (r: Run) => (c as unknown as { onEvent(e: unknown): void }).onEvent({ type: "run", run: r });
  const setChats = (convs: unknown[]) => (c as unknown as { set(p: object): void }).set({ convs });
  return { ...s, send, setChats, userStopped: (c as unknown as { userStopped: Set<string> }).userStopped };
}

describe("a run that settles while the view is out of sight", () => {
  it("toasts a failure once and a long finish as done", async () => {
    const s = await setup();
    s.emit("visibility", false);
    s.send(run({}));
    s.send(run({ status: "error", endedAt: 5 }));
    s.send(run({ status: "error", endedAt: 5 }));
    expect(s.opened.map((o) => (o as { text: string }).text)).toEqual(["Book a table failed. Open it to see why."]);
    s.send(run({ id: "r2" }));
    s.send(run({ id: "r2", status: "done", endedAt: 45_000 }));
    expect(s.opened.map((o) => (o as { text: string }).text)).toEqual(["Book a table failed. Open it to see why.", "Book a table is done."]);
  });

  it("says nothing while the view is shown", async () => {
    const s = await setup();
    s.send(run({}));
    s.send(run({ status: "error", endedAt: 5 }));
    expect(s.errors).toEqual([]);
    expect(s.toasts).toEqual([]);
  });

  it("gives the toast an Open button that shows the run, and stays quiet for a stop the person asked for", async () => {
    const s = await setup();
    s.emit("visibility", false);
    s.send(run({}));
    s.send(run({ status: "error", endedAt: 5 }));
    expect(s.opened).toEqual([{ text: "Book a table failed. Open it to see why.", action: "Open", view: { viewId: "run", slot: "pane", params: { runId: "r1" } }, deliver: true, tone: "error" }]);
    s.send(run({ id: "r2" }));
    s.send(run({ id: "r2", status: "stopped", endedAt: 9 }));
    expect(s.opened).toHaveLength(2);
    s.userStopped.add("c1"); // what Controller.stop() records
    s.send(run({ id: "r3" }));
    s.send(run({ id: "r3", status: "stopped", endedAt: 9 }));
    expect(s.opened).toHaveLength(2);
  });
  it("toasts a finish at exactly 30 seconds and not a moment before", async () => {
    const s = await setup();
    s.emit("visibility", false);
    s.send(run({ id: "r1" }));
    s.send(run({ id: "r1", status: "done", endedAt: DONE_TOAST_MIN_MS - 1 }));
    expect(s.opened).toEqual([]);
    s.send(run({ id: "r2" }));
    s.send(run({ id: "r2", status: "done", endedAt: DONE_TOAST_MIN_MS }));
    expect(s.opened.map((o) => (o as { text: string }).text)).toEqual(["Book a table is done."]);
  });

  it("asks for a native notification on every settled toast, and the error tone only on a failure", async () => {
    const s = await setup();
    s.emit("visibility", false);
    s.send(run({ id: "r1" }));
    s.send(run({ id: "r1", status: "done", endedAt: DONE_TOAST_MIN_MS }));
    s.send(run({ id: "r2" }));
    s.send(run({ id: "r2", status: "waiting" }));
    expect(s.opened).toMatchObject([{ deliver: true }, { deliver: true }]);
    expect(s.opened.some((o) => "tone" in (o as object))).toBe(false);
  });

  it("stays quiet for a sub-agent's run", async () => {
    const s = await setup();
    s.emit("visibility", false);
    s.send(run({ parentRunId: "p1" }));
    s.send(run({ parentRunId: "p1", status: "error", endedAt: 5 }));
    expect(s.opened).toEqual([]);
    expect(s.errors).toEqual([]);
  });

  it("stays quiet for a bot's chat, and speaks for a chat the list does not know", async () => {
    const s = await setup();
    s.emit("visibility", false);
    s.setChats([{ id: "c1", bot: true }]);
    s.send(run({}));
    s.send(run({ status: "error", endedAt: 5 }));
    expect(s.opened).toEqual([]);
    s.setChats([]);
    s.send(run({ id: "r2", conversationId: "c9" }));
    s.send(run({ id: "r2", conversationId: "c9", status: "error", endedAt: 5 }));
    expect(s.opened).toHaveLength(1);
  });

  it("says a run that stopped to ask needs the person", async () => {
    const s = await setup();
    s.emit("visibility", false);
    s.send(run({}));
    s.send(run({ status: "waiting" }));
    expect(s.opened.map((o) => (o as { text: string }).text)).toEqual(["Book a table needs you."]);
  });
});
