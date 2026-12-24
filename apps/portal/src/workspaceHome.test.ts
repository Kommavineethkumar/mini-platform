// The rules of a workspace's Home: which projects it lists and in what order, its own board's next work, and one list of the team's things (workspaceHome.ts).
import { describe, expect, it } from "vitest";
import type { Place } from "./itemDiscussions";
import { rollupProjects } from "./projects";
import type { TeamItem } from "./teamItems";
import type { OrgTask, Project } from "./types";
import { attentionWords, boardWork, ownFirst, projectsHere, projectsIn } from "./workspaceHome";

const TODAY = "2026-12-24";
let n = 0;
const task = (o: Partial<OrgTask>): OrgTask => ({ id: `t${++n}`, title: `Task ${n}`, workspaceId: "ws1", projectId: null, done: false, assignee: null, due: null, columnName: "To do", ...o } as OrgTask);
const names = (l: readonly { name: string }[]) => l.map((r) => r.name);

describe("the projects of a workspace", () => {
  const project = (id: string, role = "") => ({ id: `acct/${id}`, name: id, role });
  const rows = rollupProjects({
    workspaces: [
      { id: "acct/ws1", name: "Design", role: "member", projects: [project("Calm"), project("Late"), project("Old"), project("Done"), project("Risky"), project("Mine", "member")] },
      { id: "acct/ws2", name: "Support", role: "member", projects: [project("Desk")] },
    ],
    tasks: [task({}), task({ projectId: "Late", due: "2026-12-20" }), ...Array.from({ length: 8 }, () => task({ projectId: "Late" })), task({ projectId: "Calm", done: true }), task({ projectId: "Calm", due: "2026-12-26" })],
    meId: "me", today: TODAY,
    extra: new Map([["Old", { status: "archived" }], ["Done", { status: "completed" }], ["Risky", { health: "off_track" }]] as [string, Project][]),
  });

  it("are those going on, without its board, its finished ones and another workspace's, the person's own first", () => {
    expect(names(projectsIn(rows, "acct/ws1"))).toEqual(["Mine", "Calm", "Late", "Risky"]);
    expect(projectsIn(rows, "ws3")).toEqual([]);
  });
  it("say the one fact of the Projects card, what needs attention first", () => {
    const here = projectsHere(projectsIn(rows, "ws1"), TODAY, true);
    expect(here.map((h) => [h.row.name, h.fact.text])).toEqual([["Risky", "Off track"], ["Late", "1 overdue"], ["Calm", "Next task due in 2 days"], ["Mine", "No tasks yet"]]);
    expect(attentionWords(here)).toBe("2 need attention");
    expect(attentionWords(here.slice(1))).toBe("1 needs attention");
    expect(attentionWords(here.slice(2))).toBe("");
  });
  it("say nothing about tasks that could not be read", () => {
    const mine = projectsIn(rows, "ws1").filter((r) => r.name === "Mine");
    expect(projectsHere(mine, TODAY, false)[0]?.fact).toEqual({});
  });
});

describe("the workspace's own board", () => {
  it("has its next open tasks by the rules of a project's Home, and counts what waits for review", () => {
    const tasks = [
      task({ id: "later", due: "2027-01-10" }), task({ id: "mine", assignee: "user:me" }), task({ id: "blocked", assignee: "user:me", blocked: true } as Partial<OrgTask>), task({ id: "late", due: "2026-12-01" }),
      task({ id: "review", columnName: "In review" }), task({ id: "done", done: true }), task({ id: "project", projectId: "p1" }), task({ id: "elsewhere", workspaceId: "ws2" }),
    ];
    const work = boardWork(tasks, "acct/ws1", "acct/me", TODAY);
    expect(work.next.map((x) => x.task.id)).toEqual(["mine", "late", "later", "blocked"]);
    expect([work.total, work.inReview]).toEqual([4, 1]);
    expect(work.next[1]).toMatchObject({ overdue: true, mine: false });
    // The task as the Portal gave it, on no project.
    expect(work.next[0]?.task).toBe(tasks[1]);
  });
  it("shows five and counts all", () => {
    const work = boardWork(Array.from({ length: 7 }, () => task({})), "ws1", "me", TODAY);
    expect([work.next.length, work.total]).toEqual([5, 7]);
  });
});

it("lists what is with me first, then the workspace's own in its order, then its projects' by the newest", () => {
  const ws: Place = { kind: "workspace", id: "ws1" }, p = (id: string): Place => ({ kind: "project", id, workspaceId: "ws1" });
  const row = (id: string, place: Place, at: number, to?: string) => ({ item: { id, place, kept: { by: { id: "x", name: "X" }, at }, ...(to ? { with: { to: { id: to, name: to }, by: { id: "x", name: "X" }, at } } : {}) } as unknown as TeamItem });
  const rows = [row("w-old", ws, 10), row("w-new", ws, 90), row("a", p("p1"), 20), row("mine-old", p("p1"), 5, "me"), row("theirs", p("p1"), 30, "sara"), row("b", p("p2"), 80), row("mine", p("p2"), 50, "me")];
  expect(ownFirst(rows, "me", 1000).map((r) => r.item.id)).toEqual(["mine", "mine-old", "w-old", "w-new", "b", "theirs", "a"]);
});
