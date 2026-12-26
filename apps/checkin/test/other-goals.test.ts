import { expect, it } from "vitest";
import { formOf, goalId, goalsProblem, type Goal, type GoalValue } from "../src/goals";
import { formFrom, goalAsked, pickable, readDashboard, standsFor, thereOf } from "../src/otherGoals";

const NOW = new Date(2026, 11, 10, 12).getTime();
const answer = { place: "Launch", goals: [{ goal: "d1", title: " Paying  customers ", at: "4 of 12 calls", percent: 33.3, reached: false }, { goal: "d2", title: "Hire two", at: "Done", reached: true }, { title: "From before goals had ids", at: "x" }, { goal: "x y", title: "Odd id" }] };
const board = readDashboard(answer, "Launch");
const linked = (id: string, more: Partial<Goal> = {}) => ({ id: "here", link: { app: "dashboard", id, title: "A" }, ...more }) as Goal;

it("reads what the Dashboard says, and never takes another project's for this one's", () => {
  expect(board).toEqual([{ app: "dashboard", id: "d1", title: "Paying customers", at: "4 of 12 calls", percent: 33, reached: false }, { app: "dashboard", id: "d2", title: "Hire two", at: "Done", reached: true }]);
  expect(readDashboard(answer, "Hiring")).toBeNull();
  expect(readDashboard({ ...answer, notRead: ["goals"] }, "Launch")).toBeNull();
  for (const odd of [null, "x", {}, { goals: 3 }]) expect(readDashboard(odd, "Launch")).toBeNull();
});

it("takes a goal that was handed over on Home just now, and nothing else", () => {
  const g = { id: "h1", title: "Open the beta", day: "2027-01-15" };
  expect(goalAsked({ goalFromHome: g, at: NOW }, NOW + 1000)).toEqual({ at: NOW, goal: { app: "home", id: "h1", title: "Open the beta", at: "", due: "2027-01-15", reached: false } });
  for (const odd of [null, {}, { goalFromHome: g }, { goalFromHome: g, at: NOW - 600_000 }, { goalFromHome: { ...g, id: "../x" }, at: NOW }, { goalFromHome: { id: "h1" }, at: NOW }, { goalFromHome: "h1", at: NOW }]) expect(goalAsked(odd, NOW)).toBeNull();
});

it("offers what is open and not here yet, and fills the form in with it", () => {
  expect(pickable(board, []).map(o => o.id)).toEqual(["d1"]);
  expect(pickable(board, [linked("d1")])).toEqual([]);
  expect(pickable(board, [linked("d1", { end: {} as Goal["end"] })]).map(o => o.id)).toEqual(["d1"]);
  expect(pickable(null, [])).toEqual([]);
  const d1 = board![0]!, form = { ...formOf(null, NOW, "me"), who: "asha" };
  expect(standsFor([linked("d1")], d1)?.id).toBe("here");
  expect(formFrom(form, { ...d1, due: "2026-12-31" }, NOW)).toMatchObject({ title: "Paying customers", type: "percent", target: "100", from: "2026-10-01", to: "2026-12-31", who: "asha", link: { app: "dashboard", id: "d1" } });
  expect(formFrom(form, { ...d1, due: "2027-02-10" }, NOW)).toMatchObject({ from: "2026-12-10", to: "2027-02-10" });
  // One that is late there keeps the usual time here.
  expect(formFrom(form, { ...d1, due: "2026-11-01" }, NOW)).toMatchObject({ from: form.from, to: form.to });
});

it("says how it stands there, under another name, gone, or not read", () => {
  const link = { app: "dashboard", id: "d1", title: "Paying customers" } as const, there = (list: typeof board) => thereOf(link, list)?.words;
  expect(there(board)).toBe("On the Dashboard: 4 of 12 calls.");
  expect(there([{ ...board![0]!, title: "Customers who pay" }])).toBe("On the Dashboard, as “Customers who pay”: 4 of 12 calls.");
  expect(there([])).toBe("It is not on the Dashboard any more.");
  expect(there(null)).toBe("It is on the Dashboard too.");
  expect(thereOf({ ...link, app: "home" }, board)?.words).toBe("It is on Home too.");
  expect(thereOf(undefined, board)).toBeNull();
});

it("keeps only a link that names a goal", () => {
  const value: GoalValue = { kind: "goal", title: "A", done: "", who: null, measure: { type: "done" }, from: "2026-10-01", to: "2026-12-31", born: NOW, name: "" };
  const why = (link: unknown) => goalsProblem(goalId("a"), { ...value, link });
  expect([why(undefined), why({ app: "home", id: "h1", title: "A" })]).toEqual([null, null]);
  for (const odd of [null, "h1", { app: "mail", id: "h1", title: "A" }, { app: "home", id: "a/b", title: "A" }, { app: "home", id: "h1", title: "" }]) expect(why(odd)).toBeTruthy();
});
