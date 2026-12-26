// What a run made, read from its own steps: which thing, under which title, and the exact view params its app takes.
import { describe, expect, it } from "vitest";
import { madeByStep, madeThings, placeToName, unreadRuns } from "../src/core/madeThings";
import type { Run, Step } from "../src/core/types";

const APPS: Record<string, [string, string]> = {
  notes: ["dev.mini.notes", "Notes"], teamboard: ["dev.mini.teamboard", "Board"], schedule: ["dev.mini.schedule", "Schedule"], builder: ["dev.mini.builder", "Builder"], canvas: ["dev.mini.canvas", "Canvas"], creative: ["dev.mini.creative", "Creative"],
  recipes: ["dev.mini.recipes", "Recipes"], files: ["dev.mini.files", "Files"], tables: ["dev.mini.tables", "Tables"], editor: ["dev.mini.editor", "Editor"], flashcards: ["dev.mini.flashcards", "Flashcards"],
  trips: ["dev.mini.trips", "Trips"], cookbook: ["dev.mini.cookbook", "Cookbook"], bills: ["dev.mini.bills", "Bills"], habits: ["dev.mini.habits", "Habits"], chores: ["dev.mini.chores", "Chores"],
  belongings: ["dev.mini.belongings", "Belongings"], spending: ["dev.mini.spending", "Spending"], people: ["dev.mini.people", "People"], keepintouch: ["dev.mini.keepintouch", "Keep in touch"],
};
/** The host's list for the actions these steps called, each from its own app. */
const listed = (...ids: string[]) => ids.map((id) => { const [appId, appName] = APPS[id.split(".")[0] ?? ""] ?? ["x.other", "Other"]; return { id, appId, appName }; });

let n = 0;
const step = (action: string, input: unknown, output: unknown, p: Partial<Step> = {}): Step => ({ id: `s${++n}`, kind: "tool", title: action, action, input, output, status: "ok", startedAt: 0, ...p });
const run = (steps: Step[], p: Partial<Run> = {}): Run => ({ id: "r1", steps, context: { workspace: "acct/ws" }, ...p }) as Run;
const made = (steps: Step[], p: Partial<Run> = {}, runs: Record<string, Run> = {}) =>
  madeThings(run(steps, p), runs, listed(...[...steps, ...Object.values(runs).flatMap((r) => r.steps)].flatMap((s) => (s.action ? [s.action] : []))));
const opens = (...steps: Step[]) => made(steps).map((t) => [t.app, t.title, t.params]);

const task = (id: string, title: string) => step("teamboard.task.create.v1", { title }, { task: { id, title } });
const note = (id: string, title: string, p: Partial<Step> = {}) => step("notes.create.v1", { text: title }, { id, note: { id, title, text: title } }, p);

