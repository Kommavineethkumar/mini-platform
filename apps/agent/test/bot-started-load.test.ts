// What bots handed to each other, as the view loads it: the runs one bot started in another's chat, listed under the
// bot that handed them over, with the owner's last report on any that is still marked as going.
import { afterEach, describe, expect, it, vi } from "vitest";
import type { Run } from "../src/core/types";
import { Controller } from "../src/ui/controller";
import { handedGoing } from "../src/ui/bots/startedWork";

function stub() {
  const data = new Map<string, unknown>();
  const toasts: string[] = [];
  const mini = {
    context: { workspace: "test" }, settings: {}, on: () => () => {},
    kv: { get: async (k: string) => data.get(k), set: async (k: string, v: unknown) => void data.set(k, structuredClone(v)), delete: async (k: string) => void data.delete(k) },
    model: { models: async () => [{ id: "fake", provider: "test", default: true }] },
    cap: async (cap: string, op: string, arg: { key: string; expected: { present: boolean; value?: unknown }; replacement: { present: boolean; value?: unknown } }) => {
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
    activity: { list: async (_q: { actor?: string }): Promise<unknown[]> => [] },
    ui: { setTitle() {}, island() {}, toast(t: string) { toasts.push(t); }, openView() {} },
    invoke: async () => ({ status: "ok", output: {} }),
  };
  return { mini, data, toasts };
}

const init = { settings: {}, token: "fake", hostUrl: "http://invalid", app: { id: "dev.mini.agent", version: "1" }, view: { id: "main", instance: "i", slot: "pane" }, context: { workspace: "test" }, theme: "light" } as never;

const controllers: Controller[] = [];
afterEach(() => { for (const c of controllers.splice(0)) c.dispose(); vi.restoreAllMocks(); });

/** A controller with two bots: Relay, then Scout (the open chat). */
async function setup() {
  const s = stub();
  const c = new Controller(s.mini as never, init);
  controllers.push(c);
  await c.load();
  await c.createBot("Relay", "Escalations");
  const relay = c.state.conv?.id ?? "";
  await c.createBot("Scout", "Researcher", "Be brief", { mode: "ask" });
  const scout = c.state.conv?.id ?? "";
  return { c, ...s, scout, relay };
}

const run = (id: string, conversationId: string, o: Partial<Run> = {}): Run => ({
  id, conversationId, title: "Tidy my notes", prompt: "Tidy my notes", status: "done", startedAt: 1, endedAt: 2, mode: "ask", research: false, maxSteps: 25,
  steps: [], segments: [], tokens: { inputTokens: 1, outputTokens: 1 }, grantsUsed: [], sources: [], origin: "worker", ...o,
});

describe("loadBotStarted", () => {
  it("lists a run handed to another bot under the bot that handed it over", async () => {
    const { c, scout, relay } = await setup();
    await c.store.saveRun(run("run_h", relay, { triggerSource: `handoff:${scout}`, title: "Escalate the outage" }));
    await c.loadBotStarted();
    expect(c.state.botStarted).toEqual({ [scout]: [{ id: "run_h", conversationId: relay, title: "Escalate the outage", status: "done", startedAt: 1, endedAt: 2 }] });
  });

  it("leaves out dry runs and runs nobody handed over", async () => {
    const { c, scout, relay } = await setup();
    await c.store.saveRun(run("run_dry", relay, { triggerSource: `handoff:${scout}`, dryRun: true }));
    await c.store.saveRun(run("run_sched", relay, { triggerSource: "trigger:trg_1" }));
    await c.store.saveRun(run("run_ui", relay, { origin: "ui" }));
    await c.loadBotStarted();
    expect(c.state.botStarted).toEqual({});
  });

  it("carries the owner's last report on a run that is still going", async () => {
    const { c, scout, relay } = await setup();
    const beat = Date.now();
    await c.store.saveRun(run("run_live", relay, { triggerSource: `handoff:${scout}`, status: "running", endedAt: undefined, resume: { heartbeatAt: beat } as Run["resume"] }));
    await c.loadBotStarted();
    expect(c.state.botStarted[scout]?.[0]).toMatchObject({ id: "run_live", status: "running", beatAt: beat });
    expect(handedGoing(c.state, scout, beat + 1000)).toBe(1);
  });

  it("does not count a run whose owner stopped reporting", async () => {
    const { c, scout, relay } = await setup();
    await c.store.saveRun(run("run_dead", relay, { triggerSource: `handoff:${scout}`, status: "running", endedAt: undefined, resume: { heartbeatAt: 1000 } as Run["resume"] }));
    await c.loadBotStarted();
    expect(c.state.botStarted[scout]).toHaveLength(1);
    expect(handedGoing(c.state, scout, Date.now())).toBe(0);
  });

  it("keeps the list it has when nothing changed", async () => {
    const { c, scout, relay } = await setup();
    await c.store.saveRun(run("run_h", relay, { triggerSource: `handoff:${scout}` }));
    await c.loadBotStarted();
    const first = c.state.botStarted;
    await c.loadBotStarted();
    expect(c.state.botStarted).toBe(first);
  });

  it("reads nothing while the list has no bot", async () => {
    const s = stub();
    const c = new Controller(s.mini as never, init);
    controllers.push(c);
    await c.load();
    const listed = vi.spyOn(c.store, "listRuns");
    await c.loadBotStarted();
    expect(listed).not.toHaveBeenCalled();
    expect(c.state.botStarted).toEqual({});
  });

  it("reads once more for a call made while one is reading", async () => {
    const { c, scout, relay } = await setup();
    const listed = vi.spyOn(c.store, "listRuns");
    const first = c.loadBotStarted();
    await c.store.saveRun(run("run_late", relay, { triggerSource: `handoff:${scout}` }));
    const second = c.loadBotStarted();
    await Promise.all([first, second]);
    expect(listed.mock.calls.length).toBeGreaterThanOrEqual(2);
    expect(c.state.botStarted[scout]?.map((r) => r.id)).toEqual(["run_late"]);
  });
});
