// A recipe by typing it in Mini's bar: which one the words name, what the rest goes into, and what Return may do.
import { describe, expect, it } from "vitest";
import { checkLauncherScreen, launcherActionAllowed, launcherSearchOf, type LauncherItem } from "@mini/types/launcher";
import manifest from "../manifest.json";
import { BUILTIN, type Recipe, type Routine } from "../src/core";
import type { PauseAll } from "../src/pauseAll";
import { dayWithin, sayDay } from "../src/sayDay";
import { barResult } from "../src/typedResult";
import { type NamedThing, sayTitle } from "../src/typedFill";
import { namedRecipes, unquote } from "../src/typedName";
import { keyOf, runsHere, typedAnswer } from "../src/typedRows";
import { routineAsk } from "../src/typedRoutines";
import worker from "../src/worker";
import { fakeCtx } from "./fake-ctx";

const NOW = Date.parse("2026-12-24T10:00:00Z"); // a Thursday
const CLOCK = { tz: 0 };
const ACTIONS = [
  ...[...new Set(BUILTIN.flatMap((r) => r.steps.map((s) => s.action)))].filter((a) => !a.startsWith("recipes.")).map((id) => ({ id, appId: `dev.mini.${id.split(".")[0]}`, sideEffect: "local" as const })),
  { id: "mail.send.v1", appId: "dev.mini.mail", sideEffect: "external" as const }, { id: "files.wipe.v1", appId: "dev.mini.files", sideEffect: "destructive" as const },
];
const own = (title: string, o: Partial<Recipe> = {}): Recipe => ({
  id: title.toLowerCase().replace(/\W+/g, "-") || "x", title, description: "", icon: "wand", category: "other", mode: "ask", actions: ["notes.append.v1"], apps: [], prompt: "",
  steps: [{ action: "notes.append.v1", input: { text: "{{text}}" } }], inputs: [{ name: "text", label: "Text", type: "text", required: true }], ...o,
}) as Recipe;
const THINGS: Record<string, NamedThing[]> = {
  "folder:downloads": [{ value: "Downloads", title: "Downloads" }], "folder:plans": [{ value: "Plans", title: "Plans" }, { value: "Work/Plans", title: "Plans" }],
  "note:packing": [{ value: "note_1", title: "Packing" }],
};
const rows = async (query: string, recipes: readonly Recipe[] = BUILTIN, more: { routines?: Partial<Routine>[]; pause?: PauseAll | null; asked?: string[] } = {}): Promise<LauncherItem[]> => {
  const answer = await typedAnswer({ query }, {
    recipes: async () => recipes, actions: async () => ACTIONS, clock: async () => CLOCK, now: NOW,
    routines: async () => ({ routines: (more.routines ?? []) as Routine[], pause: more.pause ?? null }),
    names: async (kind, name) => { more.asked?.push(`${kind}:${name}`); return THINGS[`${kind}:${name.toLowerCase()}`] ?? []; },
  }) as { items: LauncherItem[] };
  expect(checkLauncherScreen(answer)).toBeNull();
  for (const a of answer.items.flatMap((i) => i.actions ?? [])) expect(launcherActionAllowed(manifest, a), a.title).toBe(true);
  return answer.items;
};
const first = (i: LauncherItem | undefined) => i?.actions?.[0] as { do: string; input?: { id: string; inputs?: Record<string, string> }; params?: { recipeId?: string; inputs?: Record<string, string> } } | undefined;

