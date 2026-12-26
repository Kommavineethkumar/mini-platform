import { expect, it } from "vitest";
import { formOf, goalId, goalsProblem, type Goal, type GoalValue } from "../src/goals";
import { formFrom, pickable, readDashboard, readHome, thereOf } from "../src/otherGoals";

const NOW = new Date(2026, 11, 10, 12).getTime();
const home = readHome({ goals: [{ goal: "h1", title: " Open  the beta ", done: 3, total: 7, due: "2026-12-31" }, { goal: "", title: "No id" }, { goal: "x y", title: "Odd id" }], reached: [{ goal: "h0", title: "Old" }] });
const answer = { place: "Launch", goals: [{ goal: "d1", title: "Customers", at: "4 of 12 calls", percent: 33.3, reached: false }, { title: "From before goals had ids", at: "x" }] };

it("reads what Home and the Dashboard say, and never takes another project's for this one's", () => {
  expect(home).toEqual([{ app: "home", id: "h1", title: "Open the beta", at: "3 of 7 done", percent: 42, due: "2026-12-31", reached: false }, { app: "home", id: "h0", title: "Old", at: "Reached", reached: true }]);
  expect(readDashboard(answer, "Launch")).toEqual([{ app: "dashboard", id: "d1", title: "Customers", at: "4 of 12 calls", percent: 33, reached: false }]);
  expect(readDashboard(answer, "Hiring")).toBeNull();
  expect(readDashboard({ ...answer, notRead: ["goals"] }, "Launch")).toBeNull();
  for (const odd of [null, "x", {}, { goals: 3 }]) expect([readHome(odd), readDashboard(odd, "Launch")]).toEqual([null, null]);
});

it("offers what is open and not here yet, and fills the form in with it", () => {
  const others = { home, dashboard: readDashboard(answer, "Launch") }, linked = { link: { app: "home", id: "h1", title: "Open the beta" } } as Goal;
  expect(pickable(others, []).map(o => o.id)).toEqual(["h1", "d1"]);
  expect(pickable(others, [linked]).map(o => o.id)).toEqual(["d1"]);
  expect(pickable(others, [{ ...linked, end: {} } as Goal]).map(o => o.id)).toEqual(["h1", "d1"]);
  const [h1, d1] = pickable(others, []), form = { ...formOf(null, NOW, "me"), who: "asha" };
  expect(formFrom(form, h1!, NOW)).toMatchObject({ title: "Open the beta", type: "percent", target: "100", from: "2026-10-01", to: "2026-12-31", who: "asha", link: { app: "home", id: "h1" } });
  expect(formFrom(form, { ...h1!, due: "2027-02-10" }, NOW)).toMatchObject({ from: "2026-12-10", to: "2027-02-10" });
  // One that is late there keeps the usual time here.
  expect(formFrom(form, { ...d1!, due: "2026-11-01" }, NOW)).toMatchObject({ from: form.from, to: form.to });
});

it("says how it stands there, under another name, gone, or not read", () => {
  const link = { app: "home", id: "h1", title: "Open the beta" } as const, there = (list: typeof home) => thereOf(link, { home: list, dashboard: null })?.words;
  expect(there(home)).toBe("On Home: 3 of 7 done.");
  expect(there([{ ...home![0]!, title: "Open to all" }])).toBe("On Home, as “Open to all”: 3 of 7 done.");
  expect(there([])).toBe("It is not on Home any more.");
  expect(there(null)).toBe("It is on Home too.");
  expect(thereOf(undefined, { home, dashboard: null })).toBeNull();
});

it("keeps only a link that names a goal", () => {
  const value: GoalValue = { kind: "goal", title: "A", done: "", who: null, measure: { type: "done" }, from: "2026-10-01", to: "2026-12-31", born: NOW, name: "" };
  const why = (link: unknown) => goalsProblem(goalId("a"), { ...value, link });
  expect([why(undefined), why({ app: "home", id: "h1", title: "A" })]).toEqual([null, null]);
  for (const odd of [null, "h1", { app: "mail", id: "h1", title: "A" }, { app: "home", id: "a/b", title: "A" }, { app: "home", id: "h1", title: "" }]) expect(why(odd)).toBeTruthy();
});
