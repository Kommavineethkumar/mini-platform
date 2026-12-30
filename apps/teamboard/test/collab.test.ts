// Multi-member Team board logic: search, quick triage filters, table sorting, undo, shortcuts, live events and snapshots.
import { describe, expect, it } from "vitest";
import { explain, groupByColumn } from "../src/core";
import type { Board, Column, FieldDef, Person, Task } from "../src/core";
import { filterPersonal } from "../src/personal";
import { applyQuick, blockedByServer, isBlocked, isDueSoon, isOverdue, matchesQuick, openBlockers, quickCounts, searchTasks, toggleQuick } from "../src/triage";
import { nextSort, parsePrefs, prefsKey, sortTasks } from "../src/table";
import { UNDO_MS, moveAnnouncement, planUndo, undoAnnouncement, undoLive, undoMessage } from "../src/undo";
import { isTyping, keyIntent, stepIndex } from "../src/keys";
import { liveHit } from "../src/live";
import { SNAPSHOT_MAX_BYTES, buildSnapshot, describeFilter, secretPaths, snapshotError, snapshotTitle } from "../src/snapshot";

const columns: Column[] = [{ id: "todo", name: "To do" }, { id: "doing", name: "Doing" }, { id: "review", name: "Review" }, { id: "done", name: "Done" }];
const today = "2026-11-10";
let seq = 0;
function task(p: Partial<Task> & { title: string }): Task {
  seq++;
  return { id: `t${seq}`, boardId: "b", workspaceId: "w", projectId: null, notes: "", column: "todo", order: seq, assignee: null, assigneeLabel: null, due: null, labels: [], fields: {}, createdBy: { id: "u", name: "U" }, via: null, createdAt: seq, updatedAt: seq, commentCount: 0, ...p };
}
const user = (id: string, name: string) => ({ assignee: `user:${id}` as const, assigneeLabel: name });
const agent = (name: string) => ({ assignee: null, assigneeLabel: name });

const sample = (): Task[] => [
  task({ title: "Fix login redirect", notes: "Users bounce back to the sign-in page", labels: ["bug"], ...user("u1", "Priya Raman"), due: "2026-11-08", column: "doing" }),
  task({ title: "Write release notes", notes: "For 1.4", labels: ["docs"], ...agent("Docs agent"), due: "2026-11-11", column: "todo" }),
  task({ title: "Upgrade database", labels: ["blocked"], ...user("u2", "Rahul Mehta"), due: "2026-11-20", column: "doing" }),
  task({ title: "Ship the pricing page", blocked: true, due: "2026-11-13", column: "review" }),
  task({ title: "Plan offsite", blockedBy: [{ id: "x", title: "Book venue", done: true }], due: "2026-11-01", column: "done" }),
  task({ title: "Audit logs", blockedBy: [{ id: "y", title: "Retention policy", done: false }], column: "todo" }),
];

describe("search", () => {
  it("matches title, notes, labels and the assignee's name, every word, any case", () => {
    const t = sample();
    const titles = (q: string) => searchTasks(t, q).map((x) => x.title);
    expect(titles("LOGIN")).toEqual(["Fix login redirect"]);
    expect(titles("sign-in page")).toEqual(["Fix login redirect"]); // notes
    expect(titles("docs")).toEqual(["Write release notes"]); // label
    expect(titles("rahul")).toEqual(["Upgrade database"]); // assignee
    expect(titles("docs agent")).toEqual(["Write release notes"]); // agent assignee
    expect(titles("priya login")).toEqual(["Fix login redirect"]); // all words
    expect(titles("priya pricing")).toEqual([]);
    expect(titles("   ")).toHaveLength(t.length);
  });
  it("is the same search on an organisation board and on a personal one", () => {
    const t = sample();
    expect(searchTasks(t, "release").map((x) => x.id)).toEqual(filterPersonal(t, { q: "release" }).map((x) => x.id));
  });
  it("stays fast on 500 tasks", () => {
    const many = Array.from({ length: 500 }, (_, i) => task({ title: `Task ${i} about ${i % 7 ? "billing" : "search"}`, notes: "x".repeat(200), labels: [`l${i % 9}`] }));
    searchTasks(many, "warm");
    const t0 = performance.now();
    const hits = searchTasks(many, "search task");
    expect(performance.now() - t0).toBeLessThan(150);
    expect(hits.length).toBeGreaterThan(0);
  });
});

