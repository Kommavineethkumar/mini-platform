// A step's one condition (src/stepEach.ts `when`, stepGate.ts, compare.ts): what each question means, what a run, a routine, a
// practice, a file and a note do with it, and that what was saved before it could ask about words is read as it always was.
import { describe, expect, it } from "vitest";
import { type RecipeNoteWhen, parseRecipeNote, recipeNoteText, whenInWords } from "@mini/sdk/runs";
import { numberIn } from "../src/compare";
import { type Recipe, type Routine, type RunOutput, type RunRecord, type StepResult, KEY, runFailed, summarizeRun, validateRecipe } from "../src/core";
import { recipeFromNote } from "../src/noteRuns";
import { planSteps } from "../src/barPreview";
import { practise } from "../src/practice";
import { makeRecipeFile, readRecipeFile, reviewRecipe } from "../src/recipeFile";
import { resultLine, stepsToSay } from "../src/resultWords";
import { rowAfter } from "../src/runList";
import { type StepWhen, type WhenIs, WHEN_WORDS, extrasLine, whenFits, whenFound } from "../src/stepEach";
import { foretell, gateStep } from "../src/stepGate";
import { reorder } from "../src/stepOrder";
import { changesIn } from "../src/teamRecipes";
import { whenProblem } from "../src/whenCheck";
import { tells } from "../src/tellWhen";
import worker from "../src/worker";
import { fakeCtx } from "./fake-ctx";

const INPUTS = [{ name: "word", label: "Word to look for", type: "text" as const }];
const recipe = (steps: unknown[], o: Record<string, unknown> = {}): Recipe => validateRecipe({
  id: "r", title: "Weekly", prompt: "", mode: "ask", actions: ["notes.*", "agent.bot.trigger.v1", "gone.app.v1"], steps, inputs: INPUTS, ...o,
});
const LOOK = { action: "notes.search.v1", label: "Find notes" };
const TEXT = "{{steps.0.output.text}}";
const FOUND: StepWhen = { value: TEXT, is: "some" };
const MAKE = { action: "notes.create.v1", label: "Write it", input: { text: "hello" }, when: FOUND };
const ENDS = { ...MAKE, when: { ...FOUND, otherwise: "stop" as const } };

const ACTIONS = [
  { id: "notes.search.v1", appId: "dev.mini.notes", sideEffect: "none" }, { id: "notes.create.v1", appId: "dev.mini.notes", sideEffect: "local" },
  { id: "notes.delete.v1", appId: "dev.mini.notes", sideEffect: "destructive" }, { id: "agent.bot.trigger.v1", appId: "dev.mini.agent", sideEffect: "local" },
  { id: "agent.ask.v1", appId: "dev.mini.agent", sideEffect: "local" },
];
function setUp(r: Recipe, answers: Record<string, unknown>) {
  const f = fakeCtx({ actions: ACTIONS, invoke: async (a) => { const x = answers[a]; if (x instanceof Error) throw x; return x ?? { text: "done" }; } });
  f.store.set(KEY.recipe + r.id, r);
  return f;
}
async function run(r: Recipe, answers: Record<string, unknown> = {}, input: Record<string, unknown> = {}) {
  const f = setUp(r, answers);
  const out = (await worker["recipes.run.v1"]({ id: r.id, ...input }, f.ctx)) as RunOutput;
  return { out, did: f.invoked.map((x) => x.action) };
}
const NONE = { "notes.search.v1": { text: "" } };

// ---------------------------------------------------------------- what main's first version of this saved

