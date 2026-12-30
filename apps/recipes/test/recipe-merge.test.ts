// Three-way merge for upstream team recipe updates (../recipeMerge.ts).
import { describe, expect, it } from "vitest";
import type { Recipe } from "../src/core";
import { mergeText3Way, mergeUpstreamRecipe } from "../src/recipeMerge";

const baseRecipe = (over: Partial<Recipe> = {}): Recipe => ({
  id: "r-local",
  title: "Weekly Digest",
  description: "Summarises team notes",
  icon: "note",
  category: "notes",
  mode: "ask",
  inputs: [
    { name: "topic", label: "Topic", type: "text", required: true, default: "Product" },
    { name: "note", label: "Target note", type: "note" },
  ],
  steps: [
    { action: "notes.search.v1", label: "Find notes", input: { query: "{{topic}}", limit: 5 } },
    { action: "notes.create.v1", label: "Save draft", input: { title: "Digest" } },
  ],
  prompt: "Line 1: Gather highlights\nLine 2: Group by team\nLine 3: Keep it concise",
  apps: ["dev.mini.notes"],
  actions: ["notes.search.v1", "notes.create.v1"],
  createdAt: 100,
  updatedAt: 200,
  ...over,
});

describe("mergeText3Way", () => {
  it("merges non-overlapping edits on different lines", () => {
    const base = "A\nB\nC\nD";
    const local = "A (local)\nB\nC\nD";
    const upstream = "A\nB\nC\nD (upstream)";
    expect(mergeText3Way(base, local, upstream)).toBe("A (local)\nB\nC\nD (upstream)");
  });

  it("returns null on overlapping conflicting edits", () => {
    const base = "A\nB\nC";
    expect(mergeText3Way(base, "A\nB1\nC", "A\nB2\nC")).toBeNull();
  });
});

