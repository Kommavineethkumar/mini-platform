import { describe, expect, it } from "vitest";
import { HEALTH_FROM_LABEL, addDays, boardContext, canDeleteUpdate, canEditProject, canPostUpdate, deriveHealth, dueText, filterRows, isDay, isoDay, milestoneErrors, milestonePct, myWork, nextDate, projectPatch, projectStanding, rollupProjects, scopeCounts, sortMilestones, sortRows, summaryMap, tasksOf, totals, updateErrors } from "./projects";
import type { MeWorkspace, OrgTask, Project, ProjectSummary } from "./types";

const TODAY = "2026-11-11";
const ME = "u_me";
const tree: MeWorkspace[] = [
  { id: "acct/ws_eng", name: "Engineering", role: "admin", projects: [{ id: "acct/p_14", name: "Mini 1.4", role: "manager" }, { id: "acct/p_par", name: "Parity", role: "" }] },
  { id: "acct/ws_sup", name: "Support", role: "member", projects: [{ id: "acct/p_desk", name: "Help desk", role: "member" }] },
];
let n = 0;
const task = (o: Partial<OrgTask>): OrgTask => ({ id: `t${++n}`, title: `Task ${n}`, workspaceId: "ws_eng", projectId: "p_14", done: false, assignee: null, due: null, ...o });
const me = "user:u_me" as const;
const assignee = (a: OrgTask["assignee"], assigneeLabel: string | null = null) => ({ assignee: a, assigneeLabel });

describe("dates", () => {
  it("isoDay is the local calendar date and addDays crosses months", () => {
    expect(isoDay(new Date(2026, 0, 5))).toBe("2026-01-05");
    expect(addDays("2026-11-28", 5)).toBe("2026-12-03");
    expect(addDays("2026-03-01", -1)).toBe("2026-02-28");
  });
  it("dueText says how far off a due date is", () => {
    expect(dueText(TODAY, TODAY)).toBe("Due today");
    expect(dueText("2026-11-12", TODAY)).toBe("Due tomorrow");
    expect(dueText("2026-11-10", TODAY)).toBe("1 day overdue");
    expect(dueText("2026-11-08", TODAY)).toBe("3 days overdue");
    expect(dueText("2026-11-15", TODAY)).toBe("Due in 4 days");
    expect(dueText("2026-12-25", TODAY)).toMatch(/^Due /);
  });
});

