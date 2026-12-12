// A note that runs: the recipe note form (parse, write back, hostile text), notebook cells, who may run a note, and the
// boundary parsers for what the engines answer.
import { describe, expect, it } from "vitest";
import {
  MAX_DEFINITION, MAX_STEPS, NOTEBOOK_STARTER, RECIPE_STARTER, RUN_ACTIONS, mayRunNote, outputText, parseNotebookNote, parseNotebookRun,
  parseRecipeNote, parseRecipeRun, parseRuns, recipeNoteText, runText,
} from "../src/runs";

const STANDUP = `# Standup summary

What I did yesterday, in five lines,
ready before the call.

Another paragraph is just the note.

## Inputs
- day: Activity from (one of: yesterday, today; default: yesterday; required)
- focus: Today I'll focus on
- page: Page (web address)

## Steps
1. Collect activity: \`recipes.activity.v1\` {"day": "{{day}}"}
Some words about the step, part of the note.
2. Write the note: notes.create.v1 {"text": "Standup {{today}}\\n\\n{{steps.0.output.text}}"} (asks first)
3. \`browser.read.v1\`
   \`\`\`json
   {"url": "{{page}}"}
   \`\`\`

## Ask the Agent
Turn the results into five lines.

Plain sentences, no headings.

## Settings
Mode: full
Can use: notes.search.v1, browser.*
`;

describe("parseRecipeNote", () => {
  it("reads title, description, inputs, steps, the agent part, mode and actions", () => {
    const { recipe, problems } = parseRecipeNote(STANDUP);
    expect(problems).toEqual([]);
    expect(recipe.title).toBe("Standup summary");
    expect(recipe.description).toBe("What I did yesterday, in five lines, ready before the call.");
    expect(recipe.inputs).toEqual([
      { name: "day", label: "Activity from", type: "choice", options: ["yesterday", "today"], default: "yesterday", required: true },
      { name: "focus", label: "Today I'll focus on", type: "text" },
      { name: "page", label: "Page", type: "url" },
    ]);
    expect(recipe.steps).toEqual([
      { action: "recipes.activity.v1", label: "Collect activity", input: { day: "{{day}}" }, line: 14 },
      { action: "notes.create.v1", label: "Write the note", input: { text: "Standup {{today}}\n\n{{steps.0.output.text}}" }, ask: true, line: 16 },
      { action: "browser.read.v1", input: { url: "{{page}}" }, line: 17 },
    ]);
    expect(recipe.prompt).toBe("Turn the results into five lines.\n\nPlain sentences, no headings.");
    expect(recipe.mode).toBe("full");
    expect(recipe.actions).toEqual(["recipes.activity.v1", "notes.create.v1", "browser.read.v1", "notes.search.v1", "browser.*"]);
  });

  it("defaults to Ask mode and says what is missing", () => {
    expect(parseRecipeNote("").problems.map((p) => p.message)).toEqual(["give the recipe a title on its first line", "add steps under “## Steps”, a part under “## Ask the Agent”, or both"]);
    const only = parseRecipeNote("# Just a title\n\nwords");
    expect(only.recipe.mode).toBe("ask");
    expect(only.problems).toHaveLength(1);
  });

  it("reads the starter without problems", () => {
    const { recipe, problems } = parseRecipeNote(RECIPE_STARTER);
    expect(problems).toEqual([]);
    expect(recipe.steps).toHaveLength(1);
  });

  it("names the line of each problem and never throws on hostile text", () => {
    const text = [
      "# T",
      "## Inputs",
      "- 1bad: x",
      "not an item",
      "- kind: K (one of: ; required)",
      "- k2: K (sparkles)",
      "- k2: again",
      "## Steps",
      '1. Do it: notes.create.v1 {"a": [1,',
      '2. notes.create.v1 {"__proto__": {"x": 1}}',
      "3. no action here",
      '4. notes.create.v1 ["array"]',
      `5. notes.create.v1 ${"[".repeat(20)}${"]".repeat(20)}`,
      `6. notes.create.v1 {"a":${'{"b":'.repeat(10)}1${"}".repeat(10)}}`,
      "Mode: sideways",
      "Can use: rm -rf",
    ].join("\n");
    const { problems, recipe } = parseRecipeNote(text);
    expect(problems.map((p) => p.line)).toEqual([3, 4, 5, 6, 7, 9, 10, 11, 12, 13, 14, 15, 16, 16, 0]);
    expect(recipe.steps).toEqual([]);
    for (const bad of [null, 42, {}, "\u0000\u202e".repeat(1000), "#".repeat(70_000), "## Steps\n".repeat(5000)]) {
      expect(() => parseRecipeNote(bad)).not.toThrow();
    }
    expect(parseRecipeNote("x".repeat(MAX_DEFINITION + 1)).problems[0]!.message).toMatch(/too long/);
  });

  it("keeps prototype keys and control characters out", () => {
    const { recipe } = parseRecipeNote('# T\u202e\u0007\n## Steps\n1. Go\u0000: notes.create.v1 {"text": "hi"}');
    expect(recipe.title).toBe("T");
    expect(recipe.steps[0]!.label).toBe("Go");
    expect(Object.getPrototypeOf(recipe.steps[0]!.input)).toBe(Object.prototype);
  });

  it("caps steps", () => {
    const text = `# T\n## Steps\n${Array.from({ length: 12 }, (_, i) => `${i + 1}. notes.list.v1`).join("\n")}`;
    const { recipe, problems } = parseRecipeNote(text);
    expect(recipe.steps).toHaveLength(MAX_STEPS);
    expect(problems.map((p) => p.line)).toEqual([13, 14]);
  });

  it("does not read a fenced block in the agent part or prose as anything", () => {
    const { recipe, problems } = parseRecipeNote("# T\n\n```\n## Steps\n1. notes.list.v1\n```\n\n## Ask the Agent\n```\n## Steps\n```\nDo it.");
    expect(problems).toEqual([]);
    expect(recipe.steps).toEqual([]);
    expect(recipe.prompt).toBe("```\n## Steps\n```\nDo it.");
  });
});