describe("quick triage filters", () => {
  it("overdue and due soon are about open tasks and real dates", () => {
    expect(isOverdue({ due: "2026-11-09" }, today)).toBe(true);
    expect(isOverdue({ due: "2026-11-10" }, today)).toBe(false);
    expect(isOverdue({ due: null }, today)).toBe(false);
    expect(isDueSoon({ due: "2026-11-10" }, today)).toBe(true);
    expect(isDueSoon({ due: "2026-11-13" }, today)).toBe(true);
    expect(isDueSoon({ due: "2026-11-14" }, today)).toBe(false);
    expect(isDueSoon({ due: "2026-11-09" }, today)).toBe(false);
  });
  it("filters overdue, due soon and blocked, leaving out the done column", () => {
    const t = sample();
    const ids = (q: Parameters<typeof applyQuick>[1]) => applyQuick(t, q, today, "done").map((x) => x.title);
    expect(ids(["overdue"])).toEqual(["Fix login redirect"]); // "Plan offsite" is overdue but done
    expect(ids(["soon"])).toEqual(["Write release notes", "Ship the pricing page"]);
    expect(ids(["blocked"])).toEqual(["Upgrade database", "Ship the pricing page", "Audit logs"]);
    expect(ids(["overdue", "blocked"])).toEqual(["Fix login redirect", "Upgrade database", "Ship the pricing page", "Audit logs"]);
    expect(ids([])).toHaveLength(t.length);
    expect(matchesQuick(t[4], "overdue", today)).toBe(true); // without a done column it is just overdue
  });
  it("counts each filter", () => {
    expect(quickCounts(sample(), today, "done")).toEqual({ overdue: 1, soon: 2, blocked: 3 });
  });
  it("toggles filters on and off", () => {
    expect(toggleQuick([], "blocked")).toEqual(["blocked"]);
    expect(toggleQuick(["blocked", "soon"], "blocked")).toEqual(["soon"]);
  });
  it("tolerates tasks from portals that send no blocked data", () => {
    const old = task({ title: "Plain" });
    expect("blocked" in old || "blockedBy" in old).toBe(false);
    expect(isBlocked(old)).toBe(false);
    expect(blockedByServer(old)).toBe(false);
    expect(openBlockers(old)).toEqual([]);
  });
  it("blocked comes from the flag, an open blocker or a blocked label; finished blockers do not count", () => {
    expect(isBlocked(task({ title: "a", blocked: true }))).toBe(true);
    expect(isBlocked(task({ title: "b", blockedBy: [{ id: "1", title: "x" }] }))).toBe(true);
    expect(isBlocked(task({ title: "c", blockedBy: [{ id: "1", title: "x", done: true }] }))).toBe(false);
    expect(isBlocked(task({ title: "d", labels: ["Blocked"] }))).toBe(true);
    expect(blockedByServer(task({ title: "e", labels: ["blocked"] }))).toBe(false); // the label already says it
  });
});

