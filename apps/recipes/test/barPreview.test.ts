// The bar knows the pane, Recipes' dry run (CONTRACT § 5, "A dry run in the pane"): what running a recipe, running a routine
// now, or pausing or resuming one would do, worked out only from what the view holds, with the worker's own gates.
import { describe, expect, it } from "vitest";
import { checkActionPreview } from "@mini/types";
import manifest from "../manifest.json";
import type { Recipe } from "../src/core";
import { DRY_ACTIONS, STEPS_SHOWN, dryCaption, dryDetail, dryTarget, planSteps, recipesDryRun, type DryRoutine, type RecipesDryContext } from "../src/barPreview";

const NOW = Date.UTC(2026, 11, 10, 8, 0); // Thursday 10 December 2026, 08:00 UTC

const recipe = (over: Partial<Recipe> = {}): Recipe => ({
  id: "inbox-sweep", title: "Inbox sweep", description: "", icon: "wand", category: "other", inputs: [], prompt: "", steps: [], apps: [], actions: ["notes.*", "mail.*", "files.*"], mode: "full", ...over,
});
const routine = (over: Partial<DryRoutine> = {}): DryRoutine => ({
  id: "r1", label: "Morning sweep", recipeId: "inbox-sweep", enabled: true, schedule: { kind: "daily", at: "09:00" }, tzOffsetMinutes: 0, inputs: {}, allow: [], ...over,
});
/** The dry run for `ask`, which these tests expect to draw something. */
const dry = (...args: Parameters<typeof recipesDryRun>) => {
  const out = recipesDryRun(...args);
  if (!out) throw new Error(`no dry run for ${args[0].action}`);
  return out;
};
const ctx = (over: Partial<RecipesDryContext> = {}): RecipesDryContext => ({
  recipes: [recipe()], routines: [routine()],
  actions: [
    { id: "notes.search.v1", sideEffect: "none" }, { id: "notes.create.v1", sideEffect: "local" },
    { id: "mail.send.v1", sideEffect: "external" }, { id: "files.delete.v1", sideEffect: "destructive" },
  ],
  openRecipeId: null, openRoutineId: null, now: NOW, tz: 0, ...over,
});

