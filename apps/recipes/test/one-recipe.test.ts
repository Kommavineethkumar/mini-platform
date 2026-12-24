// "Run a recipe": the card of one recipe (src/oneRecipe.ts), and what the worker reads and tells for it.
import { describe, expect, it, vi } from "vitest";
import { checkWidgetData } from "@mini/sdk";
import manifest from "../manifest.json";
import worker from "../src/worker";
import { KEY, type Recipe, type RunRecord } from "../src/core";
import { lastRunOf, oneRecipeWidget, opensFirst, recipeChoices } from "../src/oneRecipe";
import { fakeCtx } from "./fake-ctx";

const NOW = Date.UTC(2026, 11, 24, 9, 0);
const recipe = (over: Partial<Recipe> = {}): Recipe => ({ id: "tidy", title: "Tidy up", description: "Moves old files", icon: "folder", category: "notes", inputs: [], steps: [{ action: "files.list.v1", input: {} }], prompt: "", actions: [], mode: "ask", builtin: false, ...over } as Recipe);
const run = (over: Partial<RunRecord> = {}): RunRecord => ({ id: "x", recipeId: "tidy", at: NOW - 60_000, durationMs: 1, via: "manual", status: "ok", summary: "1/1 steps done", steps: [], ...over });
const card = (over: Partial<Parameters<typeof oneRecipeWidget>[0]> = {}) => { const w = oneRecipeWidget({ recipe: recipe(), asked: true, runs: [], marks: [], ...over }, NOW); expect(checkWidgetData(w)).toBeNull(); expect((w.glance?.text ?? "").length).toBeLessThanOrEqual(24); return w; };

describe("the card of one recipe", () => {
  it("draws a recipe with a long description", () => { card({ recipe: { ...recipe(), description: "What it does, at length. ".repeat(20) } }); });
  it("is called by its recipe, says its name once, has one Run button, and says nothing private in the glance", () => {
    const w = card();
    expect([w.chosen, w.items?.map((i) => [i.title, i.private]), w.glance?.text]).toEqual([{ text: "Tidy up" }, [["Moves old files", true]], "Not run yet"]);
    expect(manifest.widgets.find((x) => x.id === "run")?.options?.map((o) => (o as { title?: boolean }).title)).toEqual([true]);
    expect(card({ recipe: recipe({ description: "" }) }).items?.[0]?.title).toBe("Ready to run");
    expect(w.actions).toEqual([{ id: "recipes.run.v1", label: "Run", icon: "play", input: { id: "tidy", since: NOW } }]);
  });

  it("says what came of the last run, whoever started it", () => {
    const at = (r: RunRecord) => { const w = card({ runs: [run({ id: "old", at: 1 }), r, run({ recipeId: "other", at: NOW })] }); return [w.items?.[1]?.title, w.items?.[1]?.tint, w.glance?.text]; };
    expect(at(run())).toEqual(["Every step worked", "ok", "Last run worked"]);
    expect(at(run({ status: "error", steps: [{ action: "a", label: "Write the note", status: "error", error: "The disk is full.", ms: 1 }] }))).toEqual(["Failed. Write the note: The disk is full.", "danger", "Last run failed"]);
    expect(at(run({ status: "partial", error: "One step was left out" }))[2]).toBe("Finished in part");
    expect(at(run({ stopped: true, status: "partial" }))[2]).toBe("Last run stopped");
    expect(at(run({ undone: { at: 1 } as never }))[2]).toBe("Taken back");
    expect(lastRunOf([run({ status: "skipped" }), run({ id: "y", at: 5 })], "tidy")?.id).toBe("y");
  });

  it("while it runs the button is Stop, and once that is pressed there is none", () => {
    const mark = { runId: "run_1", recipeId: "tidy", at: NOW - 1000 };
    const w = card({ marks: [mark, { runId: "z", recipeId: "other", at: NOW }], runs: [run()] });
    expect(w.actions).toEqual([{ id: "recipes.run.stop.v1", label: "Stop", icon: "stop", input: { runId: "run_1" }, done: "Stopping after this step" }]);
    expect([w.items?.length, w.glance?.text]).toEqual([1, "Running"]);
    const s = card({ marks: [mark], stopping: new Map([["run_1", NOW]]) });
    expect([s.actions, s.items?.[0]?.title]).toEqual([undefined, "Stops after this step"]);
    // One that was cut off never says it ended: a while after Stop, it can be run again.
    expect(card({ marks: [mark], stopping: new Map([["run_1", NOW - 3 * 60_000]]) }).actions?.[0]?.label).toBe("Run");
    // A mark left behind by a Mini that was closed is no run.
    expect(card({ marks: [{ ...mark, at: NOW - 24 * 3600_000 }] }).actions?.[0]?.label).toBe("Run");
  });

  it("a recipe that has something to ask opens its page instead", () => {
    const asks = [
      recipe({ inputs: [{ name: "who", label: "Who", type: "text", required: true }] as Recipe["inputs"] }),
      recipe({ steps: [{ action: "a", input: {}, ask: true }] as Recipe["steps"] }),
      recipe({ prompt: "Write a summary" }),
    ];
    expect(asks.map(opensFirst)).toEqual(["Needs your answers first", "Asks you before a step", "Goes on with the Agent"]);
    for (const r of asks) {
      const w = card({ recipe: r });
      expect([w.actions, w.footer]).toEqual([undefined, { text: "Open it to run", open: { app: "dev.mini.recipes", view: "main", params: { recipeId: "tidy" } } }]);
    }
    expect(opensFirst(recipe({ inputs: [{ name: "who", label: "Who", type: "text", required: true, default: "me" }] as Recipe["inputs"] }))).toBe("");
  });

  it("asks to choose one first, and says when the chosen one is gone", () => {
    expect(card({ recipe: undefined, asked: false }).chosen).toEqual({ ask: "recipe" });
    expect(card({ recipe: undefined }).chosen).toEqual({ ask: "recipe", gone: "recipe" });
  });

  it("offers the ones run lately first, and says which open their page", () => {
    const list = [recipe({ id: "b", title: "Ready", builtin: true }), recipe({ id: "p", title: "Ready, asks", builtin: true, prompt: "x" }), recipe({ id: "m", title: "Mine" }), recipe({ id: "l", title: "Lately", builtin: true })];
    expect(recipeChoices(list, [run({ recipeId: "l" })]).map((c) => c.label)).toEqual(["Lately", "Mine", "Ready", "Ready, asks"]);
    expect(recipeChoices(list, [], undefined, "ready").map((c) => c.label)).toEqual(["Ready", "Ready, asks"]);
    expect(recipeChoices(list, [], "p")[0]).toEqual({ value: "p", label: "Ready, asks", hint: "Goes on with the Agent" });
  });

  it("its preview can be drawn, with the button", () => {
    const w = manifest.widgets.find((x) => x.id === "run");
    expect(checkWidgetData(w?.preview)).toBeNull();
    expect(JSON.stringify(w?.preview).length).toBeLessThan(8192);
  });
});

