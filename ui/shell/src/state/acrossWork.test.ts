// The list of "Your work across workspaces": what is read of each place, one row for one piece of work, the workspace on each, and its order.
import { describe, expect, it } from "vitest";
import type { ContextsTree, OrgNotification } from "@mini/types";
import { clock } from "./acrossDay";
import { WORK_MAX, moreWork, placeIn, readBoardTasks, readOrgTasks, readRecords, rowWords, say, unreadWords, workElsewhere, workRows, type WorkInput, type WorkRecord, type WorkTask } from "./acrossWork";
import { group, toItems } from "./inboxLogic";

// Thursday 24 December 2026, 11:20.
const NOW = new Date(2026, 11, 24, 11, 20).getTime(), TODAY = "2026-12-24";
const tree = { active: { workspace: "local:me" }, local: [{ id: "local:me", name: "Personal" }], accounts: [{ id: "acc", portalUrl: "", user: { id: "u", email: "", name: "Ana" }, orgs: [
  { id: "org", name: "Acme", role: "member", workspaces: [{ id: "acc/ws", name: "Design", role: "member", projects: [{ id: "acc/p1", name: "Launch", role: "member" }] }] },
  { id: "org2", name: "Beta", role: "member", workspaces: [{ id: "acc/ws2", name: "Beta team", role: "member", projects: [] }] },
] }] } as unknown as ContextsTree;
const HOME = { workspace: "local:me" }, DESIGN = { account: "acc", org: "org", workspace: "acc/ws" };
const task = (id: string, day: string | null, context: object = DESIGN, at = 0): WorkTask => ({ id, title: id, day, at, context: context as never });
const record = (id: string, day: string, more: Partial<WorkRecord> = {}): WorkRecord => ({ id, title: id, day, time: "", detail: "", appId: "com.acme.visits", appName: "Visits", view: "main", params: { id }, context: DESIGN, ...more });
const given = (id: string, more: object = {}) => ({ id: `n-${id}`, kind: "task_assigned", assignee: "user:u", taskId: id, title: id, sender: "Ben", body: "", createdAt: NOW - 60_000, readAt: null, workspaceId: "ws", projectId: null, ...more }) as unknown as OrgNotification;
const asks = (...n: OrgNotification[]) => group(tree, toItems("acc", "org", "Acme", n), NOW).filter((g) => g.id === "yours").flatMap((g) => g.items);
const list = (i: Partial<WorkInput>) => workRows({ tree, active: HOME, asks: [], tasks: [], records: [], now: NOW, today: TODAY, ...i });

describe("what a place said", () => {
  it("a Portal's tasks: open ones, with the workspace and project they are in, and words cut to one line", () => {
    const at = (more: object = {}) => ({ id: "t1", title: "Fix\n\u202eit", due: TODAY, done: false, updatedAt: 7, scope: { workspace: { id: "ws" }, project: null }, ...more });
    expect(readOrgTasks({ tasks: [at(), at({ id: "t2", due: "soon", scope: { workspace: { id: "ws" }, project: { id: "p1" } } }), at({ id: "t3", done: true }), at({ id: "" }), at({ id: "t4", scope: null }), 7] }, "acc", "org")).toEqual([
      { id: "t1", title: "Fix it", day: TODAY, at: 7, context: DESIGN },
      { id: "t2", title: "Fix it", day: null, at: 7, context: { ...DESIGN, project: "p1" } },
    ]);
    for (const bad of [null, {}, { tasks: "x" }]) expect(readOrgTasks(bad, "acc", "org")).toBe("failed");
  });
  it("a personal Board's tasks: what Board calls done is left out, and so is one that may be done", () => {
    const t = (id: string, columnId?: string) => ({ id, title: id, due: null, columnId }), columns = [{ id: "todo" }, { id: "review" }, { id: "done" }];
    const ids = (out: unknown) => { const got = readBoardTasks(out, HOME); return typeof got === "string" ? got : got.map((x) => x.id); };
    const tasks = [t("a", "todo"), t("b", "review"), t("c", "done"), t("d")];
    expect(ids({ board: { columns }, tasks })).toEqual(["a", "b"]);
    expect(ids({ board: { columns, doneColumn: "review" }, tasks })).toEqual(["a", "c"]);
    expect(ids({ tasks })).toEqual([]);
    expect(ids({ board: { columns }, tasks: [t("a", "todo"), { ...t("shows how", "todo"), starter: true }] })).toEqual(["a"]);
    expect(ids({})).toBe("failed");
  });
  it("an app's dates: all of them in a personal workspace, in a team's only what is the person's, and nothing that is over", () => {
    const d = (id: string, day: string, more: object = {}) => ({ id, title: id, day, open: { view: "day", params: { id } }, ...more });
    const out = { dates: [d("mine", TODAY, { yours: true, time: "14:00" }), d("theirs", TODAY), d("over", "2026-12-20", { yours: true }), d("on now", "2026-12-20", { until: "2026-12-26", yours: true })] };
    const ids = (team: boolean) => { const got = readRecords(out, { id: "com.acme.visits", name: "Visits" }, DESIGN, TODAY, team); return typeof got === "string" ? got : got.map((r) => `${r.id} ${r.day}`); };
    expect(ids(true)).toEqual([`mine ${TODAY}`, `on now ${TODAY}`]);
    expect(ids(false)).toEqual([`mine ${TODAY}`, `theirs ${TODAY}`, `on now ${TODAY}`]);
    expect(readRecords("no", { id: "a", name: "A" }, DESIGN, TODAY, true)).toBe("failed");
  });
  it("what did not answer keeps what it said, and says so", () => {
    const first = say(undefined, [1, 2]);
    expect(say(first, "failed")).toEqual({ rows: [1, 2], ok: false });
    expect(say(undefined, "failed")).toEqual({ rows: [], ok: false });
    expect(say(first, "none")).toEqual({ rows: [], ok: true });
  });
});

