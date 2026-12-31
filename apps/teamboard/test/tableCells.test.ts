// The table as a spreadsheet, without a page: words into cells and back, the clipboard, columns, sorts, groups, totals and keys.
import { describe, expect, it } from "vitest";
import type { FieldDef, Task } from "../src/core";
import { nextSort, parsePrefs, sortTasks } from "../src/table";
import { changesOf, fromCells, pasteCells, readCell, readNumber, readWhen, toCells, withSet, backOf, patchFor, cellText, type CellFacts } from "../src/tableCells";
import { TITLE, allColumns, alsoSort, chosenColumns, groupRows, moveColumn, readSetup, stepColumn, tidy, totalOf, type GridColumn } from "../src/tableSetup";
import { moveTo } from "../src/tableKeys";
import { isPlain, readView, showingKey, tableShowing, takeView, viewProblem, type BoardFacts, type Showing } from "../src/savedViews";

const task = (id: string, o: Partial<Task> = {}): Task => ({ id, title: `Task ${id}`, order: 0, boardId: "b", workspaceId: "w", projectId: null, column: "todo", notes: "", assignee: null, assigneeLabel: null, due: null, labels: [], fields: {}, createdBy: { id: "u", name: "U" }, via: null, createdAt: 1, updatedAt: 1, commentCount: 0, ...o });
const points: FieldDef = { id: "points", name: "Points", type: "number", min: 0, max: 100 }, size: FieldDef = { id: "size", name: "Size", type: "select", required: true, options: [{ id: "s", label: "Small", color: "blue" }, { id: "l", label: "Large", color: "red" }] };
const area: FieldDef = { id: "area", name: "Area", type: "multiselect", options: [{ id: "web", label: "Web", color: "blue" }, { id: "api", label: "API", color: "red" }] }, ok: FieldDef = { id: "ok", name: "Ready", type: "checkbox" };
const defs = [points, size, area, ok], today = "2026-12-26";
const facts: CellFacts = { columns: [{ id: "todo", name: "To do" }, { id: "done", name: "Done" }], people: [{ id: "ana", name: "Ana Lima", email: "ana@x.test", role: "member" }, { id: "bo", name: "Bo Chen", email: "bo@x.test", role: "member" }], milestones: [{ id: "m1", title: "Beta", dueDate: null, status: "open" }], agents: ["Writer"], meId: "ana", today };
const all = allColumns({ defs, who: true, milestones: true, labels: true }), col = (k: string): GridColumn => (k === "title" ? TITLE : all.find((c) => c.key === k)) as GridColumn;
const set = (k: string, text: string) => { const r = readCell(col(k), text, facts); return "set" in r ? r.set : r.why; };

describe("words into cells", () => {
  it("reads each kind of value, and says why it cannot", () => {
    expect(set("title", "  New\n name ")).toEqual({ title: "New name" });
    expect(set("column", "done")).toEqual({ column: "done" });
    expect(set("column", "Later")).toMatch(/no column called “Later”/);
    expect([set("assignee", "bo"), set("assignee", "me"), set("assignee", "writer"), set("assignee", "")]).toEqual([{ assignee: "user:bo" }, { assignee: "user:ana" }, { assignee: "agent:Writer" }, { assignee: "" }]);
    expect(set("assignee", "Zed")).toMatch(/nobody called “Zed”/);
    expect(set("milestone", "beta")).toEqual({ milestoneId: "m1" });
    expect(set("labels", "Docs, bug, docs")).toEqual({ labels: ["Docs", "bug"] });
    expect(set("field:points", "1,5")).toEqual({ fields: { points: 1.5 } });
    expect(set("field:points", "101")).toBe("Points is from 0 to 100.");
    expect(set("field:size", "")).toMatch(/cannot be empty/);
    expect(set("field:area", "api, Web")).toEqual({ fields: { area: ["web", "api"] } });
    expect([set("field:ok", "yes"), set("field:ok", "")]).toEqual([{ fields: { ok: true } }, { fields: { ok: null } }]);
  });
  it("reads days as written and as said, the person's own way round", () => {
    expect(["2027-01-05", "5 Jan 2027", "tomorrow"].map((w) => readWhen(w, { today }))).toEqual(["2027-01-05", "2027-01-05", "2026-12-27"]);
    expect([readWhen("3/4/2027", { today }), readWhen("3/4/2027", { today, dayFirst: true }), readWhen("soon", { today })]).toEqual(["2027-03-04", "2027-04-03", null]);
  });
  it("reads numbers as spreadsheets write them", () => expect(["1,234.5", "1 234", "12%", "$40", "-3", "1,234", "x1", ""].map(readNumber)).toEqual([1234.5, 1234, 12, 40, -3, 1234, null, null]));
  it("gives back what a cell says", () => {
    const t = task("a", { labels: ["Docs"], fields: { points: 3, size: "l", area: ["web", "api"], ok: true }, assignee: "user:bo" as Task["assignee"], assigneeLabel: "Bo Chen", milestoneId: "m1", due: "2027-01-05" });
    for (const c of [TITLE, ...all]) { const r = readCell(c, cellText(c, t, facts), facts); expect("set" in r && changesOf(t, r.set), c.key).toBeNull(); }
  });
});