describe("a recipe with its words", () => {
  it("puts the words after its name into its one text, says so, and runs it", async () => {
    const [row, ...others] = await rows("log call with Ravi about the lease");
    expect(others).toEqual([]);
    expect(row).toMatchObject({ title: "Add “call with Ravi about the lease” to today’s log", subtitle: "Runs now", keywords: ["log call with Ravi about the lease"] });
    expect(first(row)).toMatchObject({ do: "run", action: "recipes.run.v1", input: { id: "daily-log", inputs: { text: "call with Ravi about the lease" } } });
    expect(row?.actions?.[1]).toMatchObject({ do: "open", params: { recipeId: "daily-log", inputs: { text: "call with Ravi about the lease" } } });
    expect(first((await rows("add to today's log call Ravi"))[0])?.input?.inputs).toEqual({ text: "call Ravi" });
    expect(first((await rows("add to log: call Ravi"))[0])?.input?.inputs).toEqual({ text: "call Ravi" });
    // "today" is a word of the name and of the text: here it is the text's.
    expect(first((await rows("log today was good"))[0])?.input?.inputs).toEqual({ text: "today was good" });
  });

  it("finds a folder or a note that is called exactly that, and says when several or none are", async () => {
    const [tidy] = await rows("tidy my downloads");
    expect(tidy).toMatchObject({ title: "Tidy “Downloads”", subtitle: "Runs now · Sort by: Kind" });
    expect(first(tidy)?.input?.inputs).toEqual({ folder: "Downloads" });
    expect((await rows("clean up downloads"))[0]?.title).toBe("Tidy “Downloads”");
    const [plans] = await rows("tidy plans");
    expect(plans?.subtitle).toBe("2 folders have this name. Opens the form to check which");
    expect(first(plans)).toMatchObject({ do: "open", params: { recipeId: "tidy-folder", inputs: { folder: "Plans" } } });
    expect((await rows("start a checklist again packing"))[0]).toMatchObject({ title: "Start “Packing” again" });
    // One word of a name and a thing nobody has is a search, not a recipe; more of its name says what is missing.
    expect(await rows("tidy kitchen")).toEqual([]);
    expect((await rows("tidy a folder kitchen"))[0]).toMatchObject({ title: "Tidy a folder", subtitle: "No folder is called “kitchen”. Opens the form to choose one" });
  });

  it("asks for no name of the person's until a recipe that takes one was named", async () => {
    const asked: string[] = [];
    for (const q of ["budget for the launch", "log call with Ravi", "what is a mortgage", "tidy", "notes about the budget"]) await rows(q, BUILTIN, { asked });
    expect(asked).toEqual([]);
  });

  it("stays out of ordinary searches", async () => {
    for (const q of ["log", "log in", "log out", "log files", "notes about budget", "week plan", "today buy milk", "start report", "open budget", "board", "my notes", "save", "add milk to the list", "bills", "find ravi", "meeting with Ravi tomorrow", "run", "a", "", "back up"]) expect(await rows(q), q).toEqual([]);
    expect(await rows(`log ${"x ".repeat(400)}`)).toEqual([]);
  });

  it("opens the form, filled in, when more than one thing could be meant", async () => {
    // A word after a word is as likely a search.
    expect(first((await rows("log dentist"))[0])).toMatchObject({ do: "open", params: { inputs: { text: "dentist" } } });
    // Two recipes of the same name.
    const two = await rows("idea buy a boat", [own("Idea", { id: "one" }), own("Idea", { id: "two" })]);
    expect(two.map((r) => first(r)?.do)).toEqual(["open", "open"]);
    expect(two[0]?.subtitle).toBe("Opens the form, filled in, for you to check");
    // Two texts: nobody can say which one is meant.
    const pair = own("Say it", { inputs: [{ name: "a", label: "A", type: "text", required: true }, { name: "b", label: "B", type: "text", required: true }] });
    expect(await rows("say it hello you", [pair])).toEqual([]);
    // One place is found, another is still empty.
    const more = own("Say it", { inputs: [{ name: "a", label: "What", type: "text", required: true }, { name: "u", label: "Page", type: "url", required: true }] });
    const [half] = await rows("say it hello you", [more]);
    expect(half?.subtitle).toBe("Opens the form. Still to fill in: Page");
    expect(first(half)).toMatchObject({ do: "open", params: { inputs: { a: "hello you" } } });
  });

  it("gives a name that starts another's to the longer one first, and runs neither", async () => {
    const both = [own("Plan"), own("Plan tomorrow")];
    const got = await rows("plan tomorrow call Ravi", both);
    expect(got.map((r) => r.title)).toEqual(["Plan tomorrow: “call Ravi”", "Plan: “tomorrow call Ravi”"]);
    expect(got.map((r) => first(r)?.do)).toEqual(["open", "open"]);
    expect((await rows("plan call Ravi", both)).map((r) => [r.title, first(r)?.do])).toEqual([["Plan: “call Ravi”", "run"]]);
  });

  it("puts a day into a day and leaves the rest as the text, for the person to check", async () => {
    const r = own("Book a table", { inputs: [{ name: "day", label: "Day", type: "day", required: true }, { name: "who", label: "Who", type: "text" }] });
    const [alone] = await rows("book a table tomorrow", [r]);
    expect(first(alone)).toMatchObject({ do: "open", params: { inputs: { day: "2026-12-25" } } });
    const [both] = await rows("book a table Ravi and Mia on friday", [r]);
    expect(first(both)).toMatchObject({ do: "open", params: { inputs: { day: "2026-12-25", who: "Ravi and Mia" } } });
    // Only a day to fill in: one meaning.
    const only = own("Book a table", { inputs: [{ name: "day", label: "Day", type: "day", required: true }] });
    expect(first((await rows("book a table 4 january", [only]))[0])).toMatchObject({ do: "run", input: { inputs: { day: "2027-01-04" } } });
    // In quotes it is words, not a day.
    expect(first((await rows("book a table “tomorrow”", [r]))[0])?.params?.inputs).toEqual({ who: "tomorrow" });
  });

  it("takes an address for a page and a choice by its name", async () => {
    const page = own("Keep a page", { inputs: [{ name: "url", label: "Page", type: "url", required: true }] });
    expect(first((await rows("keep a page https://example.com/a?b=1", [page]))[0])?.input?.inputs).toEqual({ url: "https://example.com/a?b=1" });
    expect(await rows("keep a page example", [page])).toEqual([]);
    const pick = own("Pick a size", { inputs: [{ name: "size", label: "Size", type: "choice", options: ["Small", "Extra large"], required: true }] });
    expect(first((await rows("pick a size extra large", [pick]))[0])?.input?.inputs).toEqual({ size: "Extra large" });
  });

  it("reads other languages, quotes and emoji", async () => {
    const list = [own("Zum Tagebuch hinzufügen", { id: "de" }), own("Añadir a la lista", { id: "es" }), own("Заметка дня", { id: "ru" }), own("買い物リスト", { id: "ja" }), own("कल की सूची", { id: "hi" }), own("🧹 Sweep up", { id: "emoji" }), own("🎯", { id: "only" })];
    const inputs = async (q: string) => { const i = first((await rows(q, list))[0]); return [i?.input?.id ?? i?.params?.recipeId, i?.input?.inputs?.text ?? i?.params?.inputs?.text]; };
    expect(await inputs("zum tagebuch hinzufugen Zahnarzt um 9")).toEqual(["de", "Zahnarzt um 9"]);
    expect(await inputs("anadir a la lista pan y leche")).toEqual(["es", "pan y leche"]);
    expect(await inputs("заметка дня Позвонить Ане")).toEqual(["ru", "Позвонить Ане"]);
    expect(await inputs("買い物リスト牛乳と卵")).toEqual(["ja", "牛乳と卵"]);
    expect(await inputs("कल की सूची दूध और रोटी")).toEqual(["hi", "दूध और रोटी"]);
    expect(await inputs("sweep up the 🧹 cupboard 🎉")).toEqual(["emoji", "the 🧹 cupboard 🎉"]);
    expect(await inputs("🎯 ship it today")).toEqual(["only", "ship it today"]);
    expect(first((await rows("log “call Ravi”"))[0])?.input?.inputs).toEqual({ text: "call Ravi" });
    expect(first((await rows("\"add to today’s log\" call Ravi"))[0])?.input?.inputs).toEqual({ text: "call Ravi" });
    expect(first((await rows("log he said “no” twice"))[0])?.input?.inputs).toEqual({ text: "he said “no” twice" });
    expect(unquote("'don’t'")).toBe("don’t");
    // Marks of its own would close the title's.
    expect((await rows("log he said “no” twice"))[0]?.title).toBe('Add “he said "no" twice” to today’s log');
  });
});