describe("recipeNoteText", () => {
  it("is read back as it was written", () => {
    const r = {
      title: "Watch a web page", description: "Compare a page's text.", mode: "full" as const,
      inputs: [{ name: "url", label: "Page address", type: "url" as const, required: true }, { name: "lines", label: "Lines (more is slower)", type: "choice" as const, options: ["80", "200"], default: "200", required: true }],
      steps: [{ label: "Open page", action: "browser.navigate.v1", input: { url: "{{url}}" } }, { action: "browser.page.compare.v1", input: { tabId: "{{steps.0.output.tabId}}" }, ask: true }],
      prompt: "Summarise.\n\nKeep it short.", actions: ["browser.navigate.v1", "browser.page.compare.v1", "notes.create.v1"],
    };
    const { recipe, problems } = parseRecipeNote(recipeNoteText(r));
    expect(problems).toEqual([]);
    expect(recipe.title).toBe(r.title);
    expect(recipe.description).toBe(r.description);
    expect(recipe.mode).toBe("full");
    expect(recipe.inputs).toEqual([r.inputs[0], { ...r.inputs[1], label: "Lines more is slower" }]);
    expect(recipe.steps.map(({ line: _l, ...s }) => s)).toEqual(r.steps);
    expect(recipe.prompt).toBe(r.prompt);
    expect(recipe.actions).toEqual(r.actions);
  });
});

describe("parseNotebookNote", () => {
  it("finds scripts and examples in order, not inside another fence", () => {
    const { title, cells, problems } = parseNotebookNote("# Sizes\n\nprose\n```md\nnot code\n```\n```moldscript\n1 + 1\n```\n```moldscript example\nexample(\"a\", () => 1)\n```\n");
    expect(problems).toEqual([]);
    expect(title).toBe("Sizes");
    expect(cells).toEqual([{ kind: "script", source: "1 + 1", line: 7 }, { kind: "example", source: 'example("a", () => 1)', line: 10 }]);
  });
  it("reads the starter, and says when there is nothing to run", () => {
    expect(parseNotebookNote(NOTEBOOK_STARTER).cells.map((c) => c.kind)).toEqual(["script", "example"]);
    expect(parseNotebookNote("# Empty").problems).toHaveLength(1);
    expect(() => parseNotebookNote(undefined)).not.toThrow();
  });
});