describe("what was saved before", () => {
  // As that version wrote it, letter for letter.
  const STORED = JSON.parse('{"id":"old","title":"Old","description":"","icon":"wand","category":"other","inputs":[{"name":"topic","label":"Topic","type":"text"}],"prompt":"","steps":[{"action":"notes.search.v1"},{"action":"notes.create.v1","input":{"text":"a"},"when":{"value":"{{steps.0.output.files}}","is":"some"}},{"action":"notes.create.v1","input":{"text":"b"},"when":{"value":"{{steps.0.output.files}}","is":"none"}},{"action":"notes.create.v1","input":{"text":"c"},"when":{"value":"{{steps.0.output.count}}","is":"above","than":2}},{"action":"notes.create.v1","input":{"text":"d"},"when":{"value":"{{steps.0.output.count}}","is":"below","than":2}},{"action":"notes.create.v1","input":{"text":"e"},"when":{"value":"{{topic}}","is":"some"}},{"action":"notes.create.v1","input":{"text":"f"},"when":{"value":"{{topic}}{{steps.0.output.word}}","is":"some"}}],"apps":[],"actions":["notes.*"],"mode":"full"}') as Recipe;
  const NOTE = `# Old\n\n## Inputs\n- topic: Topic\n\n## Steps\n1. \`notes.search.v1\`\n2. \`notes.create.v1\` {"text":"a"} (only if some {{steps.0.output.files}})\n3. \`notes.create.v1\` {"text":"b"} (only if none {{steps.0.output.files}})\n4. \`notes.create.v1\` {"text":"c"} (only if above 2 {{steps.0.output.count}})\n5. \`notes.create.v1\` {"text":"d"} (only if below 2 {{steps.0.output.count}})\n6. \`notes.create.v1\` {"text":"e"} (only if some {{topic}})\n7. \`notes.create.v1\` {"text":"f"} (only if some {{topic}}{{steps.0.output.word}})\n\n## Settings\nMode: full\nCan use: notes.*\n`;
  const did = async (answer: unknown, input: object = {}) => {
    const f = setUp(STORED, { "notes.search.v1": answer });
    const out = (await worker["recipes.run.v1"]({ id: "old", ...input }, f.ctx)) as RunOutput;
    return { out, wrote: f.invoked.slice(1).map((x) => x.input?.text) };
  };
  it("runs as it did: lists, counts, inputs and two templates in one", async () => {
    const some = await did({ files: [1, 2, 3], count: 3, word: "x" }, { inputs: { topic: "t" } });
    expect(some.wrote).toEqual(["a", "c", "e", "f"]);
    expect(some.out.status).toBe("ok");
    const none = await did({ files: [], count: 0 });
    expect(none.wrote).toEqual(["b", "d"]);
    expect(none.out.steps.map((s) => s.error)).toEqual([undefined, "step 1 found nothing", undefined, "step 1 found nothing", undefined, "“Topic” is empty", "step 1 found nothing"]);
    expect(none.out.steps.filter((s) => s.status === "skipped").every((s) => s.quiet && !s.ended)).toBe(true);
  });
  it("is not made easier to fit: a price is still no number for a condition that was saved with one", () => {
    const old: StepWhen = { value: TEXT, is: "above", than: 5 };
    expect([whenFits(old, "$20"), whenFits(old, "20"), whenFits(old, "1,200"), whenFits({ ...old, than: "5" }, "$20")]).toEqual([false, true, false, true]);
  });
  it("is kept word for word by a save, by a note and by a file", async () => {
    expect(validateRecipe(STORED).steps).toEqual(STORED.steps);
    const f = fakeCtx({ actor: { kind: "user" } as never });
    const saved = (await worker["recipes.save.v1"]({ recipe: STORED } as never, f.ctx)) as { recipe: Recipe };
    expect(saved.recipe.steps).toEqual(STORED.steps);
    expect(recipeFromNote(NOTE, "n1").steps).toEqual(STORED.steps);
    expect(recipeNoteText(STORED)).toBe(NOTE);
    const FILE = JSON.stringify({ format: "mini.recipe", version: 2, recipe: { title: "Old", description: "", icon: "wand", category: "other", mode: "ask", inputs: STORED.inputs, steps: STORED.steps, prompt: "", apps: [], actions: ["notes.*"] } });
    expect(readRecipeFile(FILE).recipe.steps).toEqual(STORED.steps);
    expect(JSON.parse(makeRecipeFile(STORED, { defaults: true }).text).version).toBe(2);
  });
  it("says it in the same words", () => {
    expect(STORED.steps.slice(1).map((s, i) => extrasLine(s, STORED.inputs, i + 1))).toEqual(["Only if there are any", "Only if step 1 found nothing", "Only if step 1 found more than 2", "Only if step 1 found fewer than 2", "Only if “Topic” is filled in", "Only if step 1 found something"]);
  });
});

