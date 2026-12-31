import { expect, it } from "vitest";
import type { Update } from "../src/core";
import {
  carriedOn, formOf, formProblems, formValue, goalId, goalLines, goalsOf, goalTogether, goalsProblem, inWayOf, isQuiet, movedWords, nextPeriod, nowWords, ONLY_ME, outdated, periodChoices, periodWords, quietNews, readSayings, saidId, saidValue, shareOf, talkedWords, tiedIn,
  type Goal, type GoalEntry, type GoalValue, type Measure, type SaidValue,
} from "../src/goals";
import { listGoals, ownGoals, readOwn, sayOwnGoal } from "../src/ownGoals";
import { summaryOf, summaryText } from "../src/weekSummary";
import type { Client } from "../src/service";

const at = (y: number, m: number, d: number, h = 12) => new Date(y, m - 1, d, h).getTime();
const NOW = at(2026, 12, 17), DAY = 86_400_000;
const percent: Measure = { type: "percent", start: 40, target: 60 };
const goal = (more: Partial<GoalValue> = {}): GoalValue => ({ kind: "goal", title: "Finish the sign-up", done: "", who: { id: "asha", name: "Asha" }, measure: percent, from: "2026-10-01", to: "2026-12-31", born: at(2026, 10, 1), name: "Asha", ...more });
const set = (id: string, value: GoalValue, seq = 1): GoalEntry => ({ id: goalId(id), value, seq, by: "asha", at: value.born });
const says = (id: string, of: string, by: string, when: number, value: number, more: Partial<SaidValue> = {}): GoalEntry =>
  ({ id: saidId(id, of, by), value: { kind: "said", goal: id, at: when, value, sure: "likely", note: "", lines: [], blockers: [], name: by, ...more }, seq: when, by, at: when });
const body = (done: string, blockers = "") => `## Completed\n${done || "None"}\n\n## Up next\nNone\n\n## Blockers\n${blockers || "None"}`;
const post = (id: string, who: string, when: number, text: string): Update => ({ id, createdAt: when, health: "on_track", body: text, author: { id: who, name: who } as Update["author"] });
const look = (entries: GoalEntry[], feed: Update[] | null = null, me = "asha") => goalsOf(entries, { feed, me, shared: true, nameOf: id => ({ asha: "Asha", ben: "Ben" })[id] });
const only = (list: Goal[]): Goal => { const [g] = list; if (!g || list.length !== 1) throw new Error(`${list.length} goals`); return g; };

it("is where its latest word puts it, whatever order the words arrive in, and up or down", () => {
  const g = only(look([says("a", "2", "ben", NOW - DAY, 55), set("a", goal()), says("a", "1", "asha", NOW - 5 * DAY, 48)]));
  expect(g.said.map(s => [s.before, s.value, s.name])).toEqual([[40, 48, "Asha"], [48, 55, "Ben"]]);
  expect([nowWords(g), g.share, talkedWords(g, NOW)]).toEqual(["55% of 60%", .75, "Last talked about yesterday"]);
  expect(shareOf({ type: "number", start: 30, target: 10, unit: "days" }, 20)).toBe(.5);
  expect([shareOf(percent, 10), shareOf(percent, 99)]).toEqual([0, 1]);
  expect([movedWords(percent, 40, 40), movedWords(percent, 40, 41.5), movedWords({ type: "done" }, 0, 1), movedWords({ type: "number", start: 0, target: 9, unit: "shops" }, 2, 3)]).toEqual(["Still 40%", "40% to 41.5%", "Done", "2 to 3 shops"]);
});

it("takes nobody's word from somebody else, and lets go of what came with a check-in that was taken back", () => {
  const feed = [post("u1", "ben", NOW - DAY, body("- One")), post("u0", "asha", NOW - 9 * DAY, body("- Zero"))];
  const forged = { ...says("a", "x", "asha", NOW, 60), by: "ben" };
  const g = only(look([set("a", goal()), forged, says("a", "u1", "asha", NOW - DAY, 59, { on: "u1" }), says("a", "gone", "ben", NOW - 2 * DAY, 58, { on: "gone" }), says("a", "u1", "ben", NOW - DAY, 45, { on: "u1" })], feed));
  expect(g.said.map(s => [s.value, s.listed])).toEqual([[45, true]]);
  expect(look([set("a", goal({ gone: NOW }))])).toEqual([]);
});