describe("mayRunNote", () => {
  it("lets the person, Notes and the engine itself run, never an agent run or another app", () => {
    const engine = RUN_ACTIONS.recipe.app;
    expect(mayRunNote({ kind: "user" }, undefined, engine)).toBe(true);
    expect(mayRunNote({ kind: "app", appId: "dev.mini.notes" }, undefined, engine)).toBe(true);
    expect(mayRunNote({ kind: "app", appId: engine }, undefined, engine)).toBe(true);
    expect(mayRunNote({ kind: "app", appId: "dev.mini.notes" }, "run_1", engine)).toBe(false);
    expect(mayRunNote({ kind: "agent", appId: "dev.mini.agent" }, "run_1", engine)).toBe(false);
    expect(mayRunNote({ kind: "external" }, undefined, engine)).toBe(false);
    expect(mayRunNote({ kind: "app", appId: "dev.mini.browser" }, undefined, engine)).toBe(false);
    expect(mayRunNote({ kind: "system" }, undefined, engine)).toBe(false);
    expect(mayRunNote(undefined, undefined, engine)).toBe(false);
  });
});

describe("the engines' answers", () => {
  it("keeps a recipe run's shape and drops what cannot be trusted", () => {
    const run = parseRecipeRun({
      id: "run_1", at: 5, durationMs: 10, status: "handoff", summary: "Done\u202e", stopped: true, text: 7,
      steps: [{ action: "notes.create.v1", status: "ok", output: { id: "n_1" }, label: "<b>Write</b>", ms: 3 }, { action: "x.v1", status: "weird" }, "nope"],
      handoff: { app: "dev.mini.agent", view: "panel", params: { prompt: "p", send: true } },
    });
    expect(run).toEqual({
      id: "run_1", at: 5, durationMs: 10, status: "handoff", summary: "Done", stopped: true,
      steps: [{ action: "notes.create.v1", status: "ok", output: '{"id":"n_1"}', label: "<b>Write</b>", ms: 3 }],
      handoff: { app: "dev.mini.agent", view: "panel", params: { prompt: "p", send: true } },
    });
    expect(parseRecipeRun({ status: "ok", steps: [], summary: "", handoff: { app: "dev.mini.browser", view: "main", params: {} } })!.handoff).toBeUndefined();
    expect(parseRecipeRun({ status: "done", steps: [] })).toBeNull();
    expect(parseRecipeRun(null)).toBeNull();
  });

  it("keeps a notebook run's cells", () => {
    const run = parseNotebookRun({
      id: "r", at: 1, durationMs: 2, status: "failed", pass: 1, fail: 1,
      cells: [
        { index: 0, kind: "script", status: "ok", type: "Number", value: "16", printed: ["hi", 3] },
        { index: 1, kind: "example", status: "error", error: "AssertionError: no", line: 2, examples: [{ name: "a", status: "fail", error: "no" }, { status: "pass" }] },
        { index: 1.5, kind: "script", status: "ok" },
      ],
    });
    expect(run!.cells).toEqual([
      { index: 0, kind: "script", status: "ok", type: "Number", value: "16", printed: ["hi"] },
      { index: 1, kind: "example", status: "error", error: "AssertionError: no", line: 2, examples: [{ name: "a", status: "fail", error: "no" }] },
    ]);
    expect(parseNotebookRun({ status: "ok" })).toBeNull();
  });

  it("reads a list of runs, dropping what is not one", () => {
    expect(parseRuns({ runs: [{ status: "ok", steps: [], summary: "" }, 3] }, parseRecipeRun)).toHaveLength(1);
    expect(parseRuns("nope", parseRecipeRun)).toEqual([]);
  });

  it("draws text as text", () => {
    expect(runText("a\u0000b\u200bc\n d", 100)).toBe("a bc d");
    expect(runText("a\nb", 100, true)).toBe("a\nb");
    expect(runText("x".repeat(10), 5)).toBe("xxxx…");
    expect(outputText({ a: 1 })).toBe('{"a":1}');
    const loop: Record<string, unknown> = {}; loop.self = loop;
    expect(outputText(loop)).toBeUndefined();
  });
});