describe("running a recipe", () => {
  it("lists each step's fate in the worker's order: allowed list, missing app, mode, asks first", () => {
    const r = recipe({
      mode: "ask", actions: ["notes.*", "mail.send.v1", "terminal.run.v1"],
      steps: [
        { action: "notes.search.v1", label: "Find yesterday's notes" },
        { action: "files.delete.v1" },
        { action: "mail.send.v1", label: "Mail the team" },
        { action: "notes.create.v1", label: "Write the summary", ask: true },
        { action: "terminal.run.v1", label: "Run the report" },
        { action: "notes.create.v1", label: "Keep a copy" },
      ],
    });
    const steps = planSteps(r, [], ctx().actions);
    expect(steps.map((s) => s.fate)).toEqual(["runs", "notAllowed", "mode", "asks", "missing", "after"]);
    expect(steps[2]?.why).toBe("skipped: a step that sends something out needs “Run every step”");
    expect(steps[3]?.why).toContain("the bar can't say yes to it");
    expect(steps[4]?.why).toBe("Terminal is turned off or not installed, so the run would stop here");
    expect(steps[1]?.name).toBe("Delete (Files)");
  });

  it("can't tell a step's fate before the installed apps are listed, and says so rather than guessing", () => {
    const steps = planSteps(recipe({ steps: [{ action: "notes.search.v1" }] }), [], []);
    expect(steps[0]?.fate).toBe("unknown");
  });

  it("says what a run from the bar would do, and that the agent part comes back as an answer", () => {
    const c = ctx({ recipes: [recipe({ prompt: "Sum it up", steps: [{ action: "notes.search.v1" }, { action: "mail.send.v1", ask: true }] })] });
    const out = dry({ action: "recipes.run.v1", input: { id: "inbox-sweep" } }, c);
    expect(out.label).toBe("“Inbox sweep” would run 1 step, skip 1, then answer with its prompt");
    expect(dryCaption(out.run)).toBe("“Inbox sweep” would run");
    expect(dryDetail(out.run).join(" ")).toContain("The agent part runs only from Recipes' own Run.");
    const bg = dry({ action: "recipes.run.v1", input: { id: "inbox-sweep", headless: true } }, c);
    expect(bg.label).toBe("“Inbox sweep” would run 1 step, skip 1, then the agent would run its prompt");
    expect(dryDetail(bg.run).join(" ")).toContain("in the background, with “Run every step”");
    expect(dryTarget({ action: "recipes.run.v1", input: { id: "inbox-sweep" } }, out.run)).toEqual({ recipe: "inbox-sweep" });
  });

  it("warns that a required input with no default stops the run before any step, since the bar sends no inputs", () => {
    const c = ctx({ recipes: [recipe({ prompt: "Go", inputs: [{ name: "url", label: "Page", type: "url", required: true }], steps: [{ action: "notes.search.v1" }] })] });
    const out = dry({ action: "recipes.run.v1", input: { id: "inbox-sweep" } }, c);
    expect(out.label).toBe("“Inbox sweep” would stop before its first step: Page is required");
    expect(out.run.kind === "run" && out.run.agent).toBe("notReached");
  });

  it("names the recipe open in the pane when no id is typed, and suggests close ids for an unknown one", () => {
    const empty = dry({ action: "recipes.run.v1", input: {} }, ctx({ openRecipeId: "inbox-sweep" }));
    expect(empty.run.kind).toBe("refused");
    expect(dryDetail(empty.run)).toEqual(["Type the id of the recipe to run.", "The recipe open here is “Inbox sweep”, id inbox-sweep."]);
    const wrong = dry({ action: "recipes.run.v1", input: { id: "inbox" } }, ctx());
    expect(wrong.label).toBe("Recipes would refuse this: there is no recipe “inbox”");
    expect(dryDetail(wrong.run)[1]).toBe("Did you mean “Inbox sweep” (inbox-sweep)?");
    expect(dryTarget({ action: "recipes.run.v1", input: { id: "inbox" } }, wrong.run)).toBeNull();
  });

  it("can't tell before the recipes are listed", () => {
    expect(dry({ action: "recipes.run.v1", input: { id: "inbox-sweep" } }, ctx({ recipes: null })).label).toBe("Recipes can't tell yet what this would run");
  });

  it("lists at most a few steps and counts the rest", () => {
    const many = recipe({ steps: Array.from({ length: STEPS_SHOWN + 3 }, () => ({ action: "notes.search.v1" })) });
    const out = dry({ action: "recipes.run.v1", input: { id: "inbox-sweep" } }, ctx({ recipes: [many] }));
    expect(out.run.kind === "run" && [out.run.steps.length, out.run.more]).toEqual([STEPS_SHOWN, 3]);
    expect(out.label).toBe(`“Inbox sweep” would run ${STEPS_SHOWN + 3} steps`);
  });
});