describe("what may run", () => {
  it("runs a recipe typed in full only when it needs nothing more", async () => {
    expect((await rows("tidy a folder"))).toEqual([]);
    const [bills] = await rows("bills due in the next 7 days");
    expect(bills).toMatchObject({ title: "Bills due in the next 7 days", subtitle: "Runs now" });
    expect(first(bills)?.do).toBe("run");
    expect((await rows("find big files i no longer use"))[0]?.subtitle).toBe("Runs now · Folder: the whole workspace · At least: 50 MB · Not changed for: 180 days");
  });

  it("opens one that asks, sends, deletes, needs the agent or an app that is not here", async () => {
    const step = (s: object, mode = "full") => own("Do it", { mode: mode as Recipe["mode"], actions: ["notes.*", "mail.*", "files.*", "gone.*", "recipes.*"], steps: [{ action: "notes.append.v1", ...s }] });
    expect(runsHere(step({}), ACTIONS)).toBe(true);
    const no = [step({ ask: true }), step({ action: "mail.send.v1" }), step({ action: "files.wipe.v1" }), step({ action: "gone.app.v1" }), { ...step({}), prompt: "Sum it up" }, step({ action: "recipes.question.v1", input: { ask: "Go on?" } })];
    for (const r of no) {
      expect(runsHere(r, ACTIONS)).toBe(false);
      expect(first((await rows("do it with some words", [r]))[0])).toMatchObject({ do: "open", params: { inputs: { text: "with some words" } } });
    }
    // While the host has not said what there is, nothing runs from here.
    expect(runsHere(step({}), [])).toBe(false);
  });

  it("“run” finds a recipe by a part of its name, and opens it when several have it", async () => {
    expect((await rows("run bills due"))[0]).toMatchObject({ title: "Bills due in the next 7 days", subtitle: "Runs now" });
    const weeks = await rows("run my week");
    expect(weeks.length).toBe(3);
    expect(new Set(weeks.map((w) => first(w)?.do))).toEqual(new Set(["open"]));
    expect(first((await rows("run tidy downloads"))[0])?.input?.inputs).toEqual({ folder: "Downloads" });
  });
});

