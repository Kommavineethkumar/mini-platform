// Moldable by talking: a name that fits several columns is asked about, a change that contradicts an accepted one takes its
// place (and its Undo brings the old one back), and the plain ways of asking for a sort, a filter, a rename or a number format.
import { describe, expect, it } from "vitest";
import { acceptChange, applyChanges, changePreview, cleanChanges, formatCell, nextChangeId, numberOf, propose, replacedBy, undoChange, type Change, type Mold } from "../src/core/molds";
import { bars, list, table, type ViewSpec } from "../src/core/views";

const TODAY = new Date(2026, 11, 9);
const plain = table([
  { title: "Ship notes", owner: "Maya", status: "open", stage: "open", "start date": "2026-11-05", "end date": "2026-12-20", cost: 1200.5, price: 90 },
  { title: "Fix login", owner: "Dev", status: "done", stage: "open", "start date": "2026-11-01", "end date": "2026-12-02", cost: 80, price: 300 },
  { title: "Write docs", owner: "", status: "open", stage: "held", "start date": "2026-10-01", "end date": "2026-12-22", cost: 45, price: 2000 },
]);
const ask = (request: string, spec: ViewSpec = plain) => propose(request, spec, TODAY);
const only = (request: string, spec: ViewSpec = plain): Mold | undefined => { const p = ask(request, spec); return p.hunks.length === 1 && !p.questions && !p.notUnderstood.length ? p.hunks[0].mold : undefined; };
const options = (request: string) => (ask(request).questions ?? []).map((q) => q.options.map((o) => [o.label, o.change.mold]));
const titles = (s: ViewSpec) => (s.kind === "table" ? s.rows.map((r) => r.cells[0]) : []);
const need = <T,>(x: T | undefined, what: string): T => { if (x === undefined) throw new Error(`missing ${what}`); return x; };

/** A tool as the page keeps it: say something, accept what is proposed, undo by what it says. */
function tool(base: ViewSpec = plain) {
  let changes: Change[] | undefined;
  const now = () => applyChanges(base, changes, TODAY);
  const say = (request: string) => propose(request, now(), TODAY, { changes, plain: base });
  return {
    now, say, get changes() { return changes ?? []; },
    accept(request: string) {
      const p = say(request);
      const h = need(p.hunks[0], `a change for "${request}" (${JSON.stringify(p.notUnderstood)})`);
      const pv = need(changePreview(now(), h, { changes, plain: base }, TODAY), "preview");
      changes = cleanChanges(JSON.parse(JSON.stringify(acceptChange(changes, h).changes)));
      return { h, pv };
    },
    undo(says: string) { changes = undoChange(changes, need((changes ?? []).find((c) => c.says.startsWith(says)), says).id); },
    says: () => (changes ?? []).map((c) => c.says),
  };
}

describe("a name that fits several columns", () => {
  it("asks which, with the whole change for each", () => {
    expect(options("put the date first")).toEqual([[["start date", { op: "move", column: "start date", to: "first" }], ["end date", { op: "move", column: "end date", to: "first" }]]]);
    expect(ask("put the date first").hunks).toEqual([]);
    expect(options("rename date to When")[0]?.map(([l]) => l)).toEqual(["start date", "end date"]);
  });

  it("asks about a value that is in several columns, unless the request names one of them", () => {
    expect(options("hide open rows")).toEqual([[["status", { op: "filter", column: "status", test: { is: "eq", value: "open" }, keep: false }], ["stage", { op: "filter", column: "stage", test: { is: "eq", value: "open" }, keep: false }]]]);
    expect(only("hide rows where status is open")).toMatchObject({ column: "status" });
    expect(only("hide rows with open stage")).toMatchObject({ column: "stage" });
  });

  it("asks which date is late and which number is over, when none is named", () => {
    expect(options("make overdue rows red")[0]?.map(([l]) => l)).toEqual(["start date", "end date"]);
    expect(options("only rows over 100")[0]?.map(([l]) => l)).toEqual(["cost", "price"]);
  });

  it("does not ask when a whole name fits, when the choice makes no difference, or when only one column can take it", () => {
    expect(only("put end date first")).toEqual({ op: "move", column: "end date", to: "first" });
    expect(only("put the end first")).toEqual({ op: "move", column: "end date", to: "first" });
    const t = table([{ "order id": "a7", "order total": 5 }, { "order id": "b2", "order total": 9 }]);
    expect(only("only rows with order over 6", t)).toMatchObject({ column: "order total", test: { is: "gt", value: 6 } });
  });

  it("proposes the clear parts beside the question", () => {
    const p = ask("hide the price column and put the date first");
    expect(p.hunks.map((h) => h.says)).toEqual(['Hide the "price" column']);
    expect(p.questions).toHaveLength(1);
  });
});