it("refuses what does not fit", () => {
  const ok = says("a", "1", "ben", NOW, 50);
  expect(goalsProblem(goalId("a"), goal())).toBeNull();
  expect(goalsProblem(ok.id, ok.value)).toBeNull();
  for (const bad of [goal({ title: " " }), goal({ to: "2026-09-01" }), goal({ to: "2026-02-31" }), goal({ measure: { type: "percent", start: 5, target: 5 } }), goal({ measure: { type: "number", start: 0, target: Number.NaN, unit: "" } }), goal({ who: { id: "", name: "" } })]) expect(goalsProblem(goalId("a"), bad)).not.toBeNull();
  expect(goalsProblem(goalId("b c"), goal())).not.toBeNull();
  expect(goalsProblem(saidId("other", "1", "ben"), ok.value)).not.toBeNull();
  expect(goalsProblem(ok.id, { ...ok.value, sure: "very" })).not.toBeNull();
  expect(goalsProblem(ok.id, null)).not.toBeNull();
});

it("names its time in words and goes on into the next one", () => {
  expect(periodChoices(NOW).slice(0, 3).map(p => [p.label, p.from, p.to])).toEqual([["This quarter: October to December", "2026-10-01", "2026-12-31"], ["Next quarter: January to March 2027", "2027-01-01", "2027-03-31"], ["This month: December", "2026-12-01", "2026-12-31"]]);
  // In the last week of a quarter the next one is the usual pick, over the new year too.
  const first = (y: number, m: number, d: number) => periodChoices(new Date(y, m - 1, d, 12).getTime())[0]?.from;
  expect([first(2026, 12, 24), first(2026, 12, 25), first(2026, 12, 31), first(2027, 1, 1), first(2027, 3, 31)]).toEqual(["2026-10-01", "2027-01-01", "2027-01-01", "2027-01-01", "2027-04-01"]);
  expect(periodWords({ from: "2027-01-01", to: "2027-12-31" }, NOW)).toBe("2027");
  expect(nextPeriod({ from: "2026-10-01", to: "2026-12-31" })).toEqual({ from: "2027-01-01", to: "2027-03-31" });
  expect(nextPeriod({ from: "2028-01-01", to: "2028-01-31" })).toEqual({ from: "2028-02-01", to: "2028-02-29" });
  expect(nextPeriod({ from: "2026-10-20", to: "2026-10-29" })).toEqual({ from: "2026-10-30", to: "2026-11-08" });
  const g = only(look([set("a", goal({ end: { how: "stopped", note: "", at: 1, name: "" } })), says("a", "1", "ben", NOW, 55)]));
  expect(carriedOn(g, "Ben", NOW)).toMatchObject({ from: "2027-01-01", measure: { start: 55, target: 60 }, was: "a", title: g.title });
  expect(carriedOn(g, "Ben", NOW)).not.toHaveProperty("end");
  expect(goalsProblem(goalId("n"), carriedOn(g, "Ben", NOW))).toBeNull();
});

it("points out a quiet goal once, and again only after it was talked about", () => {
  const entries = [set("a", goal()), says("a", "1", "ben", NOW - 20 * DAY, 50), set("b", goal({ from: "2027-01-01", to: "2027-03-31" })), set("c", goal({ born: NOW - 3 * DAY }))], goals = look(entries);
  expect(goals.filter(g => isQuiet(g, NOW)).map(g => g.id)).toEqual(["a"]);
  const [a] = quietNews(goals, {}, NOW);
  expect(quietNews(goals, { a: a?.talked ?? 0 }, NOW)).toEqual([]);
  expect(quietNews(look([...entries, says("a", "2", "ben", NOW - 15 * DAY, 51)]), { a: a?.talked ?? 0 }, NOW).map(g => g.id)).toEqual(["a"]);
});

it("knows what is still in its way", () => {
  const tied = (line: string) => tiedIn(line), g = only(look([set("a", goal()), says("a", "1", "ben", NOW - DAY, 50, { blockers: [...tied("- Waiting on keys."), ...tied("- No tester")] })]));
  const open = [{ who: "ben", words: "waiting on keys", text: "Waiting on keys", helpers: [{ name: "Asha" }] }];
  expect(inWayOf(g, { feed: null, open, shared: true })).toMatchObject({ sorted: 1, still: [{ line: "Waiting on keys", name: "Ben", helpers: ["Asha"] }] });
  expect(inWayOf(g, { feed: null, open: null, shared: true }).still).toHaveLength(2);
  expect(inWayOf(g, { feed: [post("u", "me", NOW, body("- x", "- No tester"))], open: null, shared: false }).still.map(b => b.line)).toEqual(["No tester"]);
});

