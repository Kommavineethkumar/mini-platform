import { describe, expect, it } from "vitest";
import { applyChanges, cleanChanges, clauses, dayOf, hunkPreview, moldTalkOn, nextChangeId, numberOf, passes, propose, suggestions, type Change, type Mold } from "../src/core/molds";
import { Session } from "../src/core/session";
import { table, type ViewSpec } from "../src/core/views";

const TODAY = new Date(2026, 11, 9); // 9 December 2026, local time
type Table = Extract<ViewSpec, { kind: "table" }>;

const tasks = [
  { title: "Ship notes", owner: "Maya", status: "open", due: "2026-12-01", total: 120 },
  { title: "Fix login", owner: "Dev", status: "done", due: "2026-12-20", total: 80 },
  { title: "Write docs", owner: "Maya", status: "open", due: "2026-12-12", total: 45 },
  { title: "Review PR", owner: "Iris", status: "open", due: "2026-11-30", total: 310 },
];
const spec = table(tasks) as Table;
const change = (mold: Mold, says = "x"): Change => ({ id: "c1", says, part: "Layout", mold });
const asTable = (s: ViewSpec) => s as Table;
const need = <T,>(x: T | undefined, what: string): T => {
  if (x === undefined) throw new Error(`missing ${what}`);
  return x;
};

describe("reading cells", () => {
  it("reads dates as calendar days and numbers with currency or commas", () => {
    expect(dayOf("2026-12-01")).toBe("2026-12-01");
    expect(dayOf("2026-12-01T10:00:00.000Z")).toBe("2026-12-01");
    expect(dayOf("120")).toBeUndefined();
    expect(dayOf("open")).toBeUndefined();
    expect(numberOf("$1,200.50")).toBe(1200.5);
    expect(numberOf("12 days")).toBeUndefined();
  });

  it("tests cells: equal ignores case, past is before today, older counts days", () => {
    expect(passes({ is: "eq", value: "Open" }, "open", TODAY)).toBe(true);
    expect(passes({ is: "ne", value: "open" }, "done", TODAY)).toBe(true);
    expect(passes({ is: "gt", value: 100 }, "120", TODAY)).toBe(true);
    expect(passes({ is: "gt", value: 100 }, "n/a", TODAY)).toBe(false);
    expect(passes({ is: "past" }, "2026-12-08", TODAY)).toBe(true);
    expect(passes({ is: "past" }, "2026-12-09", TODAY)).toBe(false);
    expect(passes({ is: "older", days: 7 }, "2026-12-01", TODAY)).toBe(true);
    expect(passes({ is: "older", days: 7 }, "2026-12-02", TODAY)).toBe(false);
    expect(passes({ is: "past" }, undefined, TODAY)).toBe(false);
  });
});

describe("applying changes", () => {
  it("moves, hides and renames columns and keeps every row's cells in step", () => {
    const moved = asTable(applyChanges(spec, [change({ op: "move", column: "due", to: "first" })], TODAY));
    expect(moved.columns).toEqual(["due", "title", "owner", "status", "total"]);
    expect(moved.rows[0].cells).toEqual(["2026-12-01", "Ship notes", "Maya", "open", "120"]);
    const hidden = asTable(applyChanges(spec, [change({ op: "hide", column: "STATUS" })], TODAY));
    expect(hidden.columns).toEqual(["title", "owner", "due", "total"]);
    expect(hidden.rows[1].cells).toEqual(["Fix login", "Dev", "2026-12-20", "80"]);
    const renamed = asTable(applyChanges(spec, [change({ op: "rename", column: "total", as: "Amount" })], TODAY));
    expect(renamed.columns.at(-1)).toBe("Amount");
  });

  it("sorts numbers as numbers and dates as dates, and is stable", () => {
    const byTotal = asTable(applyChanges(spec, [change({ op: "sort", column: "total", dir: "desc" })], TODAY));
    expect(byTotal.rows.map((r) => r.cells[4])).toEqual(["310", "120", "80", "45"]);
    const byDue = asTable(applyChanges(spec, [change({ op: "sort", column: "due", dir: "asc" })], TODAY));
    expect(byDue.rows.map((r) => r.cells[0])).toEqual(["Review PR", "Ship notes", "Write docs", "Fix login"]);
    const byOwner = asTable(applyChanges(spec, [change({ op: "sort", column: "owner", dir: "asc" })], TODAY));
    expect(byOwner.rows.map((r) => r.cells[0])).toEqual(["Fix login", "Review PR", "Ship notes", "Write docs"]);
  });

  it("filters, limits and marks rows; a mark carries a word as well as a tone, and rows keep their live value", () => {
    const open = asTable(applyChanges(spec, [change({ op: "filter", column: "status", test: { is: "eq", value: "done" }, keep: false })], TODAY));
    expect(open.rows).toHaveLength(3);
    expect(open.rows[0].value).toBe(tasks[0]);
    expect(asTable(applyChanges(spec, [change({ op: "limit", n: 2 })], TODAY)).rows).toHaveLength(2);
    const marked = asTable(applyChanges(spec, [change({ op: "mark", column: "due", test: { is: "past" }, tone: "danger", note: "Overdue" })], TODAY));
    expect(marked.rows.map((r) => r.tone)).toEqual(["danger", undefined, undefined, "danger"]);
    expect(marked.rows[0].note).toBe("Overdue");
  });

  it("applies changes in order, ignores a change whose column is gone, and leaves other kinds of view alone", () => {
    const out = asTable(applyChanges(spec, [
      change({ op: "rename", column: "due", as: "Due date" }),
      change({ op: "move", column: "due", to: "first" }), // "due" is now called "Due date": nothing happens
      change({ op: "move", column: "due date", to: "first" }),
    ], TODAY));
    expect(out.columns[0]).toBe("Due date");
    expect(out.columns).toHaveLength(5);
    const list: ViewSpec = { kind: "list", rows: [] };
    expect(applyChanges(list, [change({ op: "limit", n: 1 })], TODAY)).toBe(list);
    expect(applyChanges(spec, undefined, TODAY)).toBe(spec);
  });
});

