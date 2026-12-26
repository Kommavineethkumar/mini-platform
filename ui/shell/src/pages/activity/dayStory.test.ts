// The day in sentences, the hours and the weeks, from what the host counted: every number and time is one of its own.
import { describe, expect, it } from "vitest";
import type { ActivityTally } from "@mini/types";
import { clock } from "../common/format";
import { clockParam, dayKey, dayStart, readDay, stepDay } from "./day";
import { applyFilter, boundsOf, exportSheet } from "./logic";
import { listNames } from "./names";
import { comparable, hoursOf, hourWords, moreWords, storyOf, trendLines, WEEK_MS } from "./dayStory";

const DAY = "2026-12-24";
const at = (h: number, m = 0) => dayStart(DAY, h) + m * 60_000;
const names = { "dev.mini.notes": "Notes", "dev.mini.teamboard": "Board", "dev.mini.files": "Files" };
const row = (actor: ActivityTally["actor"], app: string | undefined, hour: number, over: Partial<ActivityTally> = {}): ActivityTally =>
  ({ actor, ...(app ? { appId: `dev.mini.${app}` } : {}), hour, count: 1, lookUps: 0, changes: 0, denied: 0, failed: 0, decided: 0, refused: 0, first: at(hour, 5), last: at(hour, 50), ...over });
const texts = (rows: ActivityTally[]) => storyOf(rows, names).map((s) => s.text);

describe("the story of a day", () => {
  it("says what the person did by the hours next to each other, in the log's own times", () => {
    const rows = [row("user", "notes", 9, { count: 5, changes: 4 }), row("user", "teamboard", 10, { count: 9, lookUps: 7 }), row("user", "files", 15, { first: at(15, 20), last: at(15, 20) })];
    const story = storyOf(rows, names);
    expect(story.map((s) => s.text)).toEqual([`You worked in Notes and Board from ${clock(at(9, 5))} to ${clock(at(10, 50))}.`, `You used Files at ${clock(at(15, 20))}.`]);
    expect(story[0]?.narrow).toEqual({ actor: "you", app: "", result: "all", hours: [9, 11] });
  });
  it("tells an agent's changes and what was not allowed apart, each with the filter that shows it", () => {
    const rows = [row("agent", "teamboard", 9, { count: 8, changes: 6, denied: 1 }), row("user", "teamboard", 9, { count: 2, decided: 2, refused: 1, denied: 1 })];
    const story = storyOf(rows, names);
    expect(story.map((s) => [s.text, s.narrow.actor, s.narrow.result])).toEqual([
      ["The Agent made 6 changes in Board.", "mini-agent", "changes"],
      ["1 thing the Agent tried was not allowed.", "mini-agent", "denied"],
      ["You answered 2 requests, 1 of them with a no.", "you", "answered"],
    ]);
  });
  it("names connected agents, apps, Mini and what failed, and makes nothing of look-ups", () => {
    expect(texts([row("external", "notes", 1, { count: 3 })])).toEqual(["Connected agents did 3 things in Notes."]);
    expect(texts([row("external", "notes", 1, { changes: 1 }), row("agent", "notes", 1, { changes: 1 })])).toEqual(["Agents made 2 changes in Notes."]);
    expect(texts([row("app", "notes", 1, { count: 2, failed: 1 }), row("system", undefined, 3)])).toEqual(["1 thing did not work in Notes.", "Apps did 1 thing by themselves in Notes.", "Mini did 1 thing by itself."]);
    expect(texts([row("user", "notes", 9, { count: 4, lookUps: 4 })])).toEqual([]);
    expect(texts([])).toEqual([]);
  });
  it("tells the two fullest stretches of a day in pieces and counts the rest", () => {
    const rows = [1, 5, 9, 14].map((h) => row("user", "notes", h, { count: h }));
    expect(texts(rows).map((t) => t.split(" ").slice(0, 3).join(" "))).toEqual(["You used Notes", "You used Notes", "You were in"]);
    expect(storyOf(rows, names).map((s) => s.narrow.hours?.[0])).toEqual([9, 14, undefined]);
  });
  it("lists names plainly", () => {
    expect([[], ["A"], ["A", "B"], ["A", "B", "C"], ["A", "B", "C", "D"]].map((n) => listNames(n))).toEqual(["", "A", "A and B", "A, B and C", "A, B and 2 more"]);
  });
});