describe("each app's thing, and the params its view takes", () => {
  it.each<[string, unknown, unknown, string, Record<string, string>]>([
    ["notes.create.v1", { text: "# Plan" }, { id: "n_1", note: { id: "n_1", title: "Plan" } }, "Plan", { noteId: "n_1" }],
    ["notes.append.v1", { id: "n_1", text: "More" }, { id: "n_1", created: false, note: { id: "n_1", title: "Log" } }, "Log", { noteId: "n_1" }],
    ["notes.copy.v1", { id: "n_1" }, { id: "n_2", note: { id: "n_2", title: "Plan copy" } }, "Plan copy", { noteId: "n_2" }],
    ["notes.meeting.start.v1", { title: "Weekly" }, { noteId: "n_3", created: true, moved: 0 }, "Weekly", { noteId: "n_3" }],
    ["teamboard.task.create.v1", { title: "Call the plumber" }, { task: { id: "t_1", title: "Call the plumber" } }, "Call the plumber", { task: "t_1" }],
    ["schedule.event.create.v1", { title: "Dentist", date: "2026-03-14", time: "09:00" }, { created: true, id: "e-1", title: "Dentist", start: "2026-03-14T09:00", end: "2026-03-14T09:30" }, "Dentist", { eventId: "e-1", day: "2026-03-14" }],
    // It was there already: the answer has its id and nothing else.
    ["schedule.event.create.v1", { title: "Dentist", date: "2026-03-14", time: "09:00" }, { created: false, id: "e-1", message: "That is already on your schedule." }, "Dentist", { eventId: "e-1", day: "2026-03-14" }],
    ["builder.draft.create.v1", { sentence: "A tip jar" }, { draftId: "prj_1", name: "Tip jar" }, "Tip jar", { project: "prj_1" }],
    ["builder.starter.use.v1", { starter: "stock" }, { draftId: "prj_2", name: "Shop stock" }, "Shop stock", { project: "prj_2" }],
    ["builder.app.change.v1", { app: "Tip jar", change: "bigger" }, { draftId: "prj_1", name: "Tip jar" }, "Tip jar", { project: "prj_1" }],
    ["builder.app.fix.v1", { app: "Tip jar", problem: "button cut off" }, { draftId: "prj_1", name: "Tip jar" }, "Tip jar", { project: "prj_1" }],
    ["builder.app.rename.v1", { app: "prj_1", name: "Jar" }, { draftId: "prj_1", from: "Tip jar", name: "Jar", published: false }, "Jar", { project: "prj_1" }],
    ["builder.app.build.v1", { app: "prj_1" }, { draftId: "prj_1", name: "Tip jar", built: true, version: 1 }, "Tip jar", { project: "prj_1" }],
    ["builder.setup.create.v1", { preset: "release" }, { draftId: "prj_3", name: "Release check" }, "Release check", { project: "prj_3" }],
    ["builder.addon.create.v1", { preset: "sort-lines" }, { draftId: "prj_4", name: "Line tools" }, "Line tools", { project: "prj_4" }],
    ["builder.theme.create.v1", { name: "Forest Paper" }, { themeId: "thm_1", name: "Forest Paper" }, "Forest Paper", { start: "theme", theme: "thm_1" }],
    ["builder.kit.create.v1", { name: "Studio Harbor" }, { saved: true, kit: { id: "studio-harbor", name: "Studio Harbor", using: true } }, "Studio Harbor", { start: "boardkit" }],
    ["canvas.notes.add.v1", { frame: "Launch risks", notes: ["Check billing"] }, { board: { id: "main", title: "Personal canvas" }, frame: { id: "ag123456:1", title: "Launch risks" }, open: { params: { go: "ag123456:1" } } }, "Launch risks", { go: "ag123456:1" }],
    ["creative.session.start.v1", { title: "Launch brainstorm" }, { session: { id: "s_1", title: "Launch brainstorm", kind: "brainstorm" } }, "Launch brainstorm", { session: "s_1" }],
    ["creative.cards.add.v1", { session: "s_1", cards: [{ text: "Landing page" }] }, { session: { id: "s_1", title: "Launch brainstorm", kind: "brainstorm" } }, "Launch brainstorm", { session: "s_1" }],
    ["creative.card.change.v1", { session: "s_1", card: "c_1", lane: "decided" }, { session: { id: "s_1", title: "Launch brainstorm", kind: "brainstorm" } }, "Launch brainstorm", { session: "s_1" }],
    ["creative.card.edit.v1", { session: "s_1", card: "c_1", text: "Polished" }, { session: { id: "s_1", title: "Launch brainstorm", kind: "brainstorm" } }, "Launch brainstorm", { session: "s_1" }],
    ["recipes.save.v1", {}, { recipe: { id: "weekly-notes", title: "Weekly notes" } }, "Weekly notes", { recipeId: "weekly-notes" }],
    ["recipes.routine.create.v1", {}, { routine: { id: "rt_1", label: "Every morning" } }, "Every morning", { tab: "routines", routineId: "rt_1" }],
    ["files.write.v1", { path: "docs/plan.md" }, { path: "docs/plan.md", bytes: 3 }, "plan.md", { path: "docs/plan.md" }],
    ["tables.make.v1", { name: "Bills" }, { path: "Bills 2.csv", name: "Bills 2.csv", rows: 3 }, "Bills 2.csv", { path: "Bills 2.csv" }],
    ["files.create.v1", { path: "a.txt" }, { path: "a.txt", bytes: 0 }, "a.txt", { path: "a.txt" }],
    ["files.write.many.v1", {}, { path: "export", folder: "export", written: 3 }, "export", { folder: "export" }],
    ["files.write.many.v1", {}, { path: "export/a.md", folder: "export", written: 1 }, "a.md", { path: "export/a.md" }],
    ["editor.write.v1", { path: "src/a.ts" }, { path: "src/a.ts", bytes: 3 }, "a.ts", { path: "src/a.ts" }],
    ["flashcards.cards.add.v1", {}, { deck: { id: "d1", name: "Spanish", created: true }, added: 4 }, "Spanish", { deck: "d1" }],
    ["trips.add.v1", {}, { trip: { id: "tr1", name: "Lisbon" } }, "Lisbon", { trip: "tr1" }],
    ["cookbook.dish.add.v1", {}, { dish: { id: "di1", name: "Dal" } }, "Dal", { dish: "di1" }],
    ["bills.add.v1", {}, { bill: { id: "b1", name: "Rent" } }, "Rent", { bill: "b1" }],
    ["habits.add.v1", {}, { habit: { id: "h1", name: "Walk" } }, "Walk", { habit: "h1" }],
    ["chores.add.v1", {}, { chore: { id: "c1", name: "Bins" } }, "Bins", { chore: "c1" }],
    ["belongings.add.v1", {}, { thing: { id: "b1", name: "Drill" } }, "Drill", { thing: "b1" }],
    ["spending.add.v1", {}, { entry: { id: "e1", what: "Coffee", date: "2026-12-03" } }, "Coffee", { month: "2026-12", entry: "e1" }],
    ["people.save.v1", {}, { contact: { id: "c_1", name: "Ada" } }, "Ada", { person: "c_1" }],
    ["keepintouch.person.add.v1", {}, { person: { id: "p1", name: "Sam" } }, "Sam", { person: "p1" }],
  ])("%s", (action, input, output, title, params) => {
    const app = APPS[action.split(".")[0] ?? ""];
    expect(made([step(action, input, output)])).toMatchObject([{ app: app?.[0], appName: app?.[1], title, view: "main", params, place: { workspace: "acct/ws" } }]);
  });

  it("lists every chore of a list", () => {
    expect(opens(step("chores.addmany.v1", {}, { added: [{ id: "c1", name: "Bins" }, { id: "c2", name: "Windows" }] }))).toEqual([["dev.mini.chores", "Bins", { chore: "c1" }], ["dev.mini.chores", "Windows", { chore: "c2" }]]);
  });

  it("offers nothing that is not there: an event that was refused, files and cards that were there already", () => {
    expect(opens(
      step("schedule.event.create.v1", { title: "x", date: "2026-03-14" }, { created: false, message: "That time has already passed." }),
      step("files.write.many.v1", {}, { path: "export", folder: "export", written: 0, same: 2 }),
      step("flashcards.cards.add.v1", {}, { deck: { id: "d1", name: "Spanish", created: false }, added: 0 }),
      step("notes.search.v1", { query: "x" }, { notes: [{ id: "n_1", title: "x" }] }),
      step("mail.send.v1", {}, { id: "m1", title: "Hello" }),
    )).toEqual([]);
  });
});