// ---------------------------------------------------------------- what each question means

describe("what a condition asks", () => {
  const T = true, F = false;
  // For a value: contains "5", lacks "5", equals "5", more than "4", less than "6".
  const table: [string, unknown, ...boolean[]][] = [
    ["words", "In stock", F, T, F, F, F],
    ["a number in a text", "5", T, F, T, T, T],
    ["a number among words", "5 left", T, F, F, F, F],
    ["money", "$5.00", T, F, F, T, T],
    ["blank text", " \n ", F, T, F, F, F],
    ["a number", 5, T, F, T, T, T],
    ["yes", true, F, T, F, F, F],
    ["an empty list", [], F, T, F, F, T],
    ["a list with one thing", ["5"], T, F, T, F, T],
    ["a list with five", [1, 2, 3, 4, 5], T, F, F, T, T],
    ["a list of records", [{ id: 5 }, { id: 6 }], T, F, F, F, T],
    ["several fields", { a: "5", b: "" }, T, F, F, F, F],
    ["nothing there", undefined, F, T, F, F, F],
  ];
  const ASKS: [WhenIs, string][] = [["contains", "5"], ["lacks", "5"], ["equals", "5"], ["above", "4"], ["below", "6"]];
  it.each(table)("%s", (_, v, ...want) => {
    expect(ASKS.map(([is, than]) => whenFits({ value: TEXT, is, than }, v))).toEqual(want);
  });
  it("compares words whatever their capitals, spaces and quotes, never with a field's name, and a text as a number only when it is one", () => {
    const fits = (is: WhenIs, v: unknown, than: string) => whenFits({ value: TEXT, is, than }, v);
    expect([fits("contains", "Now  IN\nStock", " in stock "), fits("equals", "Don’t panic", "don't panic"), fits("contains", { stock: "none" }, "stock"), fits("equals", true, "Yes"), fits("equals", 5, "5.0"), fits("equals", "5", "5.0")]).toEqual([T, T, F, T, T, F]);
    expect(["1,299.50", "$20", "20 €", "15%", "-3", ".5"].map(numberIn)).toEqual([1299.5, 20, 20, 15, -3, 0.5]);
    for (const s of ["", "5 left", "1,29", "1.2.3", "1e9", "Infinity", "$", "2026-01-01"]) expect(numberIn(s)).toBeUndefined();
  });

  const gate = (when: StepWhen, output: unknown, word = "stock") => gateStep({ action: "x.y.v1", when }, { steps: [{ output }], word }, { quiet: new Set(), unrun: new Set(), passed: new Set() }, INPUTS);
  const why = (g: ReturnType<typeof gate>) => (g.does === "nothing" ? g.why : g.does);
  it("says why in words, and of what a template stands for only the name", () => {
    expect(why(gate({ value: TEXT, is: "contains", than: "In stock" }, { text: "Gone" }))).toBe("what step 1 found does not contain “In stock”");
    expect(why(gate({ value: TEXT, is: "lacks", than: "{{word}}" }, { text: "In STOCK" }))).toBe("what step 1 found contains what is in “Word to look for”");
    expect(why(gate({ value: TEXT, is: "contains", than: "{{word}}" }, { text: "In STOCK" }))).toBe("run");
    expect(why(gate({ value: "{{steps.0.output.title}}", is: "equals", than: "Done" }, { title: "Open" }))).toBe("“Title” from step 1 is not “Done”");
    expect(why(gate({ value: "{{steps.0.output.price}}", is: "below", than: "50" }, { price: "$60" }))).toBe("“Price” from step 1 is 60");
    expect(why(gate({ value: "{{steps.0.output.price}}", is: "below", than: "50" }, { price: "sold out" }))).toBe("“Price” from step 1 is not a number");
  });
  it("does not fit when there is nothing to compare with, or only part of a long result was given", () => {
    for (const is of ["contains", "lacks", "equals"] as const) expect(why(gate({ value: TEXT, is, than: "{{word}}" }, { text: "" }, ""))).toBe("“Word to look for” is empty, so there was nothing to compare what step 1 found with");
    expect(why(gate({ value: TEXT, is: "above", than: "{{word}}" }, { text: 3 }))).toBe("“Word to look for” is not a number");
    const long = `${"word ".repeat(400)}end`;
    expect(why(gate({ value: TEXT, is: "contains", than: "end" }, { text: long, truncated: true }))).toBe("run");
    expect(why(gate({ value: TEXT, is: "lacks", than: "stock" }, { text: long, truncated: true }))).toBe("only part of what step 1 found was given, and “stock” is not in that part");
    expect(why(gate({ value: TEXT, is: "lacks", than: "stock" }, { text: long }))).toBe("run");
  });
  it("reads as a sentence, the same in Recipes and in Notes", () => {
    const say = (w: RecipeNoteWhen, at?: number) => whenInWords(w, INPUTS, at);
    expect(say({ value: TEXT, is: "contains", than: "In stock", otherwise: "stop" }, 1)).toBe("only if what step 1 found contains “In stock”, otherwise the run ends here");
    expect(say({ value: "{{weekday}}", is: "equals", than: "Monday" })).toBe("only if the day of the week is “Monday”");
    expect(say({ value: "{{word}}", is: "lacks", than: "a {{steps.0.output.title}}" })).toBe("only if “Word to look for” does not contain “a [Title from step 1]”");
    expect(say({ value: "{{steps.0.output.price}}", is: "below", than: "50" }, 1)).toBe("only if “Price” from step 1 is less than 50");
    expect(whenFound({ value: TEXT, is: "contains", than: "x" }, "xyz", INPUTS)).toBe("what step 1 found contains “x”");
  });
});

