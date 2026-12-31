import { describe, expect, it } from "vitest";
import { type Recipe, BUILTIN } from "../src/core";
import { GROUPS, groupOf, groupRecipes, missingApps, promiseOf, recipesRun, scheduleThese, searchRecipes, startWith, weekOf } from "../src/gallery";
import { inWords, lastRunWords, scheduleWords } from "../src/routineWords";

const NOTES = "dev.mini.notes", BROWSER = "dev.mini.browser", AGENT = "dev.mini.agent", FILES = "dev.mini.files";
const make = (id: string, o: Partial<Recipe> = {}): Recipe => ({ id, title: id, description: "", icon: "wand", category: "notes", inputs: [], prompt: "", steps: [{ action: "notes.create.v1" }], apps: [NOTES], actions: ["notes.create.v1"], mode: "ask", builtin: true, ...o });
const ids = (list: readonly Recipe[]) => list.map((r) => r.id);
const NOW = Date.UTC(2026, 11, 24, 12);
const WEEK = 7 * 86_400_000;

describe("groups", () => {
  it("puts each ready-made recipe with its chore, and one's own first", () => {
    const byGroup = Object.fromEntries(groupRecipes([...BUILTIN, make("mine", { builtin: false, category: "browser" })], new Set()).map((g) => [g.id, ids(g.recipes)]));
    expect(Object.keys(byGroup)[0]).toBe("yours");
    expect(byGroup.yours).toEqual(["mine"]);
    expect(byGroup.back).toContain("daily-standup");
    expect(byGroup.plan).toContain("team-board-standup");
    expect(byGroup.web).toEqual(expect.arrayContaining(["watch-page", "summarise-page", "read-later-digest", "weekly-reading-digest"]));
    expect(byGroup.code).toEqual(expect.arrayContaining(["explain-terminal-error", "review-file"]));
    // Nothing is shown twice or lost.
    expect(Object.values(byGroup).flat().sort()).toEqual([...ids(BUILTIN), "mine"].sort());
  });

  it("knows the ready-made ones on their way, and finds a place for one it does not know", () => {
    const at = (id: string, category: Recipe["category"] = "other") => groupOf(make(id, { category }));
    expect(["tidy-folder", "big-old-files", "backup-notes", "old-notes"].map((id) => at(id))).toEqual(["tidy", "tidy", "tidy", "tidy"]);
    expect(["daily-log", "weekly-wrap-up"].map((id) => at(id))).toEqual(["back", "back"]);
    expect(["open-todos", "forgotten-todos", "day-sheet", "focus-and-log", "board-update"].map((id) => at(id))).toEqual(["plan", "plan", "plan", "plan", "plan"]);
    expect(["tabs-to-note", "week-of-bookmarks", "pages-i-read", "open-my-pages"].map((id) => at(id))).toEqual(["web", "web", "web", "web"]);
    expect(at("what-i-committed")).toBe("code");
    const known = GROUPS.map((g) => g.id);
    for (const category of ["notes", "browser", "developer", "team", "other", "nothing like it"]) expect(known).toContain(at("constructor", category as Recipe["category"]));
  });

  it("puts a recipe whose app is not here last in its group, and says which app; nothing is missing while it is not known", () => {
    const here = new Set([NOTES]);
    const list = [make("tidy-folder", { apps: [FILES] }), make("old-notes"), make("backup-notes")];
    expect(groupRecipes(list, here).map((g) => ids(g.recipes))).toEqual([["backup-notes", "old-notes", "tidy-folder"]]);
    expect(missingApps(list[0] as Recipe, here)).toEqual(["Files"]);
    expect(missingApps(make("x", { apps: [BROWSER], prompt: "Read it" }), here)).toEqual(["Browser", "the Agent"]);
    expect(missingApps(list[0] as Recipe, new Set())).toEqual([]);
    // Mini is here, whoever reads this: what is missing is the app its own tools come in, by the name it has in the Library.
    expect(missingApps(make("x", { apps: ["dev.mini.platform"] }), here)).toEqual(["Platform tools"]);
  });

  it("promises what the first sentence says", () => {
    expect(promiseOf({ description: "Compare a page. The first check saves a baseline." })).toBe("Compare a page.");
    expect(promiseOf({ description: "Opens notes.md and mini.dev, then stops" })).toBe("Opens notes.md and mini.dev, then stops");
    expect(promiseOf({ description: "" })).toBe("");
  });
});

