// Projects, the pure part: what one came to, in order, in words, and in text.
import { expect, it } from "vitest";
import type { Row } from "../src/core";
import { foundFor } from "../src/projects/AddHours";
import { dueWords, freeColor, ideas, inOrder, paceWords, progressOf, type Project, projectFacts, projectFromParams, projectNamed, projectText, readProject, restWords, sharesOf, spentWords } from "../src/projects/projectModel";

const NOW = new Date(2026, 11, 26, 10, 20), TODAY = "2026-12-26";
const project = (id: string, over: object = {}) => readProject({ id, name: id, color: "blue", createdAt: "2026-11-01T08:00:00.000Z", ...over }) as Project;
let n = 0;
const hour = (date: string, over: object = {}): Row => ({ id: `h${++n}`, intention: "Write", date, startTime: "09:00", category: "Learning", workMode: "human", status: "completed", projectId: "Site", ...over });
const facts = (hours: Row[], backlog: Row[] = []) => projectFacts("Site", hours, backlog, NOW, 1);

it("counts what is closed, planned, late and next, and leaves other hours out", () => {
  const f = facts([hour("2026-12-14", { output: "Outline" }), hour("2026-12-22"), hour("2026-12-24", { status: "planned" }), hour("2026-12-26", { status: "planned", startTime: "10:00" }), hour("2026-12-29", { status: "planned" }), hour("2026-12-22", { projectId: "Other" })],
    [{ id: "b", title: "Ask", status: "open", projectId: "Site" }, { id: "c", title: "Old", status: "completed", projectId: "Site" }]);
  expect([f.closed.length, f.planned.length, f.late.length, f.next?.date, f.items.length, f.done, f.results.length]).toEqual([2, 3, 1, "2026-12-26", 1, 1, 1]);
  expect(f.weeks).toEqual([{ from: "2026-12-14", closed: 1, planned: 0 }, { from: "2026-12-21", closed: 1, planned: 2 }, { from: "2026-12-28", closed: 0, planned: 1 }]);
});
it("ends an old project where its hours end, and brings a fresh one up to this week", () => {
  expect(facts([hour("2026-03-02"), hour("2026-03-17")]).weeks.map(w => w.from)).toEqual(["2026-03-02", "2026-03-09", "2026-03-16"]);
  expect(facts([hour("2026-12-08")]).weeks.map(w => w.from)).toEqual(["2026-12-07", "2026-12-14", "2026-12-21"]);
  expect(facts([]).weeks).toEqual([]);
});
it("says how far it is in plain words", () => {
  const p = project("Site", { expectedHours: 5 }), some = facts([hour("2026-12-22"), hour("2026-12-29", { status: "planned" })]);
  expect(spentWords(p, 1)).toBe("1 of 5 hours");
  expect(restWords(progressOf(p, some))).toBe("1 planned, 3 not planned yet");
  expect(restWords(progressOf(project("Site", { expectedHours: 1 }), facts([hour("2026-12-22"), hour("2026-12-23")])))).toBe("1 hour more than you expected");
  expect(spentWords(project("Site"), 1)).toBe("1 hour");
  expect([dueWords("2026-12-27", TODAY), dueWords("2027-01-10", TODAY), dueWords("2026-12-20", TODAY), dueWords("", TODAY)]).toEqual(["By Dec 27, tomorrow", "By Jan 10, 2027, in 15 days", "The day you set was Dec 20", ""]);
});
it("goes by the last whole weeks for a pace, and says nothing with too few", () => {
  const two = facts([hour("2026-12-08"), hour("2026-12-09"), hour("2026-12-15"), hour("2026-12-16")]);
  expect(paceWords(project("Site", { expectedHours: 10 }), two, TODAY)).toBe("Lately about 2 hours a week. At that pace the rest takes about 3 weeks more.");
  expect(paceWords(project("Site"), two, TODAY)).toBe("Lately about 2 hours a week.");
  expect(paceWords(project("Site"), facts([hour("2026-12-22")]), TODAY)).toBe("");
});
it("puts the one with the next hour first, then the one worked on last", () => {
  const all = [project("Old"), project("Site"), project("Late")], hours = [hour("2026-12-30", { status: "planned" }), hour("2026-12-20", { projectId: "Late" })];
  expect(inOrder(all, new Map(all.map(p => [p.id, projectFacts(p.id, hours, [], NOW, 1)]))).map(p => p.name)).toEqual(["Site", "Late", "Old"]);
});
it("finds a project by id or name, reads a damaged one, and gives a new one its own colour", () => {
  const all = [project("a", { name: "Site", finishedAt: "2026-12-01T00:00:00.000Z" }), project("b", { name: "site" })];
  expect(projectNamed(all, " SITE ")?.id).toBe("b");
  expect(projectNamed(all, "a")?.id).toBe("a");
  expect(readProject({ id: "x", name: " " })).toBeNull();
  expect(readProject({ id: "x", name: "Fine", color: "beige", mark: 4, expectedHours: -2, due: "2026-02-30", other: 1 })).toMatchObject({ mark: "", expectedHours: null, due: "", goal: "", finishedAt: "", other: 1 });
  expect(freeColor([project("a", { color: "blue" }), project("b", { color: "green" })])).toBe("amber");
});
it("offers work that comes back often, and not what is in a project", () => {
  const loose = (word: string) => hour("2026-12-01", { intention: word, projectId: "" });
  expect(ideas([loose("Support"), loose("support "), loose("Support"), loose("Once"), hour("2026-12-02"), hour("2026-12-03"), hour("2026-12-04")], [project("Site")]).map(i => [i.name, i.hours.length])).toEqual([["Support", 3]]);
});
it("shares closed hours out by project, with the rest last", () => {
  expect(sharesOf([hour("2026-12-22"), hour("2026-12-22", { projectId: "" }), hour("2026-12-22", { status: "planned" })], [hour("2026-12-15")], [project("Site"), project("Idle")]).map(l => [l.project?.name ?? null, l.hours, l.before])).toEqual([["Site", 1, 1], [null, 1, 0]]);
  expect(sharesOf([hour("2026-12-22", { projectId: "" })], [], [project("Site")])).toEqual([]);
});
it("looks for hours and items by words: the ones in no project first, and those of others only when asked for", () => {
  const hours = [hour("2026-12-20", { intention: "Draft page", projectId: "" }), hour("2026-12-21", { intention: "Draft mail", projectId: "Other" }), hour("2026-12-22", { intention: "Draft mine" })], backlog = [{ id: "b", title: "Draft a plan", status: "open" }];
  const all = [project("Site"), project("Other")], names = (q: string) => { const f = foundFor(q, all[0] as Project, all, hours, backlog, TODAY); return [...f.hours.map(h => h.intention), ...f.items.map(b => b.title)]; };
  expect(names("")).toEqual(["Draft page", "Draft a plan"]);
  expect(names("draft")).toEqual(["Draft page", "Draft mail", "Draft a plan"]);
  expect(names("dec 21")).toEqual(["Draft mail"]);
});
it("reads as text, and opens from outside", () => {
  expect(projectText(project("Site", { goal: "It is live", expectedHours: 4, due: "2026-12-27" }), facts([hour("2026-12-22", { output: "Outline" })], [{ id: "b", title: "Ask", status: "open", projectId: "Site" }]), TODAY))
    .toBe("Site\n1 of 4 hours spent.\nBy Dec 27, tomorrow.\n\nWhat done looks like\nIt is live\n\nResults\n- Dec 22: Outline\n\nStill open\n- Ask");
  expect([projectFromParams({ project: "a" }), projectFromParams({ projects: true }), projectFromParams({ project: 1 }), projectFromParams(null)]).toEqual([{ id: "a" }, { id: null }, undefined, undefined]);
});
