// @vitest-environment happy-dom
// Replay (labs, app setting `labsReplay`): the hub's "an inverse per action class". A routine is the change an Agent run
// leaves behind that keeps acting after the run, so Recipes now answers making and deleting one with its own way back: a
// step that set up a routine can be taken back through Recipes like a note (marked in the world view, checked on one press,
// run on a second, with Undo), and a routine the run deleted comes back as it was. This runs the real Recipes worker and its
// manifest's catalog entries behind a fake host, so the hint Recipes writes is the hint Replay reads.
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
type Answer = Record<string, unknown> & { routine?: { id: string; updatedAt: number } };

// The real Recipes worker, loaded at run time from its own app (not compiled with this app's settings).
const RECIPES = join(dirname(fileURLToPath(import.meta.url)), "../../recipes");
const recipes = (await import(/* @vite-ignore */ join(RECIPES, "src/worker.ts"))).default as Record<string, Handler>;
const manifest = JSON.parse(readFileSync(join(RECIPES, "manifest.json"), "utf8")) as { actions: { id: string; title: string; sideEffect: string }[] };
const ACTIONS = manifest.actions.map((a) => ({ id: a.id, appId: "dev.mini.recipes", appName: "Recipes", title: a.title, sideEffect: a.sideEffect }));

/** Recipes as installed in the workspace "test", with its own storage and the host's schedule, called by an Agent run. */
function recipesApp() {
  const rows = new Map<string, unknown>();
  const schedules = new Map<string, { id: string; enabled: boolean }>();
  const clone = <T,>(v: T): T => (v === undefined ? v : structuredClone(v));
  const ctx = {
    actor: { kind: "agent", runId: "r1", appId: "dev.mini.agent" }, context: { workspace: "test" }, settings: {}, log() {},
    invoke: async () => { throw Object.assign(new Error("unexpected invoke"), { code: "not_found" }); },
    async cap(capability: string, op: string, args: { key: string; prefix: string; value: unknown; id: string; enabled?: boolean }) {
      if (capability === "notify") return {};
      if (capability === "schedule") {
        if (op === "set") { const e = { ...clone(args), enabled: args.enabled !== false, nextAt: args.enabled === false ? null : 1_000, runs: 0, describe: "Every 15 minutes" }; schedules.set(args.id, e); return { schedule: clone(e) }; }
        if (op === "remove") return { removed: schedules.delete(args.id) };
        if (op === "list") return { schedules: [...schedules.values()].map(clone) };
      }
      if (capability !== "storage.kv") throw new Error(`unexpected capability ${capability}.${op}`);
      switch (op) {
        case "get": return { value: clone(rows.get(args.key) ?? null) };
        case "set": rows.set(args.key, clone(args.value)); return {};
        case "delete": rows.delete(args.key); return {};
        case "list": return { keys: [...rows.keys()].filter((k) => k.startsWith(args.prefix)).sort() };
        case "getPrefix": return { entries: [...rows.keys()].filter((k) => k.startsWith(args.prefix)).sort().map((key) => ({ key, value: clone(rows.get(key)) })) };
        default: throw Object.assign(new Error("unexpected operation"), { code: "capability_not_declared" });
      }
    },
  };
  const run = async (action: string, input: Record<string, unknown>) => {
    const h = recipes[action];
    if (!h) throw new Error(`unknown action ${action}`);
    return (await h(input, ctx)) as Answer;
  };
  const routines = () => [...rows.entries()].filter(([k]) => k.startsWith("routine:")).map(([, v]) => v as Record<string, unknown>);
  const recipe = (id: string) => rows.get(`recipe:${id}`) as (Record<string, unknown> & { title?: string; actions?: string[] }) | undefined;
  return { run, routines, schedules, recipe };
}

