// What a report on an app's records says (core/app/reports.ts). docs/design/builder-app-reports.md
import { describe, expect, it } from "vitest";
import { type AppRecord, RECORD_LIMITS, recordTools, tablesOf } from "../src/core/app/records";
import { type Report, REPORT_LIMITS, type ReportPart, reportTools } from "../src/core/app/reports";

const HTML = '<script type="application/json" data-mini-tables>{"firms":{"one":"firm","fields":{"name":"text!"}},"visits":{"one":"visit","fields":{"title":"text!","day":"date","status":"choice: Planned | Done | Cancelled","hours":"number","rate":"number","rating":"number","tags":"list","paid":"yesno","firm":"link: firms","due":"date"}}}</script><script>mini.table("visits")</script>';
const tables = tablesOf(HTML);
const tools = recordTools(RECORD_LIMITS);
const about = reportTools(tools, REPORT_LIMITS, tables);
const NOW = new Date(2026, 11, 15, 10);
const at = (y: number, m: number, d: number) => new Date(y, m - 1, d, 9).getTime();
const visit = (id: string, more: Record<string, unknown> = {}, added = at(2026, 12, 10)): AppRecord => ({ id, createdAt: added, updatedAt: added, title: id, day: null, status: "Planned", hours: null, rate: null, rating: null, tags: [], paid: false, firm: null, due: null, ...more });
const rows = (list: AppRecord[], firms: AppRecord[] = []) => (t: string) => (t === "visits" ? list : firms);
const part = (more: Partial<ReportPart> = {}): ReportPart => ({ table: "visits", look: "figure", ...more });
const said = (r: { rows: { label: string; value: number | null }[] }) => r.rows.map((x) => [x.label, x.value]);