it("knows what changes, what puts it back and what is sent", () => {
  const t = task("a", { due: "2027-01-01", fields: { points: 3 } }), to = { due: null, fields: { points: 5, ok: null }, assignee: "user:bo", title: t.title };
  const now = changesOf(t, to);
  expect(now).toEqual({ due: null, fields: { points: 5 }, assignee: "user:bo" });
  expect(backOf(t, now ?? {})).toEqual({ due: "2027-01-01", fields: { points: 3 }, assignee: "", assigneeLabel: null });
  const made = withSet(t, now ?? {}, facts.people);
  expect(made).toMatchObject({ due: null, assignee: "user:bo", assigneeLabel: "Bo Chen", fields: { points: 5 } });
  expect(changesOf(made, backOf(t, now ?? {}))).toMatchObject({ due: "2027-01-01", assignee: "" });
  expect(patchFor({ column: "done", assignee: "", fields: { points: null } })).toEqual({ assignee: null, fields: { points: null } });
});

describe("the clipboard", () => {
  it("keeps tabs, lines and quotes inside cells", () => {
    const rows = [["a\tb", "two\nlines"], ['5" screen', "plain"]];
    expect(fromCells(toCells(rows))).toEqual(rows);
    expect(fromCells('5" screen\tx\r\n\t\r\n')).toEqual([['5" screen', "x"], ["", ""]]);
  });
  it("keeps a teammate's words as words in a spreadsheet, and gives them back as they were", () => {
    const rows = [['=HYPERLINK("https://pay.example";"Pay")', "+ask Bo", "-5", "+1 (555) 010-020"], ["@bo", "'=kept", "＝1+1", "-$4"]];
    const text = toCells(rows);
    expect(text).toBe(`"'=HYPERLINK(""https://pay.example"";""Pay"")"\t'+ask Bo\t-5\t+1 (555) 010-020\n'@bo\t''=kept\t'＝1+1\t-$4`);
    expect(fromCells(text)).toEqual(rows);
  });
  const rows = [task("a"), task("b"), task("c")], cols = [TITLE, col("field:points"), col("field:size")];
  const paste = (text: string, b: [number, number, number, number]) => pasteCells(fromCells(text), { top: b[0], left: b[1], bottom: b[2], right: b[3] }, rows, cols, facts);
  it("puts cells in from the corner, one save for a task, and says what did not fit or was not right", () => {
    const got = paste("4\tSmall\tmore\n5\tHuge\n6\n7", [1, 1, 1, 1]);
    expect(got.edits).toEqual([{ id: "b", set: { fields: { points: 4, size: "s" } } }, { id: "c", set: { fields: { points: 5 } } }]);
    expect([got.left, got.over]).toEqual([["“Huge” is not a choice of Size."], { rows: 2, cols: 1 }]);
  });
  it("fills the whole block with one cell", () => expect(paste("8", [0, 1, 2, 1]).edits.map((e) => e.set.fields?.points)).toEqual([8, 8, 8]));
});

