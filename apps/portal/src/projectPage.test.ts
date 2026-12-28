// What a project's Home says before anything is drawn: how it stands, who is on it, what was asked for, what was settled, and the apps
// that are shared here. Rooms are written by teammates' Minis, older ones too, so every one is read with something wrong in it.
import { describe, expect, it } from "vitest";
import { ASK_ID, askValue } from "@mini/types/whoToAsk";
import { pollKey, pollPickId, pollPickValue, pollValue } from "@mini/types/teamPolls";
import { outcomeId } from "../../schedule/src/cameOfIt";
import { comingUp, pointsOf } from "./comingUp";
import { madeApps } from "./madeApps";
import { boardDecides, decidedRows, type DecidedInput } from "./projectDecided";
import { peopleRows, peopleSub, topicsIn, type PeopleInput } from "./projectPeople";
import { anyFree, columnsIn, requestRows, requestsIn } from "./projectRequests";
import { requestKey, requestOf } from "../../teamboard/src/forms";
import { isEmptyProject, projectStand, type StandInput } from "./projectStand";
import type { ProjectRow } from "./projects";
import type { Milestone, OrgTask } from "./types";

const DAY = 86_400_000, NOW = new Date(2026, 11, 24, 12).getTime(), TODAY = "2026-12-24";
const row = (o: Partial<ProjectRow> = {}) => ({ kind: "project", key: "p1", projectId: "p1", workspaceId: "ws1", name: "Launch", status: "active", total: 8, open: 5, done: 3, overdue: 0, health: "on_track", healthFrom: "tasks", milestonesOpen: 1, milestonesClosed: 0, manages: false, member: true, latestUpdate: { createdAt: NOW - DAY }, ...o }) as unknown as ProjectRow;
const stone = (o: object = {}) => ({ id: "m1", title: "Beta", projectId: "p1", status: "open", dueDate: "2026-12-28", totalTasks: 8, doneTasks: 3, ...o }) as Milestone;
const task = (id: string, o: object = {}) => ({ id, title: id, projectId: "p1", column: "todo", done: false, labels: [], ...o }) as unknown as OrgTask;
const entry = (id: string, value: unknown, by = "u_asha", at = NOW) => ({ id, value, by, seq: 1, at });

describe("how it stands", () => {
  const stand = (o: Partial<StandInput> = {}) => projectStand({ row: row(), known: true, milestones: [stone()], today: TODAY, now: NOW, mayWrite: true, role: "member", ...o });
  const words = (o?: Partial<StandInput>) => stand(o).parts.map((p) => p.words);

  it("is one state, what is done, and the next milestone", () => {
    expect(stand()).toMatchObject({ state: { label: "On track", kind: "ok" }, empty: null, act: null });
    expect(words()).toEqual(["3 of 8 tasks done", "Next: Beta, 3 of 8 done, due in 4 days"]);
    // The next one is the open one that is due first, and one with no task in it has no share.
    expect(words({ milestones: [stone({ id: "m2", title: "Later", dueDate: "2027-01-20" }), stone({ totalTasks: 0, doneTasks: 0 }), stone({ id: "m0", status: "closed", dueDate: "2026-12-01" })] })[1]).toBe("Next: Beta, due in 4 days");
  });
  it("offers one thing at most: the late tasks, else a check-in when it has been quiet, and only to whoever may", () => {
    expect(stand({ row: row({ overdue: 2 }) })).toMatchObject({ act: "late" });
    expect(words({ row: row({ overdue: 2 }) })).toContain("2 late");
    const quiet = row({ manages: true, latestUpdate: { createdAt: NOW - 9 * DAY } as never });
    expect(stand({ row: quiet, role: "admin" }).act).toBe("checkin");
    expect(stand({ row: { ...quiet, manages: false, member: false }, role: "viewer" }).act).toBeNull();
    expect(stand({ row: row({ status: "completed", overdue: 2 }) })).toMatchObject({ state: { label: "Completed" }, act: null });
    expect(stand({ row: row({ status: "paused", overdue: 2 }) }).act).toBeNull();
  });
  it("says what to do first in a project with nothing in it, and does not offer it to whoever may only look", () => {
    const fresh = row({ total: 0, open: 0, done: 0, milestonesOpen: 0, latestUpdate: null });
    expect(stand({ row: fresh, milestones: [] })).toMatchObject({ state: null, parts: [], empty: "Nothing is planned here yet. Start with the first task.", act: "start" });
    expect(stand({ row: fresh, milestones: [], mayWrite: false })).toMatchObject({ empty: "Nothing is planned here yet.", act: null });
    // What is not known is not nothing.
    expect(isEmptyProject(fresh, false)).toBe(false);
    expect(stand({ row: fresh, known: false, milestones: null })).toMatchObject({ state: null, parts: [], empty: null, act: null });
  });
});