// ---------------------------------------------------------------- saving

describe("a condition as it is saved", () => {
  it("is kept clean, with leaving the step out as the plain default", () => {
    const kept = (when: unknown) => recipe([LOOK, { ...MAKE, when }]).steps[1]?.when;
    expect(kept({ value: " {{ steps.0.output.text }} ", is: "contains", than: "In stock ", otherwise: "skip", run: "alert(1)" })).toEqual({ value: TEXT, is: "contains", than: "In stock " });
    expect(kept({ value: TEXT, is: "equals", than: 3, otherwise: "stop" })).toEqual({ value: TEXT, is: "equals", than: "3", otherwise: "stop" });
    expect(kept({ value: TEXT, is: "above", than: "$1,200" })).toEqual({ value: TEXT, is: "above", than: "$1,200" });
    expect(kept({ value: TEXT, is: "none", than: "left over", otherwise: "stop" })).toEqual({ value: TEXT, is: "none", otherwise: "stop" });
  });
  it.each([
    [{ value: TEXT, is: "matches", than: ".*" }, "say some, none, above, below, contains, lacks or equals"],
    [{ value: TEXT, is: "contains" }, "contains some words, so say which"],
    [{ value: TEXT, is: "above", than: "a few" }, "say which number"],
    [{ value: TEXT, is: "contains", than: "{{steps.2.output.text}}" }, "looks at step 3, which runs after it"],
    [{ value: "{{steps.1.output.text}}", is: "contains", than: "x" }, "looks at step 2, which runs after it"],
    [{ value: "{{steps.removed.output.text}}", is: "contains", than: "x" }, "a step that was removed"],
    [{ value: "a {{word}}", is: "contains", than: "x" }, "looks at one thing"],
    [{ value: `${TEXT} && 1`, is: "some", otherwise: "stop" }, "looks at one thing"],
    [{ value: TEXT, is: "equals", than: "x".repeat(501) }, "longer than 500"],
    [{ value: TEXT, is: "some", otherwise: "explode" }, "the run ends there (otherwise: stop)"],
  ])("refuses %j", async (when, message) => {
    expect(() => recipe([LOOK, { ...MAKE, when }, LOOK])).toThrow(message as string);
    const f = fakeCtx({ actor: { kind: "agent" } as never });
    await expect(worker["recipes.save.v1"]({ recipe: { ...recipe([LOOK]), steps: [LOOK, { ...MAKE, when }, LOOK] } } as never, f.ctx)).rejects.toThrow(message as string);
  });
  it("in the editor is told of an input that is not there, and that it can't look at each thing in a list", () => {
    const words = { inputs: INPUTS, steps: ["a", "b"] };
    expect(whenProblem({ value: "{{nobody}}", is: "some" }, 1, words)).toMatchObject({ at: "value", warn: true, text: expect.stringContaining("not one of this recipe’s inputs") });
    expect(whenProblem({ value: "{{item.name}}", is: "some" }, 1, words)?.text).toContain("is asked once, before the step goes through its list");
    expect(whenProblem({ value: "{{steps.1.output.a}}", is: "some" }, 0, words)?.text).toBe("its “Only if…” uses the result of step 2, which runs after it.");
    expect(whenProblem({ value: TEXT, is: "contains", than: "" }, 1, words)).toEqual({ at: "than", text: "“Only if… contains” needs some words." });
    expect(whenProblem({ value: TEXT, is: "above", than: "{{word}}" }, 1, words)).toBeNull();
  });
});

