import { describe, expect, it } from "vitest";
import { type Recipe, BUILTIN, type StepResult } from "../src/core";
import { starterFromWords } from "../src/forThing";
import { type Look, allKey, awayKey, awayWords, sectionsOf, timesRun, usedMost } from "../src/galleryView";
import { resultLine, stepsToSay } from "../src/resultWords";

const NOTES = "dev.mini.notes", FILES = "dev.mini.files", BROWSER = "dev.mini.browser", BILLS = "dev.mini.bills";
const make = (id: string, o: Partial<Recipe> = {}): Recipe => ({ id, title: id, description: "", icon: "wand", category: "other", inputs: [], prompt: "", steps: [{ action: "notes.create.v1" }], apps: [NOTES], actions: ["notes.create.v1"], mode: "ask", builtin: true, ...o });
const many = (n: number, o: Partial<Recipe> = {}, name = "r") => Array.from({ length: n }, (_, i) => make(`${name}${i}`, o));
const ids = (list: readonly Recipe[] = []) => list.map((r) => r.id);
const HERE = new Set([NOTES]);
const look = (o: Partial<Look> = {}): Look => ({ installed: HERE, columns: 2, start: [], times: new Map(), scheduled: new Set(), open: new Set(), ...o });

describe("the sections at rest", () => {
  it("shows a few of a long group and hides never just one", () => {
    expect(sectionsOf(many(9), look())[0]).toMatchObject({ id: "tidy", count: 9, all: 9, recipes: { length: 4 } });
    expect(sectionsOf(many(9), look({ columns: 1 }))[0]?.recipes).toHaveLength(3);
    expect(sectionsOf(many(5), look())[0]?.recipes).toHaveLength(5);
    expect(sectionsOf(many(5), look())[0]?.all).toBeUndefined();
    expect(sectionsOf(many(9), look({ open: new Set([allKey("tidy")]) }))[0]).toMatchObject({ all: 9, recipes: { length: 9 } });
  });

  it("folds what needs another app, but never the person's own", () => {
    const list = [...many(2), ...many(2, { apps: [FILES] }, "f"), make("mine", { builtin: false, apps: [FILES] })];
    const [yours, tidy] = sectionsOf(list, look());
    expect(ids(yours?.recipes)).toEqual(["mine"]);
    expect(tidy?.away).toEqual({ recipes: [], says: "2 more need Files" });
    expect(ids(sectionsOf(list, look({ open: new Set([awayKey("tidy")]) }))[1]?.away?.recipes)).toEqual(["f0", "f1"]);
    // Nothing is folded while it is not known what is installed.
    expect(sectionsOf(list, look({ installed: new Set() }))[1]?.away).toBeUndefined();
  });

  it("opens a group for the recipe that has to be in sight, and has the ones a routine runs first", () => {
    expect(ids(sectionsOf(many(9), look({ show: "r8" }))[0]?.recipes)).toContain("r8");
    expect(ids(sectionsOf([...many(1), make("f", { apps: [FILES] })], look({ show: "f" }))[0]?.away?.recipes)).toEqual(["f"]);
    expect(ids(sectionsOf(many(9), look({ scheduled: new Set(["r7"]) }))[0]?.recipes)[0]).toBe("r7");
  });

  it("holds every ready-made recipe once, with everything open", () => {
    const open = new Set(["yours", "tidy", "back", "plan", "home", "web", "code"].flatMap((id) => [`${id} all`, `${id} away`]));
    const got = sectionsOf(BUILTIN, look({ open, times: new Map([["daily-standup", 3]]) }));
    expect(got.flatMap((s) => [...ids(s.recipes), ...ids(s.away?.recipes)]).sort()).toEqual(ids(BUILTIN).sort());
  });
});

describe("what is run most", () => {
  const run = (recipeId: string, status = "ok") => ({ recipeId, status });
  it("counts runs by hand that ran, twice or more, the most often first", () => {
    const times = timesRun([run("b"), run("a"), run("b"), run("a"), run("c"), run("c", "skipped"), run("d"), run("d"), run("d"), null, 3]);
    expect(ids(usedMost([...["a", "b", "c", "d"].map((id) => make(id)), make("own", { builtin: false })], times, 3))).toEqual(["d", "b", "a"]);
    expect(timesRun({ odd: 1 }).size).toBe(0);
  });
  it("stands under one's own and takes the place of Start here; one's own are in that order too", () => {
    const list = [...many(3), make("mine", { builtin: false }), make("mine2", { builtin: false })];
    const got = sectionsOf(list, look({ start: [list[0] as Recipe], times: new Map([["r1", 2], ["mine2", 4]]) }));
    expect(got.map((s) => s.id)).toEqual(["yours", "used", "tidy"]);
    expect(ids(got[0]?.recipes)).toEqual(["mine2", "mine"]);
    expect(sectionsOf(list, look({ start: [list[0] as Recipe] })).map((s) => s.id)).toEqual(["start", "yours", "tidy"]);
  });
});

it("says in words what the folded ones need", () => {
  const f = make("f", { apps: [FILES] }), b = make("b", { apps: [BROWSER, NOTES] }), w = make("w", { apps: [BILLS] });
  expect(awayWords([f], HERE, true)).toBe("1 more needs Files");
  expect(awayWords([make("x", { apps: [FILES], prompt: "Read" })], HERE, false)).toBe("1 needs Files and the Agent");
  expect(awayWords([f, b], HERE, true)).toBe("2 more need Files or Browser");
  expect(awayWords([f, b, w, f], HERE, false)).toBe("4 need other apps, such as Files and Browser");
});

it("starts a recipe from the words looked for", () => {
  expect(starterFromWords("  water   the plants ")).toMatchObject({ title: "Water the plants", steps: [], prompt: "" });
  const long = starterFromWords("write what I did for the garden club this month and send it round to everyone").title;
  expect(long.length).toBeLessThanOrEqual(60);
  expect(long).toBe("Write what I did for the garden club this month and send it");
});

describe("a run's own line", () => {
  const step = (o: Partial<StepResult> = {}): StepResult => ({ action: "bills.list.v1", label: "Look at your bills", status: "ok", ms: 1, ...o });
  it("says that every step worked, and names a step instead of its number", () => {
    expect(resultLine({ summary: "2/2 steps done", steps: [] })).toBe("Every step worked");
    expect(resultLine({ summary: "Find failed, carried on (1/2 steps done)", steps: [] })).toBe("Find failed, carried on (1/2 steps done)");
    expect(resultLine({ summary: "12/21 steps done", steps: [] })).toBe("12/21 steps done");
    const steps = [step(), step({ label: "Write the note", status: "skipped", note: "step 1 found nothing" }), step({ label: "Tell me", status: "skipped", note: "something else" })];
    const run = { summary: "Nothing to do: step 1 found nothing", steps };
    expect(resultLine(run)).toBe("Nothing to do: “Look at your bills” found nothing");
    // The line has given the reason already.
    expect(stepsToSay(run).map((s) => s.label)).toEqual(["Look at your bills", "Tell me"]);
  });
});