describe("a change that contradicts an accepted one", () => {
  it.each<[string, string, string]>([
    ["sort by owner", "sort by cost, highest first", 'Sort rows by "cost", highest first'],
    ["put owner first", "put owner last", 'Put "owner" last'],
    ["show only the first 1", "show only the first 2", "Show only the first 2 rows"],
    ["hide done rows", "show only done rows", 'Show only rows where "status" is done'],
    ["show only rows where owner is Maya", "show only rows where owner is Dev", 'Show only rows where "owner" is Dev'],
    ["only rows where cost is over 70", "only rows where cost is over 40", 'Show only rows where "cost" is over 40'],
    ["mark done rows red", "mark done rows green", 'Mark rows green, with the word "Done", where "status" is done'],
    ["group by owner", "group by status", 'Group rows by "status", under a header with a count for each'],
    ["show cost in dollars", "show cost in euros", 'Show "cost" in euros'],
  ])("%s, then %s: the new one takes its place, and Undo brings the old one back", (first, second, says) => {
    const t = tool();
    t.accept("hide the price column");
    t.accept(first);
    const before = t.now(), kept = t.changes;
    const { h, pv } = t.accept(second);
    expect(replacedBy(kept, h.mold).map((r) => r.change)).toEqual([kept[1]]);
    expect(pv.after).not.toEqual(pv.before);
    expect(t.says()).toEqual(['Hide the "price" column', says]);
    expect(t.now()).toEqual(applyChanges(plain, [kept[0], h], TODAY));
    t.undo(says);
    expect(t.changes).toEqual(kept);
    expect(t.now()).toEqual(before);
  });

  it("keeps both when they add up", () => {
    const t = tool();
    for (const s of ["hide done rows", "hide rows where owner is Maya", "hide the price column", "hide the stage column", "mark rows where status is open green"]) t.accept(s);
    expect(t.changes).toHaveLength(5);
    const range = tool();
    range.accept("only rows where cost is over 50");
    range.accept("only rows where cost is under 1000");
    expect(range.changes).toHaveLength(2);
    expect(titles(range.now())).toEqual(["Fix login"]);
  });

  it("follows a column through its renames, and renames from its first name", () => {
    const t = tool();
    t.accept("sort by cost");
    t.accept("rename cost to Spend");
    t.accept("sort by Spend, highest first");
    expect(t.says()).toEqual(['Rename "cost" to "Spend"', 'Sort rows by "Spend", highest first']);
    // The sort names "Spend", so both renames stay, one after the other, and the sort still works.
    t.accept("rename Spend to Money");
    expect(t.says()).toHaveLength(3);
    expect(titles(t.now())).toEqual(["Ship notes", "Fix login", "Write docs"]);
    const r = tool();
    r.accept("rename cost to Spend");
    r.accept("rename Spend to Money");
    expect(r.says()).toEqual(['Rename "cost" to "Money"']);
    r.undo("Rename");
    expect(r.says()).toEqual(['Rename "cost" to "Spend"']);
  });

  it("orders groups that came with an order: one change, still the same group", () => {
    const t = tool();
    t.accept("group by status, largest first");
    t.accept("order the groups smallest first");
    expect(t.changes.map((c) => c.mold)).toEqual([{ op: "group", column: "status", order: { by: "size", dir: "asc" } }]);
    expect(t.says()).toEqual(['Group rows by "status", under a header with a count for each, the groups by size, smallest first']);
  });

  it("goes back one change of mind at a time, with ids that never meet, and lets go of the oldest", () => {
    const t = tool();
    for (const s of ["show only the first 1", "show only the first 2"]) t.accept(s);
    t.accept("hide the stage column");
    expect(new Set([...t.changes, ...t.changes.flatMap((c) => (c.replaced ?? []).map((r) => r.change))].map((c) => c.id)).size).toBe(3);
    t.undo("Show only the first 2");
    expect(t.says()).toEqual(["Show only the first row", 'Hide the "stage" column']);
    let changes: Change[] = [];
    for (let n = 1; n <= 20; n++) changes = acceptChange(changes, { id: "", says: `${n}`, part: "Rows", mold: { op: "limit", n } }).changes;
    let deep = 0;
    for (let c: Change | undefined = changes[0]; c?.replaced; c = c.replaced[0]?.change) deep++;
    expect(deep).toBe(5);
    expect(nextChangeId(changes)).not.toBe(changes[0].id);
  });

  it("says when the rows named are left out already, and where to take a change back", () => {
    const t = tool();
    t.accept("hide done rows");
    t.accept("hide the stage column");
    expect(t.say("mark done rows red").notUnderstood[0]?.why).toBe("the rows it names are left out already by a change you accepted");
    expect(t.say("show the stage column").notUnderstood[0]?.why).toBe('"stage" is hidden by a change you accepted; undo that change to bring it back');
    expect(t.say("undo the sort").notUnderstood[0]?.why).toBe("to take a change back, press Undo beside it under Changes made by talking");
    expect(t.say("hide done rows").notUnderstood[0]?.why).toMatch(/left out already|already looks like that/);
  });

  it("works on a list and a bar chart too", () => {
    const l = tool(list(["Gamma", "alpha", "Beta"]));
    l.accept("sort A to Z");
    l.accept("sort Z to A");
    expect(l.says()).toEqual(["Sort items by the item, Z to A"]);
    const b = tool(bars([["open", 120], ["late", 40], ["done", 310]], (e: [string, number]) => e[1], (e: [string, number]) => e[0]));
    b.accept("only bars over 100");
    expect(b.accept("only bars over 30").pv.summary).toBe("2 bars become 3 bars.");
    expect(b.changes).toHaveLength(1);
  });

  it("reads what was replaced back from storage, and drops what is malformed", () => {
    const c = { id: "c2", says: "b", part: "Rows", mold: { op: "limit", n: 2 }, replaced: [{ at: 0, change: { id: "c1", says: "a", part: "Rows", mold: { op: "limit", n: 1 } } }, { at: -1, change: {} }, null] };
    expect(cleanChanges([c])?.[0].replaced).toEqual([{ at: 0, change: { id: "c1", says: "a", part: "Rows", mold: { op: "limit", n: 1 } } }]);
    expect(cleanChanges([{ ...c, replaced: "x" }])?.[0]).not.toHaveProperty("replaced");
  });
});