it("keeps what is said with a check-in, tied only to lines that are in it", () => {
  const g = only(look([set("a", goal())])), from = { done: tiedIn("- Fixed the form\n  - on phones\n- fixed the form.\n- Wrote help"), blockers: tiedIn("None") };
  expect(from).toMatchObject({ done: [{ words: "fixed the form" }, { words: "wrote help" }], blockers: [] });
  const say = { goal: "a", value: "52.555", sure: "maybe" as const, note: " Slower ", lines: ["fixed the form", "reworded since"], blockers: [] };
  expect(saidValue(say, g, from, NOW, "Asha", "u1")).toMatchObject({ value: 52.56, note: "Slower", lines: [{ line: "Fixed the form" }], on: "u1" });
  expect(saidValue({ ...say, value: "" }, g, from, NOW, "Asha")).toBeNull();
  expect(readSayings([say, { goal: "a" }, null, "x"])).toEqual([say]);
  expect(readSayings({})).toEqual([]);
});

it("asks for what is missing in a goal, and keeps the rest of one that is changed", () => {
  const empty = formOf(null, NOW, "asha");
  expect(Object.keys(formProblems(empty)).sort()).toEqual(["target", "title"]);
  expect(formProblems({ ...empty, title: "x", target: "0" })).toHaveProperty("target");
  expect(formProblems({ ...empty, title: "x", type: "done", to: "2020-01-01" })).toEqual({ to: "The last day is before the first." });
  const g = only(look([set("a", goal({ was: "z" }))])), next = formValue({ ...formOf(g, NOW, "asha"), title: " New ", who: "" }, g, [], "Ben", NOW);
  expect(next).toMatchObject({ title: "New", who: null, was: "z", born: g.born, name: "Ben", measure: percent });
  // Somebody who left the project still looks after it until that is changed.
  expect(formValue(formOf(g, NOW, "asha"), g, [], "Ben", NOW).who).toEqual({ id: "asha", name: "Asha" });
});

it("tells the week's goals in the summary, and only that week's", () => {
  const mon = at(2026, 12, 14, 9), goals = look([set("a", goal()), says("a", "1", "asha", mon - 3 * DAY, 45), says("a", "2", "ben", mon + DAY, 50, { note: "The new form helps" }), says("a", "3", "asha", mon + 2 * DAY, 55, { sure: "maybe" }), set("b", goal({ title: "Ship it", measure: { type: "done" }, end: { how: "reached", note: "Worth it", at: mon + DAY, name: "Ben" } })), set("c", goal({ title: "Untouched" }))]);
  expect(goalLines(goals, mon - DAY, mon + 5 * DAY, true)).toEqual([{ text: "Finish the sign-up: 45% to 55% (goal: 60%). Not sure (Ben, Asha)", more: ["Ben: The new form helps"] }, { text: "Ship it: Reached, “Worth it”", more: [] }]);
  const text = summaryText(summaryOf({ feed: [post("u", "asha", mon + DAY, body("- One"))], back: 0, now: NOW, me: "asha", people: null, entries: [], nameOf: () => undefined, goals }));
  expect(text).toContain("\nGoals\n- Finish the sign-up: 45% to 55%");
  expect(text).not.toContain("Untouched");
});

it("clears away a deleted goal after a week, with what was said of it, and nothing before", () => {
  const entries = [set("a", goal({ gone: NOW - 8 * DAY })), says("a", "1", "ben", NOW - 30 * DAY, 50), set("b", goal({ gone: NOW - DAY })), says("b", "1", "ben", NOW - 30 * DAY, 50), says("lost", "1", "ben", NOW - 30 * DAY, 50), set("c", goal()), says("c", "1", "ben", NOW - 80 * DAY, 50)];
  expect(outdated(entries, NOW)).toEqual([goalId("a"), saidId("a", "1", "ben"), saidId("lost", "1", "ben")]);
});