describe("the worker", () => {
  const user = { kind: "user" } as const;
  it("tells the card when a run begins, and shows the run after it", async () => {
    const said: { w: string; data: { actions?: { label: string }[] }; input?: unknown }[] = [];
    const f = fakeCtx({ actor: user as never, actions: [{ id: "files.list.v1", appId: "dev.mini.files", sideEffect: "none" }], invoke: () => ({ files: [] }) });
    f.ctx.widgets = { update: vi.fn(async (w: string, data: unknown, input?: unknown) => { said.push({ w, data: data as never, input }); return { accepted: true }; }) as never };
    await f.ctx.cap("storage.kv", "set", { key: `${KEY.recipe}tidy`, value: recipe({ actions: ["files.list.v1"] }) });
    const read = () => worker["recipes.widget.run.v1"]({ recipe: "tidy" }, f.ctx);
    expect((await read()).actions?.[0]?.id).toBe("recipes.run.v1");
    await worker["recipes.run.v1"]({ id: "tidy" }, f.ctx);
    expect(said.map((x) => [x.w, x.input, x.data.actions?.map((a) => a.label)])).toEqual([["run", { recipe: "tidy" }, ["Stop"]]]);
    const after = await read();
    expect([after.actions?.[0]?.label, after.glance?.text]).toEqual(["Run", "Last run worked"]);
  });

  it("shows a run that is going, and one that was told to stop", async () => {
    const f = fakeCtx({ actor: user as never });
    const set = (key: string, value: unknown) => f.ctx.cap("storage.kv", "set", { key, value });
    await set(`${KEY.recipe}tidy`, recipe());
    await set(`${KEY.running}run_99999`, { runId: "run_99999", recipeId: "tidy", at: Date.now() });
    const read = () => worker["recipes.widget.run.v1"]({ recipe: "tidy" }, f.ctx);
    expect((await read()).actions?.[0]?.input).toEqual({ runId: "run_99999" });
    await worker["recipes.run.stop.v1"]({ runId: "run_99999" }, f.ctx);
    expect((await read()).glance?.text).toBe("Stopping");
    expect((await worker["recipes.widget.run.v1"]({ recipe: "nope" }, f.ctx)).chosen?.gone).toBe("recipe");
    const all = await worker["recipes.widget.recipes.v1"]({}, f.ctx);
    expect([all.choices.length > 3, all.more]).toEqual([true, undefined]);
    expect((await worker["recipes.widget.recipes.v1"]({ find: "tidy up" }, f.ctx)).choices.map((c) => c.value)).toEqual(["tidy"]);
    for (let i = 0; i < 100; i++) await set(`${KEY.recipe}r${i}`, recipe({ id: `r${i}`, title: `Mine ${i}` }));
    const many = await worker["recipes.widget.recipes.v1"]({}, f.ctx);
    expect([many.choices.length, many.more]).toEqual([100, true]);
  });
});
