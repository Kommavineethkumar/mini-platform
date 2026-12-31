import { type Home, homeOf } from "@mini/types/region";
import { describe, expect, it } from "vitest";
import { shortDay } from "../src/plan";
import {
  agentNames, applyFilter, assigneeFromValue, assigneeInValue, assigneeKind, assigneeName, assigneeValue, bare, isAssignedTo, isBotTask, dayString, dueInfo, explain, groupByColumn, inOrganisation, indexFromY,
  labelKind, moveLocal, parseLabels, resolveAssignee, resolveColumn, scopeBase, serverAssignee, slimTask,
} from "../src/core";
import type { Person, Task } from "../src/core";

const columns = [{ id: "todo", name: "To do" }, { id: "doing", name: "Doing" }, { id: "done", name: "Done" }];
let seq = 0;
function task(p: Partial<Task> & { title: string }): Task {
  seq++;
  return { id: `tsk_${seq}`, boardId: "b", workspaceId: "w", projectId: null, notes: "", column: "todo", order: 0, assignee: null, assigneeLabel: null, due: null, labels: [], fields: {}, createdBy: { id: "u", name: "U" }, via: null, createdAt: seq, updatedAt: seq, commentCount: 0, ...p };
}
const people: Person[] = [
  { id: "u1", name: "Priya Raman", email: "priya@acme.test", role: "admin" },
  { id: "u2", name: "Priya Shah", email: "priya.shah@acme.test", role: "member" },
  { id: "u3", name: "Rahul Mehta", email: "rahul@acme.test", role: "member" },
];

describe("context", () => {
  it("strips account prefixes and finds the board path", () => {
    expect(bare("acct_1/ws_2")).toBe("ws_2");
    expect(bare("ws_2")).toBe("ws_2");
    expect(bare(undefined)).toBe("");
    expect(scopeBase({ account: "a", workspace: "a/ws_1" })).toBe("/workspaces/ws_1");
    expect(scopeBase({ account: "a", workspace: "a/ws_1", project: "a/prj_9" })).toBe("/projects/prj_9");
    expect(scopeBase({ workspace: "local:ws_1" })).toBeNull();
    expect(scopeBase({ account: "a", workspace: "local:ws_1" })).toBeNull();
  });
  it("only organisation workspaces have a board", () => {
    expect(inOrganisation({ account: "a", org: "o", workspace: "a/ws_1" })).toBe(true);
    expect(inOrganisation({ workspace: "local:ws_1" })).toBe(false);
    expect(inOrganisation(undefined)).toBe(false);
  });
});

describe("columns, filters and moves", () => {
  const a = task({ title: "a", column: "todo", order: 0, assignee: "user:u1", assigneeLabel: "P" });
  const b = task({ title: "b", column: "todo", order: 1, assigneeLabel: "Bot" });
  const c = task({ title: "c", column: "doing", order: 0 });
  const all = [b, c, a];

  it("groups by column in order and ignores unknown columns", () => {
    const g = groupByColumn(columns, [...all, task({ title: "ghost", column: "gone" })]);
    expect(g.todo.map((t) => t.title)).toEqual(["a", "b"]);
    expect(g.doing.map((t) => t.title)).toEqual(["c"]);
    expect(g.done).toEqual([]);
    expect(Object.keys(g)).toEqual(["todo", "doing", "done"]);
  });
  it("filters Me and Agents", () => {
    expect(applyFilter(all, "me", "u1").map((t) => t.title)).toEqual(["a"]);
    expect(applyFilter(all, "me", "").map((t) => t.title)).toEqual([]);
    expect(applyFilter(all, "agents", "u1").map((t) => t.title)).toEqual(["b"]);
    expect(applyFilter(all, "everyone", "u1")).toHaveLength(3);
  });
  it("moves like the portal: insert at the index, renumber both columns", () => {
    const m = moveLocal(all, a.id, "doing", 0);
    const g = groupByColumn(columns, m);
    expect(g.doing.map((t) => [t.title, t.order])).toEqual([["a", 0], ["c", 1]]);
    expect(g.todo.map((t) => [t.title, t.order])).toEqual([["b", 0]]);
    expect(moveLocal(all, a.id, "done").find((t) => t.id === a.id)).toMatchObject({ column: "done", order: 0 });
    expect(groupByColumn(columns, moveLocal(all, a.id, "doing", 99)).doing.map((t) => t.title)).toEqual(["c", "a"]);
    // within a column
    expect(groupByColumn(columns, moveLocal(all, a.id, "todo", 1)).todo.map((t) => t.title)).toEqual(["b", "a"]);
    expect(groupByColumn(columns, moveLocal(all, b.id, "todo", 0)).todo.map((t) => t.title)).toEqual(["b", "a"]);
    expect(moveLocal(all, "nope", "doing", 0)).toBe(all);
    expect(all.find((t) => t.id === a.id)!.column).toBe("todo"); // input is not mutated
  });
  it("finds the drop position from the pointer", () => {
    expect(indexFromY([], 10)).toBe(0);
    expect(indexFromY([50, 120, 190], 10)).toBe(0);
    expect(indexFromY([50, 120, 190], 100)).toBe(1);
    expect(indexFromY([50, 120, 190], 400)).toBe(3);
  });
});