describe("routines", () => {
  const routine = (id: string, label: string, o: Partial<Routine> = {}): Partial<Routine> => ({ id, label, recipeId: "bills-next-week", enabled: true, createdAt: 1, tzOffsetMinutes: 0, schedule: { kind: "daily", at: "08:00" } as Routine["schedule"], ...o });
  const paused: PauseAll = { from: NOW - 1000, by: "you" };

  it("knows the commands from a search", () => {
    for (const q of ["pause all routines", "pause routines", "Pause rout", "stop all my routines", "turn routines off", "turn off all routines"]) expect(routineAsk(q), q).toEqual({ do: "pause" });
    for (const q of ["turn routines back on", "resume routines", "turn on all routines", "start routines again"]) expect(routineAsk(q), q).toEqual({ do: "on" });
    for (const q of ["routines", "my routines", "pause", "pause the music", "pause morning routines video", "delete routines", "start routines", "stopwatch routines"]) expect(routineAsk(q), q).toBeNull();
    expect(routineAsk("run Morning digest now")).toEqual({ do: "run", words: "Morning digest", now: true });
  });

  it("offers each only when it applies", async () => {
    const on = [routine("a", "Morning digest"), routine("b", "Bills", { enabled: false })];
    const [pause] = await rows("pause all routines", BUILTIN, { routines: on });
    expect(pause).toMatchObject({ title: "Pause all routines", subtitle: "1 is on. They start again when you turn them back on" });
    expect(first(pause)).toMatchObject({ do: "run", action: "recipes.routines.pause.v1", input: {} });
    expect(await rows("pause all routines", BUILTIN, { routines: [] })).toEqual([]);
    expect(await rows("pause all routines", BUILTIN, { routines: [routine("b", "Bills", { enabled: false })] })).toEqual([]);
    expect(await rows("pause all routines", BUILTIN, { routines: on, pause: paused })).toEqual([]);
    expect(await rows("turn routines back on", BUILTIN, { routines: on })).toEqual([]);
    expect(first((await rows("turn routines back on", BUILTIN, { routines: on, pause: paused }))[0])).toMatchObject({ do: "run", action: "recipes.routines.resume.v1" });
    const [until] = await rows("pause routines until monday", BUILTIN, { routines: on });
    expect(until?.title).toBe("Pause all routines until Monday 28 December");
    expect(first(until)?.input).toEqual({ until: Date.parse("2026-12-28T00:00:00Z") });
    // A day that is not understood is not left out.
    expect(await rows("pause routines until the fair", BUILTIN, { routines: on })).toEqual([]);
  });

  it("runs a routine by name, and opens it when two have the name", async () => {
    const [run] = await rows("run morning digest now", BUILTIN, { routines: [routine("a", "Morning digest")] });
    expect(run).toMatchObject({ title: "Run “Morning digest” now", subtitle: "Routine · Daily 08:00" });
    expect(first(run)).toMatchObject({ do: "run", action: "recipes.routine.run.v1", input: { id: "a", wait: true } });
    expect(await rows("run evening digest now", BUILTIN, { routines: [routine("a", "Morning digest")] })).toEqual([]);
    const twice = await rows("run morning digest", BUILTIN, { routines: [routine("a", "Morning digest"), routine("b", "Morning digest")] });
    expect(twice.map((r) => first(r)?.do)).toEqual(["open", "open"]);
    // A recipe of the same name: with "now" the routine leads; without it the recipe only opens.
    const same = { routines: [routine("a", "Bills due in the next 7 days")] };
    expect((await rows("run bills due in the next 7 days now", BUILTIN, same))[0]?.id).toBe("run:a");
    const [recipe, theirs] = await rows("run bills due in the next 7 days", BUILTIN, same);
    expect([first(recipe)?.do, theirs?.id]).toEqual(["open", "run:a"]);
  });
});

