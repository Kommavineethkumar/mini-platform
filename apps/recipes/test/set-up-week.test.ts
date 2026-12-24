// "Set up my week": what is offered follows from the apps and from what is in them, what starts out ticked changes nothing but
// notes of its own, and what it says of a recipe is what the recipe's steps do.
import { existsSync, readFileSync, readdirSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it, vi } from "vitest";
import manifest from "../manifest.json";
import { BUILTIN, type Routine } from "../src/core";
import { STARTS } from "../src/ready/starts";
import { CANDIDATE_IDS, LOOKS, SHOWN_MAX, SHOWN_MIN, TICKED_MAX, asksForWeek, candidates, chooseWeek, ownNotes, touches, typesForWeek } from "../src/setUpWeek";
import worker from "../src/worker";
import { fakeCtx } from "./fake-ctx";

interface Action { id: string; appId: string; title: string; sideEffect: string; input?: { properties?: Record<string, unknown>; required?: string[] }; output?: { properties?: Record<string, unknown> } }
const APPS = join(__dirname, "../..");
const ALL: Action[] = readdirSync(APPS).flatMap((dir) => {
  const at = join(APPS, dir, "manifest.json");
  if (!existsSync(at)) return [];
  const m = JSON.parse(readFileSync(at, "utf8")) as { id: string; actions?: Action[] };
  return (m.actions ?? []).map((a) => ({ ...a, appId: m.id }));
});
const only = (...apps: string[]) => ALL.filter((a) => apps.some((x) => a.appId === `dev.mini.${x}`));
const NOTHING: Record<string, unknown> = {
  "schedule.events.list.v1": { events: [] }, "notes.todos.dated.v1": { todos: [] }, "notes.todos.open.v1": { count: 0 }, "bills.list.v1": { bills: [] }, "chores.list.v1": { chores: [] },
  "cookbook.shopping.needed.v1": { count: 0 }, "keepintouch.coming.v1": { hello: [], coming: [] }, "habits.list.v1": { habits: [] }, "flashcards.decks.list.v1": { decks: [] },
  "belongings.coming.v1": { coming: [] }, "sharedcosts.owed.v1": { count: 0 }, "notes.search.v1": { notes: [] },
};
const FULL: Record<string, unknown> = {
  "schedule.events.list.v1": { events: [{}] }, "notes.todos.dated.v1": { todos: [{}] }, "notes.todos.open.v1": { count: 4 }, "bills.list.v1": { bills: [{}] }, "chores.list.v1": { chores: [{}] },
  "cookbook.shopping.needed.v1": { count: 2 }, "keepintouch.coming.v1": { hello: [{}], coming: [] }, "habits.list.v1": { habits: [{}] }, "flashcards.decks.list.v1": { decks: [{}] },
  "belongings.coming.v1": { coming: [{}] }, "sharedcosts.owed.v1": { count: 1 }, "notes.search.v1": { notes: [] },
};
const choose = async (actions: Action[], answers: Record<string, unknown>, more: { routines?: Partial<Routine>[]; lab?: boolean; setting?: string } = {}) => {
  const call = vi.fn(async (action: string, _input: unknown) => { if (!(action in answers)) throw new Error(action); return answers[action]; });
  const lines = await chooseWeek(candidates({ recipes: BUILTIN, actions, starts: more.lab ? STARTS : [], setting: more.setting }), { routines: (more.routines ?? []) as Routine[], actions: actions as never, now: Date.UTC(2026, 11, 24, 9), tz: 0, call });
  return { lines, ids: lines.map((l) => l.id), ticked: lines.filter((l) => l.ticked).map((l) => l.id), call };
};

