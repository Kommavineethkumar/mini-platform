// A note that runs: the recipe note form (parse, write back, hostile text), notebook cells, who may run a note, and the
// boundary parsers for what the engines answer.
import { describe, expect, it } from "vitest";
import {
  MAX_DEFINITION, MAX_STEPS, NOTEBOOK_STARTER, NOTE_ENGINE_ACTIONS, OUTPUT_LIMITS, RECIPE_STARTER, RUN_ACTIONS, clockWords, definitionDigest, mayRunNote,
  outputText, parseNoteSchedule, parseNotebookNote, parseNotebookRun, parseRecipeNote, parseRecipeRun, parseRuns, parseScheduleForm, recipeNoteText,
  runText, scheduleWords, stepOutputView,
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
    expect(parseRecipeNote("x".repeat(MAX_DEFINITION + 1)).problems[0]?.message).toMatch(/too long/);
  });

  it("keeps prototype keys and control characters out", () => {
    const { recipe } = parseRecipeNote('# T\u202e\u0007\n## Steps\n1. Go\u0000: notes.create.v1 {"text": "hi"}');
    expect(recipe.title).toBe("T");
    expect(recipe.steps[0]?.label).toBe("Go");
    expect(Object.getPrototypeOf(recipe.steps[0]?.input)).toBe(Object.prototype);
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
  it("keeps an input that holds a note or a folder as one, both ways", () => {
    const inputs = [{ name: "from", label: "Note", type: "note" as const, required: true }, { name: "into", label: "Keep it in", type: "folder" as const, default: "docs/plans" }];
    const text = recipeNoteText({ title: "File a note", inputs, prompt: "Go" });
    expect(text).toContain("- from: Note (note; required)\n- into: Keep it in (folder; default: docs/plans)");
    const { recipe, problems } = parseRecipeNote(text);
    expect(problems).toEqual([]);
    expect(recipe.inputs).toEqual(inputs);
  });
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

describe("a step for each thing in a list, and only if there is something", () => {
  const parse = (line: string) => parseRecipeNote(`# R\n## Steps\n1. \`notes.backup.v1\`\n2. ${line}`);
  it("is read from brackets at the end of the line, in any order, and written back the same", () => {
    const step = { action: "files.write.v1", label: "Write", input: { path: "a (b)/{{item.name}}" }, ask: true, each: "{{steps.0.output.files}}", when: { value: "{{steps.0.output.count}}", is: "above" as const, than: 2 } };
    const text = recipeNoteText({ title: "R", steps: [{ action: "notes.backup.v1" }, step, { action: "notes.create.v1", when: { value: "{{topic}}", is: "none" } }] });
    expect(text).toContain('(for each {{steps.0.output.files}}) (only if above 2 {{steps.0.output.count}}) (asks first)');
    const { recipe, problems } = parseRecipeNote(text);
    expect(problems).toEqual([]);
    expect(recipe.steps.map(({ line: _l, ...s }) => s)).toEqual([{ action: "notes.backup.v1" }, step, { action: "notes.create.v1", when: { value: "{{topic}}", is: "none" } }]);
    expect(parse("`files.write.v1` (Asks first) (only if some {{steps.0.output.files}}) (FOR EACH {{steps.0.output.files}})").recipe.steps[1]).toMatchObject({ ask: true, each: "{{steps.0.output.files}}", when: { is: "some" } });
    expect(parse("`files.write.v1` (for each {{steps.0.output.files}})\n```json\n{\"path\": \"x\"}\n```").recipe.steps[1]).toMatchObject({ each: "{{steps.0.output.files}}", input: { path: "x" } });
  });
  it("says so when a bracket is not one of these", () => {
    expect(parse('`files.write.v1` {"path": "x"} (for each file)').problems).toHaveLength(1);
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
      steps: [{ action: "notes.create.v1", status: "ok", output: '{"id":"n_1"}', view: { kind: "fields", fields: [{ name: "id", value: "n_1" }], raw: '{\n  "id": "n_1"\n}' }, label: "<b>Write</b>", ms: 3 }],
      handoff: { app: "dev.mini.agent", view: "panel", params: { prompt: "p", send: true } },
    });
    expect(parseRecipeRun({ status: "ok", steps: [], summary: "", handoff: { app: "dev.mini.browser", view: "main", params: {} } })?.handoff).toBeUndefined();
    expect(parseRecipeRun({ status: "ok", steps: [], summary: "", via: "schedule" })?.via).toBe("schedule");
    expect(parseRecipeRun({ status: "ok", steps: [], summary: "", via: "agent" })?.via).toBeUndefined();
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
    expect(run?.cells).toEqual([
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

describe("a step's output, readable", () => {
  it("draws text as text, and a JSON string as what it holds", () => {
    expect(stepOutputView("three notes changed")).toEqual({ kind: "text", text: "three notes changed" });
    expect(stepOutputView(42)).toEqual({ kind: "text", text: "42" });
    expect(stepOutputView('{"title": "A"}')).toMatchObject({ kind: "fields", fields: [{ name: "title", value: "A" }] });
    // a long output Recipes kept cut is text again
    expect(stepOutputView('{"title": "A", "body": "…')).toEqual({ kind: "text", text: '{"title": "A", "body": "…' });
    expect(stepOutputView(null)).toBeUndefined();
    expect(stepOutputView(["a", "b"])).toMatchObject({ kind: "text", text: "a\nb" });
    expect(stepOutputView([])).toMatchObject({ kind: "text", text: "Nothing" });
  });

  it("draws a list of records as titles and a few fields, the whole JSON kept for Show raw", () => {
    const notes = Array.from({ length: 60 }, (_, i) => ({ id: `n_${i}`, title: `Note ${i}`, updatedAt: 1000 + i, tags: ["a", "b"], body: { deep: true } }));
    const v = stepOutputView({ notes, total: 60 });
    expect(v?.kind).toBe("records");
    if (v?.kind !== "records") return;
    expect(v.label).toBe("notes");
    expect(v.items).toHaveLength(OUTPUT_LIMITS.records);
    expect(v.more).toBe(10);
    expect(v.items[0]).toEqual({ title: "Note 0", fields: [{ name: "id", value: "n_0" }, { name: "updated at", value: "1000" }, { name: "tags", value: "a, b" }] });
    expect(JSON.parse(v.raw).notes).toHaveLength(60);
  });

  it("draws an object with a long text as that text, and a flat object as fields", () => {
    const digest = { text: "Yesterday: 3 notes changed in Notes, 2 pages read in Browser, one run in Recipes.", count: 6, apps: ["Notes", "Browser"] };
    expect(stepOutputView(digest)).toMatchObject({ kind: "text", text: digest.text });
    expect(stepOutputView({ id: "n_1", created: true, at: 5 })).toMatchObject({ kind: "fields", fields: [{ name: "id", value: "n_1" }, { name: "created", value: "yes" }, { name: "at", value: "5" }] });
    expect(stepOutputView({ deep: { er: { x: 1 } } })).toMatchObject({ kind: "raw" });
  });

  it("keeps hostile text plain and prototype keys out", () => {
    const v = stepOutputView([{ title: "a\u202eb\u0000c", __proto__: { x: 1 }, constructor: "y" }]);
    expect(v).toMatchObject({ kind: "records", items: [{ title: "ab c", fields: [] }] });
    const loop: Record<string, unknown> = {}; loop.self = loop;
    expect(stepOutputView(loop)).toBeUndefined();
    expect(() => stepOutputView({ big: "x".repeat(100_000) })).not.toThrow();
  });
});

describe("a recipe note's schedule", () => {
  it("names Notes' exact engine actions in the manifest's order, schedule last", () => {
    expect(NOTE_ENGINE_ACTIONS).toEqual([
      "recipes.note.run.v1", "recipes.note.stop.v1", "recipes.note.runs.v1",
      "moldable.notebook.run.v1", "moldable.notebook.stop.v1", "moldable.notebook.runs.v1", RUN_ACTIONS.recipe.schedule,
    ]);
    expect(RUN_ACTIONS.recipe.schedule).toBe("recipes.note.schedule.v1");
  });

  it("reads a schedule form and refuses what is not one", () => {
    expect(parseScheduleForm({ kind: "weekdays", at: "08:00" })).toEqual({ kind: "weekdays", at: "08:00" });
    expect(parseScheduleForm({ kind: "days", at: "09:30", days: [4, 1] })).toEqual({ kind: "days", at: "09:30", days: [1, 4] });
    expect(parseScheduleForm({ kind: "hours", every: 2 })).toEqual({ kind: "hours", every: 2 });
    for (const bad of [null, { kind: "minutes", every: 1 }, { kind: "daily", at: "8:00" }, { kind: "daily", at: "24:00" }, { kind: "days", at: "08:00", days: [] }, { kind: "days", at: "08:00", days: [7] }, { kind: "hours", every: 0 }, { kind: "hours", every: 1.5 }, { kind: "cron", cron: "* * * * *" }]) {
      expect(parseScheduleForm(bad)).toBeNull();
    }
  });

  it("says a schedule in words", () => {
    expect(scheduleWords({ kind: "weekdays", at: "08:00" })).toBe("every weekday at 8:00");
    expect(scheduleWords({ kind: "daily", at: "18:30" })).toBe("every day at 18:30");
    expect(scheduleWords({ kind: "days", at: "09:00", days: [1, 4] })).toBe("every Monday and Thursday at 9:00");
    expect(scheduleWords({ kind: "days", at: "09:00", days: [0, 1, 2] })).toBe("every Sunday, Monday and Tuesday at 9:00");
    expect(scheduleWords({ kind: "hours", every: 1 })).toBe("every hour");
    expect(scheduleWords({ kind: "hours", every: 3 })).toBe("every 3 hours");
    expect(clockWords("07:05")).toBe("7:05");
  });

  it("reads Recipes' answer about a schedule, dropping what cannot be trusted", () => {
    const s = parseNoteSchedule({ routineId: "rt_1", form: { kind: "daily", at: "08:00" }, enabled: true, digest: "abc-1z", savedAt: 5, mode: "ask", inputs: { day: "yesterday", "bad key": "x" }, nextAt: 9, timeZone: "Europe/Berlin", pausedReason: "\u202e" });
    expect(s).toEqual({ routineId: "rt_1", form: { kind: "daily", at: "08:00" }, enabled: true, digest: "abc-1z", savedAt: 5, mode: "ask", inputs: { day: "yesterday" }, nextAt: 9, timeZone: "Europe/Berlin" });
    expect(parseNoteSchedule(null)).toBeNull();
    expect(parseNoteSchedule({ routineId: "rt_1", form: { kind: "daily", at: "08:00" }, digest: "x", mode: "loud" })).toBeNull();
    expect(parseNoteSchedule({ routineId: "rt 1", form: { kind: "daily", at: "08:00" }, digest: "x", mode: "ask" })).toBeNull();
  });

  it("gives the same digest for the same text, another for any edit", () => {
    expect(definitionDigest(RECIPE_STARTER)).toBe(definitionDigest(String(RECIPE_STARTER)));
    expect(definitionDigest(RECIPE_STARTER)).not.toBe(definitionDigest(`${RECIPE_STARTER} `));
    expect(definitionDigest("")).toMatch(/^[a-z0-9]+-0$/);
  });
});