describe("a day in words", () => {
  it.each([["today", "2026-12-24"], ["Tomorrow", "2026-12-25"], ["friday", "2026-12-25"], ["next thu", "2026-12-31"], ["in 3 days", "2026-12-27"], ["in 2 weeks", "2027-01-07"], ["next week", "2026-12-31"], ["4 January", "2027-01-04"], ["on dec 28th", "2026-12-28"], ["2027-02-28", "2027-02-28"], ["day after tomorrow", "2026-12-26"], ["4 January 2028", "2028-01-04"], ["Jan 4th, 2028", "2028-01-04"], ["29 feb", "2028-02-29"]])("%s", (words, day) => expect(sayDay(words, CLOCK, NOW)).toBe(day));
  it("is no guess", () => {
    for (const w of ["31 february", "29 february 2027", "2027-02-30", "fri day", "marching", "monda x", "the day", "7"]) expect(sayDay(w, CLOCK, NOW), w).toBeNull();
    expect(dayWithin("call Ravi in 3 days", CLOCK, NOW)).toEqual({ day: "2026-12-27", rest: "call Ravi" });
    expect(dayWithin("tomorrow", CLOCK, NOW)).toBeNull();
    // Not tomorrow, with "day after" left in the text.
    expect(dayWithin("call Ravi the day after tomorrow", CLOCK, NOW)).toEqual({ day: "2026-12-26", rest: "call Ravi" });
    expect(dayWithin("renew the lease on 4th of January 2028", CLOCK, NOW)).toEqual({ day: "2028-01-04", rest: "renew the lease" });
  });
});

it("says the words in their place in a name", () => {
  const into = (type: "text" | "note" | "path", label = "X") => ({ into: { name: "x", label, type }, said: "A" });
  expect(sayTitle({ title: "Save a note as a file" }, into("note"))).toBe("Save “A” as a file");
  expect(sayTitle({ title: "Make a dated copy of a file" }, into("path"))).toBe("Make a dated copy of “A”");
  expect(sayTitle({ title: "Water $1 plants" }, into("text"))).toBe("Water $1 plants: “A”");
});

it("a long list is matched in a few milliseconds", () => {
  const many = [...BUILTIN, ...Array.from({ length: 300 }, (_, i) => own(`Weekly plan ${i} for the garden and the house`, { id: `r${i}` }))];
  const t = performance.now();
  for (let i = 0; i < 20; i++) namedRecipes(many, `log call with Ravi about the lease ${i}`);
  expect((performance.now() - t) / 20).toBeLessThan(20);
});

