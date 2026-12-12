// @vitest-environment happy-dom
// Replay (labs, app setting `labsReplay`): a Capital take-back shown in Capital. Between the take-back's two presses,
// Show in Capital opens Capital beside the chat with view params naming the record, the edit time and workspace its way
// back was made for, the step and its turn (core/replay-capital-look.ts); Capital only shows. This runs the real Capital
// worker and reads the params with Capital's own reader (apps/capital/src/rewindLook.ts), so what Replay sends is what
// Capital draws. Nothing is taken back, written or sent by it.
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { render } from "preact";
import { act } from "preact/test-utils";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { CAPITAL_APP_ID, capitalLookOf } from "../src/core/replay-capital-look";
import type { StepInverse } from "../src/core/replay-inverse";
import type { WorldStep } from "../src/core/replay-world";
import type { Conversation, ConvItem, ModelMessage, Run, Step } from "../src/core/types";
import { Chat } from "../src/ui/Chat";
import { Controller } from "../src/ui/controller";

type Handler = (input: Record<string, unknown>, ctx: unknown) => Promise<unknown>;
type Answer = Record<string, unknown> & { hour?: { id: string; updatedAt: string } };

// The real Capital worker, loaded at run time from its own app (not compiled with this app's settings).
const CAPITAL = join(dirname(fileURLToPath(import.meta.url)), "../../capital");
const capital = (await import(/* @vite-ignore */ join(CAPITAL, "src/worker.ts"))).default as Record<string, Handler>;
type LookState = { at: "fields"; what: string; name: string; fields: { label: string; kind: string; now?: string; after?: string }[] } | { at: "refused"; reason: string };
const look = (await import(/* @vite-ignore */ join(CAPITAL, "src/rewindLook.ts"))) as {
  rewindLookOf(params: unknown): unknown;
  lookState(look: unknown, rows: readonly Record<string, unknown>[] | undefined, workspace: string | undefined): LookState;
  lookSummary(look: unknown, s: LookState): string;
};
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
  const opened: { app: string; view: string; slot: string; params: unknown }[] = [];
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
    ui: { setTitle() {}, island() {}, toast() {}, openView(o: { app: string; view: string; slot: string; params: unknown }) { opened.push(o); } },
    invoke,
  };
  return { mini, calls, opened };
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

const TITLE = "Plan Write the Q3 summary at 14:00";
const PLAN = { intention: "Write the Q3 summary", category: "Learning", workMode: "agent", date: "2026-12-12", startTime: "14:00" };

/**
 * A chat whose second turn planned an hour in Capital, through the real worker, with the answer it gave kept on the step;
 * with `close`, the same turn then closed that hour out.
 */