describe("working a report out", () => {
  it("counts, adds up and averages, and says how many had no number", () => {
    const from = rows([visit("a", { hours: 0.1 }), visit("b", { hours: 0.2 }), visit("c")]);
    expect(about.result(part(), "all", from, NOW)).toMatchObject({ title: "Visits", total: 3, notes: [] });
    expect(about.result(part({ of: "hours" }), "all", from, NOW)).toMatchObject({ title: "Total hours", total: 0.3, notes: ["1 of 3 visits has no hours."] });
    expect(about.result(part({ of: "hours", average: true }), "all", from, NOW).total).toBeCloseTo(0.15);
    expect(about.result(part({ of: "hours", average: true }), "all", rows([visit("c")]), NOW).total).toBeNull();
  });

  it("keeps the options in the app's order, also one nobody chose, and puts none last", () => {
    const from = rows([visit("a", { status: "Done" }), visit("b", { status: "Done" }), visit("c")]);
    expect(said(about.result(part({ by: "status", look: "bars" }), "all", from, NOW))).toEqual([["Planned", 1], ["Done", 2], ["Cancelled", 0]]);
    const firms = [{ id: "f1", createdAt: 1, updatedAt: 1, name: "Harbor" }] as AppRecord[];
    expect(said(about.result(part({ by: "firm", look: "bars" }), "all", rows([visit("a"), visit("b"), visit("c", { firm: "f1" }), visit("d", { firm: "gone" })], firms), NOW))).toEqual([["Harbor", 1], ["No firm", 3]]);
  });

  it("counts a record once where it says one thing twice, or several of what is drawn as one", () => {
    const list = [visit("two", { tags: ["Red", "red"], hours: 5 }), ...Array.from({ length: 12 }, (_, i) => visit(`v${i}`, { tags: i === 0 ? ["t10", "t11"] : [`t${i}`], hours: 1 }))];
    const r = about.result(part({ by: "tags", look: "bars" }), "all", rows(list), NOW);
    expect(r.rows.find((x) => x.label === "Red")).toMatchObject({ value: 1, many: 1 });
    for (const x of [...r.rows, ...r.chart]) expect([x.label, x.value]).toEqual([x.label, about.behind(x).length]);
    const hours = about.result(part({ by: "tags", look: "bars", of: "hours" }), "all", rows(list), NOW);
    for (const x of [...hours.rows, ...hours.chart]) expect([x.label, x.value]).toEqual([x.label, about.behind(x).reduce((n, v) => n + Number(v.hours), 0)]);
  });

  it("copies a name with a quotation mark as one cell, so that a sheet does not take the next lines into it", () => {
    const r = about.result(part({ by: "tags", look: "bars" }), "all", rows([visit("a", { tags: ['"Big" one'] }), visit("b", { tags: ["=Two"] })]), NOW);
    expect(about.tabbed(r).split("\n").slice(1).sort()).toEqual(['"""Big"" one"\t1', "'=Two\t1"]);
  });

  it("has a place for every record where the year of one was typed as 26", () => {
    const from = rows([visit("typo", { day: "0026-12-31", hours: 1 }), visit("b", { day: "2026-12-02", hours: 2 }), visit("c", { day: "2026-12-14", hours: 3 })]);
    for (const per of [undefined, "day", "week", "month", "year"] as const) {
      const r = about.result(part({ by: "day", look: "bars", of: "hours", ...(per ? { per } : {}) }), "all", from, NOW);
      expect([r.total, r.rows.reduce((n, x) => n + (x.value ?? 0), 0), r.chart.at(-1)?.value]).toEqual([6, 6, 5]);
    }
    expect(about.result(part({ by: "day", look: "bars", per: "day" }), "0026-12-30..0027-01-02", from, NOW).rows.map((x) => x.value)).toEqual([0, 1, 0, 0]);
  });

  it("says 0 and not -0 where what came in and what went out cancel out", () => {
    const from = rows([visit("a", { hours: 0.3 }), visit("b", { hours: -0.1 }), visit("c", { hours: -0.2 })]);
    for (const average of [undefined, true] as const) {
      const r = about.result(part({ by: "status", look: "bars", of: "hours", ...(average ? { average } : {}) }), "all", from, NOW);
      expect([r.total, about.tabbed(r).split("\n")[1]]).toEqual([0, "Planned\t0"]);
    }
    expect(about.tabbed(about.result(part({ by: "status", look: "bars", of: "hours" }), "all", rows([visit("a", { hours: -0.001 })]), NOW)).split("\n")[1]).toBe("Planned\t0");
  });

  it("keeps the latest records in days however old the first one is, and takes a moment by this computer's clock", () => {
    const old = [visit("born", { day: "1987-05-01" }), visit("new", { day: "2026-12-14" })];
    const r = about.result(part({ by: "day", look: "line", per: "day" }), "all", rows(old), NOW);
    expect(r.rows.reduce((n, x) => n + (x.value ?? 0), 0)).toBe(2);
    expect(r.chart.reduce((n, x) => n + (x.value ?? 0), 0)).toBe(1);
    const calls = tablesOf('<script type="application/json" data-mini-tables>{"calls":{"one":"call","fields":{"who":"text!","at":"text"}}}</script><script>mini.table("calls")</script>');
    const late = new Date(2026, 11, 15, 0, 20), early = new Date(2026, 11, 14, 23, 40);
    const got = reportTools(tools, REPORT_LIMITS, calls).result({ table: "calls", look: "figure" }, "2026-12-15..2026-12-15", () => [late, early].map((d, i) => ({ id: `c${i}`, createdAt: 1, updatedAt: 1, who: "x", at: d.toISOString() })) as unknown as AppRecord[], NOW);
    expect(got.total).toBe(1);
  });

  it("knows the records behind each number, also behind what is drawn as one and behind a stretch of time", () => {
    const list = Array.from({ length: 12 }, (_, i) => visit(`v${i}`, { tags: i === 0 ? ["t0", "t11"] : [`t${i}`], hours: i, day: `2026-12-${String((i % 3) + 1).padStart(2, "0")}` }));
    const ids = (r: AppRecord[]) => r.map((x) => x.id);
    const r = about.result(part({ by: "tags", look: "bars" }), "all", rows(list), NOW);
    const other = r.chart.at(-1);
    expect(other?.label).toBe("Other (5)");
    for (const x of r.rows) expect(about.behind(x)).toHaveLength(x.many);
    // One that is in two of them is there once.
    expect(new Set(ids(about.behind(other ?? {}))).size).toBe(about.behind(other ?? {}).length);
    const days = about.result(part({ by: "day", per: "day", look: "line" }), "all", rows(list), NOW);
    expect(ids(about.behind(days.rows[1] ?? {}))).toEqual(["v1", "v4", "v7", "v10"]);
    expect(about.listed(part({ of: "hours" }), about.behind(days.rows[1] ?? {})).map((x) => [x.name, x.value, x.day])).toEqual([["v10", 10, "December 2, 2026"], ["v7", 7, "December 2, 2026"], ["v4", 4, "December 2, 2026"], ["v1", 1, "December 2, 2026"]]);
  });

  it("takes the quarter, last year and two days of one's own, and says how it compares with the time before", () => {
    const from = rows([visit("a", { day: "2025-02-01" }), visit("b", { day: "2025-11-30" }), visit("c", { day: "2026-07-01" }), visit("d", { day: "2026-09-30" }), visit("e", { day: "2026-10-01" }), visit("f", { day: "2024-12-31" }), visit("g")]);
    const all = (span: Report["span"], now = NOW) => { const r = about.result(part(), span, from, now); return [r.total, r.change]; };
    expect([all("quarter"), all("lastquarter"), all("lastyear")]).toEqual([[1, undefined], [2, "2 more than the quarter before"], [2, "1 more than the year before"]]);
    // On New Year's Day the year that just ended is still a press away.
    expect([all("year", new Date(2027, 0, 1)), all("lastyear", new Date(2027, 0, 1)), all("lastquarter", new Date(2027, 0, 1))]).toEqual([[0, undefined], [3, "1 more than the year before"], [1, "1 fewer than the quarter before"]]);
    expect([all("2026-07-01..2026-09-30"), all("2026-09-30..2026-07-01"), all("2026-10-01..2026-10-01")]).toEqual([[2, "2 more than the 92 days before"], [2, "2 more than the 92 days before"], [1, "The same as the day before"]]);
    // One side left open, and what has no day is left out and said.
    expect([all("2026-07-01.."), all("..2025-02-01")]).toEqual([[3, undefined], [2, undefined]]);
    expect(about.result(part(), "2026-07-01..", from, NOW).notes).toEqual(["1 without a day is left out."]);
    const drawn = about.result(part({ by: "day", per: "month", look: "line" }), "..2025-02-28", from, NOW);
    expect(drawn.rows.map((x) => x.value)).toEqual([1, 0, 1]);
    expect([about.spanWords("2026-01-01..2026-03-31"), about.spanWords("2026-01-01.."), about.spanWords("lastyear")]).toEqual(["January 1, 2026 – March 31, 2026", "January 1, 2026 – …", "Last year"]);
    expect(["2026-01-01..2026-03-31", "lastyear", "someday", "2026-01-01"].map((span) => about.read({ title: "x", span, parts: [] })?.span)).toEqual(["2026-01-01..2026-03-31", "lastyear", "all", "all"]);
  });

  it("counts only those with any of several values, once each, and an app from before leaves such a part out", () => {
    const from = rows([visit("a", { status: "Done", tags: ["x", "y"] }), visit("b"), visit("c", { status: "Cancelled", tags: ["y"] })]);
    const open = part({ by: "status", look: "bars", only: about.onlyOf("status", ["planned", "done", "done"]) });
    expect(open.only).toEqual({ field: "status", in: ["planned", "done"] });
    // What was left out is no empty bar.
    expect([about.result(open, "all", from, NOW).title, said(about.result(open, "all", from, NOW))]).toEqual(["Visits by status, Planned or Done", [["Planned", 1], ["Done", 1]]]);
    expect(about.result(part({ only: { field: "tags", in: ["x", "y"] } }), "all", from, NOW)).toMatchObject({ title: "Visits, x or y", total: 2 });
    expect(about.result(part({ only: { field: "tags", in: ["x", "y", "", "p", "q"] } }), "all", from, NOW)).toMatchObject({ title: "Visits, x, y, no tags, Other (2)", total: 3 });
    // One value is kept the way it always was. More are under a name an older app does not take for one.
    expect(about.onlyOf("status", ["done"])).toEqual({ field: "status", is: "done" });
    const saved = about.read({ title: "Open", span: "all", parts: [open, { ...open, only: { field: "status", in: [] } }, { ...open, only: { field: "status", in: ["done", 4] } }] });
    expect(saved?.parts.map((p) => p.only)).toEqual([{ field: "status", in: ["planned", "done"] }, { field: "status", is: "done" }]);
    expect(typeof (open.only as { is?: unknown }).is).toBe("undefined");
  });

  it("goes by the name of a record kept in another app", () => {
    const own = tablesOf('<script type="application/json" data-mini-tables>{"jobs":{"one":"job","title":"what","fields":{"what":"text!","customer":"record: customer"}}}</script><script>mini.table("jobs")</script>');
    const jobs = reportTools(tools, REPORT_LIMITS, own);
    const job = (id: string, customer: unknown) => ({ id, createdAt: 1, updatedAt: 1, what: id, customer }) as AppRecord;
    const list = [job("a", { ref: "mini://1", name: "Harbor" }), job("b", { ref: "mini://1", name: "Harbor" }), job("c", { name: "Pine" }), job("d", null)];
    const split = { table: "jobs", by: "customer", look: "bars" } as const;
    expect(said(jobs.result(split, "all", () => list, NOW))).toEqual([["Harbor", 2], ["Pine", 1], ["No customer", 1]]);
    expect(jobs.starting(() => list, false).parts).toContainEqual(split);
    expect(jobs.result({ table: "jobs", look: "figure", only: { field: "customer", is: "harbor" } }, "all", () => list, NOW)).toMatchObject({ title: "Jobs, Harbor", total: 2 });
  });

  it("goes by when something came in, also where that is kept as words, and not by when to look at it again", () => {
    const own = tablesOf('<script type="application/json" data-mini-tables>{"asks":{"one":"ask","title":"what","fields":{"what":"text!","came":"text","again":"date"}}}</script><script>mini.table("asks")</script>');
    const asks = reportTools(tools, REPORT_LIMITS, own);
    const ask = (id: string, came: string) => ({ id, createdAt: NOW.getTime(), updatedAt: 1, what: id, came, again: "2020-01-01" }) as AppRecord;
    const list = [ask("a", "2026-01-05T10:00"), ask("b", "2026-01-06 11:00"), ask("c", "2026-01-07")];
    expect(asks.starting(() => list, false).parts).toContainEqual({ table: "asks", by: "came", look: "line" });
    expect(asks.result({ table: "asks", by: "came", look: "line" }, "all", () => list, NOW).notes).toEqual([]);
    // Words that are no day count by the day the record was added.
    expect(asks.starting(() => [ask("a", "after lunch")], false).parts.some((p) => p.by === "came")).toBe(false);
    expect(asks.result({ table: "asks", look: "figure" }, "week", () => [ask("a", "after lunch")], NOW).total).toBe(1);
  });

  it("takes the same word in other letters as one, and counts a record with several in each", () => {
    const r = about.result(part({ by: "tags", look: "bars" }), "all", rows([visit("a", { tags: ["Urgent", "home"] }), visit("b", { tags: ["urgent"] })]), NOW);
    expect(said(r)).toEqual([["Urgent", 2], ["home", 1]]);
    expect(r.notes).toEqual(["Visit with several counts in each."]);
    expect(about.looks(part({ by: "tags" }))).not.toContain("split");
  });

  it("draws the largest ones and the rest as Other, and keeps all of them for the table", () => {
    const list = Array.from({ length: 12 }, (_, i) => Array.from({ length: 12 - i }, (_, n) => visit(`${i}-${n}`, { title: `Kind ${i}` }))).flat();
    const r = about.result(part({ by: "title", look: "bars" }), "all", rows(list), NOW);
    expect(r.rows).toHaveLength(12);
    expect(r.chart).toHaveLength(REPORT_LIMITS.groups);
    expect(r.chart[r.chart.length - 1]).toEqual({ label: "Other (5)", value: 15, many: 15 });
    expect(about.result(part({ by: "title", look: "split" }), "all", rows(list), NOW).chart).toHaveLength(REPORT_LIMITS.shares);
  });

  it("goes over time without a gap where nothing happened, in steps that fit", () => {
    const from = rows([visit("a", { day: "2026-12-01", hours: 2 }), visit("b", { day: "2026-12-04", hours: 1 }), visit("c", { day: "2026-12-04", hours: 1 }), visit("d")]);
    const r = about.result(part({ by: "day", of: "hours", look: "line" }), "all", from, NOW);
    expect(r).toMatchObject({ title: "Total hours by day", split: "Day" });
    expect(r.rows.map((x) => x.value)).toEqual([2, 0, 0, 2]);
    expect(r.notes).toContain("1 without a day is left out.");
    const year = rows([visit("a", { day: "2025-11-20" }), visit("b", { day: "2026-02-01" })]);
    expect(about.result(part({ by: "day", look: "line" }), "all", year, NOW).rows.map((x) => x.value)).toHaveLength(11);
    expect(about.result(part({ by: "day", per: "month", look: "line" }), "all", year, NOW).rows.map((x) => x.value)).toEqual([1, 0, 0, 1]);
    // A week starts on Monday.
    expect(about.result(part({ by: "day", per: "week", look: "bars" }), "all", rows([visit("a", { day: "2026-12-13" }), visit("b", { day: "2026-12-14" })]), NOW).rows.map((x) => x.value)).toEqual([1, 1]);
  });

  it("looks at one time by the day a record is about, and compares it with the time before", () => {
    const from = rows([visit("a", { day: "2026-12-15" }), visit("b", { day: "2026-12-09" }), visit("c", { day: "2026-12-08" }), visit("d", { day: "2026-11-02" }), visit("e")]);
    expect(about.result(part(), "week", from, NOW)).toMatchObject({ total: 2, change: "1 more than the 7 days before", notes: ["1 without a day is left out."] });
    expect(about.result(part(), "month", from, NOW)).toMatchObject({ total: 3 });
    expect(about.result(part(), "last", from, NOW)).toMatchObject({ total: 1, change: "1 more than the month before" });
    expect(about.result(part(), "month", from, NOW).change).toBeUndefined();
  });

  it("counts only those with one value, and says so in the title", () => {
    const from = rows([visit("a", { status: "Done", paid: true }), visit("b", { status: "Done" }), visit("c")]);
    expect(about.result(part({ only: { field: "status", is: "done" } }), "all", from, NOW)).toMatchObject({ title: "Visits, Done", total: 2 });
    expect(about.result(part({ only: { field: "paid", is: "no" } }), "all", from, NOW)).toMatchObject({ title: "Visits, not paid", total: 2 });
    expect(about.valuesOf(tables[1] as never, "status", from).map((v) => v.is)).toEqual(["planned", "done", "cancelled"]);
  });
});