// ---------------------------------------------------------------- a run

describe("a run", () => {
  it("ends there when it says so: no later step, no agent, and done", async () => {
    const { out, did } = await run(recipe([LOOK, ENDS, LOOK], { prompt: "Tell me" }), NONE, { headless: true });
    expect(did).toEqual(["notes.search.v1"]);
    expect(out).toMatchObject({ status: "ok", summary: "Ended at Write it: step 1 found nothing", quiet: true });
    expect(out.steps).toHaveLength(2);
    expect(out.steps[1]).toEqual({ action: "notes.create.v1", label: "Write it", status: "skipped", quiet: true, ended: true, error: "step 1 found nothing", ms: 0 });
    expect(out).not.toHaveProperty("prompt");
    expect(out).not.toHaveProperty("stopped");
    expect(runFailed(out)).toBe(false);
    expect((await run(recipe([LOOK, ENDS, LOOK]))).did).toHaveLength(3);
  });
  it("says in the recipe's sheet where it ended by the steps' names, once", async () => {
    const { out } = await run(recipe([LOOK, { ...MAKE, label: "First", when: { value: TEXT, is: "contains", than: "x" } }, ENDS]), NONE);
    expect(resultLine(out)).toBe("Ended at Write it: “Find notes” found nothing");
    expect(stepsToSay(out).map((s) => s.label)).toEqual(["Find notes", "First"]);
  });
  it("also when the step has another reason not to run, and when what it asks about was never found out", async () => {
    // The step's app is not there, its mode does not let it, it needs a result that is not there: the end comes first.
    for (const step of [{ action: "gone.app.v1", when: ENDS.when }, { action: "notes.delete.v1", when: ENDS.when }]) expect((await run(recipe([LOOK, step, MAKE]), NONE)).out).toMatchObject({ status: "ok", steps: [{}, { ended: true }] });
    const asked = await run(recipe([{ ...LOOK, ask: true }, ENDS, { ...MAKE, when: undefined }]));
    expect(asked.did).toEqual([]);
    expect(asked.out.steps[1]).toMatchObject({ ended: true, error: "it needs what step 1 gives, and that step did not run" });
    expect(asked.out.status).toBe("partial");
    const failed = await run(recipe([{ ...LOOK, onFail: "carry" }, ENDS, { ...MAKE, when: undefined }]), { "notes.search.v1": new Error("Not reachable") });
    expect(failed.did).toEqual(["notes.search.v1"]);
    expect(failed.out.steps).toHaveLength(2);
  });
  it("compares words, and leaves out a step that needs one that was left out", async () => {
    const r = recipe([LOOK, { ...MAKE, when: { value: TEXT, is: "contains", than: "{{word}}" } }, { action: "notes.create.v1", input: { text: "{{steps.1.output.id}}" } }]);
    expect((await run(r, { "notes.search.v1": { text: "In stock" } }, { inputs: { word: "STOCK" } })).did).toHaveLength(3);
    const { out, did } = await run(r, { "notes.search.v1": { text: "Gone" } }, { inputs: { word: "stock" } });
    expect(did).toHaveLength(1);
    expect(out.steps.map((s) => s.error)).toEqual([undefined, "what step 1 found does not contain what is in “Word to look for”", "step 2 was not needed"]);
    expect(out.summary).toBe("Nothing to do: what step 1 found does not contain what is in “Word to look for”");
  });
  it("shows as done in a list of runs, with why", async () => {
    const row = { value: "a", inputs: {} };
    expect(rowAfter(row, (await run(recipe([LOOK, MAKE]), NONE)).out)).toMatchObject({ state: "done", why: "Nothing to do: step 1 found nothing" });
    expect(rowAfter(row, (await run(recipe([LOOK, ENDS]), NONE)).out)).toMatchObject({ state: "done", why: "Ended early: step 1 found nothing" });
    expect(rowAfter(row, (await run(recipe([LOOK, MAKE]))).out)).not.toHaveProperty("why");
  });
  it("is said beside what else happened", () => {
    const s = (o: Partial<StepResult>): StepResult => ({ action: "a.b.v1", status: "ok", ms: 0, ...o });
    expect(summarizeRun("ok", [s({}), s({ status: "skipped", quiet: true, ended: true, error: "step 1 found nothing", label: "Tell" })], recipe([LOOK]))).toBe("Ended at Tell: step 1 found nothing");
  });
});

