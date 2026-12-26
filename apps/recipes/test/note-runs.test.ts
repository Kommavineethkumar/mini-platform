// A recipe note (Notes kind `recipe`) run by Recipes: the note's text is the recipe, run exactly as a kept one (mode,
// asks-first steps, the agent part), only for the person (Notes' view or Recipes' own, never an agent run), stoppable
// between steps, its runs kept under the note. And Recipes as a kept.items provider, every reply passing Notes' parser.
import { describe, expect, it } from "vitest";
import type { WorkerCtx } from "@mini/sdk/worker";
import { parseKeptList } from "@mini/sdk/kept";
import { RUN_ACTIONS, parseRecipeNote, parseRecipeRun, recipeNoteText } from "@mini/sdk/runs";
import manifest from "../manifest.json";
import worker from "../src/worker";
import { BUILTIN } from "../src/core";
import { NOT_YOURS, noteRecipeId } from "../src/noteRuns";
import { fakeCtx } from "./fake-ctx";

const NOTES_APP: WorkerCtx["actor"] = { kind: "app", appId: "dev.mini.notes" };
const ACTIONS = [
  { id: "notes.create.v1", appId: "dev.mini.notes", sideEffect: "local" },
  { id: "notes.list.v1", appId: "dev.mini.notes", sideEffect: "none" },
  { id: "mail.send.v1", appId: "dev.acme.mail", sideEffect: "external" },
];

const STANDUP = `# Standup

Five lines for the call.

## Inputs
- focus: Today I'll focus on

## Steps
1. List notes: \`notes.list.v1\`
2. Write it: \`notes.create.v1\` {"text": "Standup {{today}}: {{focus}}"}

## Settings
Mode: ask
`;

type RunIn = Parameters<(typeof worker)["recipes.note.run.v1"]>[0];
const run = (input: Record<string, unknown>, ctx: WorkerCtx) => worker["recipes.note.run.v1"]({ noteId: "n_abc", ...input } as RunIn, ctx);