describe("people", () => {
  const input = (o: Partial<PeopleInput> = {}): PeopleInput => ({
    members: [{ userId: "u_ben", name: "Ben", role: "member" }, { userId: "u_asha", name: "Asha", role: "manager" }, { userId: "u_cat", name: "Cat", role: "viewer" }] as never,
    lead: { id: "acc/u_asha", name: "Asha" }, topics: [], said: new Map(), away: [], people: ["asha", "ben", "cat", "dev"].map((n) => ({ userId: `u_${n}`, name: `${n[0]?.toUpperCase()}${n.slice(1)}` })), me: "u_ben", workspace: "ws1", now: new Date(NOW), ...o,
  });
  it("starts with who leads, then who is away, with until when and who covers", () => {
    const away = [{ id: "a1", userId: "u_cat", name: "Cat", from: "2026-12-23", until: "2026-12-28", fromNoon: false, untilNoon: false, note: "", cover: { userId: "u_ben", name: "Ben" } }];
    const got = peopleRows(input({ away }));
    expect(got.map((r) => [r.name, r.about, r.away, r.me])).toEqual([["Asha", "Lead", false, false], ["Cat", "Can view", true, false], ["Ben", "", false, true]]);
    expect(got[1]?.now).toMatch(/^Away until .+\. You cover\.?$/);
    expect(peopleSub(got)).toBe("3 · 1 away");
  });
  it("says who to ask about what, also of somebody who is not on the project, but not of one who left", () => {
    const list = askValue([{ id: "topic-aaaa1111", topic: "Billing", who: { id: "u_dev", name: "Dev" } }, { id: "topic-bbbb2222", topic: "Contracts", who: { id: "u_gone", name: "Gone" } }], "Asha");
    const topics = topicsIn([entry(ASK_ID, list), entry(ASK_ID, { v: 1, topics: "x" }), entry("nonsense", null)]);
    expect(topics).toHaveLength(2);
    expect(peopleRows(input({ topics })).map((r) => [r.name, r.about])).toEqual([["Asha", "Lead"], ["Dev", "Ask about Billing"], ["Ben", ""], ["Cat", "Can view"]]);
  });
  it("still names the lead where the list of members is not this person's to read", () => {
    expect(peopleRows(input({ members: null })).map((r) => [r.name, r.about])).toEqual([["Asha", "Lead"]]);
  });
});

describe("requests waiting", () => {
  const mark = (id: string, by = "u_vic", at = NOW - 3 * DAY) => entry(requestKey(id), requestOf(id, "u_vic", { id: "form.1", name: "Design request" }, at), by, at);
  const board = columnsIn({ board: { columns: [{ id: "todo", name: "To do" }, { id: "doing", name: "Doing" }, { id: "done", name: "Done" }, 7] } });
  const asked = (id: string, o: object = {}) => task(id, { createdBy: { id: "u_vic", name: "Vic" }, ...o });
  it("reads the board's columns, whatever stands there", () => {
    expect(board).toEqual({ columns: [{ id: "todo", name: "To do" }, { id: "doing", name: "Doing" }, { id: "done", name: "Done" }], done: "done" });
    expect([null, 4, { board: { columns: "x" } }].map((x) => columnsIn(x).columns)).toEqual([[], [], []]);
  });
  it("lists what nobody has, the longest wait first, and nothing that only claims to be asked for", () => {
    const requests = requestsIn([mark("r1"), mark("r2", "u_vic", NOW - 5 * DAY), mark("r3"), mark("r4"), mark("r5"), mark("r6", "u_mal"), entry(requestKey("r7"), null)]);
    const tasks = [asked("r1"), asked("r2"), asked("r3", { assignee: "user:u_ben", assigneeLabel: "Ben" }), asked("r4", { column: "doing" }), asked("r5", { done: true, column: "done" }), asked("r6"), asked("r7")];
    const got = requestRows(requests, tasks, board, "p1", NOW);
    expect(got.map((r) => r.task.id)).toEqual(["r2", "r1"]);
    expect(got[0]?.line).toBe("Vic asked with Design request");
    expect([anyFree(requests, tasks, "p1"), anyFree(requests, [asked("r3", { assignee: "user:u_ben" })], "p1"), anyFree(requestsIn([]), tasks, "p1")]).toEqual([true, false, false]);
  });
});