describe("a routine", () => {
  const routine = (o: Partial<Routine> = {}): Routine => ({ id: "rt", recipeId: "r", label: "Check", inputs: {}, schedule: { kind: "daily", at: "09:00", timeZone: "Europe/Paris" }, tzOffsetMinutes: 0, notify: "island", allow: [], enabled: true, createdAt: 1, updatedAt: 1, failures: 3, ...o });
  const fire = async (r: Recipe, answers: Record<string, unknown>, o: Partial<Routine> = {}) => {
    const f = setUp(r, answers);
    f.store.set(`${KEY.routine}rt`, routine(o));
    const rec = (await worker["recipes.routine.fire.v1"]({ routineId: "rt" }, f.ctx)) as RunRecord;
    return { rec, said: f.caps.filter((c) => c.capability === "notify").map((c) => c.args.text), kept: f.store.get(`${KEY.history}rt`) as RunRecord[], routine: f.store.get(`${KEY.routine}rt`) as Routine };
  };
  it("tells nobody when it only read, counts no failure, and keeps the reason in its history", async () => {
    for (const step of [MAKE, ENDS]) {
      const { rec, said, kept, routine: after } = await fire(recipe([LOOK, step]), NONE);
      expect(rec.status).toBe("ok");
      expect(said).toEqual([]);
      expect(kept[0]).toMatchObject({ quiet: true, steps: [{}, { status: "skipped", quiet: true, error: "step 1 found nothing" }] });
      expect(after.failures).toBe(0);
    }
  });
  it("answers the person's own Run now, and one that found what it was to look for", () => {
    const quiet = { status: "ok" as const, summary: "", quiet: true as const };
    expect([tells("toast", { ...quiet, via: "schedule" }, true), tells("toast", { ...quiet, via: "manual" }, true), tells("island", { ...quiet, via: "manual", event: "browser.bookmarked" }, true)]).toEqual([false, true, false]);
    expect([tells("toast", { ...quiet, via: "schedule" }, true, true), tells("toast", { ...quiet, via: "schedule", quiet: undefined }, true)]).toEqual([true, true]);
  });
  it("tells of a run that did something beside that, one with no condition, and one that found nothing wrong with it", async () => {
    expect((await fire(recipe([LOOK, { ...MAKE, when: undefined }, MAKE]), NONE)).said).toHaveLength(2);
    expect((await fire(recipe([LOOK]), NONE)).said).toHaveLength(2);
    expect((await fire(recipe([LOOK, MAKE]), { "notes.search.v1": new Error("Down") }).catch(() => ({ said: ["threw"] }))).said).toHaveLength(1);
  });
  it("still triggers its own Bot after the run, and tells of that", async () => {
    const { rec, said } = await fire(recipe([LOOK, MAKE]), { ...NONE, "agent.bot.trigger.v1": { triggered: true } }, { botTrigger: { botId: "b", botTitle: "Bo", event: "recipes.routine.fired" } });
    expect(rec).not.toHaveProperty("quiet");
    expect(said).toHaveLength(2);
  });
});