describe("more ways to say it", () => {
  it.each<[string, Mold]>([
    ["arrange by owner", { op: "sort", column: "owner", dir: "asc" }],
    ["lowest cost first", { op: "sort", column: "cost", dir: "asc" }],
    ["show the highest price first", { op: "sort", column: "price", dir: "desc" }],
    ["show title in alphabetical order", { op: "sort", column: "title", dir: "asc" }],
    ["get rid of stage", { op: "hide", column: "stage" }],
    ["don't show the stage column", { op: "hide", column: "stage" }],
    ["call the cost column Money spent", { op: "rename", column: "cost", as: "Money spent" }],
    ["call cost Amount", { op: "rename", column: "cost", as: "Amount" }],
    ["change the name of cost to Amount", { op: "rename", column: "cost", as: "Amount" }],
    ["just the done ones", { op: "filter", column: "status", test: { is: "eq", value: "done" }, keep: true }],
    ["filter by Maya", { op: "filter", column: "owner", test: { is: "eq", value: "Maya" }, keep: true }],
    ["show rows where owner is Maya", { op: "filter", column: "owner", test: { is: "eq", value: "Maya" }, keep: true }],
    ["show rows with cost over 1,000", { op: "filter", column: "cost", test: { is: "gt", value: 1000 }, keep: true }],
    ["only rows where cost is at least 80", { op: "filter", column: "cost", test: { is: "gte", value: 80 }, keep: true }],
    ["hide rows with cost 80 or less", { op: "filter", column: "cost", test: { is: "lte", value: 80 }, keep: false }],
    ["only rows without an owner", { op: "filter", column: "owner", test: { is: "eq", value: "" }, keep: true }],
    ["hide rows where owner is empty", { op: "filter", column: "owner", test: { is: "eq", value: "" }, keep: false }],
    ["show 2 rows", { op: "limit", n: 2 }],
    ["limit to two", { op: "limit", n: 2 }],
    ["show cost in dollars", { op: "format", column: "cost", symbol: "$" }],
    ["show cost as euros with no decimals", { op: "format", column: "cost", symbol: "€", places: 0 }],
    ["round the cost", { op: "format", column: "cost", places: 0 }],
    ["price with two decimals and commas", { op: "format", column: "price", places: 2, commas: true }],
  ])("%s", (request, mold) => {
    expect(ask(request)).toMatchObject({ hunks: [{ mold }], notUnderstood: [] });
    expect(only(request)).toEqual(mold);
  });

  it("knows a column called order from asking for an order", () => {
    const t = table([{ item: "b", order: 3 }, { item: "a", order: 4 }]);
    expect(only("hide the order column", t)).toEqual({ op: "hide", column: "order" });
    expect(only("order by item", t)).toEqual({ op: "sort", column: "item", dir: "asc" });
    expect(only("sort by order, highest first", t)).toEqual({ op: "sort", column: "order", dir: "desc" });
  });

  it("asks which currency rather than guess one, and says what holds no numbers", () => {
    expect(ask("show cost as currency").notUnderstood[0]?.why).toBe("it does not say which currency: dollars, euros, pounds or yen");
    expect(ask("show owner in dollars").notUnderstood[0]?.why).toBe('"owner" does not hold numbers');
    expect(ask("show it in dollars", list(["1", "2"])).notUnderstood[0]?.why).toBe("only a table writes its numbers another way");
  });

  it("writes numbers another way that still read, sort and compare as the same numbers", () => {
    expect(formatCell("1200.5", { symbol: "$" })).toBe("$1,200.50");
    expect(formatCell("-1200.5", { symbol: "$" })).toBe("-$1,200.50");
    expect(numberOf("-$1,200.50")).toBe(-1200.5);
    expect(formatCell("$1,200.50", { places: 0 })).toBe("$1,201");
    expect(formatCell("1200.5", { commas: true })).toBe("1,200.5");
    expect(formatCell("-0.2", { places: 0 })).toBe("0");
    expect(formatCell("1200", { symbol: "¥" })).toBe("¥1,200");
    expect(formatCell("n/a", { symbol: "$" })).toBe("n/a");
    const t = tool();
    expect(t.accept("show cost in dollars").pv.summary).toBe("1200.5 is shown as $1,200.50; the data stays the same.");
    t.accept("sort by cost");
    expect(titles(t.now())).toEqual(["Write docs", "Fix login", "Ship notes"]);
    t.accept("only rows where cost is over 60");
    expect(titles(t.now())).toEqual(["Fix login", "Ship notes"]);
    expect(cleanChanges([{ id: "c1", says: "x", part: "Style", mold: { op: "format", column: "cost", symbol: "<b>" } }, { id: "c2", says: "x", part: "Style", mold: { op: "format", column: "cost" } }])).toBeUndefined();
  });
});
