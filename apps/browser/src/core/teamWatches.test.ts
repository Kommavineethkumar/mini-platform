import { describe, expect, it } from "vitest";
import type { CollabEntry } from "@mini/types";
import { failed, look, settle } from "../watch/core/step";
import { afterLook, agoWords, aimOf, asWatch, askWords, cleanAsk, dueHere, everyLabel, findTeamWatch, followed, newsWords, standingWords, taskOwed, teamWatchProblem, teamWatchRows, toldWords, watchTask, type TeamWatch, type TeamWatchRow } from "./teamWatches";

const MIN = 60_000, HOUR = 60 * MIN, NOW = Date.UTC(2026, 11, 24, 12);
const asha = { id: "u_asha", name: "Asha" }, ben = { id: "u_ben", name: "Ben" };
const watch = (more: Partial<TeamWatch> = {}): TeamWatch => ({ v: 1, url: "https://tides.example/", title: "Tide tables", every: 60, at: NOW - HOUR, by: asha, ...more });
const row = (more: Partial<TeamWatchRow> = {}): TeamWatchRow => ({ ...watch(), id: "tide1", seq: 1, mine: true, pending: false, told: true, others: [], stateSeq: 0, taskSeq: 0, ...more });
const entry = (id: string, value: unknown, by: string, seq = 1): CollabEntry<unknown> => ({ id, value, by, seq, at: NOW });

describe("what a watch may hold", () => {
  it("takes a page the team can open, and never one with a way in", () => {
    expect(teamWatchProblem("w:tide1", watch())).toBeNull();
    for (const bad of [
      { url: "https://me:pw@tides.example/" }, { url: "https://tides.example/?access_token=abc" }, { url: "http://localhost:3000/" }, { url: "file:///etc/passwd" },
      { every: 1 }, { every: 61 }, { ask: "" }, { ask: " two  lines\nhere" }, { ask: "when it looks like a good time to go" }, { board: "yes" as never }, { title: "a\u202eb" }, { by: { id: "", name: "" } },
    ]) expect(teamWatchProblem("w:tide1", watch(bad))).not.toBeNull();
  });
  it("keeps each person’s own list to themselves, and refuses what it does not know", () => {
    expect(teamWatchProblem("f:u_ben", { v: 1, on: ["tide1"], by: ben })).toBeNull();
    expect(teamWatchProblem("f:u_asha", { v: 1, on: ["tide1"], by: ben })).not.toBeNull();
    expect(teamWatchProblem("x:tide1", watch())).not.toBeNull();
    expect(teamWatchProblem("c:tide1", { v: 1, aim: "a", next: NOW, n: 0, run: { problem: { code: "<b>", since: NOW, at: NOW } }, by: ben })).not.toBeNull();
    expect(teamWatchProblem("k:tide1", { v: 1, n: 1, state: "made", task: "javascript:1", at: NOW, by: ben })).not.toBeNull();
  });
  it("says what it will look for, and never sends a page to anybody’s AI service", () => {
    expect(cleanAsk("  when it says\n “In stock” ")).toBe("when it says “In stock”");
    expect(askWords("when it says “In stock”")).toBe("Tells you when the page says “In stock”.");
    expect(askWords("when it is cheap")).toBe("Put the exact words to look for in quotes, as in: when it says “In stock”.");
  });
});

describe("the rows", () => {
  const entries = [
    entry("w:tide1", watch(), asha.id), entry("f:u_asha", { v: 1, on: ["tide1"], by: asha }, asha.id), entry("f:u_ben", { v: 1, on: ["tide1", "gone1"], by: ben }, ben.id),
    entry("c:tide1", { v: 1, aim: aimOf(watch()), at: NOW, next: NOW + HOUR, n: 0, by: ben }, ben.id, 7),
  ];
  it("say who is told and how it stands, for each person", () => {
    expect(teamWatchRows(entries, asha.id)).toMatchObject([{ id: "tide1", mine: true, told: true, others: [ben], stateSeq: 7, state: { by: ben } }]);
    expect(toldWords(teamWatchRows(entries, asha.id)[0] as TeamWatchRow)).toBe("You and Ben are told");
    expect(toldWords(teamWatchRows(entries, "u_vic")[0] as TeamWatchRow)).toBe("Asha and Ben are told");
    expect(toldWords({ told: false, others: [ben] })).toBe("Ben is told");
    expect(toldWords({ told: true, others: [] })).toBe("You are told");
  });
  it("find the watch of a page wherever on it the person is", () => {
    const rows = teamWatchRows(entries, ben.id);
    expect(findTeamWatch(rows, "https://tides.example/#today")?.id).toBe("tide1");
    expect(findTeamWatch(rows, "https://tides.example/friday")).toBeUndefined();
  });
  it("let go of watches that are gone when a person’s list changes", () => {
    expect(followed({ v: 1, on: ["gone1", "tide1"], by: ben }, ben, "boat1", true, new Set(["tide1", "boat1"])).on).toEqual(["tide1", "boat1"]);
    expect(followed(undefined, ben, "tide1", false, new Set(["tide1"])).on).toEqual([]);
  });
});