// ---------------------------------------------------------------- before a run

describe("before a run", () => {
  const word = (is: WhenIs, o: Partial<StepWhen> = {}): StepWhen => ({ value: "{{word}}", is, ...o });
  const told = (steps: unknown[], w = "") => foretell(recipe(steps), { word: w, inputs: { word: w } });
  const use = (n: number) => ({ ...LOOK, input: { q: `{{steps.${n}.output.id}}` } });
  it("tells what is known already and what depends on the run", () => {
    expect(told([{ ...LOOK, when: word("some") }, use(0), { ...LOOK, when: word("none") }])).toEqual(["skipped", "skipped", "runs"]);
    expect(told([LOOK, MAKE, use(1), LOOK])).toEqual(["runs", "maybe", "maybe", "runs"]);
    expect(told([LOOK, { ...LOOK, when: word("contains", { than: "x", otherwise: "stop" }) }, LOOK], "y")).toEqual(["runs", "skipped", "after"]);
    expect(told([LOOK, ENDS, LOOK])).toEqual(["runs", "maybe", "maybe"]);
    expect(planSteps(recipe([LOOK, ENDS]), [], ACTIONS as never)[1]?.why).toBe("would run, changing things on this device, only if step 1 found something, otherwise the run ends here");
  });
  const practice = (r: Recipe, answer: unknown) => practise(r, { word: "" }, { now: 0, tz: 0, signal: new AbortController().signal, explain: String, list: async () => ACTIONS, call: async () => answer });
  it("a practice ends where a run would, and says what the rest waits on", async () => {
    const end = await practice(recipe([LOOK, ENDS, LOOK], { prompt: "Go" }), { text: "" });
    expect(end.steps.map((s) => [s.fate, s.why]).slice(1)).toEqual([["skipped", "A real run would end here now: step 1 found nothing."], ["after", "A real run would have ended before this step."]]);
    expect(end.agent?.reached).toBe(false);
    const on = await practice(recipe([LOOK, { ...ENDS, when: { value: TEXT, is: "contains", than: "new", otherwise: "stop" } }]), { text: "Something new" });
    expect(on.steps[1]).toMatchObject({ fate: "held", why: expect.stringContaining("It runs because what step 1 found contains “new”.") });
  });
});

// ---------------------------------------------------------------- moving, sharing, keeping