describe("what is offered", () => {
  it("bills only when Bills has bills, chores only when there are chores", async () => {
    const apps = only("notes", "schedule", "bills", "chores", "files");
    expect((await choose(apps, NOTHING)).ids).toEqual(["day-sheet", "weekly-wrap-up", "open-todos", "week-ahead", "backup-notes"]);
    expect((await choose(apps, { ...NOTHING, "bills.list.v1": { bills: [{}] } })).ids).toContain("bills-next-week");
    expect((await choose(apps, { ...NOTHING, "bills.list.v1": { bills: [{}] } })).ids).not.toContain("chores-this-week");
  });
  it("five to eight, in one order, with nothing asked of an app that is not here and nothing asked twice", async () => {
    const all = await choose(ALL, FULL, { lab: true });
    expect(all.ids).toHaveLength(SHOWN_MAX);
    expect(all.ids).toEqual(CANDIDATE_IDS.filter((id) => all.ids.includes(id)));
    const few = await choose(only("notes", "files"), FULL);
    expect(few.ids.length).toBeGreaterThanOrEqual(3);
    expect(few.call.mock.calls.every(([a]) => a.startsWith("notes."))).toBe(true);
    const asked = all.call.mock.calls.map((c) => JSON.stringify(c));
    expect(new Set(asked).size).toBe(asked.length);
    expect((await choose(only("notes", "schedule", "files"), {})).ids.length).toBe(SHOWN_MIN); // nothing could be read
    expect((await choose([], FULL)).ids).toEqual([]);
  });
  it("one that is on already is shown as on, last, and never ticked; the same recipe is not offered beside it", async () => {
    const { lines, ticked } = await choose(ALL, FULL, { routines: [{ recipeId: "bills-next-week", enabled: false }, { recipeId: "bills-next-week", enabled: true, label: "Mine" }] });
    expect(lines.filter((l) => l.recipe.id === "bills-next-week")).toHaveLength(1);
    expect(lines.at(-1)).toMatchObject({ id: "bills-next-week", on: { label: "Mine" }, ticked: false });
    expect(ticked).toHaveLength(TICKED_MAX - 1);
  });
  it("one that something starts comes only with its lab, and stands beside a schedule for the same recipe", async () => {
    expect((await choose(ALL, FULL)).ids).not.toContain("meeting-note");
    expect((await choose(ALL, FULL, { lab: true })).ids).toContain("meeting-note");
  });
});

describe("what starts out ticked", () => {
  it("is at most three with something in them, and none where there is nothing yet", async () => {
    expect((await choose(ALL, FULL)).ticked).toEqual(["day-sheet", "bills-next-week", "chores-this-week"]);
    expect((await choose(ALL, NOTHING)).ticked).toEqual([]);
  });
  it("never writes files, nor in a note of that name that is there already", async () => {
    expect((await choose(only("notes", "files"), FULL)).ticked).not.toContain("backup-notes");
    const mine = { ...FULL, "notes.search.v1": { notes: [{ title: "bills to pay" }] } };
    expect((await choose(ALL, mine)).ticked).not.toContain("bills-next-week");
    expect((await choose(only("notes", "bills"), { ...FULL, "notes.search.v1": undefined })).ticked).not.toContain("bills-next-week");
    for (const id of CANDIDATE_IDS) { const r = BUILTIN.find((x) => x.id === id); if (r?.steps.some((s) => s.action.startsWith("files."))) expect(ownNotes(r, ALL as never), id).toBeNull(); }
  });
});

