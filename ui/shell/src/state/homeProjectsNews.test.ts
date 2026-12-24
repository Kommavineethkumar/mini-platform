import { describe, expect, it } from "vitest";
import type { ApprovalRequest } from "@mini/types";
import { nowRows } from "./home";
import { elsewhere, projectsNews, type NewsInput } from "./homeProjectsNews";
import type { Look } from "./homeTeam";
import { SLACK_MS } from "./homeVisit";
import { itemOf, thingKey, type Project, type ProjectItem } from "./projects";
import type { SbEntry } from "./sidebarModel";

const A = "dev.mini.agent", N = "dev.mini.notes", B = "dev.mini.browser", T = "dev.mini.teamboard";
const MIN = 60_000, NOW = 100 * MIN, MARK = 50 * MIN;
const note = (id: string, min: number, x: Partial<SbEntry> = {}): SbEntry => ({ appId: N, id, kind: "item", title: `Note ${id}`, lastActiveAt: min * MIN, ...x });
const chat = (id: string, min: number, x: Partial<SbEntry> = {}): SbEntry => ({ appId: A, id, kind: "chat", title: `Chat ${id}`, lastActiveAt: min * MIN, ...x });
const run = (id: string, parentId: string, min: number): SbEntry => ({ appId: A, id: `run:${id}`, kind: "run", title: "Working…", subtitle: `Task ${id}`, parentId, lastActiveAt: min * MIN, state: { agent: true, loading: true } });
const request = (runId: string, min: number) => ({ id: "q", status: "pending", createdAt: min * MIN, actor: { kind: "agent", runId, appId: A }, detail: {} }) as unknown as ApprovalRequest;
/** A project whose things were put in before the mark, or at `added`. */
const of = (id: string, rows: SbEntry[], added = 1): Project => ({
  id, name: id, color: "blue", apps: [], openedAt: 1, createdAt: 1, items: rows.map((r) => itemOf({ ...r, private: false, redacted: false }, added * MIN)).filter((i): i is ProjectItem => i !== null),
});
const marks = (...ids: string[]): Record<string, Look> => Object.fromEntries(ids.map((id) => [id, { from: MARK, seen: {} }]));
const news = (projects: Project[], entries: SbEntry[], x: Partial<NewsInput> = {}, requests: ApprovalRequest[] = []) => projectsNews({
  projects, entries, now: nowRows(entries, requests, NOW), marks: marks(...projects.map((p) => p.id)), front: null, time: NOW,
  asks: ({ request: r }) => ({ entry: entries.find((e) => r.actor.kind === "agent" && e.id === `run:${r.actor.runId}`), words: "Approve the budget" }), ...x,
});

describe("what a project says", () => {
  it("counts what changed and names the two newest, with the time of the newest and the apps it is in", () => {
    const rows = [note("a", 60), note("b", 70), chat("c", 80), note("old", 40)];
    const [n] = news([of("Trip", rows)], rows);
    expect(n).toMatchObject({ words: "3 changed: Chat c, Note b", at: 80 * MIN, waits: false, clears: true });
    expect(n?.apps.map((s) => [s.appId, s.n])).toEqual([[A, 1], [N, 2]].sort((x, y) => (x[0] === N ? -1 : y[0] === N ? 1 : 0)));
  });
  it("puts what waits first, then what finished, and the rest by its count", () => {
    const rows = [chat("c1", 60), run("r1", "c1", 60), chat("c2", 70, { state: { unread: true } }), note("a", 80)];
    const p = of("Trip", rows);
    expect(news([p], rows, {}, [request("r1", 65)])[0]).toMatchObject({ words: "Waiting on you: Approve the budget · 1 finished, 1 changed", waits: true, clears: true });
    expect(news([p], rows.slice(1))[0]?.words).toBe("Finished: Chat c2 · 1 working, 1 changed");
  });
  it("what waits is said until it is answered, also from before the mark", () => {
    const rows = [chat("c1", 10), run("r1", "c1", 10)];
    expect(news([of("Trip", rows)], rows, {}, [request("r1", 11)])[0]).toMatchObject({ waits: true, clears: false });
    expect(news([of("Trip", rows)], rows)).toEqual([]);
  });
  it("a thing put in since is no news by itself; once it changes after that it is new", () => {
    expect(news([of("Trip", [note("a", 60)], 60)], [note("a", 60)])).toEqual([]);
    expect(news([of("Trip", [note("a", 60)], 60)], [note("a", 75)])[0]?.words).toBe("1 new: Note a");
  });
});

it("is quiet about what was in front of the person, and about times that do not say something changed", () => {
  const p = of("Trip", [note("a", 1), { appId: B, id: "t", kind: "tab", title: "Page", url: "https://t.test/" }, { appId: T, id: "k", kind: "task", title: "Task" }]);
  const front = (min: number): Look => ({ from: 0, seen: { [thingKey(note("a", 1))]: ["", min * MIN] } });
  expect(news([p], [note("a", 60)], { front: front(60) })).toEqual([]);
  expect(news([p], [{ ...note("a", 60), lastActiveAt: 60 * MIN + SLACK_MS }], { front: front(60) })).toEqual([]);
  expect(news([p], [note("a", 62)], { front: front(60) })).toHaveLength(1);
  expect(news([p], [note("a", 99, { selected: true })])).toEqual([]);
  expect(news([p], [{ appId: B, id: "t", kind: "tab", title: "Page", url: "https://t.test/", lastActiveAt: 90 * MIN }, { appId: T, id: "k", kind: "task", title: "Task", lastActiveAt: 90 * MIN }])).toEqual([]);
  expect(news([p], [note("a", 200)])).toEqual([]);
});

it("leaves out a project with nothing, one without a mark, and what is private, hidden or put off", () => {
  const p = of("Trip", [note("a", 1)]);
  expect(news([p, of("Empty", [])], [note("a", 40)])).toEqual([]);
  expect(news([p], [note("a", 60)], { marks: {} })).toEqual([]);
  for (const x of [{ private: true }, { redacted: true }, { snoozedUntil: NOW + 1 }]) expect(news([p], [note("a", 60, x)])).toEqual([]);
  const hidden = [chat("c1", 60), { ...run("r1", "c1", 60), private: true }];
  expect(news([of("Trip", hidden)], hidden, {}, [request("r1", 61)]).some((n) => n.waits)).toBe(false);
});

it("the ones that wait come first, then the newest; inside a project the newest of the others is named", () => {
  const rows = [chat("c1", 60), run("r1", "c1", 60), note("a", 70), note("b", 90)];
  const all = news([of("Notes", [note("a", 1)]), of("Pricing", [note("b", 1)]), of("Budget", rows.slice(0, 1))], rows, {}, [request("r1", 61)]);
  expect(all.map((n) => n.project.id)).toEqual(["Budget", "Pricing", "Notes"]);
  expect(elsewhere(all, "Trip")).toEqual({ id: "Pricing", words: "New in Pricing and 2 other projects" });
  expect(elsewhere(all, "Pricing")?.words).toBe("New in Notes and 1 other project");
  expect(elsewhere(all.slice(0, 1), "Budget")).toBeNull();
});