describe("a report split twice", () => {
  const list = [visit("a", { status: "Done", hours: 2, firm: "f1", day: "2026-11-03" }), visit("b", { status: "Done", hours: 3, firm: "f2", day: "2026-12-01" }), visit("c", { hours: 1, firm: "f1", day: "2026-12-02" }), visit("d", { status: "Done", firm: "f1" }), visit("e", { hours: 4 })];
  const firms = [{ id: "f1", createdAt: 1, updatedAt: 1, name: "Harbor" }, { id: "f2", createdAt: 1, updatedAt: 1, name: "Pine" }] as AppRecord[];
  const from = rows(list, firms);
  it("has a column for each of the second, a gap where there is nothing, and what each row and column comes to", () => {
    const r = about.result(part({ of: "hours", by: "firm", and: "status", look: "table" }), "all", from, NOW);
    expect([r.title, r.notes]).toEqual(["Total hours by firm and status", ["1 of 5 visits has no hours."]]);
    expect(about.lines(r)).toEqual([["Firm", "Planned", "Done", "Cancelled", "Total"], ["Harbor", 1, 2, "", 3], ["Pine", "", 3, "", 3], ["No firm", 4, "", "", 4], ["Total", 5, 5, "", 10]]);
    expect(about.csv("R", [r], "All time")).toContain("Firm,Planned,Done,Cancelled,Total\r\nHarbor,1,2,,3\r\n");
    const mean = about.result(part({ of: "hours", average: true, by: "status", and: "firm", look: "table" }), "all", from, NOW);
    expect(about.lines(mean)).toEqual([["Status", "Pine", "Harbor", "No firm", "All"], ["Planned", "", 1, 4, 2.5], ["Done", 3, 2, "", 2.5], ["Cancelled", "", "", "", ""], ["All", 3, 1.5, 4, 2.5]]);
  });
  it("goes down over time, and what has no day is in none of its totals", () => {
    const r = about.result(part({ by: "day", per: "month", and: "status", look: "table" }), "all", from, NOW);
    expect(r).toMatchObject({ title: "Visits by month and status", notes: ["2 without a day are left out."] });
    expect(about.lines(r).slice(1).map((l) => l.slice(1))).toEqual([["", 1, "", 1], [1, 1, "", 2], [1, 2, "", 3]]);
  });
  it("puts what is too many for columns in one, each record once", () => {
    const many = Array.from({ length: 12 }, (_, i) => visit(`v${i}`, { tags: [`t${i}`, "x"], hours: 1 }));
    const r = about.result(part({ of: "hours", by: "paid", and: "tags", look: "table" }), "all", rows(many), NOW);
    expect([r.across?.heads.length, r.across?.heads.at(-1), r.across?.cells[0]?.at(-1), r.across?.all]).toEqual([REPORT_LIMITS.groups, "Other (6)", 6, 12]);
    expect(r.notes).toEqual(["Visit with several counts in each."]);
  });
  it("never adds up two currencies, along a row or down a column", () => {
    const own = tablesOf('<script type="application/json" data-mini-tables>{"bills":{"one":"bill","title":"what","fields":{"what":"text!","amount":"number","currency":"choice: EUR | INR","paid":"yesno"}}}</script>');
    const bills = reportTools(tools, REPORT_LIMITS, own);
    const all = [["a", 5, "EUR", true], ["b", 100, "INR", true], ["c", 7, "EUR", false]].map(([id, amount, currency, paid]) => ({ id, createdAt: 1, updatedAt: 1, what: id, amount, currency, paid })) as unknown as AppRecord[];
    const lines = (by: string, and: string) => { const r = bills.result({ table: "bills", of: "amount", by, and, look: "table" }, "all", () => all, NOW); return [bills.lines(r), r.notes]; };
    expect(lines("paid", "currency")).toEqual([[["Paid", "EUR", "INR"], ["Yes", 5, 100], ["No", 7, ""], ["Total", 12, 100]], []]);
    expect(lines("currency", "paid")).toEqual([[["Currency", "Yes", "No", "Total"], ["EUR", 5, 7, 12], ["INR", 100, "", 100]], []]);
  });
  it("is read back, and by a field that is gone it is split once", () => {
    const read = (more: object) => about.read({ title: "x", span: "all", parts: [{ table: "visits", look: "table", by: "firm", ...more }] })?.parts[0];
    expect(read({ and: "status" })).toEqual({ table: "visits", by: "firm", and: "status", look: "table" });
    expect(read({ and: "@who" })).toMatchObject({ and: "@who" });
    for (const and of ["gone", "firm", "day", 7]) expect(read({ and })).toEqual({ table: "visits", by: "firm", look: "table" });
    // An earlier Mini knows nothing of the second split: what it reads is a table by the first.
    expect(about.looks(part({ by: "firm" }))).toContain("table");
  });
});