describe("table sorting", () => {
  const defs: FieldDef[] = [
    { id: "prio", name: "Priority", type: "select", options: [{ id: "low", label: "Low", color: "gray" }, { id: "high", label: "High", color: "red" }, { id: "urgent", label: "Urgent", color: "red" }] },
    { id: "pts", name: "Points", type: "number" },
  ];
  const people: Person[] = [];
  const ctx = { columns, defs, people };
  const rows = (): Task[] => [
    task({ title: "b task", column: "doing", ...user("u2", "Rahul Mehta"), due: "2026-11-12", fields: { prio: "high", pts: 8 }, order: 0 }),
    task({ title: "A task", column: "todo", ...user("u1", "Priya Raman"), due: "2026-11-05", fields: { prio: "urgent", pts: 2 }, order: 0 }),
    task({ title: "c task", column: "done", assignee: null, due: null, fields: { prio: "low" }, order: 0 }),
    task({ title: "d task", column: "todo", ...agent("Bot"), due: "2026-11-30", fields: { pts: 10 }, order: 1 }),
  ];
  const titles = (t: Task[]) => t.map((x) => x.title);
  it("defaults to the board's own order", () => {
    expect(titles(sortTasks(rows(), null, ctx))).toEqual(["A task", "d task", "b task", "c task"]);
  });
  it("sorts by title, ignoring case", () => {
    expect(titles(sortTasks(rows(), { key: "title", dir: "asc" }, ctx))).toEqual(["A task", "b task", "c task", "d task"]);
    expect(titles(sortTasks(rows(), { key: "title", dir: "desc" }, ctx))).toEqual(["d task", "c task", "b task", "A task"]);
  });
  it("sorts by status in column order", () => {
    expect(titles(sortTasks(rows(), { key: "column", dir: "desc" }, ctx))).toEqual(["c task", "b task", "A task", "d task"]);
  });
  it("sorts by assignee and by due date, empty values last either way", () => {
    expect(titles(sortTasks(rows(), { key: "assignee", dir: "asc" }, ctx))).toEqual(["d task", "A task", "b task", "c task"]); // Bot, Priya, Rahul, nobody
    expect(titles(sortTasks(rows(), { key: "due", dir: "asc" }, ctx))).toEqual(["A task", "b task", "d task", "c task"]);
    expect(titles(sortTasks(rows(), { key: "due", dir: "desc" }, ctx))).toEqual(["d task", "b task", "A task", "c task"]);
  });
  it("sorts by a select in option order and by a number as a number", () => {
    expect(titles(sortTasks(rows(), { key: "field:prio", dir: "desc" }, ctx))).toEqual(["A task", "b task", "c task", "d task"]);
    expect(titles(sortTasks(rows(), { key: "field:pts", dir: "asc" }, ctx))).toEqual(["A task", "b task", "d task", "c task"]); // 2, 8, 10, none
  });
  it("ignores a key for a field that is gone", () => {
    expect(titles(sortTasks(rows(), { key: "field:nope", dir: "asc" }, ctx))).toEqual(["A task", "d task", "b task", "c task"]);
  });
  it("a header click cycles ascending, descending, off", () => {
    let s = nextSort(null, "due");
    expect(s).toEqual({ key: "due", dir: "asc" });
    s = nextSort(s, "due");
    expect(s).toEqual({ key: "due", dir: "desc" });
    expect(nextSort(s, "due")).toBeNull();
    expect(nextSort(s, "title")).toEqual({ key: "title", dir: "asc" });
  });
  it("remembers the view per board and reads a bad value as the board", () => {
    expect(prefsKey({ project: "acct/prj_1" })).toBe("teamboard.view.prj_1");
    expect(prefsKey({})).toBe("teamboard.view.workspace");
    expect(parsePrefs({ view: "table", sort: { key: "due", dir: "desc" } })).toEqual({ view: "table", sort: { key: "due", dir: "desc" } });
    expect(parsePrefs({ view: "kanban", sort: { key: "due", dir: "sideways" } })).toEqual({ view: "board", sort: null });
    expect(parsePrefs(null)).toEqual({ view: "board", sort: null });
    expect(parsePrefs("table")).toEqual({ view: "board", sort: null });
  });
});

describe("undo a move", () => {
  const base = (): Task[] => [
    task({ title: "one", column: "todo", order: 0 }), task({ title: "two", column: "todo", order: 1 }), task({ title: "three", column: "todo", order: 2 }),
    task({ title: "x", column: "review", order: 0 }), task({ title: "y", column: "review", order: 1 }),
  ];
  it("plans how to put a card back after a move to another column", () => {
    const t = base();
    const two = t[1];
    const u = planUndo(t, columns, two.id, "review", 1, 1000)!;
    expect(u).toMatchObject({ id: two.id, title: "two", fromColumn: "todo", fromName: "To do", fromIndex: 1, toColumn: "review", toName: "Review", toIndex: 1, toCount: 3, expires: 1000 + UNDO_MS });
    expect(undoMessage(u)).toBe("Moved to Review");
    expect(moveAnnouncement(u)).toBe("Moved two to Review, position 2 of 3");
    expect(undoAnnouncement(u)).toBe("Move undone. two is back in To do, position 2");
  });
  it("a move to the end remembers the old position", () => {
    const t = base();
    const u = planUndo(t, columns, t[0].id, "doing", undefined, 0)!;
    expect(u).toMatchObject({ fromIndex: 0, toIndex: 0, toCount: 1 });
  });
  it("a reorder inside a column is undoable and says so; a no-op is not", () => {
    const t = base();
    const u = planUndo(t, columns, t[0].id, "todo", 2, 0)!;
    expect(u).toMatchObject({ fromIndex: 0, toIndex: 2 });
    expect(undoMessage(u)).toBe("Reordered in To do");
    expect(planUndo(t, columns, t[1].id, "todo", 1, 0)).toBeNull();
    expect(planUndo(t, columns, "missing", "todo", 0, 0)).toBeNull();
  });
  it("applying the plan's undo restores the column and index", async () => {
    const { moveLocal } = await import("../src/core");
    const t = base();
    const u = planUndo(t, columns, t[1].id, "review", 0, 0)!;
    const moved = moveLocal(t, t[1].id, "review", 0);
    expect(groupByColumn(columns, moved).review.map((x) => x.title)).toEqual(["two", "x", "y"]);
    const back = moveLocal(moved, u.id, u.fromColumn, u.fromIndex);
    expect(groupByColumn(columns, back).todo.map((x) => x.title)).toEqual(["one", "two", "three"]);
    expect(groupByColumn(columns, back).review.map((x) => x.title)).toEqual(["x", "y"]);
  });
  it("lasts eight seconds", () => {
    const t = base();
    const u = planUndo(t, columns, t[0].id, "doing", undefined, 5000)!;
    expect(UNDO_MS).toBe(8000);
    expect(undoLive(u, 5000 + 7999)).toBe(true);
    expect(undoLive(u, 5000 + 8000)).toBe(false);
    expect(undoLive(null, 0)).toBe(false);
  });
});