describe("routines", () => {
  it("runs a routine now with its own allowed list, in the background, no looser than Ask when someone else made it", () => {
    const r = recipe({ prompt: "Sum it up", steps: [{ action: "notes.search.v1" }, { action: "notes.create.v1" }] });
    const c = ctx({ recipes: [r], routines: [routine({ allow: ["notes.search.v1"], createdBy: "agent", enabled: false, botTrigger: { botId: "b1", botTitle: "Scout", event: "x" } })] });
    const out = dry({ action: "recipes.routine.run.v1", input: { id: "r1" } }, c);
    expect(out.label).toBe("“Morning sweep” would run 1 step, skip 1, then the agent would run its prompt");
    const lines = dryDetail(out.run).join(" ");
    expect(lines).toContain("It is paused, but running it now from here still runs it once. It stays paused.");
    expect(lines).toContain("and ask you first, since someone else made the routine");
    expect(lines).toContain("Afterwards it would trigger “Scout”.");
    expect(dryTarget({ action: "recipes.routine.run.v1", input: { id: "r1" } }, out.run)).toEqual({ routine: "r1" });
  });

  it.each([
    { spec: recipe({ mode: "read" }), expected: "“Look only” skips the follow-up Bot “Scout”." },
    { spec: recipe({ inputs: [{ name: "text", label: "Text", type: "text", required: true }] }),
      expected: "The follow-up Bot “Scout” would not run because the saved inputs need attention." },
  ])("does not promise a follow-up Bot trigger when the routine cannot run it", ({ spec, expected }) => {
    const c = ctx({ recipes: [spec], routines: [routine({ botTrigger: { botId: "b1", botTitle: "Scout", event: "x" } })] });
    const preview = dry({ action: "recipes.routine.run.v1", input: { id: "r1" } }, c);
    const lines = dryDetail(preview.run);
    expect(lines).not.toContain("Afterwards it would trigger “Scout”.");
    expect(lines).toContain(expected);
  });

  it("says a routine whose recipe was deleted would not run", () => {
    const out = dry({ action: "recipes.routine.run.v1", input: { id: "r1" } }, ctx({ recipes: [] }));
    expect(out.label).toBe("“Morning sweep” would not run: its recipe was deleted");
  });

  it("says a chat routine would send its message into its chat", () => {
    const hb = routine({ kind: "heartbeat", recipeId: "", heartbeat: { conversationId: "c1", prompt: "Any news?", chatTitle: "Release watch" } });
    const out = dry({ action: "recipes.routine.run.v1", input: { id: "r1" } }, ctx({ routines: [hb] }));
    expect(out.label).toBe("“Morning sweep” would send its message into “Release watch” now");
    expect(dryDetail(out.run)[0]).toBe("It would send “Any news?” into “Release watch” as the next message, and the agent would answer there.");
  });

  it("pausing names the run that would not happen; pausing a paused one changes nothing", () => {
    const out = dry({ action: "recipes.routine.pause.v1", input: { id: "r1" } }, ctx());
    expect(out.label).toBe("“Morning sweep” would stop running on its schedule, so the run due today 09:00 would not happen");
    expect(dryDetail(out.run)[0]).toBe("Daily 09:00. The run due today 09:00 would not happen. Its history and settings are kept, and Resume turns it back on.");
    const host = dry({ action: "recipes.routine.pause.v1", input: { id: "r1" } }, ctx({ routines: [routine({ host: { nextAt: NOW + 26 * 3_600_000 } })] }));
    expect(host.label).toContain("the run due tomorrow 10:00");
    const already = dry({ action: "recipes.routine.pause.v1", input: { id: "r1" } }, ctx({ routines: [routine({ enabled: false })] }));
    expect(already.label).toBe("“Morning sweep” is already paused, so nothing would change");
  });

  it("resuming names the next run and the paused note that would go", () => {
    const out = dry({ action: "recipes.routine.resume.v1", input: { id: "r1" } }, ctx({ routines: [routine({ enabled: false, pausedReason: "It failed 5 times in a row." })] }));
    expect(out.label).toBe("“Morning sweep” would run on its schedule again, next today 09:00");
    expect(dryDetail(out.run)).toEqual(["Daily 09:00, next today 09:00. Its count of failed runs starts again from none.", "The note on why it was paused would go: “It failed 5 times in a row.”."]);
    expect(dry({ action: "recipes.routine.resume.v1", input: { id: "r1" } }, ctx()).label).toBe("“Morning sweep” is already on, so nothing would change");
  });

  it("names the open routine when no id is typed, and refuses an unknown one", () => {
    const empty = dry({ action: "recipes.routine.pause.v1", input: {} }, ctx({ openRoutineId: "r1" }));
    expect(dryDetail(empty.run)[1]).toBe("The routine open here is “Morning sweep”, id r1.");
    const wrong = dry({ action: "recipes.routine.resume.v1", input: { id: "morning" } }, ctx());
    expect(wrong.label).toBe("Recipes would refuse this: there is no routine “morning”");
    expect(dryDetail(wrong.run)[1]).toBe("Did you mean “Morning sweep” (r1)?");
  });
});

it("keeps every label to one line the bar takes, with no control characters from a title", () => {
  const odd = recipe({ title: `Sweep‮${"x".repeat(200)}`, steps: [{ action: "notes.search.v1" }] });
  const out = dry({ action: "recipes.run.v1", input: { id: "inbox-sweep" } }, ctx({ recipes: [odd] }));
  expect(out.label.length).toBeLessThanOrEqual(120);
  expect(out.label).not.toMatch(/[\p{Cc}\p{Cf}]/u);
});

it("draws nothing for actions it does not dry-run", () => {
  expect(recipesDryRun({ action: "recipes.list.v1", input: {} }, ctx())).toBeNull();
  expect(recipesDryRun({ action: "recipes.routine.fire.v1", input: { routineId: "r1" } }, ctx())).toBeNull();
});

it("declares a valid preview on exactly the actions it dry-runs, each local, so the shell asks for those alone", () => {
  const declared = manifest.actions.filter((a) => "preview" in a);
  expect(declared.map((a) => a.id).sort()).toEqual([...DRY_ACTIONS].sort());
  for (const a of declared) {
    expect(checkActionPreview((a as { preview: unknown }).preview, a.input).ok).toBe(true);
    expect(a.sideEffect).toBe("local");
  }
});