describe("a condition goes with its step", () => {
  it("that a teammate changed is told to whoever has the recipe, also at the end of long words", () => {
    const two = (than: string) => recipe([LOOK, { ...MAKE, when: { value: TEXT, is: "contains", than } }]);
    const long = "a word ".repeat(12);
    expect(changesIn(two(`${long}one`), two(`${long}two`))[0]).toMatch(/^Step “Write it”, when it runs/);
    expect(changesIn(two("one"), two("two"))).toHaveLength(1);
  });
  it("is rewritten when steps move, and points at nothing when its step is taken out", () => {
    const steps = [{ input: "{}" }, { input: "{}" }, { input: "{}", when: { value: TEXT, is: "contains" as const, than: "x {{steps.1.output.id}}" } }];
    expect(reorder(steps, "", [1, 0, 2]).steps[2]?.when).toEqual({ value: "{{steps.1.output.text}}", is: "contains", than: "x {{steps.0.output.id}}" });
    expect(reorder(steps, "", [1, 2]).steps[1]?.when?.value).toBe("{{steps.removed.output.text}}");
    expect(reorder([{ input: "{}" }, { input: "{}", when: { value: TEXT, is: "above" as const, than: 2 } }], "", [0, 1]).steps[1]).toEqual({ input: "{}", when: { value: TEXT, is: "above", than: 2 } });
  });
  it("survives a file, is said in the look-over, and is refused by a Mini that would not do as it says", () => {
    const r = recipe([LOOK, { ...MAKE, when: { value: TEXT, is: "contains", than: "In stock", otherwise: "stop" } }]);
    const f = makeRecipeFile(r, { defaults: true });
    expect(JSON.parse(f.text).version).toBe(3);
    expect(JSON.parse(makeRecipeFile(recipe([LOOK, MAKE]), { defaults: true }).text).version).toBe(2);
    expect(JSON.parse(makeRecipeFile(recipe([LOOK]), { defaults: true }).text).version).toBe(1);
    const back = readRecipeFile(f.text);
    expect(back.recipe.steps).toEqual(r.steps);
    expect(reviewRecipe(back.recipe, []).steps[1]?.notes).toContain("Runs only if what step 1 found contains “In stock”, otherwise the run ends here");
    const key = makeRecipeFile(recipe([LOOK, { ...MAKE, when: { value: TEXT, is: "equals", than: "sk-live-abcdefghijklmnop" } }]), { defaults: true });
    expect(key.text).not.toContain("sk-live-abcdefghijklmnop");
    expect(key.left.join(" ")).toContain("step 2");
  });
  it.each<StepWhen>([
    FOUND, { ...FOUND, is: "none", otherwise: "stop" }, { value: TEXT, is: "contains", than: 'a "quoted" (thing) \\ {x}; otherwise stop' },
    { value: TEXT, is: "lacks", than: "{{word}}" }, { value: TEXT, is: "equals", than: "is empty" }, { value: TEXT, is: "above", than: 3 }, { value: TEXT, is: "above", than: 3, otherwise: "stop" },
    { value: TEXT, is: "below", than: "1.5" }, { value: "{{word}}", is: "below", than: "{{steps.0.output.limit}}", otherwise: "stop" },
  ])("is written in a recipe note and read back the same: %j", (when) => {
    for (const extra of [{}, { ask: true, onFail: "carry" }, { each: "{{steps.0.output.files}}" }]) {
      const r = recipe([LOOK, { ...MAKE, when, ...extra }, { action: "notes.search.v1", when }]);
      expect(recipeFromNote(recipeNoteText(r), "n1").steps).toEqual(r.steps);
    }
  });
  it("is said in the note when it can't be read, not dropped", () => {
    const line = (s: string) => parseRecipeNote(`# R\n## Inputs\n- day: Day\n## Steps\n1. \`recipes.activity.v1\` ${s}`);
    for (const bad of ["(only if it rains)", '{"day": "x"} (only when {{day}} contains words)', '{"day": "x"} (only if {{day}} is nice)']) expect(line(bad).problems[0]?.message).toContain("condition can't be read");
    expect(line('{"day": "x"} (Only if {{day}} is more than 3, otherwise stop) (asks first)')).toMatchObject({ problems: [], recipe: { steps: [{ ask: true, when: { value: "{{day}}", is: "above", than: 3, otherwise: "stop" } }] } });
    // Words that look like a condition inside the step's own text are its text.
    expect(line('{"text": "(only if {{day}} contains \\"x\\")"}').recipe.steps[0]).toMatchObject({ input: { text: '(only if {{day}} contains "x")' } });
    expect(line('{"text": "(only if {{day}} contains \\"x\\")"}').recipe.steps[0]).not.toHaveProperty("when");
  });
  it("has one set of words for every question", () => { expect(Object.keys(WHEN_WORDS)).toEqual(["some", "none", "contains", "lacks", "equals", "above", "below"]); });
});