describe("rollupProjects", () => {
  const tasks = [
    task({ done: true }), task({ done: true }), task({ ...assignee(me, "Me"), due: "2026-11-01" }), // overdue and mine
    task({ ...assignee(me, "Me"), due: "2026-11-13" }), // due soon
    task(assignee(null, "release-bot")),
    task(assignee("bot:u_me/scout", "Scout")),
    task({ blockedBy: ["t1"] }),
    task({ projectId: null }), // Engineering's own board
    task({ workspaceId: "ws_sup", projectId: "p_desk", done: true }),
    task({ workspaceId: "ws_new", projectId: "p_new", scope: { workspace: { id: "ws_new", name: "Design" }, project: { id: "p_new", name: "Brand" } } }),
  ];
  const rows = rollupProjects({ workspaces: tree, tasks, meId: ME, today: TODAY });
  const by = (k: string) => rows.find((r) => r.key === k)!;

  it("counts every task once, in one pass", () => {
    const r = by("p_14");
    expect([r.total, r.done, r.open, r.overdue, r.dueSoon, r.mine, r.mineOpen, r.agents, r.unassigned, r.blocked]).toEqual([7, 2, 5, 1, 1, 2, 2, 2, 1, 1]);
    expect(r.pct).toBe(29);
    expect(r.nextDue).toBe("2026-11-01");
    expect(totals(rows).open + totals(rows).done).toBe(tasks.length);
  });
  it("keeps projects with no tasks, and roles from the tree", () => {
    const p = by("p_par");
    expect(p.total).toBe(0);
    expect(p.roleLabel).toBe("Workspace admin");
    expect(p.member).toBe(false);
    expect(p.manages).toBe(true); // workspace admin manages its projects
    expect(by("p_14").roleLabel).toBe("Project manager");
    expect(by("p_desk").manages).toBe(false);
  });
  it("adds a workspace board row only when it has tasks", () => {
    expect(by("ws:ws_eng").kind).toBe("workspace");
    expect(by("ws:ws_eng").total).toBe(1);
    expect(rows.some((r) => r.key === "ws:ws_sup")).toBe(false);
  });
  it("names boards the tree did not list from the task scope", () => {
    const r = by("p_new");
    expect(r.name).toBe("Brand");
    expect(r.workspaceName).toBe("Design");
    expect(r.roleLabel).toBe("Viewer");
  });
  it("says that somebody who only looks, in the project or in the workspace around it, only looks, and offers no check-in", () => {
    const project = (role?: string) => ({ id: "p_1", slug: "one", name: "One", ...(role ? { role } : {}) });
    const row = (ws: string | undefined, role?: string, orgAdmin = false) =>
      rollupProjects({ workspaces: [{ id: "ws_1", slug: "one", name: "One", ...(ws ? { role: ws } : {}), projects: [project(role)] }] as unknown as MeWorkspace[], tasks: [], meId: ME, today: TODAY, orgAdmin, orgRole: orgAdmin ? "admin" : "member" }).find((x) => x.key === "p_1")!;
    const say = (r: ReturnType<typeof row>) => [r.roleLabel, canPostUpdate(r, "member")];
    expect([row("viewer", "viewer"), row("viewer"), row("member", "viewer"), row("viewer", "member")].map(say))
      .toEqual([["Project viewer", false], ["Viewer", false], ["Project viewer", false], ["Project viewer", false]]);
    expect([row("viewer", "manager"), row("admin", "viewer"), row("viewer", "viewer", true), row("member", "member")].map(say))
      .toEqual([["Project manager", true], ["Project member", true], ["Project member", true], ["Project member", true]]);
  });
  it("uses the portal's own health and target date when sent", () => {
    const extra = new Map<string, Project>([["p_par", { id: "p_par", slug: "parity", name: "Parity", health: "at_risk", targetDate: "2026-12-01", description: "Feature parity" }]]);
    const r = rollupProjects({ workspaces: tree, tasks: [], meId: ME, today: TODAY, extra }).find((x) => x.key === "p_par")!;
    expect([r.health, r.healthFrom, r.targetDate, r.description]).toEqual(["at_risk", "portal", "2026-12-01", "Feature parity"]);
    const s = rollupProjects({ workspaces: tree, tasks: [], meId: ME, today: TODAY, extra: new Map([["p_par", { id: "p_par", slug: "p", name: "P", status: "nonsense" }]]) }).find((x) => x.key === "p_par")!;
    expect(s.healthFrom).toBe("tasks");
  });
});

describe("deriveHealth", () => {
  it("is on track with nothing open or nothing late", () => {
    expect(deriveHealth({ open: 0, overdue: 0 }, TODAY)).toBe("on_track");
    expect(deriveHealth({ open: 10, overdue: 0 }, TODAY)).toBe("on_track");
  });
  it("is at risk with some overdue work or a target date this week", () => {
    expect(deriveHealth({ open: 10, overdue: 1 }, TODAY)).toBe("at_risk");
    expect(deriveHealth({ open: 10, overdue: 0, targetDate: "2026-11-15" }, TODAY)).toBe("at_risk");
  });
  it("is off track past the target date or with a quarter overdue", () => {
    expect(deriveHealth({ open: 4, overdue: 1 }, TODAY)).toBe("off_track");
    expect(deriveHealth({ open: 100, overdue: 5 }, TODAY)).toBe("off_track");
    expect(deriveHealth({ open: 2, overdue: 0, targetDate: "2026-11-01" }, TODAY)).toBe("off_track");
  });
});

