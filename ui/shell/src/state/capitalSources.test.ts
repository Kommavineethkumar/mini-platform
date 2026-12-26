// Capital's projects, usual days, week reviews and months in the launcher's search.
import { expect, it, vi } from "vitest";
import { hitsFromMonths, hitsFromProjects, hitsFromReviews, hitsFromUsualDays, MONTHS_LOOK, periodTyped } from "./capitalSources";
import { goneWords, moreSources, stillThere } from "./crossSources";

const NOW = new Date(2026, 11, 26, 10).getTime(), APP = "dev.mini.capital";
const projects = { projects: [{ id: "p1", name: "New pricing page", goal: "Opens on a phone", expectedHours: 20, hoursClosed: 12, finished: false }, { id: "p2", name: "Hire a designer", hoursClosed: 1, finished: false }, { id: "p3", name: "Old site", hoursClosed: 9, finished: true }] };
const days = { days: [{ id: "u1", name: "Monday", hours: [{ intention: "Plan the week" }, { intention: "Support" }] }, { id: "u2", name: "Workday", hours: [{ intention: "Support" }] }] };
const reviews = { reviews: [{ from: "2026-12-14", well: "Shipped it", change: "Support after lunch" }, { from: "2026-12-07", well: "", change: "Stop on time" }] };

it("finds a project by its name or its goal, and all of them by the word", () => {
  expect(hitsFromProjects(projects, "pricing", APP)).toMatchObject([{ title: "New pricing page", sub: "Project · 12 of 20 hours", params: { project: "p1" } }]);
  expect(hitsFromProjects(projects, "project designer", APP).map((h) => h.sub)).toEqual(["Project · 1 hour"]);
  expect(hitsFromProjects(projects, "projects", APP).map((h) => h.sub)).toHaveLength(3);
  expect(hitsFromProjects(projects, "phone", APP)).toHaveLength(1);
});
it("finds a usual day the way people say it, and nothing for a word that says little", () => {
  expect(hitsFromUsualDays(days, "plan my usual monday", APP)).toMatchObject([{ title: "Monday", sub: "Usual day · 2 hours", params: { usualDay: "u1" } }]);
  expect(hitsFromUsualDays(days, "usual", APP)).toHaveLength(2);
  expect(hitsFromUsualDays(days, "my", APP)).toEqual([]);
  expect(hitsFromUsualDays(days, "plan my week", APP)).toMatchObject([{ title: "Plan my week", params: { planWeek: true } }]);
});
it("offers the week's review to somebody who asks for it, and finds written ones by their dates or words", () => {
  expect(hitsFromReviews(reviews, "review my week", APP, NOW)[0]).toMatchObject({ title: "Review my week", params: { review: true } });
  expect(hitsFromReviews(reviews, "lunch", APP, NOW)).toMatchObject([{ sub: "Support after lunch", params: { review: "2026-12-14" } }]);
  expect(hitsFromReviews(reviews, "week", APP, NOW)).toEqual([]);
});
it("reads a month or a year only when that is what was typed", () => {
  const read = (q: string) => periodTyped(q, NOW);
  expect(["november", "Nov 2025", "last month", "this year", "2026", "hours in december"].map(read)).toEqual(["2026-11", "2025-11", "2026-11", "2026", "2026", "2026-12"]);
  expect(periodTyped("december", new Date(2026, 2, 1).getTime())).toBe("2025-12");
  expect(["november invoice", "may party", "week", "", "last month rent"].map(read)).toEqual([null, null, null, null, null]);
  expect(hitsFromMonths({ closed: 23, open: 1 }, "2026-11", APP)).toMatchObject([{ sub: "Your hours in Capital · 23 closed", params: { months: "2026-11" } }]);
  expect(hitsFromMonths({ closed: 0, open: 0 }, "2026-11", APP)).toEqual([]);
});
it("keeps to three rows, reads a month only when one is named, and asks again before one opens", async () => {
  const asked: string[] = [], out: Record<string, unknown> = { "capital.project.list.v1": projects, "capital.usualday.list.v1": days, "capital.review.list.v1": reviews, "capital.months.look.v1": { closed: 4 } };
  const search = async (query: string) => (await Promise.all(moreSources({ query, now: NOW, read: (kind, id) => (kind === "capital" ? { id, appId: APP } as never : undefined), ask: async (a, _i, map) => { if (!a) return undefined; asked.push(a.id); return map(out[a.id] ?? {}, a.appId); } }))).flat();
  expect(await search("projects")).toHaveLength(3);
  expect(asked).not.toContain(MONTHS_LOOK);
  const [month] = await search("december 2026"), [project] = await search("pricing");
  const ask = vi.fn(async (id: string) => out[id] ?? {});
  if (!month || !project) throw new Error("not found");
  expect(await stillThere(month, ask)).toBe(true);
  expect(ask).not.toHaveBeenCalled();
  expect(await stillThere(project, ask)).toBe(true);
  out["capital.project.list.v1"] = { projects: [] };
  expect(await stillThere(project, ask)).toBe(false);
  expect(goneWords(project)).toBe('"New pricing page" is no longer in your projects.');
});