describe("the hours and the weeks", () => {
  it("stacks who acted in an hour, look-ups left out", () => {
    const h = hoursOf([row("user", "notes", 9, { count: 5, lookUps: 2 }), row("external", "notes", 9, { denied: 1 }), row("agent", "files", 9)]);
    expect(h).toHaveLength(24);
    expect(h[9]).toMatchObject({ total: 5, by: { you: 3, agent: 2, app: 0, system: 0 }, denied: 1 });
    expect(h.slice(9, 10).map(hourWords)).toEqual(["You 3, Agents 2, 1 not allowed"]);
  });
  it("puts a week beside the one before, the busiest first, and knows when the log is too short", () => {
    const lines = trendLines([row("user", "notes", 0, { count: 3 })], [row("user", "files", 0, { count: 5 }), row("user", "notes", 0), row("user", undefined, 0)], (r) => r.appId);
    expect(lines).toEqual([{ key: "dev.mini.files", now: 0, before: 5 }, { key: "dev.mini.notes", now: 3, before: 1 }]);
    expect([moreWords(3, 1), moreWords(0, 5), moreWords(2, 2)]).toEqual(["2 more", "5 fewer", "the same"]);
    const now = at(12);
    expect([comparable(now - 2 * WEEK_MS, now), comparable(now - WEEK_MS, now), comparable(null, now), comparable(undefined, now)]).toEqual([true, false, false, false]);
  });
});

describe("a day", () => {
  it("is read, stepped and bounded on the calendar", () => {
    expect([readDay(DAY), readDay("2026-02-30"), readDay("24 Dec"), readDay(7), readDay("today", at(23)), readDay("yesterday", at(0))]).toEqual([DAY, undefined, undefined, undefined, DAY, "2026-12-23"]);
    expect([stepDay("2026-12-31", 1), stepDay("2027-01-01", -1)]).toEqual(["2027-01-01", "2026-12-31"]);
    expect(boundsOf({ range: `day:${DAY}` })).toEqual({ since: at(0), until: at(24) });
    expect(boundsOf({ range: `day:${DAY}`, hours: [9, 11] })).toEqual({ since: at(9), until: at(11) });
    expect(dayKey(at(24) - 1)).toBe(DAY);
  });
  it("tells the host this computer's clock, with each change of it", () => {
    const real = Date.prototype.getTimezoneOffset;
    const change = 1_774_746_000_000;
    Date.prototype.getTimezoneOffset = function (this: Date) { return this.getTime() < change ? -60 : -120; };
    try {
      expect(clockParam(change - WEEK_MS, change + WEEK_MS)).toBe(`60,${change}:120`);
      expect(clockParam(change, change + WEEK_MS)).toBe("120");
    } finally { Date.prototype.getTimezoneOffset = real; }
  });
  it("narrows by the hour and by what happened", () => {
    const e = (id: string, h: number, over: object) => ({ id, at: at(h), actor: { kind: "agent", runId: "r", appId: "a" }, kind: "action.invoke", summary: id, result: "ok", detail: {}, ...over }) as never;
    const all = [e("change", 9, { detail: { sideEffect: "local" } }), e("read", 9, { detail: { sideEffect: "none" } }), e("no", 10, { result: "denied" }), e("late", 11, { result: "error" }), e("yes", 10, { kind: "request.decided" }), e("tomorrow", 24, {})];
    const ids = (f: object) => applyFilter(all, { actor: "all", app: "", q: "", range: `day:${DAY}`, ...f } as never).map((x) => x.id);
    expect(ids({})).toEqual(["change", "read", "no", "late", "yes"]);
    expect(ids({ hours: [9, 11] })).toEqual(["change", "read", "no", "yes"]);
    expect([ids({ result: "changes" }), ids({ result: "denied" }), ids({ result: "failed" }), ids({ result: "answered" })]).toEqual([["change"], ["no"], ["late"], ["yes"]]);
  });
});

describe("the spreadsheet", () => {
  it("holds each row as the list shows it, and no cell that runs as a formula", () => {
    const e = { id: "1", at: at(9, 5), actor: { kind: "external", agentId: "x", name: "=cmd|calc" }, appId: "dev.mini.notes", kind: "action.invoke", summary: "@SUM(1), \"a\"", result: "ok" } as never;
    const { name, body } = exportSheet([e], names, () => "@SUM(1), \"a\"", at(12));
    expect(name).toBe("mini-activity-20261224.csv");
    expect(body).toBe("\ufeffTime,Who,What,App,Result,Kind\r\n2026-12-24 09:05:00,'=cmd|calc,\"'@SUM(1), \"\"a\"\"\",Notes,Done,Action\r\n");
  });
});
