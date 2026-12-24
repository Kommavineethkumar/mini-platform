import { expect, it } from "vitest";
import type { Update } from "../src/core";
import { blockersOf, type Thread } from "../src/replies";
import { canGoRound, dayStart, GRACE_MS, isGoing, KEY, listNames, newcomers, raised, roundProblem, step, STOPS_MAX, todays, whoToAsk, type RoundValue } from "../src/round";

const NOW = new Date(2026, 11, 10, 9, 45).getTime(), HOUR = 3_600_000, DAY = 24 * HOUR, since = dayStart(NOW);
const says = (id: string, who: string | undefined, at: number, blockers = "None", more: Partial<Update> = {}): Update =>
  ({ id, createdAt: at, health: "on_track", body: `## Completed\nDemo\n\n## Up next\nNone\n\n## Blockers\n${blockers}`, author: { name: who?.toUpperCase() ?? "?", ...(who ? { id: who } : {}) } as Update["author"], ...more });
const feed = [
  says("3", "cara", NOW - HOUR), says("2", "asha", NOW - 2 * HOUR, "- Keys"), says("1", "asha", NOW - 3 * HOUR), says("0", "ben", NOW - DAY), says("old", "gone", NOW - 9 * DAY),
  says("bot", "bot:x", NOW - HOUR), says("auto", "asha", NOW - 60_000, "None", { title: "Weekly check 2026-W50: all well" }), says("who", undefined, NOW - HOUR),
];
const value = (o: Partial<RoundValue> = {}): RoundValue => ({ kind: "round", id: "r1", since, stops: [{ id: "asha", name: "Asha" }, { id: "cara", name: "Cara" }, { id: "ben", name: "Ben" }], at: 0, far: 0, name: "Asha", ...o });

it("goes round those who checked in today as they posted, then this week’s others and who is here", () => {
  expect([...todays(feed, since)].map(([who, u]) => [who, u.id])).toEqual([["asha", "2"], ["cara", "3"]]);
  expect(whoToAsk(feed, [{ id: "zed", name: "Zed" }, { id: "asha", name: "Asha" }], since).map(p => p.id)).toEqual(["asha", "cara", "ben", "zed"]);
  expect(whoToAsk(Array.from({ length: 90 }, (_, i) => says(`p${i}`, `u${i}`, NOW - i)), [], since)).toHaveLength(STOPS_MAX);
});

it("is offered only when there is a check-in today and somebody to read it with", () => {
  expect(canGoRound(feed, "asha", false, NOW)).toBe(true);
  expect(canGoRound([says("1", "asha", NOW)], "asha", false, NOW)).toBe(false);
  expect(canGoRound([says("1", "asha", NOW)], "asha", true, NOW)).toBe(true);
  expect(canGoRound([says("0", "ben", NOW - DAY)], "asha", true, NOW)).toBe(false);
  expect(canGoRound([], "asha", true, NOW)).toBe(false);
});

it("adds only who joined or posted since, at the end", () => {
  const v = value({ stops: [{ id: "asha", name: "Asha" }] });
  expect(newcomers(v, feed, [{ id: "zed", name: "Zed" }]).map(p => p.id)).toEqual(["cara", "zed"]);
  expect(newcomers(value(), feed, [])).toEqual([]);
});

it("moves within its people and remembers how far it got", () => {
  expect(step(value(), -1)).toBeNull();
  expect(step(value({ at: 2, far: 2 }), 1)).toBeNull();
  expect(step(value(), 1)).toMatchObject({ at: 1, far: 1 });
  expect(step(value({ at: 2, far: 2 }), -1)).toMatchObject({ at: 1, far: 2 });
});

it("is over when it says so, and by itself when nobody in it is heard from", () => {
  const e = { value: value(), at: NOW };
  expect(isGoing(e, false, NOW + GRACE_MS - 1)).toBe(true);
  expect(isGoing(e, false, NOW + GRACE_MS)).toBe(false);
  expect(isGoing(e, true, NOW + DAY)).toBe(true);
  expect(isGoing({ ...e, value: value({ over: true }) }, true, NOW)).toBe(false);
});

it("refuses what is no round", () => {
  expect(roundProblem(KEY, value({ began: NOW, over: true }))).toBeNull();
  const bad: [string, unknown][] = [["other", value()], [KEY, null], [KEY, "x"], [KEY, value({ stops: [] })], [KEY, value({ at: 1, far: 0 })], [KEY, value({ at: 3, far: 3 })], [KEY, value({ at: 0.5 })], [KEY, value({ since: Number.NaN })],
    [KEY, value({ stops: [{ id: "a", name: "A" }, { id: "a", name: "B" }] })], [KEY, value({ stops: [null as never] })], [KEY, value({ name: "x".repeat(81) })], [KEY, value({ stops: Array.from({ length: STOPS_MAX + 1 }, (_, i) => ({ id: `${i}`, name: "" })) })]];
  for (const [id, v] of bad) expect(roundProblem(id, v)).not.toBeNull();
});

it("sums up only the check-ins it got to and what was written while it went on", () => {
  const u = feed[1] as Update, key = blockersOf(u)[0]?.key ?? "", began = NOW, until = NOW + HOUR;
  const reply = (id: string, at: number) => ({ id, text: id, by: "ben", name: "Ben", at, sent: at, mine: false, waiting: false });
  const thread = (task: number) => (on: string): Thread => on === "2" ? { tasks: [{ state: "made", key, words: "keys", task: "t1", title: "Keys", at: task }], replies: [reply("before", NOW - 1), reply("in", NOW + 5), reply("after", until + 1)] } : { tasks: [], replies: [] };
  const all = raised(value({ far: 2 }), began, until, feed, thread(NOW + 1), p => p.name);
  expect(all.blockers).toMatchObject([{ who: "Asha", text: "Keys", during: true, task: { task: "t1" } }]);
  expect(all.replies.map(r => [r.to, r.reply.id])).toEqual([["Asha", "in"]]);
  expect(raised(value(), began, until, feed, thread(NOW - 1), p => p.name).blockers[0]?.during).toBe(false);
  const later = value({ stops: [{ id: "cara", name: "Cara" }, { id: "asha", name: "Asha" }] });
  expect(raised(later, began, until, feed, thread(NOW), p => p.name)).toEqual({ blockers: [], replies: [] });
});

it("names people in a sentence", () => {
  expect([["A"], ["A", "B"], ["A", "B", "C", "D"], ["A", "B", "C", "D", "E"]].map(listNames)).toEqual(["A", "A and B", "A, B, C and D", "A, B, C and 2 more"]);
});
