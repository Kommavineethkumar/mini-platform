// @vitest-environment happy-dom
// Replay (labs, app setting `labsReplay`): the hub's "watch your files, notes, mail and calendar return". Capital's
// planned hours (what Schedule shows on the calendar) and backlog now answer with their own way back, so a step that
// planned an hour can be taken back through Capital like a note: marked in the world view, checked on one press, run on
// a second, with Undo. This runs the real Capital worker and its manifest's catalog entries behind a fake host, so the
// hint Capital writes is the hint Replay reads.
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { render } from "preact";
import { act } from "preact/test-utils";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import type { Conversation, ConvItem, ModelMessage, Run, Step } from "../src/core/types";
import { Chat } from "../src/ui/Chat";
import { Controller } from "../src/ui/controller";

type Handler = (input: Record<string, unknown>, ctx: unknown) => Promise<unknown>;
type Answer = Record<string, unknown> & { hour?: { id: string; updatedAt: string } };

// The real Capital worker, loaded at run time from its own app (not compiled with this app's settings).
const CAPITAL = join(dirname(fileURLToPath(import.meta.url)), "../../capital");
const capital = (await import(/* @vite-ignore */ join(CAPITAL, "src/worker.ts"))).default as Record<string, Handler>;
const manifest = JSON.parse(readFileSync(join(CAPITAL, "manifest.json"), "utf8")) as { actions: { id: string; title: string; sideEffect: string }[] };
const ACTIONS = manifest.actions.map((a) => ({ id: a.id, appId: "dev.mini.capital", appName: "Capital", title: a.title, sideEffect: a.sideEffect }));

/** Capital as installed in the workspace "test", with its own storage. */
function capitalApp() {
  const rows = new Map<string, unknown>();
  const ctx = {
    actor: { kind: "user" }, context: { workspace: "test" }, settings: {}, log() {},
    invoke: async () => { throw new Error("unexpected invoke"); },
    async cap(capability: string, op: string, args: { key: string; prefix: string; value: unknown; expectedWorkspace?: string }) {
      if (capability !== "storage.kv") throw new Error("unexpected capability");
      if (op.endsWith("Guarded") && args.expectedWorkspace !== ctx.context.workspace) throw new Error("workspace changed");
      switch (op.replace(/Guarded$/, "")) {
        case "get": return { value: structuredClone(rows.get(args.key) ?? null) };
        case "set": rows.set(args.key, structuredClone(args.value)); return {};
        case "delete": rows.delete(args.key); return {};
        case "list": return { keys: [...rows.keys()].filter((k) => k.startsWith(args.prefix)) };
        default: throw new Error("unexpected operation");
      }
    },
  };
  const run = async (action: string, input: Record<string, unknown>) => {
    const h = capital[action];
    if (!h) throw new Error(`unknown action ${action}`);
    return (await h(input, ctx)) as Answer;
  };
  const hours = () => [...rows.entries()].filter(([k]) => k.startsWith("capital.hours.")).map(([, v]) => v as Record<string, unknown>);
  return { run, hours };
}

function stub(settings: Record<string, unknown>, app: ReturnType<typeof capitalApp>) {
  const data = new Map<string, unknown>();
  const calls: [string, Record<string, unknown>][] = [];
  const invoke = async (action: string, input: Record<string, unknown>) => {
    calls.push([action, input]);
    // The host runs the app's worker; a worker's refusal comes back as an error.
    return { status: "ok", output: await app.run(action, input), invocation: `inv_${calls.length}` };
  };
  const mini = {
    context: { workspace: "test" }, settings,
    on() { return () => {}; },
    kv: { get: async (k: string) => data.get(k), set: async (k: string, v: unknown) => void data.set(k, structuredClone(v)), delete: async (k: string) => void data.delete(k) },
    model: { models: async () => [{ id: "fake", provider: "test", default: true }] },
    cap: async (cap: string, op: string, raw: unknown) => {
      if (cap === "storage.kv" && op === "compareExchange") {
        const arg = raw as { key: string; expected: { present: boolean; value?: unknown }; replacement: { present: boolean; value?: unknown } };
        const expected = arg.expected.present ? arg.expected.value : undefined;
        if (JSON.stringify(data.get(arg.key)) !== JSON.stringify(expected)) return { swapped: false };
        if (arg.replacement.present) data.set(arg.key, structuredClone(arg.replacement.value)); else data.delete(arg.key);
        return { swapped: true };
      }
      if (cap === "actions.invoke" && op === "invoke") { const arg = raw as { action: string; input: Record<string, unknown> }; return invoke(arg.action, arg.input); }
      return { actions: ACTIONS };
    },
    capStream: async function* () { yield { type: "text", text: "On it." }; yield { type: "done", stopReason: "end_turn", usage: { inputTokens: 1, outputTokens: 1 } }; },
    actions: { list: async () => ACTIONS },
    activity: { list: async () => [] },
    ui: { setTitle() {}, island() {}, toast() {}, openView() {} },
    invoke,
  };
  return { mini, calls };
}

