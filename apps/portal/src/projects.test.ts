import { describe, expect, it } from "vitest";
import { addDays, deriveHealth, dueText, filterRows, isoDay, myWork, rollupProjects, sortRows, tasksOf, totals } from "./projects";
import type { MeWorkspace, OrgTask, Project } from "./types";

const TODAY = "2026-11-11";
const ME = "u_me";
const tree: MeWorkspace[] = [
  { id: "acct/ws_eng", name: "Engineering", role: "admin", projects: [{ id: "acct/p_14", name: "Mini 1.4", role: "manager" }, { id: "acct/p_par", name: "Parity", role: "" }] },
  { id: "acct/ws_sup", name: "Support", role: "member", projects: [{ id: "acct/p_desk", name: "Help desk", role: "member" }] },
];
let n = 0;
const task = (o: Partial<OrgTask>): OrgTask => ({ id: `t${++n}`, title: `Task ${n}`, workspaceId: "ws_eng", projectId: "p_14", done: false, assignee: null, due: null, ...o });
const me = { kind: "user" as const, id: ME, name: "Me" };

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
    task({ done: true }), task({ done: true }), task({ assignee: me, due: "2026-11-01" }), // overdue and mine
    task({ assignee: me, due: "2026-11-13" }), // due soon
    task({ assignee: { kind: "agent", name: "release-bot" } }),
    task({ blockedBy: ["t1"] }),
    task({ projectId: null }), // Engineering's own board
    task({ workspaceId: "ws_sup", projectId: "p_desk", done: true }),
    task({ workspaceId: "ws_new", projectId: "p_new", scope: { workspace: { id: "ws_new", name: "Design" }, project: { id: "p_new", name: "Brand" } } }),
  ];
  const rows = rollupProjects({ workspaces: tree, tasks, meId: ME, today: TODAY });
  const by = (k: string) => rows.find((r) => r.key === k)!;

  it("counts every task once, in one pass", () => {
    const r = by("p_14");
    expect([r.total, r.done, r.open, r.overdue, r.dueSoon, r.mine, r.mineOpen, r.agents, r.unassigned, r.blocked]).toEqual([6, 2, 4, 1, 1, 2, 2, 1, 1, 1]);
    expect(r.pct).toBe(33);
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
    expect(sortRows(rows)[0]!.key).toBe("p_14");
    expect(sortRows(rows, "name").map((r) => r.name)).toEqual(["Mini 1.4", "Parity", "Help desk"]);
  });
  it("filters by scope, workspace and words", () => {
    expect(filterRows(rows, { scope: "mine" }).map((r) => r.key)).toEqual(["p_14", "p_desk"]);
    expect(filterRows(rows, { scope: "attention" }).map((r) => r.key)).toEqual(["p_14"]);
    expect(filterRows(rows, { workspace: "acct/ws_sup" }).map((r) => r.key)).toEqual(["p_desk"]);
    expect(filterRows(rows, { q: "engin" }).length).toBe(2);
  });
});

describe("myWork and tasksOf", () => {
  const tasks = [
    task({ assignee: me, due: "2026-11-20" }), task({ assignee: me, due: "2026-11-02" }), task({ assignee: me, updatedAt: 5 }), task({ assignee: me, updatedAt: 9 }),
    task({ assignee: me, done: true }), task({ assignee: { kind: "user", id: "u_other" } }), task({ assignee: { kind: "user", id: "acct/u_me" }, due: "2026-11-12", projectId: null }),
  ];
  it("counts open work and lists the soonest due first, undated by most recent change", () => {
    const w = myWork(tasks, ME, TODAY);
    expect([w.open, w.overdue, w.dueSoon]).toEqual([5, 1, 1]);
    expect(w.next.map((t) => t.due ?? t.updatedAt)).toEqual(["2026-11-02", "2026-11-12", "2026-11-20", 9, 5]);
  });
  it("tasksOf splits project boards from the workspace board", () => {
    expect(tasksOf({ projectId: null, workspaceId: "ws_eng" }, tasks).length).toBe(1);
    expect(tasksOf({ projectId: "p_14", workspaceId: "ws_eng" }, tasks).length).toBe(6);
  });
});
