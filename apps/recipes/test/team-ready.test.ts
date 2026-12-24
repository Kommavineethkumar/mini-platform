// The newest result still to share of a recipe someone runs for the team (../src/teamReady.ts): which run is offered, what it says
// of when it was, and the one mark kept on this device.
import type { Kv } from "@mini/sdk";
import { describe, expect, it } from "vitest";
import type { Recipe, RunRecord } from "../src/core";
import type { TeamRecipe } from "../src/teamRecipes";
import type { TeamResult } from "../src/teamResults";
import type { TeamRunner } from "../src/teamRuns";
import { fromWhen, keepDealt, readDealt, readyResults } from "../src/teamReady";
import { fakeKv } from "./teamNet";

const KEY = "weekly~usr_sam";
const item = { key: KEY } as TeamRecipe;
const recipe = { id: "copy", title: "Weekly summary" } as Recipe;
const mine = { item: KEY, mine: true } as TeamRunner;
const run = (id: string, at: number, over: Partial<RunRecord> = {}): RunRecord => ({ id, recipeId: "copy", routineId: "rt1", at, durationMs: 1, via: "schedule", status: "ok", summary: "", steps: [], text: `Words of ${id}`, ...over });
const ready = (runs: RunRecord[], over: Partial<Parameters<typeof readyResults>[0]> = {}) =>
  readyResults({ items: [item], runners: [mine], told: new Set([KEY]), dealt: new Map(), results: [], recipes: [recipe], routines: [{ recipeId: "copy", history: runs }], sharedAs: () => item, ...over }).map((r) => r.run.id);

describe("what is offered", () => {
  it("is the newest result only, over all routines of the recipe", () => {
    expect(ready([run("b", 2), run("a", 1)])).toEqual(["b"]);
    expect(ready([], { routines: [{ recipeId: "copy", history: [run("a", 1)] }, { recipeId: "copy", history: [run("c", 3)] }, { recipeId: "other", history: [run("x", 9, { recipeId: "other" })] }] })).toEqual(["c"]);
  });
  it("is never a run that failed, was skipped, was not started or gave nothing to read", () => {
    const step = { action: "a.b.v1", label: "Find", ms: 1 };
    for (const bad of [{ status: "error" }, { status: "skipped" }, { status: "handoff" }, { text: "" }, { missed: { count: 1 } }, { status: "partial", steps: [{ ...step, status: "error" }] }] as unknown as Partial<RunRecord>[]) {
      expect(ready([run("bad", 2, bad)])).toEqual([]);
      expect(ready([run("bad", 2, bad), run("a", 1)])).toEqual(["a"]);
    }
    // One that went on past a step, as it was told to, did finish.
    expect(ready([run("on", 2, { status: "partial", steps: [{ ...step, status: "error", passedOver: true }] as never })])).toEqual(["on"]);
  });
  it("is nothing for whoever did not tell the team, or told it from another computer", () => {
    expect(ready([run("a", 1)], { runners: [] })).toEqual([]);
    expect(ready([run("a", 1)], { runners: [{ ...mine, mine: false }] })).toEqual([]);
    expect(ready([run("a", 1)], { told: new Set() })).toEqual([]);
    expect(ready([run("a", 1)], { sharedAs: () => ({ key: "copy~usr_kim" }) as TeamRecipe })).toEqual([]); // its results lead to another shared recipe
  });
  it("is nothing at or before the run that was dealt with last, and the next one again", () => {
    const dealt = new Map([[KEY, 2]]);
    expect(ready([run("b", 2), run("a", 1)], { dealt })).toEqual([]);
    expect(ready([run("c", 3), run("b", 2)], { dealt })).toEqual(["c"]);
    // Shared from it before there was a mark here; a teammate's result says nothing of mine.
    const results = [{ from: KEY, mine: false, at: 9 }, { from: KEY, mine: true, at: 3 }] as TeamResult[];
    expect(ready([run("b", 2)], { results })).toEqual([]);
    expect(ready([run("d", 4), run("b", 2)], { results })).toEqual(["d"]);
    expect(ready([run("c", 3)], { results, dealt })).toEqual(["c"]);
  });
});

it("says when the run was in words that follow “from”", () => {
  const now = new Date(2026, 11, 24, 21).getTime(), at = (day: number, hour = 9, month = 11, year = 2026) => fromWhen(new Date(year, month, day, hour).getTime(), now);
  expect([at(24, 0), at(24, 9), at(24, 13), at(24, 20), at(23, 23), at(21), at(18), at(17), at(3, 9, 11, 2025)])
    .toEqual(["this morning", "this morning", "this afternoon", "this evening", "yesterday", "Monday", "Friday", "Dec 17", "Dec 3, 2025"]);
});

it("keeps one mark for each shared recipe of a team, which only moves on, and reads past what is not one", async () => {
  const kv = fakeKv(), on = kv as unknown as Kv;
  await keepDealt(on, "team one", KEY, 5);
  await keepDealt(on, "team one", KEY, 3);
  await keepDealt(on, "team two", KEY, 1);
  expect([...await readDealt(on, "team one")]).toEqual([[KEY, 5]]);
  expect([...await readDealt(on, "team two")]).toEqual([[KEY, 1]]);
  expect(kv.store.size).toBe(2);
  await kv.set("team-dealt:x", "broken");
  await kv.set("team-dealt:y", { scope: "team one", item: 4, at: "9" });
  expect([...await readDealt(on, "team one")]).toEqual([[KEY, 5]]);
});
