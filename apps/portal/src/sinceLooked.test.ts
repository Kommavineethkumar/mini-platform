import { describe, expect, it } from "vitest";
import type { ProjectRow } from "./projects";
import { OPEN_CAP, PROJECT_CAP, STALE_MS, checkinsSince, closedLately, lookedKey, lookedPrefix, movedSince, newsWords, parseLooked, projectNews, sinceWords, takeLooked, toForget, type Looked } from "./sinceLooked";
import type { Milestone, OrgTask, ProjectUpdate } from "./types";

const now = new Date(2026, 11, 24, 12).getTime(), DAY = 86_400_000;
const row = (o: Partial<ProjectRow> = {}) => ({ latestUpdate: null, milestonesClosed: 0, countsFrom: "server", ...o }) as ProjectRow;
const task = (id: string, createdAt: number, o: Partial<OrgTask> = {}): OrgTask => ({ id, title: id, workspaceId: "w", projectId: "p", createdAt, updatedAt: createdAt, createdBy: { id: "ben", name: "Ben" }, ...o });
const update = (id: string, authorId: string, createdAt: number): ProjectUpdate => ({ id, authorId, createdAt, health: "on_track", body: id });
const words = (seen: Looked, r: ProjectRow, tasks: OrgTask[]) => newsWords(projectNews(seen, r, tasks, "acct/me"));

describe("what is new on a project", () => {
  const before = takeLooked(row({ latestUpdate: update("u1", "ben", 50) }), [task("a", 10), task("b", 20), task("c", 30, { done: true })], now);
  it("says nothing about a project that is as it was, or was only edited", () => {
    expect(words(before, row({ latestUpdate: update("u1", "ben", 50) }), [task("a", 10, { updatedAt: 99, title: "New words" }), task("b", 20), task("c", 30, { done: true, updatedAt: 99 })])).toBe("");
  });
  it("counts finished and new tasks, a new check-in and closed milestones", () => {
    const after = [task("a", 10, { done: true }), task("b", 20, { done: true }), task("c", 30, { done: true }), task("d", 40), task("made and finished", 41, { done: true })];
    expect(words(before, row({ latestUpdate: update("u2", "ben", 60), milestonesClosed: 1 }), after)).toBe("3 tasks finished, 1 new task, 1 new check-in, 1 milestone closed");
  });
  it("leaves out the person's own new tasks and check-ins", () => {
    const mine = [task("a", 10), task("b", 20), task("d", 40, { createdBy: { id: "me", name: "Asha" } })];
    expect(words(before, row({ latestUpdate: update("u2", "me", 60) }), mine)).toBe("");
    expect(checkinsSince(before, [update("u3", "me", 70), update("u2", "ben", 60), update("u1", "ben", 50)], "me").map((u) => u.id)).toEqual(["u2"]);
  });
  it("claims nothing the portal did not tell, then or now", () => {
    const old = takeLooked(row({ countsFrom: "tasks", milestonesClosed: null }), [], now);
    expect(words(old, row({ latestUpdate: update("u", "ben", 60), milestonesClosed: 4 }), [])).toBe("");
    const known = { ...before, closed: 2, checkin: 50 };
    // A read without the rollup does not forget what was known.
    expect(takeLooked(row({ countsFrom: "tasks", milestonesClosed: null }), [], now, known)).toMatchObject({ closed: 2, checkin: 50, newest: 30 });
  });
  it("names the milestones that changed last", () => {
    const m = (id: string, status: string, updatedAt: number) => ({ id, title: id, status, updatedAt, totalTasks: 0, doneTasks: 0 }) as Milestone;
    expect(closedLately([m("old", "closed", 1), m("open", "open", 9), m("new", "closed", 5)], 1).map((x) => x.id)).toEqual(["new"]);
  });
});

describe("the picture that is kept", () => {
  it("stays small, and does not call a task finished that it left out", () => {
    const many = Array.from({ length: OPEN_CAP + 1 }, (_, i) => task(`t${i}`, i + 1));
    const seen = takeLooked(row(), many, now);
    expect(seen.open).toHaveLength(OPEN_CAP);
    expect(seen.open).not.toContain("t0");
    expect(words(seen, row(), many.map((t) => (t.id === "t0" || t.id === "t5" ? { ...t, done: true } : t)))).toBe("1 task finished");
  });
  it("is a first visit when it is old, or not what this file writes", () => {
    const good = takeLooked(row(), [], now);
    expect(parseLooked(JSON.parse(JSON.stringify(good)), now + DAY)).toEqual(good);
    for (const bad of [null, "x", {}, { ...good, v: 2 }, { ...good, open: [1] }, { ...good, checkin: "1" }, { ...good, at: now - STALE_MS - 1 }]) expect(parseLooked(bad, now)).toBeNull();
  });
  it("has one place for each person, organisation and project", () => {
    const a = { account: "acct", user: "acct/me", org: "acct/org.1" };
    expect(lookedKey(a, "acct/p/1").startsWith(lookedPrefix(a))).toBe(true);
    expect(lookedPrefix(a)).toBe(lookedPrefix({ account: "acct", user: "me", org: "org.1" }));
    expect(lookedPrefix({ ...a, user: "ben" })).not.toBe(lookedPrefix(a));
    expect(lookedPrefix({ ...a, org: "org.10" }).startsWith(lookedPrefix(a))).toBe(false);
  });
  it("forgets projects out of reach, and the longest unvisited over the cap", () => {
    const all = new Map(Array.from({ length: PROJECT_CAP + 2 }, (_, i) => [`p${i}`, { ...takeLooked(row(), [], now), at: i }]));
    expect(toForget(all)).toEqual(["p1", "p0"]);
    const seen = new Set([...all.keys()].filter((id) => id !== "p5" && id !== "p6"));
    expect(toForget(all, seen).sort()).toEqual(["p5", "p6"]);
  });
});

it("tells which open tasks changed and what others shared, apart from the news", () => {
  const seen = { ...takeLooked(row(), [task("a", 10), task("b", 20), task("c", 30)], 1000) };
  const now = [task("a", 10, { updatedAt: 1100 }), task("b", 20), task("c", 30, { done: true, updatedAt: 1200 }), task("d", 40, { updatedAt: 1300 }), task("e", 5, { updatedAt: 1400 })];
  const item = (id: string, createdAt: number, authorId = "ben") => ({ id, kind: "note", title: id, authorId, createdAt });
  const moved = movedSince(seen, now, [item("s1", 1100), item("mine", 1100, "acct/me"), item("old", 900)], "me");
  // "c" is finished and "d" is new: they are the news. "e" was done then and is open again.
  expect(moved.changed.map((t) => t.id)).toEqual(["e", "a"]);
  expect(moved.shared.map((m) => m.id)).toEqual(["s1"]);
  const news = projectNews(seen, row(), now, "me");
  expect(newsWords(news, 0, moved)).toBe("1 task finished, 1 new task, 2 tasks changed, 1 new shared item");
  expect(news.total).toBe(2);
});

it("says since when in words", () => {
  expect(sinceWords(now - 3 * 3_600_000, now)).toMatch(/^Since today at 9:00/);
  expect(sinceWords(now - DAY, now)).toBe("Since yesterday");
  expect(sinceWords(now - 2 * DAY, now)).toBe("Since Tuesday");
  expect(sinceWords(now - 30 * DAY, now)).toBe("Since Nov 24");
});