describe("archived records in a report", () => {
  it("count unless the report leaves them out, and it says how many there are", () => {
    const from = rows([visit("a", { hours: 2 }), tools.shelve(visit("b", { hours: 3 }), "Asha")]);
    const p = part({ of: "hours" });
    expect(about.result(p, "all", from, NOW).total).toBe(5);
    expect(about.result(p, "all", from, NOW, true).total).toBe(2);
    expect(about.archived({ title: "", span: "all", parts: [p, p] }, from)).toBe(1);
    expect(about.read({ title: "x", span: "all", parts: [], without: true })).toEqual({ title: "x", span: "all", parts: [], without: true });
    expect(about.read({ title: "x", span: "all", parts: [], without: "yes" })).not.toHaveProperty("without");
  });
});

describe("a report as it was saved", () => {
  const saved = (parts: unknown[]) => about.read({ title: " My  report ", span: "week", parts });

  it("leaves out what the app no longer keeps, and never a condition alone", () => {
    expect(about.read(null)).toBeNull();
    expect(about.read({ title: 1, parts: [] })).toBeNull();
    expect(saved([{ table: "gone", look: "figure" }, { table: "visits", of: "price", look: "figure" }, { table: "visits", by: "colour", look: "bars" }, { table: "visits", look: "figure", only: { field: "colour", is: "red" } }, { table: "visits", by: "status", look: "pie" }]))
      .toEqual({ title: "My report", span: "week", parts: [{ table: "visits", by: "status", look: "bars" }] });
  });

  it("reads back what it made", () => {
    const report: Report = { title: "Week", span: "days", parts: [part({ of: "hours", average: true, by: "day", per: "week", look: "line", only: { field: "status", is: "done" } }), part({ by: "@who", look: "split" })] };
    expect(about.read(JSON.parse(JSON.stringify(report)))).toEqual(report);
  });
});