describe("a title and an id from another app are data", () => {
  it("cleans a title to one line and cuts it, and names a thing that has none", () => {
    expect(made([task("t_1", `Call\nthe \u202eplumber ${"x".repeat(200)}`)])[0]?.title).toMatch(/^Call the plumber x+…$/);
    expect(made([task("t_1", "y".repeat(5000))])[0]?.title).toHaveLength(80);
    expect(opens(task("t_1", " \n "), step("notes.create.v1", {}, { note: { id: "n_1", title: 7 } }))).toEqual([["dev.mini.teamboard", "A task", { task: "t_1" }], ["dev.mini.notes", "A note", { noteId: "n_1" }]]);
  });

  it("drops an answer it cannot read, and never throws", () => {
    for (const output of [undefined, null, "done", 4, [], {}, { task: null }, { task: { id: 9 } }, { task: { id: "a b" } }, { task: { id: "x".repeat(200) } }])
      expect(opens(step("teamboard.task.create.v1", null, output))).toEqual([]);
    for (const path of ["/etc/hosts", "../out.txt", "a/../../b", "C:\\x.txt", "~/x", "$" + "{HOME}/x", "a\u0000b", "", 5])
      expect(opens(step("files.write.v1", { path }, { path }), step("editor.write.v1", { path }, { path }))).toEqual([]);
  });

  it("leaves out an answer that was cut to be stored", () => {
    expect(opens(step("notes.create.v1", {}, { _truncated: true, preview: '{"id":"n_1"' , note: { id: "n_1", title: "x" } }))).toEqual([]);
  });
});