describe("recipes.note.run.v1", () => {
  it("runs the note's steps as Notes asked, keeps the run under the note, and answers what Notes can draw", async () => {
    const created: string[] = [];
    const { ctx, invoked } = fakeCtx({ actor: NOTES_APP, actions: ACTIONS, invoke: (a, i) => {
      if (a !== "notes.create.v1") return { notes: [] };
      created.push(i.text);
      return { id: "n_new" };
    } });
    const out = await run({ text: STANDUP, inputs: { focus: "ship" } }, ctx);
    expect(out.status).toBe("ok");
    expect(out.recipeId).toBe(noteRecipeId("n_abc"));
    expect(invoked.map((i) => i.action)).toEqual(["notes.list.v1", "notes.create.v1"]);
    expect(created[0]).toMatch(/^Standup \d{4}-\d\d-\d\d: ship$/);
    expect(parseRecipeRun(JSON.parse(JSON.stringify(out)))).toMatchObject({ status: "ok", steps: [{ status: "ok" }, { status: "ok" }] });
    const kept = await worker["recipes.note.runs.v1"]({ noteId: "n_abc" }, ctx);
    expect(kept.runs).toHaveLength(1);
    // nothing about the note is kept as a recipe
    expect((await worker["recipes.list.v1"]({ category: "mine" }, ctx)).recipes).toEqual([]);
  });

  it("applies the mode as for a kept recipe: a step that sends data out does not run in Ask mode", async () => {
    const { ctx, invoked } = fakeCtx({ actor: NOTES_APP, actions: ACTIONS, invoke: () => ({}) });
    const out = await run({ text: "# Mail\n## Steps\n1. Send: `mail.send.v1` {\"to\": \"a@b.c\"}" }, ctx);
    expect(invoked).toEqual([]);
    expect(out.steps[0]).toMatchObject({ status: "skipped", error: "a step that sends something out needs “Run every step”" });
    expect(out.status).toBe("partial");
  });

  it("runs a step that asks first only with the person's yes for this run", async () => {
    const text = "# Ask\n## Steps\n1. `notes.create.v1` {\"text\": \"x\"} (asks first)";
    const skipped = fakeCtx({ actor: NOTES_APP, actions: ACTIONS, invoke: () => ({ id: "n" }) });
    expect((await run({ text }, skipped.ctx)).steps[0]).toMatchObject({ status: "skipped" });
    expect(skipped.invoked).toEqual([]);
    const yes = fakeCtx({ actor: NOTES_APP, actions: ACTIONS, invoke: () => ({ id: "n" }) });
    expect((await run({ text, confirmed: [0] }, yes.ctx)).steps[0]).toMatchObject({ status: "ok" });
  });

  it("hands the agent part to the Agent's panel, as Recipes does", async () => {
    const { ctx } = fakeCtx({ actor: NOTES_APP, actions: ACTIONS });
    const out = await run({ text: "# Ask\n\n## Ask the Agent\nSay hello to {{name}}.\n\n## Inputs\n- name: Name (required)" , inputs: { name: "Ada" } }, ctx);
    expect(out.status).toBe("handoff");
    expect(parseRecipeRun(out)?.handoff).toMatchObject({ app: "dev.mini.agent", view: "panel" });
    expect(String(out.handoff?.params.prompt)).toContain("Say hello to Ada.");
  });

  it("refuses an agent run, another app, a call with a run behind it, and an external agent", async () => {
    const refused: [WorkerCtx["actor"], string | undefined][] = [
      [{ kind: "agent", appId: "dev.mini.agent", runId: "r1" }, "r1"], [{ kind: "app", appId: "dev.mini.browser" }, undefined], [NOTES_APP, "r1"], [{ kind: "external" } as WorkerCtx["actor"], undefined],
    ];
    for (const [actor, task] of refused) {
      const made = fakeCtx({ actor, actions: ACTIONS, invoke: () => ({}) });
      const ctx: WorkerCtx = task ? { ...made.ctx, task } : made.ctx;
      const { invoked } = made;
      await expect(run({ text: STANDUP }, ctx)).rejects.toThrow(NOT_YOURS);
      await expect(worker["recipes.note.runs.v1"]({ noteId: "n_abc" }, ctx)).rejects.toThrow(NOT_YOURS);
      await expect(worker["recipes.note.stop.v1"]({ runKey: "key_12345" }, ctx)).rejects.toThrow(NOT_YOURS);
      expect(invoked).toEqual([]);
    }
    // the person and Recipes' own view may
    for (const actor of [{ kind: "user" }, { kind: "app", appId: "dev.mini.recipes" }] as WorkerCtx["actor"][]) {
      const { ctx } = fakeCtx({ actor, actions: ACTIONS, invoke: () => ({}) });
      expect((await run({ text: STANDUP }, ctx)).status).toBe("ok");
    }
  });

  it("says which line is wrong, and runs nothing", async () => {
    const { ctx, invoked } = fakeCtx({ actor: NOTES_APP, actions: ACTIONS, invoke: () => ({}) });
    await expect(run({ text: "# T\n## Steps\n1. `notes.create.v1` {broken" }, ctx)).rejects.toThrow(/^Line 3: the step's input is not valid JSON/);
    await expect(run({ text: "# T" }, ctx)).rejects.toThrow(/add steps/);
    await expect(run({ text: STANDUP, noteId: "../../etc" }, ctx)).rejects.toThrow(/noteId/);
    await expect(run({ text: STANDUP, runKey: "short" }, ctx)).rejects.toThrow(/runKey/);
    await expect(run({ text: 42 }, ctx)).rejects.toThrow();
    expect(invoked).toEqual([]);
  });

  it("stops between steps when the person presses Stop, and leaves no stop behind", async () => {
    let stopNow: (() => unknown) | null = null;
    const { ctx, store, invoked } = fakeCtx({
      actor: NOTES_APP, actions: ACTIONS,
      invoke: async (action) => { if (action === "notes.list.v1") await stopNow?.(); return {}; },
    });
    stopNow = () => worker["recipes.note.stop.v1"]({ runKey: "key_12345" }, ctx);
    const out = await run({ text: STANDUP, runKey: "key_12345" }, ctx);
    expect(invoked.map((i) => i.action)).toEqual(["notes.list.v1"]);
    expect(out.stopped).toBe(true);
    expect(out.steps.map((s) => s.status)).toEqual(["ok", "skipped"]);
    expect(out.steps[1]?.error).toBe("you stopped the run");
    expect(out.summary).toMatch(/^Stopped\./);
    expect([...store.keys()].filter((k) => k.startsWith("note-stop:") || k.startsWith("note-running:"))).toEqual([]);
    // a Stop after the run ended changes nothing
    expect(await worker["recipes.note.stop.v1"]({ runKey: "key_12345" }, ctx)).toEqual({ stopping: false });
    expect([...store.keys()].filter((k) => k.startsWith("note-stop:"))).toEqual([]);
  });

  it("keeps the last 20 runs of a note", async () => {
    const { ctx } = fakeCtx({ actor: NOTES_APP, actions: ACTIONS, invoke: () => ({}) });
    for (let i = 0; i < 22; i++) await run({ text: STANDUP }, ctx);
    expect((await worker["recipes.note.runs.v1"]({ noteId: "n_abc" }, ctx)).runs).toHaveLength(20);
    expect((await worker["recipes.note.runs.v1"]({ noteId: "n_other" }, ctx)).runs).toEqual([]);
  });
});

describe("a kept recipe as a note", () => {
  it("every built-in recipe reads back from its note text as it is", () => {
    for (const b of BUILTIN) {
      const { recipe, problems } = parseRecipeNote(recipeNoteText(b));
      expect(problems, b.id).toEqual([]);
      expect(recipe.title).toBe(b.title);
      expect(recipe.mode).toBe(b.mode);
      expect(recipe.prompt).toBe(b.prompt.trim());
      const whole = (s: { input?: unknown }) => ({ ...s, input: s.input ?? {} }); // no input and an empty one say the same
      expect(recipe.steps.map(({ line: _l, ...s }) => whole(s))).toEqual(b.steps.map(whole));
      expect(recipe.inputs.map((i) => i.name)).toEqual(b.inputs.map((i) => i.name));
      expect(new Set(recipe.actions)).toEqual(new Set(b.actions));
    }
  });
});

describe("recipes.kept.list.v1", () => {
  const meetsContract = <T,>(raw: T): T => {
    const json = JSON.parse(JSON.stringify(raw));
    expect(parseKeptList(json), "list reply against @mini/sdk/kept").toEqual(json);
    return raw;
  };
  type ListIn = Parameters<(typeof worker)["recipes.kept.list.v1"]>[0];
  const list = async (input: unknown, ctx: WorkerCtx) => meetsContract(await worker["recipes.kept.list.v1"](input as ListIn, ctx));

  it("lists your recipes first, then the built-in ones, opening each in Recipes", async () => {
    const { ctx } = fakeCtx({ actor: NOTES_APP });
    type SaveIn = Parameters<(typeof worker)["recipes.save.v1"]>[0];
    await worker["recipes.save.v1"]({ recipe: { title: "Mine <b>bold</b>\nline", description: "Desc\u202e", prompt: "Hi", steps: [], actions: [], inputs: [] } } as unknown as SaveIn, { ...ctx, actor: { kind: "user" } });
    const out = await list({}, ctx);
    expect(out.sources).toEqual([{ id: "recipes", label: "Recipes", icon: "wand", count: BUILTIN.length + 1 }]);
    expect(out.items[0]).toMatchObject({ title: "Mine <b>bold</b> line", snippet: "Desc", badge: "Yours", open: { view: "main", params: { recipeId: out.items[0]?.id } } });
    expect(out.items.slice(1).every((i) => i.badge === "Built in")).toBe(true);
    expect(out.total).toBe(BUILTIN.length + 1);
    // never a prompt or a step
    expect(JSON.stringify(out)).not.toContain("Hi\"");
  });

  it("filters, pages and answers an unknown source with nothing", async () => {
    const { ctx } = fakeCtx({ actor: NOTES_APP });
    const first = await list({ limit: 2 }, ctx);
    expect(first.items).toHaveLength(2);
    expect(first.nextCursor).toBe("2");
    const next = await list({ limit: 2, cursor: first.nextCursor }, ctx);
    expect(next.items[0]?.id).not.toBe(first.items[0]?.id);
    expect((await list({ query: "terminal error" }, ctx)).items.map((i) => i.id)).toEqual(["explain-terminal-error"]);
    expect((await list({ source: "memory" }, ctx)).items).toEqual([]);
    expect((await list({ limit: 1e9, cursor: "nonsense" }, ctx)).items.length).toBeLessThanOrEqual(100);
  });

  it("is declared as Notes finds it: read-only, answered by the worker, and kept.items is provided", () => {
    const a = manifest.actions.find((x) => x.id === "recipes.kept.list.v1");
    expect(a).toMatchObject({ sideEffect: "none", handler: "worker" });
    expect((manifest as { provides?: unknown }).provides).toEqual([{ id: "kept.items", version: "1.0.0", features: ["list"] }, { id: "linked.items", version: "1.0.0" }]);
    for (const id of [RUN_ACTIONS.recipe.run, RUN_ACTIONS.recipe.stop, RUN_ACTIONS.recipe.runs]) expect(manifest.actions.some((x) => x.id === id), id).toBe(true);
    expect(manifest.actions.find((x) => x.id === RUN_ACTIONS.recipe.run)?.sideEffect).toBe(manifest.actions.find((x) => x.id === "recipes.run.v1")?.sideEffect);
  });
});