describe("where a row belongs", () => {
  it("is the workspace, with its project, and only one the person has", () => {
    expect(placeIn(tree, HOME, { ...DESIGN, project: "p1" })).toMatchObject({ name: "Launch in Design", elsewhere: true });
    expect(placeIn(tree, DESIGN, DESIGN)).toMatchObject({ name: "Design", elsewhere: false });
    expect(placeIn(tree, HOME, { ...DESIGN, workspace: "acc/gone" })).toBeNull();
    expect(placeIn(tree, HOME, { ...DESIGN, project: "gone" })).toBeNull();
    expect(list({ tasks: [task("t", TODAY, { ...DESIGN, workspace: "acc/gone" })], records: [record("r", TODAY, { context: { workspace: "local:gone" } })] }).rows).toEqual([]);
  });
  it("is worth showing only with something in another workspace", () => {
    expect(workElsewhere(list({ tasks: [task("t", TODAY, HOME)] }).rows)).toBe(false);
    expect(workElsewhere(list({ tasks: [task("t", TODAY, HOME), task("u", TODAY)] }).rows)).toBe(true);
    expect(workElsewhere(list({ active: DESIGN, tasks: [task("u", TODAY)] }).rows)).toBe(false);
  });
});

describe("one list", () => {
  it("what waits on the person first, then by day, then what has no day with the newest first", () => {
    const got = list({
      asks: asks(given("asked")),
      tasks: [task("old", null, DESIGN, 1), task("new", null, DESIGN, 9), task("friday", "2026-12-25"), task("late", "2026-12-20", HOME), task("today", TODAY)],
      records: [record("visit", TODAY, { time: "09:00" }), record("tomorrow", "2026-12-25", { time: "08:00" })],
    }).rows;
    expect(got.map((r) => r.title)).toEqual(["asked", "late", "visit", "today", "tomorrow", "friday", "new", "old"]);
    expect(got.map((r) => r.late)).toEqual([false, true, false, false, false, false, false, false]);
    expect(got.find((r) => r.title === "visit")).toMatchObject({ kind: "record", from: "Visits", when: `Today, ${clock(Date.parse(`${TODAY}T09:00`))}` });
    expect(got[1]?.place.name).toBe("Personal");
  });
  it("a task somebody also asks about is one row, with the task's day", () => {
    const { rows } = list({ asks: asks(given("t1")), tasks: [task("t1", "2026-12-20"), task("t1", TODAY, HOME)] });
    expect(rows.map((r) => [r.kind, r.taskId, r.late])).toEqual([["ask", "t1", true], ["task", "t1", false]]); // a personal board's task of the same id is another task
  });
  it("what belongs to no workspace of the person says whose it is", () => {
    const [r] = list({ asks: asks({ ...given("x"), kind: "app_review", packageId: "com.acme.app", taskId: undefined, workspaceId: null } as never) }).rows;
    expect(r?.place).toMatchObject({ context: null, elsewhere: true });
    expect(r?.place.name).toContain("Acme");
  });
  it("is cut at its most, and says how many are left out", () => {
    const got = list({ tasks: Array.from({ length: WORK_MAX + 3 }, (_, i) => task(`t${i}`, TODAY)) });
    expect([got.rows.length, got.more]).toEqual([WORK_MAX, 3]);
    expect([moreWork(1), moreWork(3)]).toEqual(["And 1 more, in its own workspace", "And 3 more, in their own workspaces"]);
  });
  it("is said in whole sentences to a screen reader", () => {
    const [ask, late] = list({ asks: asks(given("Plan the visit")), tasks: [task("Send notes", "2026-12-20", HOME)] }).rows;
    expect(ask && rowWords(ask)).toMatch(/^Ben assigned you Plan the visit\. .+\. Design$/);
    expect(late && rowWords(late)).toMatch(/^Send notes\. Task\. .+, late\. Personal$/);
    expect(unreadWords([])).toBe("");
    expect(unreadWords(["Acme"])).toBe("Tasks and requests in Acme couldn't be read just now.");
    expect(unreadWords(["Acme", "Beta", "Acme"])).toBe("Tasks and requests in Acme and Beta couldn't be read just now.");
    expect(unreadWords(["A", "B", "C", "D"])).toBe("Tasks and requests in A, B and 2 more couldn't be read just now.");
  });
});