describe("understanding a request", () => {
  it("splits a request into parts, keeping a direction with its sort", () => {
    expect(clauses("Put the due date first and make overdue rows red")).toEqual(["Put the due date first", "make overdue rows red"]);
    expect(clauses("sort by total, highest first; hide done rows")).toEqual(["sort by total, highest first", "hide done rows"]);
    expect(clauses("show rows over 1.5")).toEqual(["show rows over 1.5"]);
  });

  it("turns the hub's own sentence into two separate changes, one per part", () => {
    const p = propose("Put the due date first and make overdue rows red", spec, TODAY);
    expect(p.notUnderstood).toEqual([]);
    expect(p.hunks.map((h) => [h.part, h.mold])).toEqual([
      ["Layout", { op: "move", column: "due", to: "first" }],
      ["Style", { op: "mark", column: "due", test: { is: "past" }, tone: "danger", note: "Overdue" }],
    ]);
    expect(p.hunks[0].says).toBe('Put "due" first');
    expect(p.hunks[1].says).toContain('Mark rows red, with the word "Overdue"');
  });

  it("knows hiding a column from hiding rows, and values from column names", () => {
    expect(propose("hide the status column", spec, TODAY).hunks[0].mold).toEqual({ op: "hide", column: "status" });
    expect(propose("hide owner", spec, TODAY).hunks[0].mold).toEqual({ op: "hide", column: "owner" });
    expect(propose("hide done tasks", spec, TODAY).hunks[0].mold).toEqual({ op: "filter", column: "status", test: { is: "eq", value: "done" }, keep: false });
    expect(propose("show only rows where owner is Maya", spec, TODAY).hunks[0].mold).toEqual({ op: "filter", column: "owner", test: { is: "eq", value: "Maya" }, keep: true });
    expect(propose("remove rows where status is not open", spec, TODAY).hunks[0].mold).toEqual({ op: "filter", column: "status", test: { is: "ne", value: "open" }, keep: false });
  });

  it("sorts, groups, renames, limits and compares numbers", () => {
    expect(propose("sort by total, highest first", spec, TODAY).hunks[0]).toMatchObject({ part: "Rows", says: 'Sort rows by "total", highest first', mold: { op: "sort", column: "total", dir: "desc" } });
    expect(propose("group by owner", spec, TODAY).hunks[0].mold).toEqual({ op: "sort", column: "owner", dir: "asc" });
    expect(propose("rename total to Amount", spec, TODAY).hunks[0].mold).toEqual({ op: "rename", column: "total", as: "Amount" });
    expect(propose("only show the first 2", spec, TODAY).hunks[0].mold).toEqual({ op: "limit", n: 2 });
    expect(propose("mark totals over 200 green", spec, TODAY).hunks[0].mold).toEqual({ op: "mark", column: "total", test: { is: "gt", value: 200 }, tone: "ok", note: "Over 200" });
    expect(propose("highlight rows older than 7 days", spec, TODAY).hunks[0].mold).toEqual({ op: "mark", column: "due", test: { is: "older", days: 7 }, tone: "warn", note: "Over 7 days" });
  });

  it("says plainly what it could not understand, and why, and proposes the rest", () => {
    const p = propose("put the priority first, make it prettier and sort by owner", spec, TODAY);
    expect(p.hunks.map((h) => h.mold.op)).toEqual(["sort"]);
    expect(p.notUnderstood).toEqual([
      { text: "put the priority first", why: "no column in this view is called that" },
      { text: "make it prettier", why: "none of the changes I know fits it" },
    ]);
  });

  it("leaves out a change that would not alter the view, and says so", () => {
    const p = propose("put title first", spec, TODAY);
    expect(p.hunks).toEqual([]);
    expect(p.notUnderstood).toEqual([{ text: "put title first", why: "the view already looks like that" }]);
  });

  it("only molds tables, and says so for any other view", () => {
    const p = propose("sort by name", { kind: "bars", items: [] }, TODAY);
    expect(p.hunks).toEqual([]);
    expect(p.reason).toBe("Changes by talking work on table views for now; this view is a bars.");
    expect(propose("   ", spec, TODAY)).toEqual({ hunks: [], notUnderstood: [] });
  });

  it("offers suggestions it can itself understand", () => {
    const ideas = suggestions(spec);
    expect(ideas.length).toBeGreaterThan(0);
    for (const s of ideas) expect(propose(s, spec, TODAY).notUnderstood).toEqual([]);
    expect(suggestions({ kind: "text", text: "x" })).toEqual([]);
  });
});