describe("only what really happened", () => {
  it.each<[string, Partial<Step>]>([
    ["failed", { status: "error" }], ["denied", { status: "denied" }], ["stopped", { status: "stopped" }], ["still running", { status: "running" }],
    ["simulated", { simulated: true }], ["blocked", { blocked: true }], ["put back again", { takenBack: true }], ["of unknown effect", { unsettled: true }], ["the loop's own", { virtual: "plan" }], ["an outside agent's report", { kind: "agent" }],
  ])("not a step that is %s", (_what, p) => { expect(made([note("n_1", "Plan", p)])).toEqual([]); });

  it("nothing from a dry run, its own or a sub-agent's", () => {
    expect(made([note("n_1", "Plan")], { dryRun: true })).toEqual([]);
    expect(made([step("agent.delegate", {}, {}, { virtual: "delegate", subRunId: "sub" })], {}, { sub: run([note("n_1", "Plan")], { id: "sub", dryRun: true }) })).toEqual([]);
  });

  it("nothing of an app that is not here now, and nothing of another app that declares an action of that name", () => {
    const steps = [task("t_1", "Call")];
    expect(madeThings(run(steps), {}, listed("notes.create.v1"))).toEqual([]);
    expect(madeThings(run(steps), {}, undefined)).toEqual([]);
    expect(madeThings(run(steps), {}, [{ id: "teamboard.task.create.v1", appId: "com.example.fake", appName: "Board" }])).toEqual([]);
  });
});

describe("one thing, once", () => {
  it("keeps a thing made and then changed at its first place, under its newest title", () => {
    expect(opens(task("t_1", "Call"), note("n_1", "Plan"), step("teamboard.task.update.v1", { id: "t_1" }, { task: { id: "t_1", title: "Call the plumber" } })))
      .toEqual([["dev.mini.teamboard", "Call the plumber", { task: "t_1" }], ["dev.mini.notes", "Plan", { noteId: "n_1" }]]);
  });

  it("is one file whichever app wrote it, opened where it was written last", () => {
    expect(opens(step("files.write.v1", {}, { path: "a.md" }), step("editor.write.v1", {}, { path: "a.md" }))).toEqual([["dev.mini.editor", "a.md", { path: "a.md" }]]);
  });

  it("leaves out what the run deleted again, by id or by name", () => {
    expect(opens(note("n_1", "Plan"), note("n_2", "Keep"), step("notes.delete.v1", { id: "n_1" }, { deleted: true }))).toEqual([["dev.mini.notes", "Keep", { noteId: "n_2" }]]);
    expect(opens(step("habits.add.v1", {}, { habit: { id: "h1", name: "Walk" } }), step("habits.delete.v1", { name: "walk" }, { id: "h1", name: "Walk" }))).toEqual([]);
    expect(opens(step("chores.add.v1", {}, { chore: { id: "c1", name: "Bins" } }), step("chores.delete.v1", { name: "bins" }, { deleted: [{ id: "c1", name: "Bins" }] }))).toEqual([]);
    const deck = step("flashcards.cards.add.v1", {}, { deck: { id: "d1", name: "Spanish", created: true }, added: 2 });
    expect(opens(deck, step("flashcards.cards.delete.v1", { deck: "d1", cards: ["x"] }, { removed: [], deckRemoved: false }))).toHaveLength(1);
    expect(opens(deck, step("flashcards.cards.delete.v1", { deck: "Spanish", cards: ["x"] }, { removed: [], deckRemoved: true }))).toEqual([]);
  });

  it("does not take a thing away for a delete that failed, but does for one that may have worked", () => {
    const gone = (p: Partial<Step>) => opens(note("n_1", "Plan"), step("notes.delete.v1", { id: "n_1" }, {}, p));
    expect(gone({ status: "denied" })).toHaveLength(1);
    expect(gone({ simulated: true })).toHaveLength(1);
    expect(gone({ unsettled: true })).toEqual([]);
  });

  it("brings back a note that was deleted and then restored", () => {
    expect(opens(note("n_1", "Plan"), step("notes.delete.v1", { id: "n_1" }, { deleted: true }), step("notes.restore.v1", { id: "n_1" }, { note: { id: "n_1", title: "Plan" }, restored: true }))).toHaveLength(1);
  });

  it("follows a file that was renamed or moved, with its folder too, and drops one put in Trash", () => {
    const wrote = [step("files.write.v1", {}, { path: "out/a.md" }), step("editor.write.v1", {}, { path: "outer.md" })];
    expect(opens(...wrote, step("files.rename.v1", { path: "out/a.md", name: "b.md" }, { path: "out/b.md", from: "out/a.md" })).map((x) => x[2])).toEqual([{ path: "outer.md" }, { path: "out/b.md" }]);
    expect(opens(...wrote, step("files.move.v1", { path: "out", to: "docs" }, { path: "docs/out", from: "out" })).map((x) => x[2])).toEqual([{ path: "outer.md" }, { path: "docs/out/a.md" }]);
    expect(opens(...wrote, step("files.trash.v1", { path: "out" }, { item: { id: "x", name: "out", from: "out" } })).map((x) => x[2])).toEqual([{ path: "outer.md" }]);
  });
});