describe("what it says", () => {
  const of = (id: string) => touches(BUILTIN.find((r) => r.id === id) ?? (STARTS.find((s) => s.id === id)?.recipe as never), ALL as never);
  it("what each reads and writes comes from its steps", () => {
    expect(of("bills-next-week")).toEqual({ reads: ["Bills"], writes: ["Its own part of the note “Bills to pay”"] });
    expect(of("backup-notes")).toEqual({ reads: ["Notes"], writes: ["New files in a folder with the date, in “Backups/Notes”"] });
    expect(of("flashcards-ready")).toEqual({ reads: ["Flashcards"], writes: ["Nothing. It shows you a message"] });
    expect(of("meeting-note")).toEqual({ reads: [], writes: ["A new note each time"] });
    expect(of("day-sheet").reads).toEqual(["Schedule", "Notes", "Board"]);
    expect(touches(BUILTIN.find((r) => r.id === "day-sheet") as never, only("notes") as never).reads).toEqual(["Notes"]);
  });
  it("tells only when it needs the person where there is nothing to read then, and follows a setting they changed", () => {
    const tells = (setting?: string) => Object.fromEntries(candidates({ recipes: BUILTIN, actions: ALL, setting }).map((c) => [c.id, c.tell]));
    expect(tells()).toMatchObject({ "open-todos": "when-needed", "backup-notes": "when-needed", "day-sheet": "toast", "bills-next-week": "toast" });
    expect(new Set(Object.values(tells("none")))).toEqual(new Set(["none"]));
  });
  it("every one is there, needs no AI and nothing filled in, waits for nobody, and every look only reads what its app gives", () => {
    for (const id of CANDIDATE_IDS) {
      const start = STARTS.find((s) => s.id === id), r = start?.recipe ?? BUILTIN.find((x) => x.id === id);
      expect(r, id).toBeDefined();
      expect(r?.prompt, id).toBe("");
      expect(r?.steps.some((s) => s.ask), id).toBe(false);
      if (!start) { expect(r?.suggested, id).toBeDefined(); expect(r?.inputs.every((i) => !i.required || i.default), id).toBe(true); }
      else expect(start.when.on === "file", id).toBe(false);
    }
    for (const l of LOOKS) {
      const a = ALL.find((x) => x.id === l.action);
      expect(a?.sideEffect, l.action).toBe("none");
      for (const k of Object.keys(l.input)) expect(Object.keys(a?.input?.properties ?? {}), l.action).toContain(k);
      for (const k of Object.keys(FULL[l.action] as object)) expect(Object.keys(a?.output?.properties ?? {}), l.action).toContain(k);
    }
  });
});

describe("asked for in words", () => {
  it.each(["what can Mini do by itself", "What can you automate for me?", "set up my week", "which routines do you recommend", "make Mini do some things automatically", "help me get started with routines"])("“%s” is the general question", (want) => { expect(asksForWeek(want)).toBe(true); });
  it.each(["back up my notes automatically", "every Friday put my week in one note", "my week ahead", "tidy my downloads by itself", "what is due this week", "run a program"])("“%s” is about one chore", (want) => { expect(asksForWeek(want)).toBe(false); });
  it("the search of the tab finds it while it is typed", () => {
    for (const q of ["set up", "Set up my week", "routine", "automatic", "by itself"]) expect(typesForWeek(q), q).toBe(true);
    for (const q of ["", "se", "bills", "week", "notes"]) expect(typesForWeek(q), q).toBe(false);
  });
  it("recipes.find.v1 answers it with the sheet, reading nothing of the person's, and any other want as before", async () => {
    const f = fakeCtx();
    const got = await worker["recipes.find.v1"]({ want: "what can Mini do by itself?" }, f.ctx);
    expect(got).toMatchObject({ recipes: [], setUp: { title: "Set up my week", open: { app: "dev.mini.recipes", view: "main", params: { setUp: true } } } });
    expect(got.setUp?.examples.length).toBeGreaterThan(2);
    expect(f.invoked).toEqual([]);
    expect(await worker["recipes.find.v1"]({ want: "back up my notes automatically" }, f.ctx)).not.toHaveProperty("setUp");
    const def = manifest.actions.find((a) => a.id === "recipes.find.v1");
    expect(def?.sideEffect).toBe("none");
    expect(Object.keys((def?.output as { properties?: object } | undefined)?.properties ?? {})).toEqual(["recipes", "setUp"]);
    expect(manifest.launcher.commands.find((c) => c.id === "set-up")).toMatchObject({ mode: "open", view: "main", input: { setUp: true } });
  });
});
