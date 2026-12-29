import { describe, expect, it } from "vitest";
import { GOALS_IN_SIGHT, START_GOALS, goalApps, goalGroups, goalMissing, goalsFor, goalsHere, searchGoals, startGoal } from "@mini/types";

const found = (q: string) => searchGoals(q).map((g) => g.id);

describe("start goals: the list", () => {
  it("has unique ids and titles, one or two views each, and more than fit in sight", () => {
    expect(new Set(START_GOALS.map((g) => g.id)).size).toBe(START_GOALS.length);
    expect(new Set(START_GOALS.map((g) => g.title)).size).toBe(START_GOALS.length);
    expect(START_GOALS.length).toBeGreaterThan(GOALS_IN_SIGHT);
    for (const g of START_GOALS) {
      expect(g.open.length).toBeGreaterThan(0);
      expect(g.open.length).toBeLessThan(3);
      expect(g.title + g.sub).not.toContain("!");
      expect(g.sub.length, g.id).toBeLessThan(60);
    }
  });
  it("keeps the rest in two plain groups, and names no group that stands alone", () => {
    const groups = goalGroups(START_GOALS.slice(GOALS_IN_SIGHT), (g) => g);
    expect(groups.map((g) => g.title)).toEqual(["At work", "At home"]);
    expect(groups.flatMap((g) => g.goals)).toHaveLength(START_GOALS.length - GOALS_IN_SIGHT);
    for (const g of groups) expect(g.goals.length).toBeLessThan(8);
    expect(goalGroups(START_GOALS.filter((g) => g.at === "home"), (g) => g)).toHaveLength(1);
    expect(goalGroups(START_GOALS.filter((g) => g.at === "home"), (g) => g)[0]?.title).toBeUndefined();
    expect(goalGroups([], (g: never) => g)).toEqual([]);
  });
  it("opens every small everyday app at its first thing", () => {
    for (const id of ["bills", "trip", "habit", "learn", "cook", "spend", "sheet"]) expect(startGoal(id)?.open.map((o) => o.params), id).toEqual([{ startWith: "first" }]);
  });
  it("finds a goal by id and answers undefined for one it does not know", () => {
    expect(startGoal("week")?.title).toBe("Plan my week");
    expect(startGoal("nope")).toBeUndefined();
    expect(startGoal(null)).toBeUndefined();
  });
});

describe("start goals: what can start here", () => {
  it("names the apps to install first, in the order they open", () => {
    const read = startGoal("read")!;
    expect(goalApps(read)).toEqual(["dev.mini.reader", "dev.mini.notes"]);
    expect(goalMissing(read, [])).toEqual(["dev.mini.reader", "dev.mini.notes"]);
    expect(goalMissing(read, ["dev.mini.notes"])).toEqual(["dev.mini.reader"]);
    expect(goalMissing(read, ["dev.mini.notes", "dev.mini.reader"])).toEqual([]);
  });
  it("offers a goal only when every app is installed or comes with Mini", () => {
    expect(goalsHere([]).length).toBe(0);
    expect(goalsHere(["dev.mini.notes"]).map((g) => g.id)).toEqual(["write"]);
    expect(goalsHere(["dev.mini.notes"], ["dev.mini.reader"]).map((g) => g.id)).toEqual(["write", "read"]);
  });
});

describe("start goals: search by words", () => {
  it("finds the goal someone means", () => {
    expect(found("plan week")[0]).toBe("week");
    expect(found("plan my week")[0]).toBe("week");
    expect(found("read pdf")[0]).toBe("read");
    expect(found("how do I read a PDF")[0]).toBe("read");
    expect(found("sketch")[0]).toBe("idea");
    expect(found("sketching an idea")[0]).toBe("idea");
    expect(found("track project")[0]).toBe("project");
    expect(found("quiet work")[0]).toBe("focus");
    expect(found("look something up")[0]).toBe("research");
    expect(found("small app")[0]).toBe("tool");
    expect(found("skét")[0]).toBe("idea");
  });
  it("finds the everyday things in a person's own words", () => {
    const means: Record<string, string> = {
      bills: "bills", "my bills": "bills", subscriptions: "bills", "cancel a subscription": "bills", "packing list": "trip", "plan a holiday": "trip", "plan trip": "trip",
      "learn spanish": "learn", vocabulary: "learn", flashcards: "learn", budget: "spend", "monthly budget": "spend", "where does my money go": "spend",
      excel: "sheet", "open excel file": "sheet", spreadsheet: "sheet", "build a habit": "habit", "morning routine": "habit", "what to cook": "cook", "shopping list": "cook", "dinner ideas": "cook",
      "plan today": "day", "plan my day": "day",
    };
    for (const [q, id] of Object.entries(means)) expect(found(q)[0], q).toBe(id);
  });
  it("stays silent unless every word fits", () => {
    for (const q of ["", "  ", "my", "a new", "pl", "plan wedding", "week 42 numbers", "settings", "dark mode", "keep", "work", "look", "app", "up", "spanish", "family", "monthly", "file", "good morning", "family summer"]) expect(found(q), q).toEqual([]);
  });
  it("leaves out what begins something for the team where the person may only look", () => {
    expect(goalsFor(true)).toBe(START_GOALS);
    expect(START_GOALS.filter((g) => !goalsFor(false).includes(g)).map((g) => g.id)).toEqual(["project"]);
    expect(searchGoals("keep track of a project", goalsFor(false)).map((g) => g.id)).not.toContain("project");
  });
  it("never answers with more than two", () => {
    for (const w of START_GOALS.flatMap((g) => g.words)) expect(searchGoals(w).length).toBeLessThan(3);
  });
});
