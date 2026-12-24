// What the planner is shown of the other apps (core/app/crossApp.ts, crossRank.ts), held against the manifests Mini really
// ships: the right action for an everyday request, near nothing for an unrelated one, and every request inside the budget.
import { existsSync, readFileSync, readdirSync } from "node:fs";
import { resolve } from "node:path";
import { describe, expect, it } from "vitest";
import { CATALOG_FRONT_DOORS, CATALOG_TOKEN_BUDGET, type ListedAction, catalogText, readCatalog, useProblems } from "../src/core/app/crossApp";
import { frontDoors, rankFor, stem } from "../src/core/app/crossRank";
import { estimateTokens } from "../src/core/app/prompt";

const APPS = resolve(import.meta.dirname, "../..");
const LISTED: ListedAction[] = readdirSync(APPS)
  .sort()
  .map((app) => resolve(APPS, app, "manifest.json"))
  .filter(existsSync)
  .flatMap((path) => {
    const manifest = JSON.parse(readFileSync(path, "utf8")) as { name: string; actions?: Omit<ListedAction, "appName">[] };
    return (manifest.actions ?? []).map((a) => ({ ...a, appName: manifest.name }));
  });
const CATALOG = readCatalog(LISTED);
const IDS = new Set(CATALOG.map((a) => a.id));
const shown = (ask: string, matchingOnly = false) =>
  catalogText(CATALOG, ask, matchingOnly)
    .split("\n")
    .filter((l) => l.startsWith("- "))
    .map((l) => l.slice(2, l.indexOf(" (")));
const lineOf = (id: string, ask: string) => catalogText(CATALOG, ask).split("\n").find((l) => l.startsWith(`- ${id} `)) ?? "";

/**
 * `first`: that app within the first three lines, and the action itself in the list. `also`: the action in the list. The order of
 * one app's own reads is not held here: the manifests are the shipped ones, and an app may gain a read any day.
 */
const ASKS: { ask: string; first?: string[]; also?: string[] }[] = [
  { ask: "Show my notes at a glance", first: ["notes.list.v1"] },
  { ask: "count words per note", first: ["notes.list.v1"] },
  { ask: "A journal that shows my ideas from last month", first: ["notes.list.v1"] },
  { ask: "to-do items from my notes grouped by note", first: ["notes.todos.open.v1", "notes.list.v1"] },
  { ask: "A day plan with my events and tasks", first: ["schedule.events.list.v1", "teamboard.tasks.list.v1"] },
  { ask: "A weekly review", first: ["schedule.events.list.v1", "teamboard.tasks.list.v1"], also: ["notes.list.v1", "teamboard.report.v1"] },
  { ask: "A weekly review of what I finished and what is coming", first: ["teamboard.report.v1", "schedule.events.list.v1"], also: ["notes.todos.ticked.v1", "teamboard.tasks.list.v1"] },
  { ask: "my overdue tasks", first: ["teamboard.tasks.list.v1"] },
  { ask: "A kanban wall for the TV", first: ["teamboard.tasks.list.v1"] },
  { ask: "a kiosk clock showing my next meeting", first: ["schedule.events.list.v1"] },
  { ask: "When am I free? Show the free time in my calendar tomorrow", first: ["schedule.events.list.v1", "schedule.time.open.v1"] },
  { ask: "A gallery of the pictures in a folder", first: ["files.list.v1", "files.picture.read.v1"] },
  { ask: "a slideshow of my vacation photos", first: ["files.list.v1", "files.picture.read.v1"] },
  { ask: "show a chart from the csv file sales.csv", first: ["files.list.v1", "files.read.v1"] },
  { ask: "the biggest files in my workspace", first: ["files.list.v1", "files.large.v1"] },
  { ask: "birthdays coming up", first: ["keepintouch.coming.v1"] },
  { ask: "a contact list with photos of my friends", first: ["keepintouch.people.search.v1"] },
  { ask: "what is due this week across bills and chores", first: ["bills.upcoming.v1", "chores.list.v1"] },
  { ask: "which subscriptions renew this month", first: ["bills.list.v1", "bills.upcoming.v1"] },
  { ask: "a budget overview of my spending by category", first: ["spending.month.v1"] },
  { ask: "who owes whom in our flat", first: ["sharedcosts.balances.v1"] },
  { ask: "my habits as a heat map", first: ["habits.today.v1", "habits.history.v1"] },
  { ask: "a packing list for my next trip", first: ["trips.list.v1", "trips.packing.lists.v1"] },
  { ask: "a nicer shopping list for the groceries", first: ["cookbook.shopping.list.v1"] },
  { ask: "quiz me from my flashcards", first: ["flashcards.decks.list.v1"], also: ["flashcards.cards.search.v1"] },
  { ask: "the warranties that end soon", first: ["belongings.coming.v1"] },
  { ask: "a wall of my bookmarks", first: ["browser.bookmarks.list.v1"] },
  { ask: "show the next birthday and my meetings today", first: ["keepintouch.coming.v1", "schedule.events.list.v1"] },
  { ask: "One page with my notes, tasks, meetings and habits", also: ["notes.list.v1", "teamboard.tasks.list.v1", "schedule.events.list.v1", "habits.today.v1"] },
  { ask: "recent commits in the repo", first: ["platform.git.log.v1"] },
  { ask: "what did the team do while I was away", first: ["platform.team.recap.v1"] },
];
const UNRELATED = [
  "a tip calculator", "A tally counter", "tic tac toe", "a unit converter", "a random colour palette picker", "a word game with letters",
  "a password generator", "a stopwatch with laps", "a running log with distance and pace", "water intake tracker", "a metronome", "a dice roller for a game at home",
];
const FRONT = ["notes.list.v1", "teamboard.tasks.list.v1", "schedule.events.list.v1", "files.list.v1"];