describe("previews and storage", () => {
  it("shows a mark on the rows it marks, and a filter on the rows it hides", () => {
    const [, mark] = propose("put due first and make overdue rows red", spec, TODAY).hunks;
    const pv = need(hunkPreview(spec, mark, TODAY), "preview");
    expect(pv.before.rows.map((r) => r.cells[0])).toEqual(["Ship notes", "Review PR"]);
    expect(pv.before.rows.every((r) => !r.tone)).toBe(true);
    expect(pv.after.rows.every((r) => r.tone === "danger")).toBe(true);
    expect(pv.summary).toBe('2 rows of 4 would be marked red with "Overdue".');
    const [hide] = propose("hide done rows", spec, TODAY).hunks;
    const hp = need(hunkPreview(spec, hide, TODAY), "preview");
    expect(hp.before.rows.map((r) => r.cells[0])).toEqual(["Fix login"]);
    expect(hp.after.rows).toHaveLength(3);
    expect(hunkPreview({ kind: "text", text: "" }, hide, TODAY)).toBeUndefined();
  });

  it("keeps only known shapes of stored changes, never anything else", () => {
    const good: Change = { id: "c1", says: "Put due first", part: "Layout", mold: { op: "move", column: "due", to: "first" } };
    expect(cleanChanges([good, { id: "c2", says: "x", part: "Layout", mold: { op: "run", source: "fs.read('x')" } }, null, 4])).toEqual([good]);
    expect(cleanChanges([{ ...good, mold: { op: "mark", column: "a", test: { is: "past" }, tone: "purple", note: "x" } }])).toBeUndefined();
    expect(cleanChanges("nope")).toBeUndefined();
    expect(nextChangeId([good])).toBe("c2");
    expect(nextChangeId(undefined)).toBe("c1");
  });

  it("is Moldable's own labsMoldTalk setting, on only when it is true", () => {
    expect(moldTalkOn({ labsMoldTalk: true })).toBe(true);
    for (const v of [{ labsMoldTalk: false }, { labsMoldTalk: "true" }, {}, null, undefined, 1]) expect(moldTalkOn(v)).toBe(false);
  });
});

describe("changes on a saved view", () => {
  const SOURCE = 'defineView({ title: "Tasks", priority: 4, when: (v) => Array.isArray(v), build: (v) => table(v) });';

  it("applies a tool's accepted changes to what its view builds, and undoing one takes it back out", async () => {
    const s = new Session();
    const moved: Change = { id: "c1", says: "Put due first", part: "Layout", mold: { op: "move", column: "due", to: "first" } };
    await s.saveTool({ id: "tasks", title: "Tasks", source: SOURCE, enabled: true, changes: [moved] });
    const def = need(s.views.list().find((d) => d.id === "tool:tasks"), "view");
    expect(asTable(await def.build(tasks)).columns[0]).toBe("due");
    await s.saveTool({ ...s.listTools()[0], changes: [] });
    expect(s.listTools()[0].changes).toBeUndefined();
    const again = need(s.views.list().find((d) => d.id === "tool:tasks"), "view");
    expect(asTable(await again.build(tasks)).columns[0]).toBe("title");
  });

  it("drops stored changes of an unknown shape when tools load", async () => {
    const s = new Session();
    await s.loadTools([{ id: "t", title: "T", source: SOURCE, enabled: true, changes: [{ id: "c1", says: "x", part: "Layout", mold: { op: "eval" } }] as never }]);
    expect(s.listTools()[0].changes).toBeUndefined();
  });

  it("keeps the accepted changes when the same view is defined again from Play", async () => {
    const s = new Session();
    const hide: Change = { id: "c1", says: "Hide owner", part: "Layout", mold: { op: "hide", column: "owner" } };
    await s.saveTool({ id: "tasks", title: "Tasks", source: SOURCE, enabled: true, changes: [hide] });
    const r = await s.run('defineView({ title: "Tasks", when: (v) => Array.isArray(v), build: (v) => table(v) }); 1');
    expect(r.result.ok).toBe(true);
    expect(s.listTools()[0].changes).toEqual([hide]);
  });
});