describe("keyboard", () => {
  const s = { canWrite: true, canUndo: true };
  const body = { tagName: "BODY" };
  it("maps single keys when nothing is being typed into", () => {
    const k = (key: string, st = s) => keyIntent({ key }, body, st);
    expect([k("/"), k("c"), k("v"), k("j"), k("k"), k("z"), k("?")]).toEqual(["search", "create", "view", "next", "prev", "undo", "help"]);
    expect(k("e")).toBe("edit");
    expect(keyIntent({ key: "e" }, { tagName: "INPUT" }, s)).toBeNull();
    expect(k("x")).toBeNull();
    expect(k("c", { canWrite: false, canUndo: false })).toBeNull();
    expect(k("z", { canWrite: true, canUndo: false })).toBeNull();
  });
  it("stays out of fields, selects, editable regions and modified keys", () => {
    expect(keyIntent({ key: "j" }, { tagName: "INPUT" }, s)).toBeNull();
    expect(keyIntent({ key: "/" }, { tagName: "textarea" }, s)).toBeNull();
    expect(keyIntent({ key: "c" }, { tagName: "SELECT" }, s)).toBeNull();
    expect(keyIntent({ key: "c" }, { tagName: "DIV", isContentEditable: true }, s)).toBeNull();
    expect(keyIntent({ key: "c" }, { tagName: "DIV", getAttribute: (n) => (n === "contenteditable" ? "true" : null) }, s)).toBeNull();
    expect(keyIntent({ key: "c", metaKey: true }, body, s)).toBeNull();
    expect(keyIntent({ key: "z", ctrlKey: true }, body, s)).toBeNull();
    expect(keyIntent({ key: "j", altKey: true }, body, s)).toBeNull();
    expect(isTyping({ tagName: "BUTTON" })).toBe(false);
    expect(isTyping(null)).toBe(false);
  });
  it("steps through the tasks on screen and stops at the ends", () => {
    expect(stepIndex(0, -1, 1)).toBe(-1);
    expect(stepIndex(3, -1, 1)).toBe(0);
    expect(stepIndex(3, -1, -1)).toBe(0);
    expect(stepIndex(3, 0, 1)).toBe(1);
    expect(stepIndex(3, 2, 1)).toBe(2);
    expect(stepIndex(3, 0, -1)).toBe(0);
  });
});