describe("assignees and labels", () => {
  it("round-trips the select values", () => {
    expect(assigneeValue({ assignee: null, assigneeLabel: null })).toBe("");
    expect(assigneeValue({ assignee: "user:u1", assigneeLabel: "P" })).toBe("user:u1");
    expect(assigneeValue({ assignee: "bot:u1/b1", assigneeLabel: "Scout" })).toBe("bot:u1/b1");
    expect(assigneeValue({ assignee: null, assigneeLabel: "Release agent" })).toBe("agent:Release agent");
    expect(assigneeFromValue("user:u1")).toBe("user:u1");
    expect(assigneeFromValue("bot:u1/b1")).toBe("bot:u1/b1");
    expect(assigneeFromValue("agent:Release agent")).toEqual({ kind: "agent", name: "Release agent" });
    expect(assigneeFromValue("")).toBeNull();
    expect(assigneeFromValue("agent:")).toBeNull();
    expect(assigneeFromValue("user:u1@other.test")).toBe("user:u1@other.test");
    for (const v of ["user:u1", "bot:u1/b1", "agent:Release agent", ""]) expect(assigneeInValue(assigneeFromValue(v))).toBe(v);
  });
  it("tells people, bots and free-text agents apart", () => {
    const of = (assignee: Task["assignee"], assigneeLabel: string | null = null) => ({ assignee, assigneeLabel });
    expect([of("user:u1", "P"), of("bot:u1/b"), of(null, "Release agent"), of(null)].map(assigneeKind)).toEqual(["user", "bot", "agent", null]);
    expect([of("user:u1", "P"), of("bot:u1/b"), of(null, "Release agent"), of(null)].map(isBotTask)).toEqual([false, true, true, false]);
    expect(isAssignedTo(of("user:u1"), "u1")).toBe(true);
    expect(isAssignedTo(of("user:u1@other.test"), "u1")).toBe(false);
    expect(isAssignedTo(of("bot:u1/b"), "u1")).toBe(false);
    expect(assigneeName(of("bot:u1/b", "Scout"))).toBe("Scout");
    expect(assigneeName(of(null))).toBe("Unassigned");
  });
  it("lists agent names once", () => {
    expect(agentNames([task({ title: "1", assigneeLabel: "B" }), task({ title: "2", assigneeLabel: "A" }), task({ title: "3", assigneeLabel: "B" }), task({ title: "4" }), task({ title: "5", assignee: "bot:u/x", assigneeLabel: "C" })])).toEqual(["A", "B"]);
  });
  it("parses labels", () => {
    expect(parseLabels(" Docs, bug ,, docs ,Agent")).toEqual(["Docs", "bug", "Agent"]);
    expect(parseLabels("")).toEqual([]);
  });
  it("colours well-known labels", () => {
    expect(labelKind("Agent")).toBe("agent");
    expect(labelKind("High risk")).toBe("danger");
    expect(labelKind("waiting")).toBe("warn");
    expect(labelKind("Verified")).toBe("ok");
    expect(labelKind("Docs")).toBe("neutral");
  });
  it("maps the words the portal filters on", () => {
    expect(serverAssignee("Me")).toBe("me");
    expect(serverAssignee("unassigned")).toBe("unassigned");
    expect(serverAssignee("agents")).toBe("bots");
    expect(serverAssignee("Bots")).toBe("bots");
    expect(serverAssignee("mybots")).toBe("mybots");
    expect(serverAssignee("agent: Release agent")).toBe("agent:Release agent");
    expect(serverAssignee("bot:u1/scout")).toBe("bot:u1/scout");
    expect(serverAssignee("user:u1")).toBe("user:u1");
    expect(serverAssignee("Rahul")).toBeUndefined();
    expect(serverAssignee("user:")).toBeUndefined();
  });
  it("resolves what an agent typed", () => {
    expect(resolveAssignee(undefined, people, "u1")).toBeUndefined();
    expect(resolveAssignee(null, people, "u1")).toBeNull();
    expect(resolveAssignee("none", people, "u1")).toBeNull();
    expect(resolveAssignee("Me", people, "u9")).toBe("user:u9");
    expect(resolveAssignee("agent:Bot", people, "u1")).toEqual({ kind: "agent", name: "Bot" });
    expect(resolveAssignee("rahul", people, "u1")).toBe("user:u3");
    expect(resolveAssignee("Rahul Mehta", people, "u1")).toBe("user:u3");
    expect(resolveAssignee("priya.shah@acme.test", people, "u1")).toBe("user:u2");
    expect(resolveAssignee("bot:u1/scout", people, "u1")).toBe("bot:u1/scout");
    expect(resolveAssignee({ kind: "user", id: "u2" }, people, "u1")).toBe("user:u2");
    expect(resolveAssignee({ kind: "agent", name: " Bot " }, people, "u1")).toEqual({ kind: "agent", name: "Bot" });
    expect(() => resolveAssignee({ kind: "user", id: "u2@other.test" }, people, "u1")).toThrow(/not a person's id/);
    expect(() => resolveAssignee("priya", people, "u1")).toThrow(/More than one person/);
    expect(() => resolveAssignee("zed", people, "u1")).toThrow(/nobody called "zed"/);
    expect(() => resolveAssignee("agent:", people, "u1")).toThrow(/Say which agent/);
    expect(() => resolveAssignee(42, people, "u1")).toThrow(/must be a string/);
  });
  it("resolves column names and ids", () => {
    expect(resolveColumn(columns, "Doing")).toBe("doing");
    expect(resolveColumn(columns, "to do")).toBe("todo");
    expect(resolveColumn(columns, "done")).toBe("done");
    expect(resolveColumn(columns, undefined)).toBeUndefined();
    expect(() => resolveColumn(columns, "Review")).toThrow(/Columns: To do, Doing, Done/);
  });
});

describe("due dates", () => {
  const today = "2026-11-18"; // a Wednesday
  it("writes a due date in the person's own order", () => {
    const g = globalThis as { miniHome?: Home }, today = "2026-11-18";
    try {
      g.miniHome = homeOf({ country: "IN" });
      expect([dueInfo("2026-12-25", today)?.label, dueInfo("2027-12-25", today)?.label, shortDay("2026-12-25")]).toEqual(["Due 25 Dec", "Due 25 Dec 2027", "25 Dec"]);
      g.miniHome = homeOf({ country: "US" });
      expect(dueInfo("2026-12-25", today)?.label).toBe("Due Dec 25");
    } finally { delete g.miniHome; }
  });
  it("words relative dates", () => {
    expect(dueInfo("2026-11-18", today)).toEqual({ label: "Due today", tone: "today" });
    expect(dueInfo("2026-11-19", today)).toEqual({ label: "Due tomorrow", tone: "soon" });
    expect(dueInfo("2026-11-16", today)).toEqual({ label: "Overdue 2 days", tone: "overdue" });
    expect(dueInfo("2026-11-20", today)).toEqual({ label: "Due Fri", tone: "soon" });
    expect(dueInfo("2026-12-03", today)).toEqual({ label: "Due Dec 3", tone: "later" });
    // Far enough away that the day alone would be taken for this year's, it has its year.
    expect(dueInfo("2027-11-18", today)).toEqual({ label: "Due Nov 18, 2027", tone: "later" });
    expect(dueInfo("2027-01-05", today)).toEqual({ label: "Due Jan 5", tone: "later" });
    expect(dueInfo(null, today)).toBeNull();
    expect(dueInfo("soon", today)).toBeNull();
  });
  it("crosses month and year ends", () => {
    expect(dueInfo("2027-01-01", "2026-12-31")).toEqual({ label: "Due tomorrow", tone: "soon" });
    expect(dueInfo("2026-02-28", "2026-03-01")).toEqual({ label: "Overdue 1 day", tone: "overdue" });
    expect(dueInfo("2026-02-01", "2026-03-01")).toEqual({ label: "Overdue 4 weeks", tone: "overdue" });
    expect(dueInfo("2020-01-01", "2026-11-07")).toEqual({ label: "Overdue 83 months", tone: "overdue" });
  });
  it("formats a local day", () => {
    expect(dayString(new Date(2026, 0, 5))).toBe("2026-01-05");
  });
});

describe("what agents see", () => {
  it("shows names, not ids, and trims long notes", () => {
    const t = task({ title: "T", column: "doing", notes: "x".repeat(700), assignee: "user:u1", assigneeLabel: "Priya", labels: ["Docs"], commentCount: 2, createdBy: { id: "u2", name: "Rahul" } });
    const s = slimTask(t, columns);
    expect(s).toMatchObject({ id: t.id, title: "T", column: "Doing", columnId: "doing", assignee: "Priya", labels: ["Docs"], comments: 2, createdBy: "Rahul" });
    expect(s.notes!.length).toBe(601);
    expect(slimTask(task({ title: "N" }), columns).notes).toBeUndefined();
    expect(slimTask(task({ title: "A", assigneeLabel: "Bot" }), columns).assignee).toBe("agent:Bot");
    expect(slimTask(task({ title: "B", assignee: "bot:u1/scout", assigneeLabel: "Scout" }), columns).assignee).toBe("bot:u1/scout");
  });
});

describe("explain", () => {
  it("keeps the portal's words and words the rest", () => {
    expect(explain({ code: "network_error", message: "Could not reach the Mini host at http://127.0.0.1:1. Load failed" })).toBe("Mini did not answer. Wait a moment and try again.");
    expect(explain({ code: "forbidden", message: "Only the creator can do that." })).toBe("Only the creator can do that.");
    expect(explain({ code: "forbidden", message: "forbidden" })).toMatch(/view this board but not change it/);
    expect(explain({ code: "capability_not_granted", message: "x" })).toMatch(/not allowed to reach/);
    expect(explain({ code: "not_found", message: "Not found." })).toMatch(/no longer exists/);
    expect(explain({ code: "not_found", message: "Task not found." })).toMatch(/may have been deleted/);
    expect(explain({ code: "invalid_input", message: "This board has no column 'c_9f'. Columns: todo, done." })).toBe("That column is no longer on this board. Pick another one.");
    expect(explain({ code: "invalid_input", message: "This board has no field 'f_1'." })).toContain("no longer on this board");
    expect(explain({ code: "network_error", message: "x" })).toMatch(/could not be reached/);
    expect(explain(new Error("plain"))).toBe("plain");
    expect(explain({})).toBeTruthy();
  });
});