async function setup(settings: Record<string, unknown> = { labsReplay: true }, close = false) {
  const app = capitalApp();
  const planned = await app.run("capital.hour.plan.v1", PLAN);
  const steps = [tool("h1", "capital.hour.plan.v1", { title: TITLE, risk: "write_local", input: PLAN, output: planned })];
  if (close) {
    const input = { id: planned.hour?.id, actualActivity: "Wrote it", score: 4, focus: 4, energy: "High", interruptions: 0 };
    steps.push(tool("h2", "capital.hour.close.v1", { title: "Close out Write the Q3 summary", risk: "write_local", input, output: await app.run("capital.hour.close.v1", input) }));
  }
  const s = stub(settings, app);
  const c = new Controller(s.mini as never, init);
  controllers.push(c);
  await c.load();
  await c.store.saveRun(run("r0"));
  await c.store.saveRun(run("r1", steps));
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
const panel = () => world()?.querySelector<HTMLElement>(".ag-replay-inverse");
const inPanel = (text: string) => [...(panel()?.querySelectorAll("button") ?? [])].find((b) => b.textContent?.trim().startsWith(text));
const openAtStep = async (title: string) => {
  await click(btn("Replay"));
  await settleUntil(() => steps().some((s) => s.textContent?.includes(title)));
  await click(steps().find((s) => s.textContent?.includes(title)));
  await settleUntil(() => !!inPanel("Take back this step"));
};
const checkTakeBack = async () => {
  await click(inPanel("Take back this step"));
  await settleUntil(() => !!inPanel("Take it back"));
};
/** What Capital would draw from what Replay opened it with, against its records now. */
const drawn = (params: unknown, rows: readonly Record<string, unknown>[], workspace = "test") => {
  const l = look.rewindLookOf(params);
  expect(l).toBeTruthy();
  const s = look.lookState(l, rows, workspace);
  return { s, summary: look.lookSummary(l, s) };
};

describe("Replay: a Capital take-back shown in Capital", () => {
  it("opens Capital beside the chat between the two presses, and Capital draws the hour going off the plan", async () => {
    const { c, app, planned, calls, opened } = await setup();
    await show(c);
    await openAtStep(TITLE);
    // Before the check there is nothing to show yet.
    expect(inPanel("Show in Capital")).toBeUndefined();
    await checkTakeBack();
    expect(inPanel("Show over the note")).toBeUndefined();
    await click(inPanel("Show in Capital"));
    expect(opened).toEqual([{ app: CAPITAL_APP_ID, view: "main", slot: "pane", params: { rewindLook: {
      record: "hour", kind: "remove", id: planned.hour?.id, expectedUpdatedAt: planned.hour?.updatedAt, workspace: "test", step: TITLE, turn: 2,
    } } }]);
    expect(panel()?.querySelector("[role='status']")?.textContent).toBe("Asked Capital to show it beside the chat. It only shows; nothing changes there.");
    // Capital reads it and draws the hour struck, as it is now.
    const { s, summary } = drawn(opened[0]?.params, app.hours());
    expect(summary).toBe("It would take “Write the Q3 summary” at 14:00 on 2026-12-12 off the plan.");
    expect(s.at === "fields" && s.fields.slice(0, 3)).toEqual([
      { label: "Intention", kind: "gone", now: "Write the Q3 summary" }, { label: "Date", kind: "gone", now: "2026-12-12" }, { label: "Start time", kind: "gone", now: "14:00" },
    ]);
    // In another workspace, Capital shows nothing.
    expect(drawn(opened[0]?.params, app.hours(), "other").summary).toBe("Nothing is shown: That change was made in another workspace, so nothing is shown here.");
    // Nothing was taken back: the take-back still waits for its own press, and the hour is still planned.
    expect(calls).toEqual([]);
    expect(app.hours()).toHaveLength(1);
    expect(inPanel("Take it back")).toBeTruthy();
    expect(must(c.state.conv).fileNotes).toBeUndefined();
    // Cancel takes the line away with the panel.
    await click(inPanel("Cancel"));
    await settleUntil(() => !!inPanel("Take back this step"));
    await checkTakeBack();
    expect(panel()?.querySelector("[role='status']")).toBeNull();
  });

  it("shows a closed-out hour going back as it was, and stops drawing once the hour changed since", async () => {
    const { c, app, opened } = await setup({ labsReplay: true }, true);
    await show(c);
    await openAtStep("Close out Write the Q3 summary");
    await checkTakeBack();
    await click(inPanel("Show in Capital"));
    const params = opened[0]?.params as { rewindLook: { kind: string; row: Record<string, unknown> } };
    expect(params.rewindLook.kind).toBe("restore");
    expect(params.rewindLook.row).toEqual(expect.objectContaining({ intention: "Write the Q3 summary", status: "planned" }));
    const { s, summary } = drawn(params, app.hours());
    expect(summary).toBe("It would put “Write the Q3 summary” at 14:00 on 2026-12-12 back as it was: 6 fields change.");
    expect(s.at === "fields" && s.fields.find((f) => f.label === "Status")).toEqual({ label: "Status", kind: "changed", now: "completed", after: "planned" });
    expect(s.at === "fields" && s.fields.find((f) => f.label === "Intention")).toEqual({ label: "Intention", kind: "same", now: "Write the Q3 summary" });
    // Edited in Capital since: the take-back would leave it alone, so nothing is drawn.
    const hour = must(app.hours()[0]);
    await app.run("capital.hour.close.v1", { id: hour.id, actualActivity: "Rewrote it", score: 5, focus: 5, energy: "High", interruptions: 0 });
    expect(drawn(params, app.hours()).summary).toBe("Nothing is shown: It changed since the step, so Capital would leave it as it is.");
  });

  it("does nothing with the lab off", async () => {
    const { c, opened } = await setup({});
    const scope = { step: { app: "capital", title: TITLE, turn: 2 } as WorldStep, appName: "Capital", actionTitle: "Delete an hour", destructive: true,
      hint: { action: "capital.hour.delete.v1", input: { id: "h_1", expectedUpdatedAt: "2026-12-12T10:00:00.000Z" }, line: null } } as StepInverse;
    expect(c.replayCapitalLook(must(c.state.conv), scope)).toEqual({ ok: false, error: "Replay is off." });
    expect(opened).toEqual([]);
    await show(c);
    expect(btn("Replay")).toBeUndefined();
  });
});

describe("capitalLookOf", () => {
  const step = { app: "capital", title: "Plan an hour", turn: 1 } as WorldStep;
  const of = (action: string, input: Record<string, unknown>, s: WorldStep = step) => capitalLookOf({ step: s, hint: { action, input, line: null } });
  const AT = "2026-12-12T10:00:00.000Z";
  it("names only Capital's own take-off and put-back, with plain ids", () => {
    expect(of("capital.hour.delete.v1", { id: "h_1", expectedUpdatedAt: AT, expectedWorkspace: "w" })).toEqual({ rewindLook: { record: "hour", kind: "remove", id: "h_1", expectedUpdatedAt: AT, workspace: "w", step: "Plan an hour", turn: 1 } });
    expect(of("capital.backlog.restore.v1", { item: { id: "b_1", title: "Read" } })).toEqual({ rewindLook: { record: "item", kind: "restore", id: "b_1", row: { id: "b_1", title: "Read" }, step: "Plan an hour", turn: 1 } });
    // A take-off with no edit time, an odd id, another app's step or another action: nothing.
    expect(of("capital.hour.delete.v1", { id: "h_1" })).toBeUndefined();
    expect(of("capital.hour.delete.v1", { id: "../h", expectedUpdatedAt: AT })).toBeUndefined();
    expect(of("capital.hour.delete.v1", { id: "h_1", expectedUpdatedAt: 5 })).toBeUndefined();
    expect(of("capital.hour.restore.v1", { hour: "h_1" })).toBeUndefined();
    expect(of("capital.hour.restore.v1", { hour: { id: "h_1", notes: "x".repeat(9000) } })).toBeUndefined();
    expect(of("capital.task.update.v1", { id: "t_1", expectedUpdatedAt: AT })).toBeUndefined();
    expect(of("capital.hour.delete.v1", { id: "h_1", expectedUpdatedAt: AT }, { ...step, app: "notes" })).toBeUndefined();
  });
});

function must<T>(v: T | null | undefined): T { if (v == null) throw new Error("missing value"); return v; }