describe("mergeUpstreamRecipe", () => {
  it("auto-merges independent local and upstream edits across scalars, prompt, inputs, and steps", () => {
    const base = baseRecipe();
    const local = baseRecipe({
      title: "My Weekly Digest",
      mode: "full",
      inputs: [
        { name: "topic", label: "Topic", type: "text", required: true, default: "Engineering" },
        { name: "note", label: "Target note", type: "note", default: "note_personal_99" },
        { name: "tone", label: "Tone", type: "text", default: "Friendly" },
      ],
      steps: [
        { action: "notes.search.v1", label: "Find my notes", input: { query: "{{topic}}", limit: 5 }, ask: true },
        { action: "notes.create.v1", label: "Save draft", input: { title: "Digest" } },
      ],
      prompt: "Line 1: Gather engineering highlights\nLine 2: Group by team\nLine 3: Keep it concise",
    });
    const upstream = baseRecipe({
      id: "r-upstream",
      description: "Summarises team notes and open tasks",
      suggested: { kind: "daily", at: "09:00" },
      inputs: [
        { name: "topic", label: "Topic", type: "text", required: true, default: "Product" },
        { name: "note", label: "Target note", type: "note" },
        { name: "days", label: "Days", type: "text", default: "7" },
      ],
      steps: [
        { action: "notes.search.v1", label: "Find notes", input: { query: "{{topic}}", limit: 15 } },
        { action: "notes.create.v1", label: "Save draft", input: { title: "Digest" } },
        { action: "tasks.list.v1", label: "Check tasks", input: { status: "open" } },
      ],
      prompt: "Line 1: Gather highlights\nLine 2: Group by team\nLine 3: Keep it concise and add action items",
      apps: ["dev.mini.notes", "dev.mini.tasks"],
      actions: ["notes.search.v1", "notes.create.v1", "tasks.list.v1"],
    });

    const merged = mergeUpstreamRecipe(base, local, upstream);
    expect(merged.hasBase).toBe(true);
    expect(merged.conflicts).toEqual([]);
    expect(merged.recipe.id).toBe("r-local");
    expect(merged.recipe.createdAt).toBe(100);
    // Local scalar & mode edits preserved
    expect(merged.recipe.title).toBe("My Weekly Digest");
    expect(merged.recipe.mode).toBe("full");
    // Upstream scalar & schedule edits adopted
    expect(merged.recipe.description).toBe("Summarises team notes and open tasks");
    expect(merged.recipe.suggested).toEqual({ kind: "daily", at: "09:00" });
    // Prompt 3-way merged cleanly
    expect(merged.recipe.prompt).toBe("Line 1: Gather engineering highlights\nLine 2: Group by team\nLine 3: Keep it concise and add action items");
    // Inputs: local default, personal note choice, local added input, and upstream added input all preserved
    expect(merged.recipe.inputs.map((i) => i.name)).toEqual(["topic", "note", "days", "tone"]);
    expect(merged.recipe.inputs.find((i) => i.name === "topic")?.default).toBe("Engineering");
    expect(merged.recipe.inputs.find((i) => i.name === "note")?.default).toBe("note_personal_99");
    expect(merged.recipe.inputs.find((i) => i.name === "days")?.default).toBe("7");
    expect(merged.recipe.inputs.find((i) => i.name === "tone")?.default).toBe("Friendly");
    // Step 1: disjoint edits (local label+ask, upstream limit=15) merged together; step 3 added by upstream
    expect(merged.recipe.steps).toEqual([
      { action: "notes.search.v1", label: "Find my notes", input: { query: "{{topic}}", limit: 15 }, ask: true },
      { action: "notes.create.v1", label: "Save draft", input: { title: "Digest" } },
      { action: "tasks.list.v1", label: "Check tasks", input: { status: "open" } },
    ]);
    expect(merged.recipe.actions).toContain("tasks.list.v1");
    expect(merged.recipe.apps).toContain("dev.mini.tasks");
    expect(merged.keptLocal).toContain("Name");
    expect(merged.tookUpstream).toContain("Description");
  });

  it("detects conflicts when both sides change the same field, defaults to mine, and applies explicit theirs choice", () => {
    const base = baseRecipe();
    const local = baseRecipe({
      title: "Local Title",
      prompt: "Line 1: Local rewrite\nLine 2: Group by team\nLine 3: Keep it concise",
      steps: [
        { action: "notes.search.v1", label: "Find notes", input: { query: "{{topic}}", limit: 3 } },
        { action: "notes.create.v1", label: "Save draft", input: { title: "Digest" } },
      ],
    });
    const upstream = baseRecipe({
      title: "Upstream Title",
      prompt: "Line 1: Upstream rewrite\nLine 2: Group by team\nLine 3: Keep it concise",
      steps: [
        { action: "notes.search.v1", label: "Find notes", input: { query: "{{topic}}", limit: 20 } },
        { action: "notes.create.v1", label: "Save draft", input: { title: "Digest" } },
      ],
    });

    const defaultMerge = mergeUpstreamRecipe(base, local, upstream);
    expect(defaultMerge.conflicts.map((c) => c.id)).toEqual(["title", "prompt", "step:0"]);
    expect(defaultMerge.conflicts.every((c) => c.choice === "mine")).toBe(true);
    expect(defaultMerge.recipe.title).toBe("Local Title");
    expect(defaultMerge.recipe.steps[0]?.input).toEqual({ query: "{{topic}}", limit: 3 });

    const resolved = mergeUpstreamRecipe(base, local, upstream, { title: "theirs", "step:0": "theirs" });
    expect(resolved.recipe.title).toBe("Upstream Title");
    expect(resolved.recipe.prompt).toBe("Line 1: Local rewrite\nLine 2: Group by team\nLine 3: Keep it concise");
    expect(resolved.recipe.steps[0]?.input).toEqual({ query: "{{topic}}", limit: 20 });
  });

  it("shows the actual carry-on-error choice when step failure rules conflict", () => {
    const base = baseRecipe();
    const local = baseRecipe({ steps: base.steps.map((step, i) => i === 0 ? { ...step, onFail: "carry" as const } : step) });
    const upstream = baseRecipe({ steps: base.steps.map((step, i) => i === 0 ? { ...step, onFail: "retry" as const } : step) });
    const merged = mergeUpstreamRecipe(base, local, upstream);
    const conflict = merged.conflicts.find(c => c.id === "step:0");
    expect(conflict?.mine).toContain("continues on error");
    expect(conflict?.theirs).toContain("retries");
    expect(merged.recipe.steps[0]?.onFail).toBe("carry");
    expect(mergeUpstreamRecipe(base, local, upstream, { "step:0": "theirs" }).recipe.steps[0]?.onFail).toBe("retry");
  });

  it("handles legacy copies without a stored base by surfacing conflicts defaulting to mine instead of silently overwriting", () => {
    const local = baseRecipe({ title: "Custom Local Name", description: "Same desc" });
    const upstream = baseRecipe({ title: "Upstream Name", description: "Same desc" });

    const merged = mergeUpstreamRecipe(undefined, local, upstream);
    expect(merged.hasBase).toBe(false);
    expect(merged.conflicts.map((c) => c.id)).toEqual(["title"]);
    expect(merged.recipe.title).toBe("Custom Local Name");

    const takeTheirs = mergeUpstreamRecipe(undefined, local, upstream, { title: "theirs" });
    expect(takeTheirs.recipe.title).toBe("Upstream Name");
  });

  it("handles edit-vs-delete conflicts cleanly for steps and inputs", () => {
    const base = baseRecipe();
    const local = baseRecipe({
      steps: [
        { action: "notes.search.v1", label: "Find notes", input: { query: "{{topic}}", limit: 5 } },
        { action: "notes.create.v1", label: "Save my custom draft", input: { title: "My Digest" } },
      ],
    });
    const upstream = baseRecipe({
      steps: [
        { action: "notes.search.v1", label: "Find notes", input: { query: "{{topic}}", limit: 5 } },
      ],
    });

    const keepEdited = mergeUpstreamRecipe(base, local, upstream);
    expect(keepEdited.conflicts.map((c) => c.id)).toEqual(["step:1"]);
    expect(keepEdited.recipe.steps).toHaveLength(2);
    expect(keepEdited.recipe.steps[1]?.label).toBe("Save my custom draft");

    const acceptDelete = mergeUpstreamRecipe(base, local, upstream, { "step:1": "theirs" });
    expect(acceptDelete.recipe.steps).toHaveLength(1);
  });
});