describe("filter and sort", () => {
  const rows = rollupProjects({ workspaces: tree, tasks: [task({ due: "2026-01-01" }), task({ projectId: "p_par" })], meId: ME, today: TODAY });
  it("needs attention first, then by name", () => {
    expect(sortRows(rows)[0].key).toBe("p_14");
    expect(sortRows(rows, "name").map((r) => r.name)).toEqual(["Mini 1.4", "Parity", "Help desk"]);
  });
  it("filters by scope, workspace and words", () => {
    expect(filterRows(rows, { scope: "mine" }).map((r) => r.key)).toEqual(["p_14", "p_desk"]);
    expect(filterRows(rows, { scope: "attention" }).map((r) => r.key)).toEqual(["p_14"]);
    expect(filterRows(rows, { workspace: "acct/ws_sup" }).map((r) => r.key)).toEqual(["p_desk"]);
    expect(filterRows(rows, { q: "engin" }).length).toBe(2);
  });
});

describe("where a project stands, in a line", () => {
  it("says the status and the target date, and only a project still going on can be late", () => {
    const say = (status: string | null, targetDate?: string) => projectStanding({ status, targetDate }, "2026-06-10");
    expect(say("active", "2030-02-01")).toEqual({ text: expect.stringMatching(/^Active · Target .*2030/), late: false });
    expect(say("at_risk", "2026-06-01")).toEqual({ text: expect.stringMatching(/^At risk · Target .*, passed$/), late: true });
    expect(say("completed", "2026-06-01")).toEqual({ text: "Completed", late: false });
    expect(say(null, "2030-02-01").text).toMatch(/^Target /);
    // Neither known: nothing is made up.
    for (const status of [null, "someday"]) expect(say(status)).toEqual({ text: "", late: false });
  });
});

describe("projects that are closed", () => {
  const extra = new Map<string, Project>([
    ["p_14", { id: "p_14", slug: "a", name: "Mini 1.4", status: "archived", targetDate: "2026-06-01" }],
    ["p_par", { id: "p_par", slug: "b", name: "Parity", status: "completed", targetDate: "2026-06-01" }],
    ["p_desk", { id: "p_desk", slug: "c", name: "Help desk", status: "active", targetDate: "2026-06-01", lead: { id: "u_ana", name: "Ana Reyes" } as never }],
  ]);
  const rows = rollupProjects({ workspaces: tree, meId: ME, today: TODAY, extra, tasks: [
    task({ due: "2026-01-01", assignee: me }), task({ due: "2026-01-01" }), task({ projectId: "p_par", due: "2026-01-01" }), task({ projectId: "p_desk", workspaceId: "ws_sup" }),
  ] });
  it("leaves closed projects out of the figures, out of what is overdue and out of what needs attention", () => {
    expect(totals(rows)).toEqual({ projects: 3, open: 1, done: 0, overdue: 0, mineOpen: 0, attention: 1 });
    expect(filterRows(rows, { scope: "attention" }).map((r) => r.key)).toEqual(["p_desk"]);
    expect(filterRows(rows, { scope: "overdue" })).toEqual([]);
    expect(sortRows(rows)[0]?.key).toBe("p_desk");
  });
  it("counts numbers in names as a person does", () => {
    const named = (names: string[]) => names.map((name) => ({ ...rows[0]!, name, workspaceName: "One" }));
    expect(sortRows(named(["Sprint 10", "Sprint 100", "Sprint 2", "Sprint 1"]), "name").map((r) => r.name)).toEqual(["Sprint 1", "Sprint 2", "Sprint 10", "Sprint 100"]);
    expect(sortMilestones(["Phase 10", "Phase 9"].map((title) => ({ title, status: "open", dueDate: null }))).map((m) => m.title)).toEqual(["Phase 9", "Phase 10"]);
  });
  it("counts what each chip would show under the same search and workspace", () => {
    expect(scopeCounts(rows, {})).toEqual({ all: 3, mine: 2, attention: 1, overdue: 0 });
    expect(scopeCounts(rows, { workspace: "ws_sup" })).toEqual({ all: 1, mine: 1, attention: 1, overdue: 0 });
    expect(scopeCounts(rows, { q: "parity" })).toEqual({ all: 1, mine: 0, attention: 0, overdue: 0 });
  });
  it("puts the soonest date first, whichever kind it is, and closed or undated projects last", () => {
    const dated = rollupProjects({ workspaces: tree, meId: ME, today: TODAY, extra: new Map<string, Project>([
      ["p_14", { id: "p_14", slug: "a", name: "Mini 1.4", targetDate: "2027-03-01" }],
      ["p_par", { id: "p_par", slug: "b", name: "Parity", status: "completed", targetDate: "2026-01-01" }],
      ["p_desk", { id: "p_desk", slug: "c", name: "Help desk", targetDate: "2026-12-01" }],
    ]), tasks: [task({ due: "2026-11-20" }), task({ due: "2026-11-30" })] });
    expect(sortRows(dated, "date").map((r) => [r.key, nextDate(r)])).toEqual([["p_14", "2026-11-20"], ["p_desk", "2026-12-01"], ["p_par", null]]);
  });
  it("finds a project by its lead, whose name is on the card", () => {
    expect(filterRows(rows, { q: "ana reyes" }).map((r) => r.key)).toEqual(["p_desk"]);
  });
});