describe("search", () => {
  const list = [
    make("tidy-folder", { title: "Tidy a folder", description: "Sorts Downloads by kind.", apps: [FILES], category: "other" }),
    make("backup-notes", { title: "Back up your notes", description: "One file with every note." }),
    make("open-todos", { title: "Open to-dos", description: "Every unticked line in one note." }),
    make("summarise-page", { title: "Summarise this page into a note", description: "Five bullets.", apps: [BROWSER, NOTES], prompt: "Read it", category: "browser" }),
    make("review-file", { title: "Review a file", apps: ["dev.mini.editor"], prompt: "Review it", category: "developer" }),
  ];
  const find = (q: string) => ids(searchRecipes(list, q));

  it("finds by title, app, group and the old category names, the title first", () => {
    expect(find("folder")[0]).toBe("tidy-folder");
    expect(find("browser")).toEqual(["summarise-page"]);
    expect(find("developer")).toEqual(["review-file"]);
    expect(find("reading and web")).toEqual(["summarise-page"]);
    expect(find("editor")).toEqual(["review-file"]);
    expect(find("note")[0]).toBe("backup-notes");
  });

  it("knows other words for the same thing, whole or half typed", () => {
    expect(find("clean up")[0]).toBe("tidy-folder");
    expect(find("clea")).toContain("tidy-folder");
    expect(find("clean my downloads")[0]).toBe("tidy-folder");
    expect(find("export")).toEqual(["backup-notes"]);
    expect(find("backup")).toEqual(["backup-notes"]);
    expect(find("tasks")).toEqual(["open-todos"]);
    expect(find("todo")).toEqual(["open-todos"]);
    expect(find("ai").sort()).toEqual(["review-file", "summarise-page"]);
  });

  it("asks for every word, ignores accents and case, and finds nothing for nonsense", () => {
    expect(find("tidy browser")).toEqual([]);
    expect(find("TÍDY A")).toEqual(find("tidy a"));
    expect(find("TÍDY")[0]).toBe("tidy-folder");
    expect(find("zzzz")).toEqual([]);
    expect(find("   ")).toEqual(ids(list));
  });
});