describe("steps that use what another step gives", () => {
  const FIND = { action: "notes.search.v1", label: "Find notes", input: { query: "{{topic}}" } };
  const ADD = (n: number) => ({ action: "notes.append.v1", label: "Add them", input: { id: "log", text: `{{steps.${n}.output.text}}` } });
  const of = (steps: Recipe["steps"], prompt = "", over: Partial<Recipe> = {}) => baseRecipe({ steps, prompt, actions: ["notes.*", "tasks.*"], ...over });
  const CHECK = { action: "tasks.list.v1", label: "Check tasks", input: {} };

  it("go on using that step when one side put a step before it", () => {
    const base = of([FIND, ADD(0)], "Sum up {{steps.0.output.text}}");
    // Here a step was put first; the teammate added one at the end and changed the words around it.
    const local = of([CHECK, FIND, ADD(1)], "Sum up {{steps.1.output.text}}");
    const upstream = of([FIND, ADD(0), { action: "notes.create.v1", label: "Tell them", input: { text: "Kept {{steps.1.output.id}}" } }], "Sum up {{steps.0.output.text}}\nBe brief");
    const { recipe, conflicts } = mergeUpstreamRecipe(base, local, upstream);
    expect(conflicts).toEqual([]);
    expect(recipe.steps).toEqual([CHECK, FIND, ADD(1), { action: "notes.create.v1", label: "Tell them", input: { text: "Kept {{steps.2.output.id}}" } }]);
    expect(recipe.prompt).toBe("Sum up {{steps.1.output.text}}\nBe brief");
  });
  it("does so for words changed here when only the teammate changed the steps", () => {
    const base = of([FIND, ADD(0)], "Sum up"), local = of([FIND, ADD(0)], "Sum up {{steps.0.output.text}}"), upstream = of([CHECK, FIND, ADD(1)], "Sum up");
    expect(mergeUpstreamRecipe(base, local, upstream).recipe).toMatchObject({ steps: [CHECK, FIND, ADD(1)], prompt: "Sum up {{steps.1.output.text}}" });
  });
  it("asks which steps to keep when the one that is used was taken out on the other side", () => {
    const base = of([FIND, CHECK]), local = of([FIND, CHECK, ADD(0)]), upstream = of([CHECK, { action: "tasks.add.v1", label: "Add one", input: {} }]);
    const mine = mergeUpstreamRecipe(base, local, upstream);
    expect(mine.conflicts).toMatchObject([{ id: "steps", choice: "mine" }]);
    expect(mine.recipe.steps).toEqual(local.steps);
    expect(mergeUpstreamRecipe(base, local, upstream, { steps: "theirs" }).recipe.steps).toEqual(upstream.steps);
  });
});