describe("the report every app starts with", () => {
  it("has figures and charts of what the records hold, and nothing of an empty table", () => {
    const list = Array.from({ length: 5 }, (_, i) => visit(`v${i}`, { day: `2026-12-0${i + 1}`, hours: i, due: "2027-01-01" }));
    const r = about.starting(rows(list));
    expect(r.title).toBe("Overview");
    expect(r.parts[0]).toEqual({ table: "visits", look: "figure" });
    expect(r.parts).toContainEqual({ table: "visits", of: "hours", look: "figure" });
    expect(r.parts).toContainEqual({ table: "visits", of: "hours", by: "day", look: "line" });
    expect(r.parts).toContainEqual({ table: "visits", by: "status", look: "bars" });
    expect(r.parts.some((p) => p.table === "firms")).toBe(false);
    expect(about.starting(rows(list), true).parts).toContainEqual({ table: "visits", by: "@who", look: "bars" });
    expect(about.read(r)).toEqual(r);
    expect(about.starting(rows([])).parts).toEqual([]);
  });
});

describe("the numbers as a file", () => {
  it("has every group, not only the drawn ones, and no text that runs as a formula", () => {
    const list = [visit("a", { title: "=HYPERLINK(1)", hours: 1.234 }), visit("b", { title: 'Say "hi", twice', hours: 2 })];
    const results = [about.result(part(), "all", rows(list), NOW), about.result(part({ of: "hours", by: "title", look: "bars" }), "all", rows(list), NOW)];
    expect(about.csv("Visits: Week", results, "All time")).toBe('\ufeffVisits: Week\r\nAll time\r\n\r\nVisits,2\r\n\r\nTotal hours by title\r\nTitle,Total hours\r\n"Say ""hi"", twice",2\r\n\'=HYPERLINK(1),1.23\r\n'.replace("'=HYPERLINK(1)", "'=HYPERLINK(1)"));
  });
});