describe("the catalog from the shipped manifests", () => {
  it("leaves out what other apps cannot use: launcher screens, widgets, Labs, diagnosis, and reads closed to other apps", () => {
    for (const id of [
      "notes.launcher.search.v1", "dashboard.widgets.read.v1", "agent.stain.notes.v1", "agent.run.moments.v1", "agent.health.printout.v1", "articles.posts.list.v1", "people.list.v1",
      "people.me.v1", "keepintouch.people.export.v1", "schedule.blocks.list.v1", "schedule.about.list.v1", "schedule.live.upcoming.v1", "teamboard.portfolio.schedule.v1", "reader.library.list.v1",
      "testing.results.v1", "recipes.note.runs.v1", "focus.sites.now.v1", "browser.icons.v1", "remote.status.v1", "bills.spending.state.v1", "platform.guide.v1",
    ]) {
      expect(IDS.has(id), id).toBe(false);
    }
  });

  it("keeps the ones whose description only sounds closed", () => {
    for (const id of ["files.tidy.plan.v1", "files.picture.read.v1", "browser.bookmarks.list.v1", "browser.tabs.list.v1", "agent.conversations.read.v1", "notes.backup.v1", "spending.export.v1"]) {
      expect(IDS.has(id), id).toBe(true);
    }
  });

  it("an app that already reads one that is no longer offered keeps it", () => {
    const html = '<script>mini.use("dashboard.widgets.list.v1", {});</script>';
    expect(useProblems(html, CATALOG).map((p) => p.code)).toEqual(["use.unknown"]);
    expect(useProblems(html, CATALOG, html)).toEqual([]);
  });

  it("offers the nearest reads for an id that was made up", () => {
    const [problem] = useProblems('<script>mini.use("schedule.meetings.v1", {});</script>', CATALOG);
    expect(problem?.message).toContain("Use one of: schedule.events.list.v1");
  });
});