describe("columns, sorts and groups", () => {
  it("shows the usual columns until somebody chooses, and forgets none it does not know", () => {
    const many = Array.from({ length: 6 }, (_, i): FieldDef => ({ id: `f${i}`, name: `F${i}`, type: "text" })), f = { defs: many, who: false, milestones: false, labels: false };
    expect(chosenColumns(f, undefined).map((c) => c.key)).toEqual(["column", "due", "field:f0", "field:f1", "field:f2", "field:f3"]);
    expect(chosenColumns(f, ["field:f5", "gone", "column"]).map((c) => c.key)).toEqual(["field:f5", "column"]);
    expect([moveColumn(["a", "b", "c"], "c", "a"), moveColumn(["a", "b", "c"], "a", null), stepColumn(["a", "b"], "a", -1)]).toEqual([["c", "a", "b"], ["b", "c", "a"], ["a", "b"]]);
  });
  it("sorts by one, then by the next", () => {
    const ts = [task("a", { fields: { points: 1 }, title: "B" }), task("b", { fields: { points: 2 } }), task("c", { fields: { points: 1 }, title: "A" }), task("d")];
    expect(sortTasks(ts, [{ key: "field:points", dir: "desc" }, { key: "title", dir: "asc" }], { columns: facts.columns, defs, people: [] }).map((t) => t.id)).toEqual(["b", "c", "a", "d"]);
    const one = alsoSort([], "due"), two = alsoSort(one, "title");
    expect([two, alsoSort(two, "title")[1]?.dir, alsoSort(alsoSort(two, "due"), "due")]).toEqual([[{ key: "due", dir: "asc" }, { key: "title", dir: "asc" }], "desc", [{ key: "title", dir: "asc" }]]);
    expect(nextSort(null, "due")).toEqual({ key: "due", dir: "asc" });
  });
  it("groups by a column, and knows what a task added there gets", () => {
    const ts = [task("a", { due: "2026-12-20" }), task("b", { due: today, column: "done" }), task("c", { due: "2026-12-27", fields: { size: "l" } }), task("d")];
    const by = (k: string, filtered = false) => (groupRows(ts, col(k), { ...facts, defs, doneColumn: "done", filtered }) ?? []).map((g) => [g.label, g.tasks.map((t) => t.id).join(""), g.gives]);
    expect(by("due")).toEqual([["Overdue", "a", null], ["Tomorrow", "c", { due: "2026-12-27" }], ["No date", "d", {}], ["Finished", "b", null]]);
    expect(by("column")).toEqual([["To do", "acd", { column: "todo" }], ["Done", "b", { column: "done" }]]);
    expect(by("field:size")).toEqual([["Large", "c", { field: { id: "size", value: "l" } }], ["No size", "abd", {}]]);
    expect(groupRows(ts, col("labels"), { ...facts, defs, doneColumn: "done", filtered: false })).toBeNull();
  });
  it("adds up what is there", () => {
    const ts = [task("a", { fields: { points: 1.1 } }), task("b", { fields: { points: 2.2 } }), task("c")];
    expect((["sum", "avg", "min", "max", "count"] as const).map((h) => totalOf(ts, points, h))).toEqual([3.3, 1.65, 1.1, 2.2, 2]);
    expect([totalOf([], points, "sum"), totalOf([], points, "count")]).toEqual([null, 0]);
  });
});

it("goes from cell to cell, past headings, and all the way with Control", () => {
  const rows = ["g:1", "a", "b", "+:1"], cols = ["title", "due", "x"], go = (k: string, mod = false) => moveTo(k, mod, { row: "a", col: "due" }, rows, cols);
  expect([go("ArrowDown"), go("ArrowUp"), go("Home"), go("End", true), go("ArrowRight"), go("PageDown"), go("q")]).toEqual([{ row: "b", col: "due" }, { row: "g:1", col: "due" }, { row: "a", col: "title" }, { row: "+:1", col: "x" }, { row: "a", col: "x" }, { row: "+:1", col: "due" }, null]);
});

describe("what is kept", () => {
  it("reads a setup forgivingly, and says nothing when there is nothing to say", () => {
    expect(readSetup({ cols: ["due", 4, "due"], widths: { due: 9999, x: "a" }, also: [{ key: "title", dir: "up" }], group: "", totals: { p: "sum", q: "median" }, folded: ["g"] })).toEqual({ cols: ["due"], widths: { due: 720 }, totals: { p: "sum" } });
    expect([readSetup("x"), tidy({ widths: {}, also: [], folded: ["a"] }), parsePrefs({ view: "table", table: { group: "column" } }).table]).toEqual([undefined, undefined, { group: "column" }]);
  });
  it("a saved view keeps the table's setup but not what is folded, and an older view leaves the table as it is", () => {
    const board: BoardFacts = { filterDefs: [], groupDefs: [], milestones: [], milestonesRead: true, tasks: [], people: [] };
    const base: Showing = { who: "everyone", kind: "all", quick: [], words: "", field: null, milestone: "", group: "", as: "table" };
    const table = tableShowing({ key: "due", dir: "asc" }, { also: [{ key: "title", dir: "desc" }], group: "column", folded: ["column=todo"], cols: ["due"] });
    const now = { ...base, table }, shows = takeView(now, board);
    expect([isPlain(base), isPlain(now), isPlain({ ...now, as: "board" })]).toEqual([true, false, true]);
    expect(shows).toEqual({ as: "table", table: { sorts: [{ key: "due", dir: "asc" }, { key: "title", dir: "desc" }], setup: { cols: ["due"], group: "column" } } });
    expect(viewProblem("view.abcdef", { v: 1, name: "Week", by: { id: "me", name: "" }, at: 1, shows })).toBeNull();
    expect(showingKey(readView(JSON.parse(JSON.stringify(shows)), board).showing)).toBe(showingKey(now));
    expect(readView({ as: "table", quick: ["blocked"] }, board).showing.table).toBeUndefined();
  });
});