describe("live events", () => {
  const board = { account: "acct", orgId: "org_1", workspaceId: "ws_1", projectId: "prj_1" };
  const wsBoard = { account: "acct", orgId: "org_1", workspaceId: "ws_1" };
  it("reloads for task changes on its own project", () => {
    expect(liveHit({ type: "portal.invalidate", account: "acct", orgId: "org_1", scopes: ["tasks"], workspaceIds: ["ws_1"], projectIds: ["prj_1"] }, board)).toBe(true);
    expect(liveHit({ type: "portal.invalidate", orgId: "org_1", scopes: ["tasks"], workspaceIds: ["ws_1"], projectIds: ["prj_2"] }, board)).toBe(false);
    expect(liveHit({ type: "portal.invalidate", orgId: "org_1", scopes: ["tasks"], workspaceIds: ["ws_2"], projectIds: [] }, board)).toBe(false);
  });
  it("a workspace board follows its workspace; an org-wide list follows everything", () => {
    const ev = { type: "portal.invalidate", orgId: "org_1", scopes: ["tasks"], workspaceIds: ["ws_1"], projectIds: [] };
    expect(liveHit(ev, wsBoard)).toBe(true);
    expect(liveHit({ ...ev, workspaceIds: ["ws_9"] }, wsBoard)).toBe(false);
    expect(liveHit({ ...ev, workspaceIds: ["ws_9"] }, { orgId: "org_1" })).toBe(true);
  });
  it("ignores other scopes, other orgs and other accounts", () => {
    expect(liveHit({ type: "portal.invalidate", orgId: "org_1", scopes: ["members", "catalog"], workspaceIds: ["ws_1"], projectIds: [] }, wsBoard)).toBe(false);
    expect(liveHit({ type: "portal.invalidate", orgId: "org_2", scopes: ["tasks"], workspaceIds: [], projectIds: [] }, wsBoard)).toBe(false);
    expect(liveHit({ type: "portal.invalidate", account: "other", orgId: "org_1", scopes: ["tasks"], workspaceIds: [], projectIds: [] }, wsBoard)).toBe(false);
    expect(liveHit({ type: "theme" }, wsBoard)).toBe(false);
  });
  it("reads single events by action, and refreshes everything on a resync", () => {
    expect(liveHit({ type: "portal.event", orgId: "org_1", action: "task.move", workspaceId: "ws_1", projectId: "prj_1" }, board)).toBe(true);
    expect(liveHit({ type: "portal.event", orgId: "org_1", action: "task.comment", workspaceId: "ws_1", projectId: "prj_1" }, board)).toBe(true);
    expect(liveHit({ type: "portal.event", orgId: "org_1", action: "appconfig.update", workspaceId: "ws_1" }, wsBoard)).toBe(true);
    expect(liveHit({ type: "portal.event", orgId: "org_1", action: "member.role" }, wsBoard)).toBe(false);
    expect(liveHit({ type: "portal.event", orgId: "org_1", action: "task.move", workspaceId: "ws_2" }, wsBoard)).toBe(false);
    expect(liveHit({ type: "portal.resync", orgId: "org_1" }, board)).toBe(true);
  });
});