const init = { settings: {}, token: "fake", hostUrl: "http://invalid", app: { id: "dev.mini.agent", version: "1" }, view: { id: "main", instance: "i", slot: "pane" }, context: { workspace: "test" }, theme: "light" } as never;

let root: HTMLElement;
const controllers: Controller[] = [];
beforeEach(() => { root = document.createElement("div"); document.body.append(root); });
afterEach(async () => {
  await act(() => render(null, root));
  root.remove();
  for (const c of controllers.splice(0)) c.dispose();
});

const user = (id: string, text: string): ConvItem => ({ kind: "user", id, text, at: 1 });
const runItem = (id: string, runId: string): ConvItem => ({ kind: "run", id, runId, at: 1 });
const tool = (id: string, action: string, o: Partial<Step> = {}): Step => ({ id, kind: "tool", action, title: `Step ${id}`, status: "ok", startedAt: 1000, endedAt: 1500, ...o });
const run = (id: string, steps: Step[] = []): Run => ({
  id, conversationId: "conv_1", title: `Run ${id}`, prompt: id, status: "done", startedAt: 1, endedAt: 2, mode: "ask", research: false, maxSteps: 25,
  steps, segments: [{ type: "text", text: `Reply of ${id}.` }], tokens: { inputTokens: 1, outputTokens: 1 }, grantsUsed: [], sources: [], origin: "ui",
});
const history: ModelMessage[] = [
  { role: "user", content: "Hello" }, { role: "assistant", content: [{ type: "text", text: "Hi." }] },
  { role: "user", content: "Plan my afternoon" }, { role: "assistant", content: [{ type: "text", text: "Planned." }] },
];
const chat = (): Conversation => ({
  id: "conv_1", title: "Plan", createdAt: 1, updatedAt: 5,
  items: [user("m1", "Hello"), runItem("i1", "r0"), user("m2", "Plan my afternoon"), runItem("i2", "r1")],
  history, lastRunId: "r1", lastStatus: "done",
  checkpoints: [{ id: "cp_1", runId: "r1", label: "Before “Plan my afternoon”", itemCount: 3, historyLength: 2, createdAt: 2, files: [] }],
});

const PLAN = { intention: "Write the Q3 summary", category: "Learning", workMode: "agent", date: "2026-12-12", startTime: "14:00" };

/** A chat whose second turn planned an hour in Capital, through the real worker, with the answer it gave kept on the step. */
async function setup(settings: Record<string, unknown> = { labsReplay: true }) {
  const app = capitalApp();
  const planned = await app.run("capital.hour.plan.v1", PLAN);
  const s = stub(settings, app);
  const c = new Controller(s.mini as never, init);
  controllers.push(c);
  await c.load();
  await c.store.saveRun(run("r0"));
  await c.store.saveRun(run("r1", [tool("h1", "capital.hour.plan.v1", { title: "Plan Write the Q3 summary at 14:00", risk: "write_local", input: PLAN, output: planned })]));
  await c.store.saveConversation(chat(), { raw: true });
  c.set({ convs: await c.store.listConversations() });
  await act(async () => { await c.open("conv_1"); });
  return { c, app, planned, ...s };
}

