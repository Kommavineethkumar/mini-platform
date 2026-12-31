import { describe, expect, it } from "vitest";
import { applyChanges, cellBar, cleanChanges, clauses, compareCells, dayOf, formatCell, hunkPreview, moldTalkOn, nextChangeId, numberOf, passes, propose, suggestions, type Change, type Mold, type Still } from "../src/core/molds";
import { Session } from "../src/core/session";
import { bars, list, table, tree, type TreeNode, type ViewSpec } from "../src/core/views";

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
/** A still preview that must be a table. */
const stillTable = (s: Still): Table => {
  if (s.kind !== "table") throw new Error(`expected a table, got ${s.kind}`);
  return s;
};

describe("reading cells", () => {
  it("reads dates as calendar days and numbers with currency or commas", () => {
    expect(dayOf("2026-12-01")).toBe("2026-12-01");
    expect(dayOf("2026-12-01T10:00:00.000Z")).toBe("2026-12-01");
    expect(dayOf("120")).toBeUndefined();
    expect(dayOf("open")).toBeUndefined();
    expect(numberOf("$1,200.50")).toBe(1200.5);
    expect(["₹1,45,000.50", "-₹900", "₹ -900", "Rs. 1,200"].map(numberOf)).toEqual([145000.5, -900, -900, 1200]);
    expect(["₹1,200", "₹900", "₹10,500"].sort(compareCells)).toEqual(["₹900", "₹1,200", "₹10,500"]);
    expect(formatCell("₹1,200.5", { places: 2 })).toBe("₹1,200.50");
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
    const graph: ViewSpec = { kind: "graph", nodes: [], edges: [] };
    expect(applyChanges(graph, [change({ op: "limit", n: 1 })], TODAY)).toBe(graph);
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
    expect(propose("group by owner", spec, TODAY).hunks[0].mold).toEqual({ op: "group", column: "owner" });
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

  it("only molds tables, lists, bar charts and trees, and says so for any other view", () => {
    const p = propose("sort by name", { kind: "graph", nodes: [], edges: [] }, TODAY);
    expect(p.hunks).toEqual([]);
    expect(p.reason).toBe("Changes by talking work on table, list, bar chart and tree views; this view is a graph.");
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
    expect(stillTable(pv.before).rows.map((r) => r.cells[0])).toEqual(["Ship notes", "Review PR"]);
    expect(stillTable(pv.before).rows.every((r) => !r.tone)).toBe(true);
    expect(stillTable(pv.after).rows.every((r) => r.tone === "danger")).toBe(true);
    expect(pv.summary).toBe('2 rows of 4 would be marked red with "Overdue".');
    const [hide] = propose("hide done rows", spec, TODAY).hunks;
    const hp = need(hunkPreview(spec, hide, TODAY), "preview");
    expect(stillTable(hp.before).rows.map((r) => r.cells[0])).toEqual(["Fix login"]);
    expect(stillTable(hp.after).rows).toHaveLength(3);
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

describe("grouping a table", () => {
  const group = (column: string): Change => ({ id: "c1", says: "g", part: "Rows", mold: { op: "group", column } });

  it("puts rows under a header per value, A to Z, with each group's size", () => {
    const g = asTable(applyChanges(spec, [group("owner")], TODAY));
    expect(g.groupBy).toBe("owner");
    expect(g.rows.map((r) => [r.group, r.cells[0]])).toEqual([["Dev", "Fix login"], ["Iris", "Review PR"], ["Maya", "Ship notes"], ["Maya", "Write docs"]]);
    expect(g.groups).toEqual([{ key: "Dev", size: 1 }, { key: "Iris", size: 1 }, { key: "Maya", size: 2 }]);
    expect(g.rows[0].value).toBe(tasks[1]);
  });

  it("keeps groups together after later changes: a sort sorts within each group, a limit counts in group order", () => {
    const sorted = asTable(applyChanges(spec, [group("owner"), change({ op: "sort", column: "total", dir: "desc" })], TODAY));
    expect(sorted.rows.map((r) => r.cells[0])).toEqual(["Fix login", "Review PR", "Ship notes", "Write docs"]);
    const byStatus = asTable(applyChanges(spec, [group("status"), change({ op: "sort", column: "total", dir: "desc" })], TODAY));
    expect(byStatus.rows.map((r) => r.cells[0])).toEqual(["Fix login", "Review PR", "Ship notes", "Write docs"]);
    expect(byStatus.groups).toEqual([{ key: "done", size: 1 }, { key: "open", size: 3 }]);
    const limited = asTable(applyChanges(spec, [group("status"), change({ op: "limit", n: 2 })], TODAY));
    expect(limited.rows.map((r) => r.cells[0])).toEqual(["Fix login", "Ship notes"]);
    expect(limited.groups).toEqual([{ key: "done", size: 1 }, { key: "open", size: 1 }]);
  });

  it("follows a rename of its column, and keeps its groups when the column is hidden", () => {
    const renamed = asTable(applyChanges(spec, [group("owner"), change({ op: "rename", column: "owner", as: "Who" })], TODAY));
    expect(renamed.groupBy).toBe("Who");
    const hidden = asTable(applyChanges(spec, [group("owner"), change({ op: "hide", column: "owner" })], TODAY));
    expect(hidden.columns).not.toContain("owner");
    expect(hidden.rows.map((r) => r.group)).toEqual(["Dev", "Iris", "Maya", "Maya"]);
  });

  it("is proposed from \"group by\", previews its headers, and says the groups and their counts", () => {
    const [h] = propose("group by owner", spec, TODAY).hunks;
    expect(h).toMatchObject({ part: "Rows", says: 'Group rows by "owner", under a header with a count for each' });
    const pv = need(hunkPreview(spec, h, TODAY), "preview");
    expect(stillTable(pv.after).groupBy).toBe("owner");
    expect(pv.summary).toBe('The same 4 rows, under 3 headers by "owner": Dev (1), Iris (1), Maya (2).');
    const grouped = asTable(applyChanges(spec, [h], TODAY));
    expect(propose("group by owner", grouped, TODAY).notUnderstood).toEqual([{ text: "group by owner", why: "the view already looks like that" }]);
    expect(propose("sort by total, highest first", grouped, TODAY).notUnderstood[0].why).toBe("the view already looks like that");
    const [sort] = propose("sort by total", grouped, TODAY).hunks;
    expect(need(hunkPreview(grouped, sort, TODAY), "preview").summary).toBe("The same 4 rows, in a new order within each group.");
  });
});

describe("ordering a table's groups", () => {
  const group = (column: string, order?: { by: "name" | "size"; dir: "asc" | "desc" }): Change => ({ id: "c1", says: "g", part: "Rows", mold: { op: "group", column, ...(order ? { order } : {}) } });
  const order = (by: "name" | "size", dir: "asc" | "desc"): Change => ({ id: "c2", says: "o", part: "Rows", mold: { op: "groupOrder", by, dir } });
  const keys = (t: ViewSpec) => (asTable(t).groups ?? []).map((g) => g.key);
  const withEmpty = table([...tasks, { title: "Plan", owner: "", status: "open", due: "2026-12-30", total: 10 }, { title: "Tidy", owner: "", status: "open", due: "2026-12-31", total: 5 }, { title: "Mop", owner: "", status: "open", due: "2026-12-31", total: 1 }]) as Table;

  it("orders groups by size or by value either way, ties A to Z and the empty value always last", () => {
    expect(keys(applyChanges(spec, [group("owner"), order("size", "desc")], TODAY))).toEqual(["Maya", "Dev", "Iris"]);
    expect(keys(applyChanges(spec, [group("owner"), order("size", "asc")], TODAY))).toEqual(["Dev", "Iris", "Maya"]);
    expect(keys(applyChanges(spec, [group("owner"), order("name", "desc")], TODAY))).toEqual(["Maya", "Iris", "Dev"]);
    // A to Z is how groups come, so it is no order at all.
    const az = asTable(applyChanges(spec, [group("owner"), order("size", "desc"), order("name", "asc")], TODAY));
    expect(az.groupOrder).toBeUndefined();
    expect(keys(az)).toEqual(["Dev", "Iris", "Maya"]);
    // The empty group (three rows here, the biggest) still comes last.
    expect(keys(applyChanges(withEmpty, [group("owner"), order("size", "desc")], TODAY))).toEqual(["Maya", "Dev", "Iris", ""]);
    // Rows stay with their group; a later sort still sorts within each group, in the groups' order.
    const sorted = asTable(applyChanges(spec, [group("owner", { by: "size", dir: "desc" }), change({ op: "sort", column: "total", dir: "desc" })], TODAY));
    expect(sorted.rows.map((r) => r.cells[0])).toEqual(["Ship notes", "Write docs", "Fix login", "Review PR"]);
    // An order on a table that is not grouped moves nothing.
    expect(asTable(applyChanges(spec, [order("size", "desc")], TODAY)).rows).toEqual(spec.rows);
  });

  it("is proposed from \"groups by size\" and \"groups A to Z\", previews the new order, and needs the rows grouped", () => {
    const grouped = asTable(applyChanges(spec, [group("owner")], TODAY));
    const [h] = propose("groups by size", grouped, TODAY).hunks;
    expect(h).toMatchObject({ part: "Rows", says: "Order the groups by size, largest first", mold: { op: "groupOrder", by: "size", dir: "desc" } });
    const pv = need(hunkPreview(grouped, h, TODAY), "preview");
    expect(pv.summary).toBe("The same 4 rows; the groups go by size, largest first: Maya (2), Dev (1), Iris (1).");
    expect(stillTable(pv.after).rows.map((r) => r.group)).toEqual(["Maya", "Maya", "Dev", "Iris"]);
    expect(propose("smallest groups first", grouped, TODAY).hunks[0].mold).toEqual({ op: "groupOrder", by: "size", dir: "asc" });
    expect(propose("order the groups Z to A", grouped, TODAY).hunks[0]).toMatchObject({ says: "Order the groups Z to A", mold: { op: "groupOrder", by: "name", dir: "desc" } });
    expect(propose("groups A to Z", grouped, TODAY).notUnderstood).toEqual([{ text: "groups A to Z", why: "the view already looks like that" }]);
    expect(propose("groups by size", spec, TODAY).notUnderstood).toEqual([{ text: "groups by size", why: "the rows are not grouped yet: group them by a column first" }]);
    expect(propose("tidy the groups", grouped, TODAY).notUnderstood[0].why).toBe("it does not say how to order the groups: by size, or A to Z");
    expect(propose("groups by size", list(["a", "b"]), TODAY).notUnderstood[0].why).toBe("only a table groups its rows under headers");
  });

  it("goes with the group it orders when both are asked at once, as one change", () => {
    const p = propose("Group by owner, largest groups first", spec, TODAY);
    expect(p.notUnderstood).toEqual([]);
    expect(p.hunks).toHaveLength(1);
    expect(p.hunks[0]).toMatchObject({ says: 'Group rows by "owner", under a header with a count for each, the groups by size, largest first', mold: { op: "group", column: "owner", order: { by: "size", dir: "desc" } } });
    expect(need(hunkPreview(spec, p.hunks[0], TODAY), "preview").summary).toBe('The same 4 rows, under 3 headers by "owner": Maya (2), Dev (1), Iris (1).');
    expect(keys(applyChanges(spec, p.hunks, TODAY))).toEqual(["Maya", "Dev", "Iris"]);
  });

  it("keeps the order shapes when stored, and drops bad ones", () => {
    const g: Change = { id: "c1", says: "g", part: "Rows", mold: { op: "group", column: "owner", order: { by: "size", dir: "desc" } } };
    const o: Change = { id: "c2", says: "o", part: "Rows", mold: { op: "groupOrder", by: "name", dir: "desc" } };
    const bad = [
      { ...o, id: "c3", mold: { op: "groupOrder", by: "colour", dir: "desc" } },
      { ...o, id: "c4", mold: { op: "groupOrder", by: "size" } },
      { ...g, id: "c5", mold: { op: "group", column: "owner", order: { by: "size", dir: "sideways" } } },
    ];
    expect(cleanChanges([g, o, ...bad])).toEqual([g, o]);
  });
});

describe("bars in cells", () => {
  const barsOn = (column: string): Change => ({ id: "c1", says: "b", part: "Style", mold: { op: "bars", column } });

  it("draws a number column as bars scaled to the largest shown, following renames and hides and later filters", () => {
    const t = asTable(applyChanges(spec, [barsOn("total")], TODAY));
    expect(t.bars).toEqual([{ column: "total", max: 310 }]);
    expect(cellBar(t, "total", "310")).toBe(1);
    expect(cellBar(t, "TOTAL", "155")).toBe(0.5);
    expect(cellBar(t, "total", "n/a")).toBeUndefined();
    expect(cellBar(t, "owner", "Maya")).toBeUndefined();
    // The cells and live values stay as they are: the bar is drawn beside the number.
    expect(t.rows).toEqual(spec.rows);
    const renamed = asTable(applyChanges(spec, [barsOn("total"), change({ op: "rename", column: "total", as: "Amount" })], TODAY));
    expect(renamed.bars).toEqual([{ column: "Amount", max: 310 }]);
    expect(asTable(applyChanges(spec, [barsOn("total"), change({ op: "hide", column: "total" })], TODAY)).bars).toEqual([]);
    const filtered = asTable(applyChanges(spec, [barsOn("total"), change({ op: "filter", column: "owner", test: { is: "eq", value: "Iris" }, keep: false })], TODAY));
    expect(filtered.bars).toEqual([{ column: "total", max: 120 }]);
    // Asked twice, it is drawn once.
    expect(asTable(applyChanges(spec, [barsOn("total"), barsOn("Total")], TODAY)).bars).toHaveLength(1);
  });

  it("is proposed from \"show amounts as bars\" as a Style change, previewed with the bars, and says why it cannot be", () => {
    const [h] = propose("Show amounts as bars", spec, TODAY).hunks;
    expect(h).toMatchObject({ part: "Style", says: 'Draw "total" as a small bar in each cell, beside the number', mold: { op: "bars", column: "total" } });
    const pv = need(hunkPreview(spec, h, TODAY), "preview");
    expect(pv.summary).toBe('"total" gets a small bar beside each number, scaled to the largest (310); the numbers stay as they are.');
    expect(stillTable(pv.before).bars).toBeUndefined();
    expect(stillTable(pv.after).bars).toEqual([{ column: "total", max: 310 }]);
    expect(propose("draw total as a small bar", spec, TODAY).hunks[0].mold).toEqual({ op: "bars", column: "total" });
    expect(propose("bars in the total column", spec, TODAY).hunks[0].mold).toEqual({ op: "bars", column: "total" });
    const drawn = asTable(applyChanges(spec, [h], TODAY));
    expect(propose("show total as bars", drawn, TODAY).notUnderstood[0].why).toBe("the view already looks like that");
    expect(propose("show owner as bars", spec, TODAY).notUnderstood[0].why).toBe('"owner" does not hold numbers');
    const two = table([{ cost: 1, price: 2 }, { cost: 3, price: 4 }]);
    expect(propose("show it as bars", two, TODAY).notUnderstood[0].why).toBe("it does not say which column to draw as bars");
    expect(propose("show it as bars", table([{ name: "x" }, { name: "y" }]), TODAY).notUnderstood[0].why).toBe("no column in this view holds numbers");
    expect(propose("show values as bars", list(["a", "b"]), TODAY).notUnderstood[0].why).toBe("only a table draws bars in its cells");
    expect(propose("show values as bars", bars([1, 2], (n: number) => n), TODAY).notUnderstood[0].why).toBe("it is a bar chart already");
    expect(cleanChanges([{ id: "c1", says: "b", part: "Style", mold: { op: "bars" } }])).toBeUndefined();
    expect(cleanChanges([barsOn("total")])).toEqual([barsOn("total")]);
  });
});

describe("talking to a list", () => {
  const names = list(["Gamma", "alpha", "Beta", "delta"]);
  const listRows = (s: ViewSpec | Still) => {
    if (s.kind !== "list") throw new Error(`expected a list, got ${s.kind}`);
    return s.rows;
  };

  it("sorts, limits, filters and marks its items, keeping each item's live value", () => {
    const p = propose("Sort A to Z and show only the first 3", names, TODAY);
    expect(p.notUnderstood).toEqual([]);
    expect(p.hunks.map((h) => [h.part, h.says])).toEqual([["Items", "Sort items by the item, A to Z"], ["Items", "Show only the first 3 items"]]);
    const out = applyChanges(names, p.hunks, TODAY);
    expect(listRows(out).map((r) => r.label)).toEqual(["alpha", "Beta", "delta"]);
    expect(listRows(out)[1].value).toBe("Beta");
    const [mark] = propose("mark Beta green", names, TODAY).hunks;
    expect(mark).toMatchObject({ part: "Style", mold: { op: "mark", column: "item", test: { is: "eq", value: "Beta" }, tone: "ok", note: "Beta" } });
    expect(listRows(applyChanges(names, [mark], TODAY)).map((r) => r.tone)).toEqual([undefined, undefined, "ok", undefined]);
    const [hide] = propose("hide items containing ta", names, TODAY).hunks;
    expect(hide.mold).toEqual({ op: "filter", column: "item", test: { is: "contains", value: "ta" }, keep: false });
    expect(listRows(applyChanges(names, [hide], TODAY)).map((r) => r.label)).toEqual(["Gamma", "alpha"]);
  });

  it("reads a list's details: numbers are compared on them", () => {
    const sizes = list([{ n: "a.txt", size: 10 }, { n: "b.txt", size: 300 }], (x: { n: string }) => x.n, (x: { size: number }) => x.size);
    const [h] = propose("only items over 100", sizes, TODAY).hunks;
    expect(h.mold).toEqual({ op: "filter", column: "detail", test: { is: "gt", value: 100 }, keep: true });
    expect(h.says).toBe("Show only items where the detail is over 100");
    expect(listRows(applyChanges(sizes, [h], TODAY)).map((r) => r.label)).toEqual(["b.txt"]);
  });

  it("previews in the list's own shape", () => {
    const [mark] = propose("mark Beta green", names, TODAY).hunks;
    const pv = need(hunkPreview(names, mark, TODAY), "preview");
    expect(listRows(pv.before).map((r) => [r.label, r.tone])).toEqual([["Beta", undefined]]);
    expect(listRows(pv.after).map((r) => [r.label, r.tone, r.note])).toEqual([["Beta", "ok", "Beta"]]);
    expect(pv.summary).toBe('1 item of 4 would be marked green with "Beta".');
  });

  it("says why a table-only change does not fit a list", () => {
    const p = propose("move the item first, group by item, rename item to Name", names, TODAY);
    expect(p.hunks).toEqual([]);
    expect(p.notUnderstood.map((x) => x.why)).toEqual(["a list has no columns to move", "only a table groups its rows under headers", "a list has no columns to rename"]);
    expect(propose("open two levels", names, TODAY).notUnderstood[0].why).toBe("only a tree opens to a depth");
  });
});

describe("talking to a bar chart", () => {
  const counts = bars([["open", 120], ["late", 40], ["done", 310], ["held", 5]], (e: [string, number]) => e[1], (e: [string, number]) => e[0]);
  const items = (s: ViewSpec | Still) => {
    if (s.kind !== "bars") throw new Error(`expected bars, got ${s.kind}`);
    return s.items;
  };

  it("sorts highest first, shows the top few, and colours bars by a rule with a word", () => {
    const p = propose("sort bars highest first, show only the top 3 and colour bars over 100 red", counts, TODAY);
    expect(p.notUnderstood).toEqual([]);
    expect(p.hunks.map((h) => h.mold)).toEqual([
      { op: "sort", column: "value", dir: "desc" },
      { op: "limit", n: 3 },
      { op: "mark", column: "value", test: { is: "gt", value: 100 }, tone: "danger", note: "Over 100" },
    ]);
    expect(p.hunks[2].says).toBe('Colour bars red, with the word "Over 100", where the value is over 100');
    const out = items(applyChanges(counts, p.hunks, TODAY));
    expect(out.map((i) => [i.label, i.n, i.tone, i.note])).toEqual([["done", 310, "danger", "Over 100"], ["open", 120, "danger", "Over 100"], ["late", 40, undefined, undefined]]);
    expect(out[0].value).toEqual(["done", 310]);
  });

  it("sorts by label A to Z, marks a bar it names, and hides bars under a number", () => {
    expect(propose("sort A to Z", counts, TODAY).hunks[0].mold).toEqual({ op: "sort", column: "label", dir: "asc" });
    expect(propose("make the late bar orange", counts, TODAY).hunks[0].mold).toEqual({ op: "mark", column: "label", test: { is: "eq", value: "late" }, tone: "warn", note: "Late" });
    const [hide] = propose("hide bars under 10", counts, TODAY).hunks;
    expect(items(applyChanges(counts, [hide], TODAY)).map((i) => i.label)).toEqual(["open", "late", "done"]);
    const pv = need(hunkPreview(counts, hide, TODAY), "preview");
    expect(items(pv.before).map((i) => i.label)).toEqual(["held"]);
    expect(pv.summary).toBe("4 bars become 3 bars. Before shows the bars that would be hidden.");
  });

  it("says why a column change or a group does not fit a bar chart", () => {
    expect(propose("hide the value column", counts, TODAY).notUnderstood[0].why).toBe("a bar chart has no columns to hide");
    expect(propose("group by label", counts, TODAY).notUnderstood[0].why).toBe("only a table groups its rows under headers");
  });
});

describe("talking to a tree", () => {
  const data = { name: "root", kids: [
    { name: "src", kids: [{ name: "test", kids: [{ name: "a.test.ts", kids: [] }] }, { name: "main.ts", kids: [] }] },
    { name: "test", kids: [{ name: "b.test.ts", kids: [] }] },
    { name: "README.md", kids: [] },
  ] };
  type N = typeof data;
  const t = tree(data.kids, (n: N) => n.kids, (n: N) => n.name) as Extract<ViewSpec, { kind: "tree" }>;
  const treeOf = (s: ViewSpec) => {
    if (s.kind !== "tree") throw new Error(`expected a tree, got ${s.kind}`);
    return s;
  };
  const names = (nodes: TreeNode[], depth = 9): string[] =>
    nodes.flatMap((n) => [n.label, ...(depth > 1 && n.children ? names(n.children(), depth - 1).map((x) => `  ${x}`) : [])]);
  const lines = (s: Still) => {
    if (s.kind !== "outline") throw new Error(`expected an outline, got ${s.kind}`);
    return s.lines.map((l) => `${"  ".repeat(l.level - 1)}${l.label}${l.note ? ` [${l.note}]` : ""}`);
  };

  it("opens to a depth, everything, or nothing", () => {
    expect(propose("open two levels", t, TODAY).hunks[0]).toMatchObject({ part: "Layout", says: "Open the tree 2 levels deep", mold: { op: "expand", depth: 2 } });
    expect(propose("expand to depth 3", t, TODAY).hunks[0].mold).toEqual({ op: "expand", depth: 3 });
    expect(propose("expand everything", t, TODAY).hunks[0]).toMatchObject({ says: "Open every level of the tree, up to 8 deep", mold: { op: "expand", depth: 8 } });
    expect(propose("collapse all", t, TODAY).notUnderstood).toEqual([{ text: "collapse all", why: "the view already looks like that" }]);
    const open = treeOf(applyChanges(t, [change({ op: "expand", depth: 2 })], TODAY));
    expect(open.open).toBe(2);
    expect(propose("collapse all", open, TODAY).hunks[0].mold).toEqual({ op: "expand", depth: 0 });
    expect(propose("expand the tree", t, TODAY).notUnderstood).toEqual([]);
  });

  it("previews the lines a depth opens", () => {
    const [h] = propose("open one level", t, TODAY).hunks;
    const pv = need(hunkPreview(t, h, TODAY), "preview");
    expect(lines(pv.before)).toEqual(["src", "test", "README.md"]);
    expect(lines(pv.after)).toEqual(["src", "  test", "  main.ts", "test", "  b.test.ts", "README.md"]);
    expect(pv.summary).toBe("3 lines show now and 6 lines after; no node is hidden.");
  });

  it("hides nodes by a rule at every level, with everything under them, reading children only when opened", () => {
    const [h] = propose("hide nodes named test", t, TODAY).hunks;
    expect(h).toMatchObject({ part: "Items", says: "Hide nodes where the name is test, with everything under them", mold: { op: "filter", column: "name", test: { is: "eq", value: "test" }, keep: false } });
    const pv = need(hunkPreview(t, h, TODAY), "preview");
    expect(lines(pv.before)).toEqual(["  test", "test"]);
    expect(pv.summary).toBe("2 nodes match and would be hidden, with everything under them. Before shows them.");
    let reads = 0;
    const lazy: ViewSpec = { kind: "tree", roots: [{ label: "top", value: 1, children: () => { reads++; return [{ label: "test", value: 2 }, { label: "keep", value: 3 }]; } }] };
    const pruned = treeOf(applyChanges(lazy, [h], TODAY));
    expect(reads).toBe(0);
    expect(names(pruned.roots)).toEqual(["top", "  keep"]);
    expect(names(treeOf(applyChanges(t, [h], TODAY)).roots)).toEqual(["src", "  main.ts", "README.md"]);
  });

  it("marks nodes with a word, and says why a tree takes no sort, limit or show-only", () => {
    const [m] = propose("mark nodes containing test.ts red", t, TODAY).hunks;
    expect(m.mold).toEqual({ op: "mark", column: "name", test: { is: "contains", value: "test.ts" }, tone: "danger", note: "Test.ts" });
    const pv = need(hunkPreview(t, m, TODAY), "preview");
    expect(lines(pv.before)).toEqual(["    a.test.ts", "  b.test.ts"]);
    expect(lines(pv.after)).toEqual(["    a.test.ts [Test.ts]", "  b.test.ts [Test.ts]"]);
    const marked = treeOf(applyChanges(t, [m], TODAY));
    const deep = marked.roots[0].children?.()[0].children?.()[0];
    expect([deep?.label, deep?.tone, deep?.note]).toEqual(["a.test.ts", "danger", "Test.ts"]);
    const p = propose("sort by name, show only the first 2, only nodes named src", t, TODAY);
    expect(p.hunks).toEqual([]);
    expect(p.notUnderstood.map((x) => x.why)).toEqual([
      "a tree keeps its own order",
      "a tree is not cut to its first few nodes; hide nodes by a rule instead",
      "a tree can only hide nodes: showing only some would hide the nodes above them too",
    ]);
  });

  it("never walks a tree past its bound, even an endless one", () => {
    const endless = (n: number): TreeNode => ({ label: `n${n}`, value: n, children: () => [1, 2, 3, 4].map((k) => endless(n * 4 + k)) });
    const big: ViewSpec = { kind: "tree", roots: [endless(0)] };
    const p = propose("hide nodes named n6 and open two levels", big, TODAY);
    expect(p.hunks.map((h) => h.mold.op)).toEqual(["filter", "expand"]);
    expect(need(hunkPreview(big, p.hunks[0], TODAY), "preview").summary).toContain("I looked through the first 500 nodes, 6 levels deep");
  });
});

describe("stored changes on other kinds of view", () => {
  it("keeps group and expand shapes, drops bad ones, and skips a change a kind of view cannot take", () => {
    const g: Change = { id: "c1", says: "Group", part: "Rows", mold: { op: "group", column: "owner" } };
    const e: Change = { id: "c2", says: "Open", part: "Layout", mold: { op: "expand", depth: 2 } };
    expect(cleanChanges([g, e, { ...e, id: "c3", mold: { op: "expand", depth: 99 } }, { ...e, id: "c4", mold: { op: "expand" } }, { ...g, part: "Nodes" }])).toEqual([g, e]);
    const l = list(["b", "a"]);
    expect(applyChanges(l, [{ ...g, mold: { op: "move", column: "item", to: "last" } }, e], TODAY)).toBe(l);
    expect(applyChanges(spec, [e], TODAY)).toBe(spec);
  });

  it("offers suggestions it can itself understand, for lists, bar charts and trees", () => {
    const views: ViewSpec[] = [
      list(["Gamma", "alpha", "Beta", "delta", "eps", "zeta"]),
      bars([3, 9, 1, 12, 7, 4], (n: number) => n, (n: number) => `n${n}`),
      tree([{ n: "a", k: [{ n: "bb", k: [] }] }], (x: { k: unknown[] }) => x.k, (x: { n: string }) => x.n),
    ];
    for (const v of views) {
      const ideas = suggestions(v, TODAY);
      expect(ideas.length).toBeGreaterThan(1);
      for (const s of ideas) expect(propose(s, v, TODAY)).toMatchObject({ notUnderstood: [] });
    }
  });
});