describe("what a request is shown", () => {
  for (const { ask, first = [], also = [] } of ASKS) {
    it(ask, () => {
      const ids = shown(ask);
      for (const id of [...first, ...also]) expect(IDS.has(id), id).toBe(true);
      const owner = (id: string) => id.split(".")[0];
      expect(ids.slice(0, 3).map(owner)).toEqual(expect.arrayContaining(first.map(owner)));
      expect(ids).toEqual(expect.arrayContaining([...first, ...also]));
      expect(estimateTokens(catalogText(CATALOG, ask))).toBeLessThanOrEqual(CATALOG_TOKEN_BUDGET);
    });
  }

  it("writes a long note on a field once, and says the next one is the same", () => {
    const line = lineOf("schedule.events.list.v1", "my meetings");
    expect(line).toContain("start (local time, YYYY-MM-DDTHH:mm), end (same)");
  });

  it("an app's plain way in is one of its first three lines", () => {
    const own = shown("A weekly review of what I finished and what is coming").filter((id) => id.startsWith("notes."));
    expect(own.slice(0, 3)).toContain("notes.list.v1");
  });

  it("an unrelated request matches nothing: a new app gets a few plain ways in, a change gets no list", () => {
    for (const ask of UNRELATED) {
      expect(rankFor(CATALOG, ask).map((a) => a.id), ask).toEqual([]);
      expect(shown(ask), ask).toEqual(FRONT);
      expect(catalogText(CATALOG, ask, true)).toBe("");
      expect(estimateTokens(catalogText(CATALOG, ask))).toBeLessThan(CATALOG_TOKEN_BUDGET * 0.65);
    }
    expect(FRONT).toHaveLength(CATALOG_FRONT_DOORS);
    for (const ask of ["make it green", "make the buttons bigger", "rename it to Morning", "sort it by date", "add a dark mode"]) expect(catalogText(CATALOG, ask, true), ask).toBe("");
  });

  it("a request about something an app now keeps meets that app: a countdown, and Countdowns", () => {
    expect(rankFor(CATALOG, "a countdown to new year").map((a) => a.id)).toEqual(["countdowns.list.v1"]);
  });

  it("a request in another language still meets the plain ways in", () => {
    expect(shown("mis notas de un vistazo")).toEqual(FRONT);
    expect(shown("今日の予定とメモ")).toEqual(FRONT);
  });

  it("a change that names another app's data is shown it", () => {
    expect(shown("add my notes to this", true)).toContain("notes.list.v1");
    expect(shown("also show today's meetings", true)).toContain("schedule.events.list.v1");
  });

  it("copies and what is in Trash come last, unless they are asked for", () => {
    expect(shown("my notes")).not.toContain("notes.trash.list.v1");
    expect(shown("notes in trash").slice(0, 3)).toContain("notes.trash.list.v1");
  });

  it("no line eats the budget: Schedule's is bounded, with its forms and its main fields", () => {
    const line = lineOf("schedule.events.list.v1", "my meetings");
    expect(line.length).toBeLessThan(700);
    for (const part of ["from YYYY-MM-DD", "to YYYY-MM-DD", "events: [{id, title, start (local time, YYYY-MM-DDTHH:mm)"]) expect(line).toContain(part);
    for (const a of CATALOG) {
      expect(a.returns.length, a.id).toBeLessThanOrEqual(260);
      expect(a.fields.join(", ").length, a.id).toBeLessThan(260);
    }
  });

  it("says what files.read answers, and never cuts a required input", () => {
    expect(lineOf("files.read.v1", "a chart from a csv file")).toMatch(/Input: path\* string.*preview: \{kind, content .*rows: /);
    for (const a of LISTED) {
      const required = (a.input?.required as string[] | undefined) ?? [];
      const known = CATALOG.find((c) => c.id === a.id);
      if (known) for (const name of required) expect(known.fields.some((f) => f.startsWith(`${name}* `)), `${a.id} ${name}`).toBe(true);
    }
  });
});

describe("the ranking on other apps than Mini's own", () => {
  const list = (id: string, title: string, appName: string, description = ""): ListedAction => ({
    id, title, appName, description, sideEffect: "none", handler: "worker", output: { type: "object", properties: { items: { type: "array", items: { type: "object", properties: { name: {} } } } } },
  });

  it("knows the everyday words for whichever installed app keeps that kind of data", () => {
    const other = readCatalog([list("acme.agenda.items.v1", "List items", "Acme Calendar"), list("bees.hives.list.v1", "List hives", "Beekeeper")]);
    expect(rankFor(other, "my next appointment").map((a) => a.id)).toEqual(["acme.agenda.items.v1"]);
    expect(rankFor(other, "how are my hives").map((a) => a.id)).toEqual(["bees.hives.list.v1"]);
    expect(frontDoors(other, 4)).toEqual([]);
    expect(catalogText(other, "a tip calculator")).toBe("");
  });

  it("one app with many reads does not crowd out another one the request names", () => {
    const many = readCatalog([...Array.from({ length: 30 }, (_, i) => list(`notes.note${i}.list.v1`, `List notes ${i}`, "Notes", "Notes and tasks")), list("zed.tasks.list.v1", "List tasks", "Zed")]);
    expect(rankFor(many, "my notes and tasks").slice(0, 3).map((a) => a.id)).toContain("zed.tasks.list.v1");
  });

  it("takes everyday endings off alike", () => {
    for (const [a, b] of [["notes", "note"], ["planned", "plan"], ["meetings", "meeting"], ["bills", "bill"], ["groceries", "grocery"], ["recipes", "recipe"]] as const) expect(stem(a)).toBe(stem(b));
  });
});

describe("the app that is being changed", () => {
  it("is not offered its own records as another app's, and only a plan is told to write them down", () => {
    const ids = LISTED.map((a) => a.id), self = readCatalog(LISTED)[0]?.id.split(".").slice(0, -2).join(".") ?? "";
    expect(ids.some((id) => id.startsWith(`${self}.`))).toBe(true);
    expect(readCatalog(LISTED, self).some((a) => a.id.startsWith(`${self}.`))).toBe(false);
    expect(readCatalog(LISTED, "com.other").length).toBe(CATALOG.length);
    expect(catalogText(CATALOG, "my tasks and notes")).toContain("In the brief's MINI line");
    expect(catalogText(CATALOG, "my tasks and notes", false, false)).not.toContain("brief");
  });
});