function stub(settings: Record<string, unknown>, app: ReturnType<typeof recipesApp>) {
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
  { role: "user", content: "Check the Q3 invoices every morning" }, { role: "assistant", content: [{ type: "text", text: "Set up." }] },
];
const chat = (): Conversation => ({
  id: "conv_1", title: "Invoices", createdAt: 1, updatedAt: 5,
  items: [user("m1", "Hello"), runItem("i1", "r0"), user("m2", "Check the Q3 invoices every morning"), runItem("i2", "r1")],
  history, lastRunId: "r1", lastStatus: "done",
  checkpoints: [{ id: "cp_1", runId: "r1", label: "Before “Check the Q3 invoices every morning”", itemCount: 3, historyLength: 2, createdAt: 2, files: [] }],
});

const MAKE = { conversationId: "conv_9", prompt: "Any news on the Q3 invoices?", every: 15, label: "Invoice sweep" };
const MADE = "Create the routine Invoice sweep";
const GONE = "Delete the routine Invoice sweep";

/** A chat whose second turn set up a routine in Recipes (or deleted one), through the real worker, with its answer kept on the step. */
async function setup(o: { deleted?: boolean; settings?: Record<string, unknown> } = {}) {
  const app = recipesApp();
  const made = await app.run("recipes.routine.create.v1", MAKE);
  const deleted = o.deleted ? await app.run("recipes.routine.delete.v1", { id: made.routine?.id }) : undefined;
  const s = stub(o.settings ?? { labsReplay: true }, app);
  const c = new Controller(s.mini as never, init);
  controllers.push(c);
  await c.load();
  await c.store.saveRun(run("r0"));
  const step = deleted
    ? tool("h1", "recipes.routine.delete.v1", { title: GONE, risk: "destructive", input: { id: made.routine?.id }, output: deleted })
    : tool("h1", "recipes.routine.create.v1", { title: MADE, risk: "write_local", input: MAKE, output: made });
  await c.store.saveRun(run("r1", [step]));
  await c.store.saveConversation(chat(), { raw: true });
  c.set({ convs: await c.store.listConversations() });
  await act(async () => { await c.open("conv_1"); });
  return { c, app, made, ...s };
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
const openAtStep = async (title: string) => {
  await click(btn("Replay"));
  await settleUntil(() => steps().some((s) => s.textContent?.includes(title)));
  await click(steps().find((s) => s.textContent?.includes(title)));
  await settleUntil(() => !!inPanel("Take back this step"));
};

describe("Replay: a routine a run set up is taken back through Recipes", () => {
  it("marks the step, checks first, deletes the routine and its schedule on the second press, and Undo puts it back", async () => {
    const { c, app, made, calls } = await setup();
    const id = must(made.routine).id;
    expect(app.routines()).toHaveLength(1);
    expect(app.schedules.has(id)).toBe(true);
    await show(c);
    await click(btn("Replay"));
    await settleUntil(() => steps().some((s) => s.textContent?.includes(MADE)));
    expect(marks()).toEqual(["Its app can take it back"]);
    await click(steps().find((s) => s.textContent?.includes(MADE)));
    await settleUntil(() => !!inPanel("Take back this step"));
    expect(panel()?.textContent).toContain("No copy was kept, but Recipes named its own way back.");

    await click(inPanel("Take back this step"));
    await settleUntil(() => !!inPanel("Take it back"));
    expect(panel()?.textContent).toContain("Recipes takes it back with its own action, Delete a routine: Delete “Invoice sweep” again.");
    expect(panel()?.textContent).toContain("It removes or overwrites something in Recipes");
    // The check only read.
    expect(calls).toEqual([]);
    expect(app.routines()).toHaveLength(1);

    await click(inPanel("Take it back"));
    await settleUntil(() => !!panel()?.textContent?.includes("Taken back by Recipes."));
    expect(calls).toEqual([["recipes.routine.delete.v1", { id, expectedRoutine: { updatedAt: must(made.routine).updatedAt, enabled: true } }]]);
    expect(app.routines()).toHaveLength(0);
    expect(app.schedules.has(id)).toBe(false);
    expect(must(c.state.conv).fileNotes).toEqual([`The person took back these steps of yours through their apps: “${MADE}” in turn 2 (Recipes).`]);

    await click(inPanel("Undo"));
    await settleUntil(() => !!panel()?.textContent?.includes("Undone"));
    expect(panel()?.textContent).toContain("Undone through Recipes: Put “Invoice sweep” back.");
    expect(calls.at(-1)?.[0]).toBe("recipes.routine.restore.v1");
    expect(app.routines()).toEqual([expect.objectContaining({ id, label: "Invoice sweep", enabled: true, heartbeat: { conversationId: "conv_9", prompt: "Any news on the Q3 invoices?" } })]);
    expect(app.schedules.get(id)?.enabled).toBe(true);
    expect(must(c.state.conv).fileNotes).toBeUndefined();
  });

  it("a routine the run deleted comes back as it was", async () => {
    const { c, app, made, calls } = await setup({ deleted: true });
    const id = must(made.routine).id;
    expect(app.routines()).toHaveLength(0);
    await show(c);
    await openAtStep(GONE);
    await click(inPanel("Take back this step"));
    await settleUntil(() => !!inPanel("Take it back"));
    expect(panel()?.textContent).toContain("Recipes takes it back with its own action, Put back a deleted routine: Put “Invoice sweep” back.");
    await click(inPanel("Take it back"));
    await settleUntil(() => !!panel()?.textContent?.includes("Taken back by Recipes."));
    expect(calls.map(([a]) => a)).toEqual(["recipes.routine.restore.v1"]);
    expect(app.routines()).toEqual([expect.objectContaining({ id, label: "Invoice sweep" })]);
    expect(app.schedules.has(id)).toBe(true);
  });

  it("leaves a routine paused since as it is, and says why", async () => {
    const { c, app, made } = await setup();
    await app.run("recipes.routine.pause.v1", { id: must(made.routine).id });
    await show(c);
    await openAtStep(MADE);
    await click(inPanel("Take back this step"));
    await settleUntil(() => !!inPanel("Take it back"));
    await click(inPanel("Take it back"));
    await settleUntil(() => !!panel()?.querySelector('[role="alert"]'));
    expect(panel()?.textContent).toContain("That routine changed since, so it was left as it is.");
    expect(app.routines()).toEqual([expect.objectContaining({ enabled: false })]);
  });

  it("offers nothing with Replay off", async () => {
    const { c, calls, app } = await setup({ settings: {} });
    expect(await c.replayInverseCheck(must(c.state.conv), "r1:h1")).toEqual({ ok: false, reason: "Replay is off." });
    expect(await c.replayInverseRun(must(c.state.conv), "r1:h1")).toEqual({ ok: false, reason: "Replay is off." });
    expect(calls).toEqual([]);
    expect(app.routines()).toHaveLength(1);
  });
});

// Deleting a recipe and saving over one: Recipes keeps it as it was and answers with putting it back, so these steps are
// taken back through Recipes too, and the put back's own answer gives the Undo.
const RECIPE = { title: "Q3 check", mode: "ask", actions: ["notes.create.v1"], steps: [{ label: "save", action: "notes.create.v1", input: { text: "y" } }] };
const DROPPED = "Delete the recipe Q3 check";
const WIDENED = "Save the recipe Q3 check";

async function setupRecipe(kind: "deleted" | "replaced") {
  const app = recipesApp();
  const first = (await app.run("recipes.save.v1", { recipe: RECIPE })) as Answer & { recipe: { id: string; updatedAt: number } };
  const id = first.recipe.id;
  await new Promise((r) => setTimeout(r, 2));
  const input = kind === "deleted" ? { id } : { recipe: { ...RECIPE, id, title: "Q3 check, wider", actions: ["notes.create.v1", "files.write.v1"] } };
  const action = kind === "deleted" ? "recipes.delete.v1" : "recipes.save.v1";
  const output = await app.run(action, input);
  const s = stub({ labsReplay: true }, app);
  const c = new Controller(s.mini as never, init);
  controllers.push(c);
  await c.load();
  await c.store.saveRun(run("r0"));
  const title = kind === "deleted" ? DROPPED : WIDENED;
  await c.store.saveRun(run("r1", [tool("h1", action, { title, risk: kind === "deleted" ? "destructive" : "write_local", input, output })]));
  await c.store.saveConversation(chat(), { raw: true });
  c.set({ convs: await c.store.listConversations() });
  await act(async () => { await c.open("conv_1"); });
  return { c, app, id, title, first, ...s };
}

describe("Replay: a recipe a run deleted or saved over is taken back through Recipes", () => {
  it("a deleted recipe comes back as it was, and Undo deletes it again", async () => {
    const { c, app, id, first, calls } = await setupRecipe("deleted");
    expect(app.recipe(id)).toBeUndefined();
    await show(c);
    await click(btn("Replay"));
    await settleUntil(() => steps().some((s) => s.textContent?.includes(DROPPED)));
    expect(marks()).toEqual(["Its app can take it back"]);
    await click(steps().find((s) => s.textContent?.includes(DROPPED)));
    await settleUntil(() => !!inPanel("Take back this step"));
    await click(inPanel("Take back this step"));
    await settleUntil(() => !!inPanel("Take it back"));
    expect(panel()?.textContent).toContain("Recipes takes it back with its own action, Put back a recipe: Put the recipe “Q3 check” back.");
    expect(calls).toEqual([]);

    await click(inPanel("Take it back"));
    await settleUntil(() => !!panel()?.textContent?.includes("Taken back by Recipes."));
    expect(calls.map(([a]) => a)).toEqual(["recipes.restore.v1"]);
    expect(app.recipe(id)).toEqual(first.recipe);

    await click(inPanel("Undo"));
    await settleUntil(() => !!panel()?.textContent?.includes("Undone"));
    expect(calls.at(-1)).toEqual(["recipes.delete.v1", { id, expectedUpdatedAt: first.recipe.updatedAt }]);
    expect(app.recipe(id)).toBeUndefined();
  });

  it("a recipe saved over gets its earlier version back, and Undo puts the later one back", async () => {
    const { c, app, id, first, calls } = await setupRecipe("replaced");
    expect(app.recipe(id)?.actions).toEqual(["notes.create.v1", "files.write.v1"]);
    await show(c);
    await openAtStep(WIDENED);
    await click(inPanel("Take back this step"));
    await settleUntil(() => !!inPanel("Take it back"));
    expect(panel()?.textContent).toContain("Put the recipe “Q3 check” back as it was before.");
    await click(inPanel("Take it back"));
    await settleUntil(() => !!panel()?.textContent?.includes("Taken back by Recipes."));
    expect(calls.map(([a]) => a)).toEqual(["recipes.restore.v1"]);
    expect(app.recipe(id)).toEqual(first.recipe);

    await click(inPanel("Undo"));
    await settleUntil(() => !!panel()?.textContent?.includes("Undone"));
    expect(app.recipe(id)?.title).toBe("Q3 check, wider");
  });

  it("leaves a recipe changed since as it is, and says why", async () => {
    const { c, app, id } = await setupRecipe("replaced");
    await new Promise((r) => setTimeout(r, 2));
    await app.run("recipes.save.v1", { recipe: { ...RECIPE, id, title: "Edited by hand" } });
    await show(c);
    await openAtStep(WIDENED);
    await click(inPanel("Take back this step"));
    await settleUntil(() => !!inPanel("Take it back"));
    await click(inPanel("Take it back"));
    await settleUntil(() => !!panel()?.querySelector('[role="alert"]'));
    expect(panel()?.textContent).toContain("That recipe changed since, so it was left as it is.");
    expect(app.recipe(id)?.title).toBe("Edited by hand");
  });
});

function must<T>(v: T | null | undefined): T { if (v == null) throw new Error("missing value"); return v; }
