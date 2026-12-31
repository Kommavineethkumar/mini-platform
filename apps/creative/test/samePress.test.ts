// Two people who press the same thing at the same moment (samePress.ts): what counts as the same press, and what is a change of its own.
import { describe, expect, it } from "vitest";
import { bringBack, newBreakout, withNote, type Group } from "../src/breakout";
import { closeStep, newGame, putAway } from "../src/games";
import type { Guide } from "../src/guide";
import { moveTo } from "../src/guide";
import { finished, newRound } from "../src/round";
import { finishedWarm, newWarmup } from "../src/warmup";
import { gameAlready, guideAlready, roundAlready, tablesAlready, warmAlready } from "../src/samePress";

const me = { id: "me", name: "Rico" }, asha = { id: "asha", name: "Asha" }, T = 1_000_000_000_000;

describe("a writing round", () => {
  it("is not started over one that a teammate just started", () => {
    const theirs = newRound(3, asha, T), mine = newRound(5, me, T + 400);
    expect(roundAlready(mine, "me", T + 400)(theirs, false)).toContain("Asha started a writing round just before you");
    expect(roundAlready(mine, "me", T + 400)(newRound(3, me, T), false)).toBe("");
    expect(roundAlready(mine, "me", T + 400)(finished(theirs, asha, T + 300), false)).toBeNull();
    expect(roundAlready(mine, "me", T + 400)(undefined, false)).toBeNull();
    // Pressed a blink later than this one, and at the Portal first.
    expect(roundAlready(mine, "me", T + 400)(newRound(3, asha, T + 405), true)).toContain("Asha started");
  });
  it("finished by two people is finished, and one that still runs can be finished to its last second", () => {
    const r = newRound(3, asha, T), end = T + 60_000, mine = finished(r, me, end);
    expect(roundAlready(mine, "me", end)(finished(r, asha, end + 200), true)).toBe("");
    expect(roundAlready(mine, "me", end)(finished(r, asha, end - 200), false)).toBe("");
    expect(roundAlready(mine, "me", end)(r, false)).toBeNull();
    expect(roundAlready(finished(r, me, r.ends - 1000), "me", r.ends - 1000)(r, false)).toBeNull();
  });
});

describe("breakout tables", () => {
  const groups = (name: string): Group[] => [{ id: "g0", name, hue: 0, people: [me] }, { id: "g1", name: "Fern", hue: 2, people: [asha] }];
  it("a second deal does not send everyone to other tables", () => {
    const theirs = newBreakout(groups("Ember"), 10, asha, T);
    expect(tablesAlready(newBreakout(groups("Tide"), 5, me, T + 30_000), "me", T + 30_000)(theirs, false)).toContain("Asha started breakout groups just before you");
  });
  it("everyone is brought back once, and a note that met another change says so", () => {
    const b = newBreakout(groups("Ember"), 10, asha, T), at = T + 60_000;
    expect(tablesAlready(bringBack(b, me, at), "me", at)(bringBack(b, asha, at + 100), true)).toBe("");
    expect(tablesAlready(bringBack(b, me, at), "me", at)(b, false)).toBeNull();
    expect(tablesAlready(withNote(b, "Two minutes", me, at), "me", at)(bringBack(b, asha, at - 100), true)).toBeNull();
    expect(tablesAlready(withNote(b, "Two minutes", me, at), "me", at)(withNote(b, "Hurry", asha, at), true)).toBeNull();
  });
});

it("a step, a match and a warm-up move on once", () => {
  const guide: Guide = { t: "guide", name: "Retro", steps: [], now: 1, since: T, by: asha, at: T };
  const g2 = { ...guide, steps: [1, 2, 3, 4].map((n) => ({ name: `Step ${n}`, minutes: 5 })) } as unknown as Guide;
  expect(guideAlready(moveTo(g2, 2, me, T), "me")(moveTo(g2, 2, asha, T), true)).toBe("");
  expect(guideAlready(moveTo(g2, 3, me, T), "me")(moveTo(g2, 2, asha, T), true)).toBeNull();
  const game = newGame("battle", ["a", "b", "c", "d"], asha, T);
  expect(gameAlready(closeStep(game, "a", me, T + 10), "me")(closeStep(game, "b", asha, T + 9), true)).toBe("");
  expect(gameAlready(putAway(game, me, T + 10), "me")(closeStep(game, "b", asha, T + 9), true)).toBeNull();
  expect(gameAlready(newGame("bracket", ["a", "b", "c"], me, T + 10), "me")(game, false)).toContain("Asha started a game just before you");
  expect(gameAlready(newGame("bracket", ["a", "b", "c"], me, T + 10), "me")(putAway(game, asha, T + 9), false)).toBeNull();
  const w = newWarmup("word", "One word", [], asha, T, "k1", []);
  expect(warmAlready(finishedWarm(w, me, T + 1000), "me", T + 1000)(finishedWarm(w, asha, T + 1100), true)).toBe("");
  expect(warmAlready(newWarmup("word", "Another", [], me, T + 100, "k2", []), "me", T + 100)(w, false)).toContain("Asha started a warm-up just before you");
});