describe("start here", () => {
  const actions = [{ id: "notes.create.v1", appId: NOTES }, { id: "browser.read.v1", appId: BROWSER }, { id: "agent.x.v1", appId: AGENT }];
  const list = [
    make("with-agent", { prompt: "Think" }), make("daily-log", { suggested: { kind: "daily", at: "18:00" } }), make("old-notes"), make("backup-notes"), make("open-todos"),
    make("needs-answer", { inputs: [{ name: "a", label: "A", type: "text", required: true }] }),
    make("no-app", { apps: [FILES] }), make("no-action", { steps: [{ action: "notes.gone.v1" }], actions: ["notes.gone.v1"] }), make("mine", { builtin: false }),
  ];
  const offer = (o: { recipes?: Recipe[]; actions?: typeof actions; routines?: { recipeId: string }[] } = {}, ran: string[] = [], now = NOW) => ids(startWith({ recipes: list, actions, routines: [], ...o }, new Set(ran), now));

  it("offers three that work here without the Agent, from different groups, and nothing it cannot be sure of", () => {
    const got = offer();
    expect(got).toHaveLength(3);
    for (const id of got) expect(["daily-log", "old-notes", "backup-notes", "open-todos"]).toContain(id);
    expect(new Set(got.map((id) => groupOf(make(id)))).size).toBe(3);
    expect(offer({ actions: [] })).toEqual([]);
    expect(offer({ recipes: [make("no-app", { apps: [FILES] }), make("mine", { builtin: false })] })).toEqual([]);
  });

  it("leaves out what was run or runs by itself, and stops after three different recipes", () => {
    expect(offer({}, ["daily-log"])).not.toContain("daily-log");
    expect(offer({ routines: [{ recipeId: "open-todos" }] })).not.toContain("open-todos");
    expect(offer({}, ["a", "b"])).toHaveLength(3);
    expect(offer({}, ["a", "b", "c"])).toEqual([]);
  });

  it("falls back to the harder ones only when there are not enough easy ones", () => {
    expect(offer({ recipes: list.filter((r) => ["with-agent", "needs-answer", "old-notes"].includes(r.id)) })).toEqual(["old-notes", "needs-answer", "with-agent"]);
  });

  it("stays the same all week and moves on with the next one", () => {
    const monday = Date.UTC(2026, 11, 21);
    expect(weekOf(monday)).toBe(weekOf(monday + WEEK - 1));
    expect(weekOf(monday - 1)).toBe(weekOf(monday) - 1);
    const many = Array.from({ length: 9 }, (_, i) => make(`many-${i}`));
    expect(offer({ recipes: many }, [], monday)).toEqual(offer({ recipes: many }, [], monday + WEEK - 1));
    expect(offer({ recipes: many }, [], monday)).not.toEqual(offer({ recipes: many }, [], monday + WEEK));
  });

  it("with no routine yet, one of the three can run by itself", () => {
    const many = [...Array.from({ length: 6 }, (_, i) => make(`many-${i}`)), make("friday", { suggested: { kind: "days", days: [5], at: "17:00" } })];
    for (let w = 0; w < 7; w++) expect(offer({ recipes: many }, [], NOW + w * WEEK)).toContain("friday");
  });

  it("offers a person with no routine the ones that suit a schedule, the easy ones first", () => {
    const friday = { kind: "days", days: [5], at: "17:00" } as const;
    const got = scheduleThese({ actions, routines: [], recipes: [make("a", { suggested: { ...friday, days: [5] }, prompt: "Think" }), make("tidy-folder", { suggested: { ...friday, days: [5] } }), make("no-time"), make("no-app", { apps: [FILES], suggested: { ...friday, days: [5] } })] });
    expect(ids(got)).toEqual(["tidy-folder", "a"]);
    expect(scheduleThese({ actions: [], routines: [], recipes: list })).toEqual([]);
  });

  it("counts different recipes that really ran, by hand or by themselves", () => {
    expect([...recipesRun([{ recipeId: "a", status: "ok" }, { recipeId: "a", status: "error" }, { recipeId: "b", status: "skipped" }, null, 7], [{ recipeId: "c", history: [{ status: "ok" }] }, { recipeId: "d", history: [{ status: "skipped" }] }])]).toEqual(["a", "c"]);
    expect(recipesRun({ odd: true }, []).size).toBe(0);
  });
});

describe("routine words", () => {
  it("says the schedule, the next run and how the last one went", () => {
    expect(scheduleWords({ kind: "days", days: [5], at: "17:00" })).toBe("Every Friday at 17:00");
    expect(scheduleWords({ kind: "days", days: [0, 1, 3], at: "08:00" })).toBe("Every Monday, Wednesday and Sunday at 08:00");
    expect(scheduleWords({ kind: "weekdays", at: "09:00" })).toBe("Every weekday at 09:00");
    expect(scheduleWords({ kind: "hours", every: 1 })).toBe("Every hour");
    expect(scheduleWords({ kind: "cron", cron: "0 9 * * *" })).toBe("Every day at 09:00");
    expect(scheduleWords({ kind: "cron", cron: "0 9 * 6 *" })).toBe("On its own schedule");
    const day = 86_400_000;
    expect(inWords(NOW + 5 * 3_600_000, 0, NOW)).toBe("today 17:00");
    expect(inWords(NOW + day, 0, NOW)).toBe("tomorrow 12:00");
    expect(inWords(NOW + 2 * day, 0, NOW)).toBe("Saturday 12:00");
    expect(inWords(NOW + 9 * day, 0, NOW)).toBe("Sat 2 Jan 12:00");
    expect(lastRunWords({ status: "ok" })).toBe("worked");
    expect(lastRunWords({ status: "ok", undone: { at: 1, steps: [1] } })).toBe("worked and was undone");
    expect(lastRunWords({ status: "error" })).toBe("");
  });
});
