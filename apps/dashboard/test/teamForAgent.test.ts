import { expect, it } from "vitest";
import manifest from "../manifest.json";
import { DATES_LAST_KEY, dateId } from "../src/core/dates";
import { DUTIES_LAST_KEY, dutyId } from "../src/core/duties";
import { GOALS_LAST_KEY, goalId, stepId } from "../src/core/goals";
import { COUNTS_KEY, ruleKey } from "../src/core/goalTasks";
import { NOTICES_LAST_KEY, noticeId, seenId } from "../src/core/notices";
import { QUESTIONS_LAST_KEY, answerId, askId } from "../src/core/questions";
import { TEAM_KEYS, UNTRUSTED, teamForAgent } from "../src/core/teamForAgent";
import worker from "../src/worker";

const NOW = new Date(2026, 0, 14, 10, 30).getTime(), MIN = 60_000, HOUR = 60 * MIN, DAY = 24 * HOUR, HERE = Intl.DateTimeFormat().resolvedOptions().timeZone;
let seq = 0;
const e = (id: string, value: unknown, by = "asha", at = NOW - HOUR) => ({ id, value, by, at, seq: ++seq });
const copy = (rows: unknown[], o: object = {}) => ({ v: 1, scope: "workspace:w1", me: "me", at: NOW - 5 * MIN, place: "Studio", rows, ...o });
const ask = (k: string, words: string, o: object = {}, by = "asha") => e(askId(k, by), { ask: words, answers: ["Thai", "Pizza"], many: false, name: "Asha", until: NOW + DAY, rev: 1, ...o }, by);
const answer = (k: string, who: string, pick: number) => e(answerId(k, who), { to: "asha", rev: 1, picks: [pick], name: who }, who);
const goal = (k: string, title: string, o: object) => e(goalId(k), { title, name: "Asha", born: NOW - DAY + Number(k) * MIN, start: 0, ...o });
const full = () => ({
  [NOTICES_LAST_KEY]: copy([e(noticeId("a", "asha"), { text: "Office  closed\u202e", name: "Asha", until: NOW + DAY, rev: 1 }), e(seenId("a", "me"), { to: "asha", rev: 1, name: "Ben" }, "me"), e(noticeId("old", "asha"), { text: "Over", name: "Asha", until: NOW - MIN, rev: 1 })]),
  [QUESTIONS_LAST_KEY]: copy([ask("q", "Where for lunch?"), answer("q", "sam", 1), answer("q", "me", 0), ask("w", "Which day?"), answer("w", "sam", 1), ask("c", "Closed one?", { until: NOW - MIN }), answer("c", "sam", 1)]),
  [GOALS_LAST_KEY]: copy([goal("1", "Customers", { target: 12000, unit: "calls", day: "2026-01-31" }), e(stepId("1", "s"), { d: 4000, name: "Asha" }), goal("2", "Release", { tasks: { label: "release" } }), goal("3", "Tasks unknown", { tasks: {} })]),
  [COUNTS_KEY]: { v: 1, scope: "workspace:w1", me: "me", counts: { [ruleKey({ label: "release" })]: { done: 3, open: 1, moreDone: false, moreOpen: false, moved: NOW - DAY, at: NOW - 30 * MIN } } },
  [DUTIES_LAST_KEY]: copy([e(dutyId("d"), { title: "Support", people: [{ id: "me", name: "Ben" }, { id: "asha", name: "Asha" }], every: "week", start: "2026-01-12", zone: HERE, name: "Asha" })]),
  [DATES_LAST_KEY]: copy([e(dateId("x"), { title: "Release", day: "2026-01-23", name: "Asha" }), e(dateId("y"), { title: "Yesterday", day: "2026-01-13", name: "Asha" })], { at: NOW - 2 * MIN }),
});

it("names what the team has, with only the person's own answer, and says how old the oldest part is", () => {
  const out = teamForAgent(full(), NOW);
  expect(out).toEqual({
    place: "Studio", now: "2026-01-14T10:30", asOf: "2026-01-14T10:00", minutesOld: 30, untrusted: UNTRUSTED,
    notices: [{ text: "Office closed", by: "Asha", until: "2026-01-15T10:30", gotIt: true }],
    questions: [
      { ask: "Where for lunch?", by: "Asha", open: true, answers: ["Thai", "Pizza"], closes: "2026-01-15T10:30", answered: true, yourAnswer: ["Thai"] },
      { ask: "Which day?", by: "Asha", open: true, answers: ["Thai", "Pizza"], closes: "2026-01-15T10:30", answered: false },
      { ask: "Closed one?", by: "Asha", open: false, answers: ["Thai", "Pizza"], outcome: "Pizza, 1 of 1", answered: false },
    ],
    goals: [
      { goal: "1", title: "Customers", at: "4 of 12 calls", reached: false, percent: 33, due: "2026-01-31" },
      { goal: "2", title: "Release", at: "3 of 4 tasks", reached: false, percent: 75, countsTasks: true },
      { goal: "3", title: "Tasks unknown", at: "No number to show", reached: false, countsTasks: true },
    ],
    duties: [{ title: "Support", who: "you", yours: true, until: "2026-01-19", next: "Asha" }],
    dates: [{ title: "Release", day: "2026-01-23", inDays: 9 }],
  });
  // How others answered an open question is not in it.
  expect(JSON.stringify(out)).not.toContain("sam");
});

it("puts together only what is of the place on screen last, and names what it has no recent copy of", () => {
  const out = teamForAgent({ ...full(), [GOALS_LAST_KEY]: copy([goal("1", "Other", {})], { scope: "project:p1" }), [DUTIES_LAST_KEY]: copy([], { at: NOW - 40 * DAY }), [NOTICES_LAST_KEY]: { v: 1, scope: "workspace:w1", me: "me", rows: [] } }, NOW);
  expect([out.notRead, out.minutesOld, out.goals, out.questions.length]).toEqual([["notices", "goals", "duties"], 5, [], 3]);
});

it("without a copy it says what to do, and broken ones are no copy", () => {
  for (const kept of [{}, { [DATES_LAST_KEY]: "x", [NOTICES_LAST_KEY]: copy([], { at: "now" }), [GOALS_LAST_KEY]: copy(Array.from({ length: 4000 })) }]) {
    const out = teamForAgent(kept, NOW);
    expect(out.problem).toContain("open the Dashboard here once");
    expect([out.asOf, out.untrusted, out.notices, out.dates]).toEqual([undefined, undefined, [], []]);
  }
  expect(teamForAgent({ [DATES_LAST_KEY]: copy([null, 4, { id: "date.x" }]) }, NOW).dates).toEqual([]);
});

it("the action only reads, and answers with what its manifest names", async () => {
  const kept: Record<string, unknown> = full(), ops: string[] = [];
  const ctx = { cap: async (cap: string, op: string, a: { key: string }) => { ops.push(`${cap} ${op}`); return { value: kept[a.key] ?? null }; }, log: () => {} } as unknown as Parameters<(typeof worker)["dashboard.team.list.v1"]>[1];
  const out = await worker["dashboard.team.list.v1"](undefined, ctx), action = manifest.actions.find((a) => a.id === "dashboard.team.list.v1");
  expect([ops.length, new Set(ops)]).toEqual([TEAM_KEYS.length, new Set(["storage.kv get"])]);
  expect(action?.sideEffect).toBe("none");
  const names = Object.keys((action?.output as { properties?: object } | undefined)?.properties ?? {});
  expect(Object.keys(out).filter((k) => !names.includes(k))).toEqual([]);
});