it("lets the agent read one's own goals and move one, with a way back, and never a team's", async () => {
  const c = { workspace: "local:one" }, store = new Map<string, unknown>();
  const client = {
    get: async (k: string) => store.get(k) ?? null,
    history: async (op: string, a: { keys: string[]; key: string; replacement: { value: unknown } }) => op === "getMany" ? { values: Object.fromEntries(a.keys.filter(k => store.has(k)).map(k => [k, store.get(k)])) } : { swapped: !!store.set(a.key, a.replacement.value) },
  } as unknown as Client;
  store.set("checkin:local:local%3Aone::goals", [{ id: goalId("a"), value: goal({ who: null }), at: 1 }, { odd: "kept" }]);
  store.set("checkin:local:local%3Aone::updates", [{ ...post("u", "", NOW - DAY, body("- One")), author: { name: "You" } }]);
  const said = await sayOwnGoal(client, c, { goal: "a", value: 50, sure: "maybe", note: "Half" }, NOW, "n1");
  expect(said).toMatchObject({ goal: "Finish the sign-up", now: "50% of 60%", sure: "Not sure", reached: false });
  const { goals, seen } = await ownGoals(client, c);
  expect(listGoals(goals, undefined, seen, NOW)).toMatchObject({ known: true, goals: [{ id: "a", percent: 50, changes: [{ who: "You", note: "Half" }] }] });
  expect(listGoals(null, undefined, seen, NOW)).toMatchObject({ known: false, goals: [] });
  expect(store.get("checkin:local:local%3Aone::goals")).toContainEqual({ odd: "kept" });
  await sayOwnGoal(client, c, said.undo?.input as { goal: string; takeBack: string }, NOW, "n2");
  expect((await ownGoals(client, c)).goals[0]?.said).toEqual([]);
  await expect(sayOwnGoal(client, c, { goal: "a" }, NOW, "n")).rejects.toThrow('Give "value"');
  await expect(sayOwnGoal(client, { account: "x", org: "o", workspace: "portal/w", project: "p" }, { goal: "a", value: 1 }, NOW, "n")).rejects.toMatchObject({ code: "forbidden" });
  expect(() => readOwn("x")).toThrow("could not be read");
  expect(readOwn([{ id: saidId("a", "1", "ben"), value: says("a", "1", "ben", 1, 1).value, at: 1 }, { id: saidId("a", "1", ONLY_ME), value: says("a", "1", ONLY_ME, 1, 1).value, at: 1 }])).toHaveLength(1);
});

it("goes by one's own check-in as it is now, once that was worded anew", () => {
  const tie = (...l: string[]) => tiedIn(l.map(x => `- ${x}`).join("\n")), said = says("a", "o1", ONLY_ME, NOW - DAY, 50, { on: "o1", lines: tie("Cut a step", "Wrote help"), blockers: tie("No tester") });
  const own = (done: string, blockers = "") => only(goalsOf([set("a", goal()), said], { feed: [post("o1", ONLY_ME, NOW - DAY, body(done, blockers))], me: ONLY_ME, shared: false, nameOf: () => "You" })).last;
  expect(own("- Cut a step!\n- Ran a survey", "- No tester")).toMatchObject({ value: 50, lines: [{ line: "Cut a step!" }], blockers: [{ line: "No tester" }] });
  expect(own("- Ran a survey")).toMatchObject({ value: 50, lines: [], blockers: [] });
});

it("puts two people's changes of one goal together, part by part, and says where they changed the same one", () => {
  const was = formOf(only(look([set("a", goal())])), NOW, "asha");
  const put = (mine: object, theirs: object) => { const { form, clash } = goalTogether({ ...was, ...mine }, was, { ...was, ...theirs }); return [form, clash]; };
  expect(put({ title: "Finish it" }, { target: "80", who: "ben" })).toEqual([{ ...was, title: "Finish it", target: "80", who: "ben" }, false]);
  expect(put({ title: "Finish it" }, { title: "Finish it" })).toEqual([{ ...was, title: "Finish it" }, false]);
  // Where it began and where it goes are one measure, and so are its two days: never half of each.
  expect(put({ start: "10" }, { target: "80", done: "It is live" })).toEqual([{ ...was, start: "10", done: "It is live" }, true]);
  expect(put({ to: "2027-01-31" }, { from: "2026-11-01" })).toEqual([{ ...was, to: "2027-01-31" }, true]);
});