describe("myWork and tasksOf", () => {
  const tasks = [
    task({ assignee: me, due: "2026-11-20" }), task({ assignee: me, due: "2026-11-02" }), task({ assignee: me, updatedAt: 5 }), task({ assignee: me, updatedAt: 9 }),
    task({ assignee: me, done: true }), task({ assignee: "user:u_other" }), task({ assignee: "bot:u_me/scout" }), task({ assignee: "user:u_me@other.test" }), task({ assignee: me, due: "2026-11-12", projectId: null }),
  ];
  it("counts open work and lists the soonest due first, undated by most recent change", () => {
    const w = myWork(tasks, ME, TODAY);
    expect([w.open, w.overdue, w.dueSoon]).toEqual([5, 1, 1]);
    expect(w.next.map((t) => t.due ?? t.updatedAt)).toEqual(["2026-11-02", "2026-11-12", "2026-11-20", 9, 5]);
  });
  it("tasksOf splits project boards from the workspace board", () => {
    expect(tasksOf({ projectId: null, workspaceId: "ws_eng" }, tasks).length).toBe(1);
    expect(tasksOf({ projectId: "p_14", workspaceId: "ws_eng" }, tasks).length).toBe(8);
  });
});

describe("migration 9: server summaries, check-ins and direct health", () => {
  const sum = (id: string, o: Partial<ProjectSummary> = {}): ProjectSummary => ({
    project: { id, slug: id, name: id, status: "active", targetDate: "2026-12-20", leadUserId: "u_lead" }, lead: { id: "acct/u_lead", name: "Lee" }, memberCount: 4,
    tasks: { total: 10, open: 6, done: 4, overdue: 0, blocked: 1, byColumn: [] }, milestones: { open: 2, closed: 1, nextDue: "2026-11-20" }, latestUpdate: null, ...o,
  });
  it("takes counts, lead and milestones from the server summary", () => {
    const r = rollupProjects({ workspaces: tree, tasks: [], meId: ME, today: TODAY, summaries: summaryMap([sum("p_14")]) }).find((x) => x.key === "p_14")!;
    expect([r.total, r.open, r.done, r.blocked, r.pct, r.countsFrom]).toEqual([10, 6, 4, 1, 40, "server"]);
    expect([r.leadUserId, r.leadName, r.memberCount, r.milestonesOpen, r.nextMilestone, r.status, r.targetDate]).toEqual(["u_lead", "Lee", 4, 2, "2026-11-20", "active", "2026-12-20"]);
  });
  it("prefers a manager's direct health, then the latest check-in, then the tasks", () => {
    const update = { id: "pu1", health: "off_track", body: "Slipping", createdAt: 1 };
    const fromCheckin = rollupProjects({ workspaces: tree, tasks: [], meId: ME, today: TODAY, summaries: summaryMap([sum("p_14", { latestUpdate: update })]) }).find((x) => x.key === "p_14")!;
    expect([fromCheckin.health, fromCheckin.healthFrom]).toEqual(["off_track", "checkin"]);
    const direct = sum("p_14", { latestUpdate: update, project: { id: "p_14", slug: "x", name: "x", health: "on_track" } });
    const r = rollupProjects({ workspaces: tree, tasks: [], meId: ME, today: TODAY, summaries: summaryMap([direct]) }).find((x) => x.key === "p_14")!;
    expect([r.health, r.healthFrom, HEALTH_FROM_LABEL[r.healthFrom]]).toEqual(["on_track", "portal", "Set by a project manager"]);
  });
  it("builds a PATCH body of only what changed", () => {
    const before = { description: "Old", status: "active" as const, health: null, targetDate: "2026-12-01", leadUserId: "u1" };
    expect(projectPatch(before, { description: "Old", status: "active", health: "", targetDate: "2026-12-01", leadUserId: "u1" })).toEqual({});
    expect(projectPatch(before, { description: " ", status: "paused", health: "at_risk", targetDate: "", leadUserId: "" })).toEqual({ description: null, status: "paused", health: "at_risk", targetDate: null, leadUserId: null });
    expect(projectPatch({ ...before, health: "off_track" }, { description: "Old", status: "active", health: "", targetDate: "2026-12-01", leadUserId: "u1" })).toEqual({ health: null });
  });
  it("checks check-ins, milestones and dates before the server does", () => {
    expect(updateErrors({ health: "on_track", title: "", body: "Shipped the beta" })).toEqual({});
    expect(Object.keys(updateErrors({ health: "great", title: "x".repeat(201), body: " " })).sort()).toEqual(["body", "health", "title"]);
    expect(milestoneErrors({ title: "Beta", dueDate: "2026-02-30" }).dueDate).toBeTruthy();
    expect(milestoneErrors({ title: "", dueDate: "" }).title).toBeTruthy();
    expect(isDay("2028-02-29")).toBe(true);
    expect(isDay("2026-13-01")).toBe(false);
  });
  it("orders milestones and measures their progress", () => {
    const m = (title: string, dueDate: string | null, status = "open") => ({ title, dueDate, status });
    expect(sortMilestones([m("c", "2026-01-01", "closed"), m("u", null), m("b", "2026-12-01"), m("a", "2026-11-20"), m("d", "2026-06-01", "closed")]).map((x) => x.title)).toEqual(["a", "b", "u", "d", "c"]);
    expect(milestonePct({ doneTasks: 3, totalTasks: 4 })).toBe(75);
    expect(milestonePct({ doneTasks: 0, totalTasks: 0 })).toBe(0);
  });
  it("lets managers edit, members post, authors delete, and keeps guests strictly read-only (owner decision 1)", () => {
    const row = { kind: "project" as const, member: true, manages: false };
    expect(canEditProject(row)).toBe(false);
    expect(canEditProject({ ...row, manages: true })).toBe(true);
    expect(canPostUpdate(row, "member")).toBe(true);
    expect(canPostUpdate(row, "guest")).toBe(false);
    expect(canDeleteUpdate({ author: { id: "acct/u_me", name: "Me" } }, ME, row)).toBe(true);
    expect(canDeleteUpdate({ author: { id: "u_x", name: "X" } }, ME, row)).toBe(false);

    const guestRows = rollupProjects({ workspaces: tree, tasks: [], meId: ME, today: TODAY, orgRole: "guest" });
    for (const gr of guestRows) {
      expect(gr.manages).toBe(false);
      expect(gr.roleLabel).toBe("Guest");
      expect(canEditProject(gr)).toBe(false);
      expect(canPostUpdate(gr, "guest")).toBe(false);
    }
  });
  it("opens the board in the project's own workspace (owner decision 2)", () => {
    expect(boardContext("acct_1", "acct_1/org_b", "acct_1/ws_b", "p_1")).toEqual({ account: "acct_1", org: "org_b", workspace: "acct_1/ws_b", project: "p_1" });
    expect(boardContext("acct_1", "org_b", "ws_b")).toEqual({ account: "acct_1", org: "org_b", workspace: "acct_1/ws_b" });
  });
});
