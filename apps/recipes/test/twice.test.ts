import { describe, expect, it } from "vitest";
import type { RunRecord } from "../src/core";
import type { Listing } from "../src/runDid";
import { keptOneWords, olderOnes, olderWords } from "../src/twice";

const ACTIONS: Listing[] = [{ id: "notes.create.v1", appId: "dev.mini.notes", title: "Create a note", sideEffect: "local" }, { id: "notes.delete.v1", appId: "dev.mini.notes", title: "Delete a note", sideEffect: "destructive" }];
const T = Date.UTC(2026, 11, 24, 12), H = 3_600_000;
const run = (id: string, at: number, name = "Thursday", more: Partial<RunRecord> = {}): RunRecord => ({
  id, recipeId: "today", at, durationMs: 1, via: "manual", status: "ok", summary: "1/1 steps done",
  steps: [{ action: "notes.create.v1", status: "ok", ms: 1, undo: { action: "notes.delete.v1", input: { id } }, made: { name } }], ...more,
});
const day = (at: number) => new Date(at).toISOString().slice(0, 10);
const find = (...earlier: RunRecord[]) => olderOnes(run("now", T), earlier.map((r) => ({ run: r })), ACTIONS, T, day).map((o) => o.run.id);

describe("olderOnes", () => {
  it("finds a note of the same name that a run made earlier today", () => {
    expect(find(run("a", T - H), run("b", T - 2 * H, "Something else"))).toEqual(["a"]);
  });
  it("leaves yesterday's, one already taken back, and one with no way back", () => {
    expect(find(run("a", T - 24 * H), run("b", T - H, "Thursday", { undone: { at: T, steps: [0] } }), run("c", T - H, "Thursday", { steps: [{ action: "notes.create.v1", status: "ok", ms: 1, made: { name: "Thursday" } }] }))).toEqual([]);
  });
  it("offers nothing once this run's own note was taken back", () => {
    expect(olderOnes(run("now", T, "Thursday", { undone: { at: T, steps: [0] } }), [{ run: run("a", T - H) }], ACTIONS, T, day)).toEqual([]);
  });
});

it("says which, and what came of it", () => {
  const older = (n: number) => Array.from({ length: n }, (_, i) => ({ run: run(`${i}`, T - (i + 1) * H), step: 0, name: "Thursday" }));
  const clock = (at: number) => new Date(at).toISOString().slice(11, 16);
  expect(olderWords(older(1), clock)).toBe("Notes also has “Thursday” from the run at 11:00.");
  expect(olderWords(older(2), clock)).toBe("Notes also has “Thursday” from the runs at 10:00 and 11:00.");
  expect(olderWords(older(3), clock)).toBe("Notes also has “Thursday” from 3 earlier runs today.");
  expect(keptOneWords(1, [])).toBe("The older note is in Trash in Notes.");
  expect(keptOneWords(0, [{ why: "It was edited since." }])).toBe("The older note stays. It was edited since.");
});