describe("share a snapshot", () => {
  const brd: Board = {
    id: "board_1", workspace: { id: "ws_1", name: "Engineering" }, project: { id: "prj_1", name: "Mini 1.4" }, columns, fields: [], cardFields: [], template: "software",
  };
  const filter = { who: "everyone" as const, query: "login", quick: ["overdue" as const], field: null };
  it("describes the filters and titles the snapshot", () => {
    expect(describeFilter(filter)).toBe("Overdue, “login”");
    expect(describeFilter({ who: "me", query: "", quick: [], field: { name: "Priority", value: "High" } })).toBe("Assigned to me, Priority: High");
    expect(describeFilter({ who: "everyone", query: "", quick: [], field: null })).toBe("");
    expect(snapshotTitle(brd, filter, 2, 14)).toBe("Engineering · Mini 1.4 board: Overdue, “login” (2 of 14)");
    expect(snapshotTitle(brd, { ...filter, query: "", quick: [] }, 14, 14)).toBe("Engineering · Mini 1.4 board (14 tasks)");
    expect(snapshotTitle(brd, { ...filter, query: "x".repeat(300) }, 1, 1).length).toBeLessThanOrEqual(120);
  });
  it("builds the request the portal expects", () => {
    const shown = sample().slice(0, 2);
    const r = buildSnapshot({ board: brd, workspaceId: "ws_1", projectId: "prj_1", filter, shown, total: 6, view: "table" });
    expect(r.kind).toBe("board");
    expect(r.title).toBe("Engineering · Mini 1.4 board: Overdue, “login” (2 of 6)");
    expect(r.share).toEqual({ workspaceId: "ws_1", projectId: "prj_1" });
    expect(r.body.board).toMatchObject({ id: "board_1", columns, template: "software" });
    expect(r.body.filter).toEqual({ who: "everyone", query: "login", quick: ["overdue"], field: null });
    expect(r.body.counts).toEqual({ shown: 2, total: 6 });
    expect(r.body.view).toBe("table");
    expect(r.body.tasks.map((t) => t.title)).toEqual(["Fix login redirect", "Write release notes"]);
    expect(r.body.tasks[0]).toMatchObject({ notes: "Users bounce back to the sign-in page", column: "doing", labels: ["bug"] });
    expect(JSON.stringify(r)).not.toContain("boardId");
  });
  it("shares with the workspace when the board has no project, and uses the title you typed", () => {
    // Half an emoji is no text, and the portal takes none of a request that holds it.
    const long = { ...sample()[0], notes: `${"a".repeat(1999)}🎉 and more` } as Task, cut = buildSnapshot({ board: brd, workspaceId: "ws_1", filter: { ...filter, query: `${"b".repeat(200)}🎉` }, shown: [long], total: 1 });
    expect(JSON.stringify(cut)).not.toMatch(/\\ud[89ab]/i);
    const r = buildSnapshot({ board: { ...brd, project: null }, workspaceId: "ws_1", filter, shown: [], total: 0, title: "  Standup  " });
    expect(r.share).toEqual({ workspaceId: "ws_1" });
    expect(r.title).toBe("Standup");
  });
  it("leaves notes out on request, and keeps blocked data", () => {
    const shown = [task({ title: "Held", notes: "private", blocked: true, blockedBy: [{ id: "b", title: "Other" }] })];
    const r = buildSnapshot({ board: brd, workspaceId: "ws_1", filter, shown, total: 1, includeNotes: false });
    expect(r.body.tasks[0]).not.toHaveProperty("notes");
    expect(r.body.tasks[0]).toMatchObject({ blocked: true, blockedBy: [{ id: "b", title: "Other" }] });
  });
  it("drops notes when the board is too big, and refuses when it still is", () => {
    const big = Array.from({ length: 200 }, (_, i) => task({ title: `T${i}`, notes: "n".repeat(2500) }));
    const r = buildSnapshot({ board: brd, workspaceId: "ws_1", filter, shown: big, total: 200 });
    expect(new TextEncoder().encode(JSON.stringify(r.body)).length).toBeLessThanOrEqual(SNAPSHOT_MAX_BYTES);
    expect(r.body.tasks[0]).not.toHaveProperty("notes");
    const huge = Array.from({ length: 3000 }, (_, i) => task({ title: `Task number ${i} `.repeat(10), labels: ["a", "b", "c"] }));
    expect(() => buildSnapshot({ board: brd, workspaceId: "ws_1", filter, shown: huge, total: 3000 })).toThrow(/too big/);
  });
  it("does not silently remove notes the sharer explicitly included", () => {
    const shown = Array.from({ length: 200 }, (_, i) => task({ title: `T${i}`, notes: "n".repeat(2500) }));
    const input = { board: brd, workspaceId: "ws_1", filter, shown, total: shown.length };
    expect(() => buildSnapshot({ ...input, includeNotes: true })).toThrow(/uncheck Include task notes/);
    const accepted = buildSnapshot({ ...input, includeNotes: false });
    expect(accepted.body.counts.shown).toBe(shown.length);
    expect(accepted.body.tasks.every(t => !("notes" in t))).toBe(true);
  });
  it("explains a secret_detected refusal by task", () => {
    const shown = sample().slice(0, 2);
    const req = buildSnapshot({ board: brd, workspaceId: "ws_1", filter, shown, total: 6 });
    const err = Object.assign(new Error("invalid_input"), { code: "invalid_input", detail: { reason: "secret_detected", paths: ["body.tasks[1].notes", "title"] } });
    expect(secretPaths(err)).toEqual(["body.tasks[1].notes", "title"]);
    const msg = snapshotError(err, req);
    expect(msg).toContain("“Write release notes” (notes)");
    expect(msg).toContain("the title");
    expect(msg).toMatch(/^Not shared/);
    expect(explain(err)).toContain("looks like a secret");
    expect(explain(err)).toContain("body.tasks[1].notes");
    expect(secretPaths(new Error("x"))).toBeNull();
    expect(snapshotError(Object.assign(new Error("boom"), { code: "timeout" }), req)).toBe("That took too long. Try again.");
  });
});
