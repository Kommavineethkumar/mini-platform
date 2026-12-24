// What is between the reader and one teammate: whose tasks count, who gave them, their order, and the projects both are in.
import { describe, expect, it } from "vitest";
import { betweenTasks, betweenWords, pairPlaces, sharedProjects, sharedWords } from "./personWork";
import type { MeWorkspace, OrgTask } from "./types";

const today = "2026-12-24";
const task = (id: string, o: Record<string, unknown> = {}) => ({
  id, title: id, workspaceId: "ws_1", projectId: "p1", assignee: "user:ben", scope: { workspace: { id: "ws_1", name: "Eng" }, project: { id: "p1", name: "Launch" } }, ...o,
}) as unknown as OrgTask;
const ids = (tasks: OrgTask[]) => betweenTasks(tasks, "acct/me", "ben", today).map((r) => r.task.id);

describe("betweenTasks", () => {
  it("keeps the teammate's open tasks and what they gave the reader, and says who gave each", () => {
    const rows = betweenTasks([
      task("a", { assignedBy: "user:me" }), task("b", { assignee: "user:me", assignedBy: "user:ben" }), task("c", { assignedBy: "user:cal" }), task("d"),
      task("done", { done: true }), task("mine", { assignee: "user:me" }), task("cals", { assignee: "user:cal", assignedBy: "user:ben" }), task("free", { assignee: null }),
    ], "acct/me", "ben", today);
    expect(rows.map((r) => [r.task.id, r.gave])).toEqual([["a", "you"], ["b", "them"], ["c", undefined], ["d", undefined]]);
  });

  it("does not take a bot, or the same id on another portal, for the person", () => {
    expect(ids([task("bot", { assignee: "bot:ben/scout" }), task("far", { assignee: "user:ben@other.example" })])).toEqual([]);
    expect(betweenTasks([task("x", { assignedBy: "user:me@other.example" })], "me", "ben", today)[0]).not.toHaveProperty("gave");
  });

  it("puts what is late first, then by due date, then what has no date", () => {
    const tasks = [task("none"), task("later", { due: "2027-02-01" }), task("late", { due: "2026-12-20" }), task("soon", { due: "2026-12-25" }), task("later still", { due: "2026-12-01" })];
    expect(ids(tasks)).toEqual(["later still", "late", "soon", "later", "none"]);
    const rows = betweenTasks(tasks, "me", "ben", today);
    expect(rows.map((r) => r.late)).toEqual([true, true, false, false, false]);
    expect(rows[2]?.due).toBe("Due tomorrow");
    expect(betweenWords(rows)).toBe("5 open, 2 overdue");
    expect(betweenWords(rows.slice(2))).toBe("3 open");
    expect(betweenWords([])).toBe("");
  });

  it("reads fields that are not what they should be as absent", () => {
    const [row] = betweenTasks([task("x", { title: " ", due: "soon", assignedBy: { id: "me" }, scope: { project: { name: { a: 1 } } } })], "me", "ben", today);
    expect(row).toMatchObject({ title: "Untitled task", place: "", due: "", late: false });
    expect(row).not.toHaveProperty("gave");
    expect(betweenTasks([task("y", { due: "2026-99-99" })], "me", "ben", today)[0]?.due).toBe("");
    expect(ids([task("z", { assignee: 7 }), task("", {})])).toEqual([]);
  });

  it("has nothing between a person and themselves", () => {
    expect(betweenTasks([task("a")], "ben", "acct/ben", today)).toEqual([]);
  });
});

describe("the projects both are in", () => {
  const ws = (id: string, role: string | null, ...names: string[]) => ({ id: `acct/${id}`, name: id, role, projects: names.map((name) => ({ id: name, name, role: null })) }) as unknown as MeWorkspace;
  const ben = { teams: [{ workspaceId: "w1", name: "One", role: "member", lead: false }, { workspaceId: "w3", name: "Three", role: "member", lead: false }] };

  it("are those of the workspaces both are members of, and no guess about the rest", () => {
    expect(sharedProjects([ws("w1", "member", "Search", "Launch"), ws("w2", "member", "Payroll")], ben)).toEqual(["Launch", "Search"]);
    // An admin sees w3 without being in it.
    expect(sharedProjects([ws("w3", null, "Secret")], ben)).toEqual([]);
    expect(sharedProjects([ws("w1", "member", "Search")], {})).toEqual([]);
  });

  it("come first where only some places are asked, with their projects", () => {
    const at = (id: string, workspaceId?: string) => ({ place: workspaceId ? { kind: "project" as const, id, workspaceId } : { kind: "workspace" as const, id }, name: id });
    const places = [at("w2"), at("p2", "w2"), at("w1"), at("p1", "w1")];
    expect(pairPlaces(places, ben).map((p) => p.name)).toEqual(["w1", "p1", "w2", "p2"]);
    expect(pairPlaces(places, {})).toEqual(places);
  });

  it("are said in one sentence", () => {
    expect(sharedWords([])).toBe("");
    expect(sharedWords(["A"])).toBe("You are both in A.");
    expect(sharedWords(["A", "B", "C"])).toBe("You are both in A, B and C.");
    expect(sharedWords(["A", "B", "C", "D"])).toBe("You are both in A, B, C and 1 more project.");
    expect(sharedWords(["A", "B", "C", "D", "E"])).toBe("You are both in A, B, C and 2 more projects.");
  });
});