describe("decided", () => {
  const q = { id: "a", by: "u_ben", asked: NOW - 2 * DAY, question: { text: "Where do we launch?", answers: ["Oslo", "Lima"], several: false } };
  const poll = (closed: number) => [{ ...entry(pollPickId(q, "u_1"), pollPickValue(q, [1]), "u_1"), at: q.asked + 1 }, { ...entry(pollKey("a", "u_ben"), pollValue({ ...q, byName: "Ben", closed: { people: 1 } }), "u_ben"), at: closed }];
  const start = NOW - 3 * DAY, meeting = { events: [entry("e1", { title: "Launch review", kind: "meeting", start, end: start + 36e5, host: { id: "u_asha", name: "Asha" }, attendees: [] })], talk: [entry(outcomeId("p~aaaaaaaa~u_asha", start), { event: "e1", start, of: start, text: "Ship in two steps", at: start + 36e5, name: "Asha" })] };
  const input = (o: Partial<DecidedInput> = {}): DecidedInput => ({ events: null, talk: null, asked: null, items: null, board: null, names: new Map([["u_ben", "Ben Ito"]]), now: NOW, ...o });

  it("is one list of what was settled, each with where, who and when, the latest first", () => {
    const got = decidedRows(input({ ...meeting, asked: poll(NOW - DAY) }), []);
    expect(got.map((r) => [r.text, r.line, r.thing.opens.by])).toEqual([["Lima", "Where do we launch? · Ben Ito", "poll"], ["Ship in two steps", "Launch review · Asha", "view"]]);
  });
  it("goes back two weeks, and does not let a clock that is far ahead stay on top", () => {
    expect(decidedRows(input({ asked: poll(NOW - 15 * DAY) }), [])).toEqual([]);
    expect(decidedRows(input({ asked: poll(NOW + 3 * DAY) }), [])).toEqual([]);
  });
  it("names who wrote a decision on the board only when it was one from the start", () => {
    const at = NOW - DAY, tasks = [task("t1", { title: "Yearly plans only", labels: ["decision"], createdAt: at, createdBy: { id: "u_asha", name: "Asha" } }), task("t2", { title: "Blue", labels: ["decision"], createdAt: at - DAY, createdBy: { id: "u_asha", name: "Asha" } })];
    const board = { board: { columns: [{ id: "todo" }, { id: "done" }] }, tasks: [{ id: "t1", title: "Yearly plans only", column: "done", updatedAt: at, labels: ["decision"] }, { id: "t2", title: "Blue", column: "done", updatedAt: at, labels: ["decision"] }] };
    expect(boardDecides(tasks)).toBe(true);
    expect(boardDecides([task("t3")])).toBe(false);
    expect(decidedRows(input({ board }), tasks).map((r) => [r.text, r.line]).sort()).toEqual([["Blue", "Board"], ["Yearly plans only", "Board · Asha"]]);
  });
});

describe("coming up", () => {
  const place = { kind: "project" as const, id: "p1", workspaceId: "ws1" };
  it("has the tasks that are due, not what is late, done or far", () => {
    const tasks = [task("late", { due: "2026-12-20" }), task("soon", { due: "2026-12-26", assigneeLabel: "Ben" }), task("free", { due: "2026-12-25" }), task("done", { due: "2026-12-25", done: true }), task("far", { due: "2027-03-01" })];
    expect(comingUp({ place, projects: [], milestones: null, events: null, tasks, today: TODAY }).map((r) => [r.title, r.line, r.opens.to])).toEqual([["free", "Task due · nobody has it", "task"], ["soon", "Task due · Ben", "task"]]);
  });
  it("has no points for an event the team's list does not have, as one that only its owner sees", () => {
    expect(pointsOf([], [entry("p~aaaaaaaa~u_asha", { event: "me:e1", text: "Private" })], { id: "me:e1", day: TODAY })).toEqual([]);
  });
});

describe("apps shared here", () => {
  const sha = "a".repeat(64), made = (o: object = {}) => ({ v: 1, name: "Room booker", by: "Ben", version: sha, sum: sha, pieces: 1, number: 2, ...o });
  const read = (entries: ReturnType<typeof entry>[], o: object = {}) => madeApps({ entries, catalog: null, project: "p1", me: "u_asha", listed: new Set(), ...o });
  it("lists what teammates show from Builder, under the name of whoever wrote it, once", () => {
    const got = read([
      entry("app~booker~u_ben", made({ question: "Is the calendar clear?" }), "u_ben"), entry("app~mine~u_asha", made({ name: "Notes wall" }), "u_asha", NOW - DAY),
      entry("app~forged~u_ben", made(), "u_mal"), entry("app~change~u_ben", made({ of: "app~booker~u_asha" }), "u_ben"), entry("app~old~u_ben", null, "u_ben"), entry("say~x", made(), "u_ben"),
    ]);
    expect(got.map((a) => [a.name, a.line, a.opens])).toEqual([["Room booker", "Ben shows this: Is the calendar clear?", { to: "builder", key: "app~booker~u_ben" }], ["Notes wall", "You show this to the team", { to: "builder", key: "app~mine~u_asha" }]]);
    expect(read([entry("app~booker~u_ben", made(), "u_ben")], { listed: new Set(["app~booker~u_ben"]) })).toEqual([]);
  });
  it("adds the ones in the Library that are shared with this project, not the workspace's", () => {
    const catalog = [{ packageId: "app.team.stock", name: "Stock", description: "What is left", scopeKind: "project", scopeId: "acc/p1" }, { packageId: "app.team.all", name: "All", description: null, scopeKind: "workspace", scopeId: "ws1" }, { packageId: "app.team.other", name: "Other", description: null, scopeKind: "project", scopeId: "p2" }];
    expect(read([], { catalog }).map((a) => [a.name, a.line, a.opens])).toEqual([["Stock", "What is left", { to: "library", app: "app.team.stock" }]]);
  });
});