describe("whose turn it is", () => {
  const state = { v: 1 as const, aim: aimOf(watch()), at: NOW - HOUR, next: NOW, n: 0, by: ben };
  it("is first of all whoever looked last, and nobody’s who did not ask to be told", () => {
    expect(dueHere(row({ state }), ben.id, NOW)).toBe(true);
    expect(dueHere(row({ state }), asha.id, NOW)).toBe(false);
    expect(dueHere(row({ state }), asha.id, NOW + 15 * MIN)).toBe(true);
    expect(dueHere(row({ state, told: false }), ben.id, NOW + 15 * MIN)).toBe(false);
  });
  it("does not wait for a computer whose clock is years ahead", () => {
    expect(dueHere(row({ state: { ...state, next: NOW + 900 * 24 * HOUR, busy: NOW + 900 * 24 * HOUR } }), asha.id, NOW)).toBe(true);
  });
});

describe("the words", () => {
  const change = { n: 2, at: NOW - 5 * MIN, was: "Out of stock", now: "In stock" };
  it("say how a watch stands", () => {
    expect(standingWords(row({ told: false }), asha.id, NOW)).toBe("Not being checked: nobody asked to be told");
    expect(standingWords(row(), asha.id, NOW)).toBe("Not checked yet");
    const then = NOW - 5 * MIN, page = { url: "https://tides.example/", title: "", lines: ["The tide is high"], extra: [], data: [], password: false, via: "fetch" as const }, w = asWatch(row(), then);
    const read = afterLook(row(), ben, settle(w, look(w, undefined, page), page, { met: false }, { now: then, ms: 1 }), then);
    expect(standingWords(row({ state: read }), asha.id, NOW)).toBe("Checked 5 min ago, on Ben’s computer");
    expect(standingWords(row({ state: read }), ben.id, NOW)).toBe("Checked 5 min ago, on your computer");
    expect(standingWords(row({ state: read }), ben.id, NOW + 5 * HOUR)).toBe("Last checked 5 h ago. It is checked while Mini is open on the computer of someone who is told");
    expect(standingWords(row({ state: afterLook(row({ state: read }), ben, failed(asWatch(row({ state: read }), NOW), "sign_in", { now: NOW, ms: 1 }), NOW) }), ben.id, NOW)).toBe("This page needs a sign-in, so Mini cannot check it in the background.");
    expect(agoWords(NOW - 30 * HOUR, NOW)).toBe("yesterday");
    expect(everyLabel(1440)).toBe("Every day");
    expect(everyLabel(360)).toBe("Every 6 hours");
  });
  it("say what changed, and that something is not sure", () => {
    expect(newsWords(watch(), change)).toBe("“Tide tables” changed: In stock");
    expect(newsWords(watch(), { ...change, unsure: true })).toBe("“Tide tables” may have changed, or it looks different on another teammate’s computer.");
    expect(watchTask(watch(), change)).toEqual({ title: "Page changed: Tide tables", notes: "https://tides.example/\n\nBefore: Out of stock\n\nNow: In stock\n\nSeen 2026-12-24 11:55 UTC. Added by a page your team watches in the Browser." });
    expect(watchTask(watch({ title: "x".repeat(200) }), change).title.length).toBe(200);
  });
  it("owe no task for an old change, one that was made, or a watch where nobody asked for one", () => {
    const state = { v: 1 as const, aim: aimOf(watch()), next: NOW, n: 2, changes: [{ ...change, task: true as const }], by: ben };
    expect(taskOwed(row({ board: true, state }), NOW)?.again).toBe(false);
    expect(taskOwed(row({ state }), NOW)).toBeUndefined();
    expect(taskOwed(row({ board: true, state }), NOW + 25 * HOUR)).toBeUndefined();
    expect(taskOwed(row({ board: true, state, task: { v: 1, n: 2, state: "unsure", at: NOW - HOUR, by: ben } }), NOW)).toBeUndefined();
  });
});