const show = async (c: Controller) => { await act(() => render(<Chat c={c} />, root)); };
const settle = async (ms = 20) => { await act(async () => { await new Promise((r) => setTimeout(r, ms)); }); };
const settleUntil = async (ready: () => boolean, tries = 100) => { for (let i = 0; i < tries && !ready(); i++) await settle(); };
const click = async (el: Element | null | undefined) => { expect(el).toBeTruthy(); await act(async () => { (el as HTMLElement).click(); await Promise.resolve(); }); };
const btn = (text: string) => [...document.querySelectorAll("button")].find((b) => b.textContent?.trim() === text);
const world = () => root.querySelector<HTMLElement>(".ag-replay-world");
const steps = () => [...(world()?.querySelectorAll<HTMLButtonElement>(".ag-replay-world-step") ?? [])];
const marks = () => [...(world()?.querySelectorAll(".ag-replay-world-mark") ?? [])].map((m) => m.textContent?.trim());
const panel = () => world()?.querySelector<HTMLElement>(".ag-replay-inverse");
const inPanel = (text: string) => [...(panel()?.querySelectorAll("button") ?? [])].find((b) => b.textContent?.trim().startsWith(text));
const TITLE = "Plan Write the Q3 summary at 14:00";
const openAtStep = async () => {
  await click(btn("Replay"));
  await settleUntil(() => steps().some((s) => s.textContent?.includes(TITLE)));
  await click(steps().find((s) => s.textContent?.includes(TITLE)));
  await settleUntil(() => !!inPanel("Take back this step"));
};

describe("Replay: a planned hour comes back off the calendar through Capital", () => {
  it("marks the step, checks first, takes the hour off on the second press, and Undo puts it back", async () => {
    const { c, app, planned, calls } = await setup();
    expect(app.hours()).toHaveLength(1);
    await show(c);
    await click(btn("Replay"));
    await settleUntil(() => steps().some((s) => s.textContent?.includes(TITLE)));
    expect(marks()).toEqual(["Its app can take it back"]);
    await click(steps().find((s) => s.textContent?.includes(TITLE)));
    await settleUntil(() => !!inPanel("Take back this step"));
    expect(panel()?.textContent).toContain("No copy was kept, but Capital named its own way back.");

    await click(inPanel("Take back this step"));
    await settleUntil(() => !!inPanel("Take it back"));
    expect(panel()?.textContent).toContain("Capital takes it back with its own action, Delete an hour: Take “Write the Q3 summary” at 14:00 on 2026-12-12 off the plan.");
    // The check only read.
    expect(calls).toEqual([]);
    expect(app.hours()).toHaveLength(1);

    await click(inPanel("Take it back"));
    await settleUntil(() => !!panel()?.textContent?.includes("Taken back by Capital."));
    expect(calls).toEqual([["capital.hour.delete.v1", { id: planned.hour?.id, expectedUpdatedAt: planned.hour?.updatedAt, expectedWorkspace: "test" }]]);
    expect(app.hours()).toHaveLength(0);
    expect(must(c.state.conv).fileNotes).toEqual(["The person took back these steps of yours through their apps: “Plan Write the Q3 summary at 14:00” in turn 2 (Capital)."]);

    await click(inPanel("Undo"));
    await settleUntil(() => !!panel()?.textContent?.includes("Undone"));
    expect(panel()?.textContent).toContain("Undone through Capital: Put “Write the Q3 summary” at 14:00 on 2026-12-12 back on the plan.");
    expect(calls.at(-1)?.[0]).toBe("capital.hour.restore.v1");
    expect(app.hours()).toEqual([expect.objectContaining({ id: planned.hour?.id, intention: "Write the Q3 summary", startTime: "14:00", status: "planned" })]);
    expect(must(c.state.conv).fileNotes).toBeUndefined();
  });

  it("leaves an hour closed since as it is, and says why", async () => {
    const { c, app, planned } = await setup();
    await app.run("capital.hour.close.v1", { id: planned.hour?.id, actualActivity: "Wrote it", score: 4, focus: 4, energy: "High", interruptions: 0 });
    await show(c);
    await openAtStep();
    await click(inPanel("Take back this step"));
    await settleUntil(() => !!inPanel("Take it back"));
    await click(inPanel("Take it back"));
    await settleUntil(() => !!panel()?.querySelector('[role="alert"]'));
    expect(panel()?.textContent).toContain("That changed since, so it was left as it is.");
    expect(app.hours()).toEqual([expect.objectContaining({ status: "completed", actualActivity: "Wrote it" })]);
  });

  it("offers nothing with Replay off", async () => {
    const { c, calls, app } = await setup({});
    expect(await c.replayInverseCheck(must(c.state.conv), "r1:h1")).toEqual({ ok: false, reason: "Replay is off." });
    expect(await c.replayInverseRun(must(c.state.conv), "r1:h1")).toEqual({ ok: false, reason: "Replay is off." });
    expect(calls).toEqual([]);
    expect(app.hours()).toHaveLength(1);
  });
});

function must<T>(v: T | null | undefined): T { if (v == null) throw new Error("missing value"); return v; }