describe("in the worker", () => {
  const user = { actor: { kind: "user" } as never, actions: ACTIONS };
  it("is declared as a read, asked as the person types", () => {
    expect(launcherSearchOf(manifest)).toEqual({ action: "recipes.launcher.search.v1", title: "Recipes" });
    expect(manifest.actions.find((a) => a.id === "recipes.launcher.search.v1")?.sideEffect).toBe("none");
    expect(manifest.actions.find((a) => a.id === "recipes.run.undo.delete.v1")?.sideEffect).toBe("destructive");
  });

  it("looks for a folder by names only, and only for the person", async () => {
    const list = (path: string) => ({ entries: path === "Work" ? [{ path: "Work/Downloads", kind: "dir" }] : path ? [] : [{ path: "Work", kind: "dir" }, { path: "node_modules", kind: "dir" }, { path: "Downloads.txt", kind: "file" }] });
    const f = fakeCtx({ ...user, invoke: (a, i) => { if (a !== "files.list.v1") throw new Error(a); return list(i.path ?? ""); } });
    const got = await worker["recipes.launcher.search.v1"]({ query: "tidy downloads" }, f.ctx) as { items: LauncherItem[] };
    expect(first(got.items[0])?.input?.inputs).toEqual({ folder: "Work/Downloads" });
    expect(f.invoked.map((x) => x.input.path ?? "")).toEqual(["", "Work", "Work/Downloads"]);
    const agent = fakeCtx({ actor: { kind: "agent" } as never, actions: ACTIONS, invoke: () => list("") });
    await worker["recipes.launcher.search.v1"]({ query: "tidy downloads" }, agent.ctx);
    expect(agent.invoked).toEqual([]);
  });

  it("a run from the bar says how it went and where it is, with its way back", async () => {
    const back = { action: "notes.append.undo.v1", input: { id: "note_1" }, title: "Take the line out" };
    let undo: object = back;
    const actions = [...ACTIONS, { id: "notes.append.undo.v1", appId: "dev.mini.notes", sideEffect: "local" }, { id: "notes.delete.v1", appId: "dev.mini.notes", sideEffect: "destructive" }];
    const f = fakeCtx({ ...user, actions, invoke: (a) => (a === "notes.append.v1" ? { id: "note_1", note: { id: "note_1", title: "Daily log", text: "x" }, undo } : { deleted: true }) });
    const out = await worker["recipes.run.v1"]({ id: "daily-log", inputs: { text: "Call Ravi" } }, f.ctx);
    expect(out.message).toBe("“Add to today’s log” is done. See “Daily log”.");
    expect(out.undo).toEqual({ action: "recipes.run.undo.v1", input: { runId: out.id, recipeId: "daily-log" }, title: "Undo what “Add to today’s log” did" });
    expect(await worker["recipes.run.undo.v1"](out.undo?.input as never, f.ctx)).toMatchObject({ undone: [0], left: [], message: expect.any(String) });
    // It made the note, and undoing that deletes it: another action, which Mini asks about first.
    undo = { action: "notes.delete.v1", input: { id: "note_1" }, title: "Move it to Trash" };
    const made = await worker["recipes.run.v1"]({ id: "daily-log", inputs: { text: "Call Ravi" } }, f.ctx);
    expect(made.undo?.action).toBe("recipes.run.undo.delete.v1");
    await expect(worker["recipes.run.undo.delete.v1"](made.undo?.input as never, { ...f.ctx, actor: { kind: "agent" } as never })).rejects.toThrow("Only you");
    expect(await worker["recipes.run.undo.delete.v1"](made.undo?.input as never, f.ctx)).toMatchObject({ undone: [0], left: [] });
    // Nobody else is told more than before.
    const app = await worker["recipes.run.v1"]({ id: "daily-log", inputs: { text: "Call Ravi" } }, { ...f.ctx, actor: { kind: "app", appId: "dev.mini.recipes" } as never });
    expect(app).not.toHaveProperty("message");
    expect(app).not.toHaveProperty("undo");
  });

  it("says when a run did not finish", () => {
    const run = { id: "r", recipeId: "x", at: 1, durationMs: 1, via: "manual" as const, status: "error" as const, summary: "Failed: Notes is turned off.", steps: [] };
    expect(barResult(run, "My log", [])).toEqual({ message: "“My log” did not finish. Failed: Notes is turned off." });
  });

  it("pausing and turning on say so in a line", async () => {
    const f = fakeCtx(user);
    expect((await worker["recipes.routines.pause.v1"]({}, f.ctx)).message).toBe("All routines are paused.");
    expect((await worker["recipes.routines.resume.v1"]({}, f.ctx)).message).toBe("Routines are back on.");
  });
});

it("keys a row by the words it was made for", () => { expect(keyOf("  log   a  ")).toBe("log a"); expect(keyOf("x".repeat(300)).length).toBe(120); });