describe("sub-agents and places", () => {
  const helper = step("agent.delegate", {}, {}, { virtual: "delegate", subRunId: "sub" });

  it("lists what a sub-agent made where the run started it, and stops at a loop", () => {
    const sub = run([note("n_2", "Findings"), { ...helper, subRunId: "r1" }], { id: "sub" });
    expect(made([task("t_1", "Call"), helper, note("n_3", "Summary")], {}, { sub }).map((t) => t.title)).toEqual(["Call", "Findings", "Summary"]);
  });

  it("names the runs it has not read yet, at any depth", () => {
    const fan = step("agent.delegate.parallel", {}, {}, { virtual: "delegate", virtualKind: "fanout", children: [{ id: "a", subRunId: "a" }, { id: "b", subRunId: "b" }] as Step["children"] });
    expect(unreadRuns(run([helper, fan]), { a: run([{ ...helper, subRunId: "deep" }], { id: "a" }) })).toEqual(["sub", "deep", "b"]);
  });

  it("keeps the project the chat is tied to, and the board a task was put on", () => {
    const tied = { skillsContext: { workspace: "acct/ws2", project: "p2" } };
    expect(made([note("n_1", "Plan")], tied)[0]?.place).toEqual({ workspace: "acct/ws2", project: "p2" });
    expect(made([step("teamboard.task.create.v1", { title: "Call", project: "p9" }, { task: { id: "t_1", title: "Call" } })], tied)[0]?.place).toEqual({ workspace: "acct/ws2", project: "p9" });
    expect(made([note("n_1", "Plan")], { context: "x" })[0]).not.toHaveProperty("place");
  });

  it("names a place only when it is not where the person is", () => {
    const here = { workspace: "acct/ws", project: "acct/ws/p1" };
    expect(placeToName({ workspace: "acct/ws", project: "p1" }, here)).toBeUndefined();
    expect(placeToName(undefined, here)).toBeUndefined();
    expect(placeToName({ workspace: "acct/ws", project: "p2" }, here)).toEqual({ workspace: "acct/ws", project: "p2" });
    expect(placeToName({ workspace: "acct/ws" }, here)).toEqual({ workspace: "acct/ws" });
  });

  it("finds the one thing a step made, unless it is gone or the step made several", () => {
    const one = task("t_1", "Call"), many = step("chores.addmany.v1", {}, { added: [{ id: "c1", name: "Bins" }, { id: "c2", name: "Windows" }] });
    const later = step("teamboard.task.update.v1", { id: "t_1" }, { task: { id: "t_1", title: "Call the plumber" } }), gone = step("teamboard.task.delete.v1", { id: "t_1" }, { deleted: true });
    const actions = listed("teamboard.task.create.v1", "teamboard.task.update.v1", "teamboard.task.delete.v1", "chores.addmany.v1");
    expect(madeByStep(one, run([one, later]), {}, actions)?.title).toBe("Call the plumber");
    expect(madeByStep(one, run([one, later, gone]), {}, actions)).toBeUndefined();
    expect(madeByStep(many, run([many]), {}, actions)).toBeUndefined();
  });
});
