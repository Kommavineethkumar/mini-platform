// @vitest-environment node
// Many records at once (core/app/bring.ts): the rules a spreadsheet's rows and the import action share, columns to fields, the
// spreadsheet an app saves, and the copy of everything. docs/design/builder-app-import.md
import { describe, expect, it } from "vitest";
import { cellReader, COPY_KIND, type TakeOptions, recordWriter, rowTaker } from "../src/core/app/bring";
import { BROUGHT_IN, importBook } from "../src/core/app/broughtIn";
import { sheetWriter } from "../src/core/app/takeOut";
import { type AppRecord, RECORD_LIMITS, recordTools, type TableField, type TableSpec, tablesOf } from "../src/core/app/records";
import { makeReady } from "../src/core/ready";
import { inferColumns, readSheetText, sheetTable } from "../src/core/sheet";
import { columnReader } from "../src/core/sheet/columns";

const HTML = `<script type="application/json" data-mini-tables>${JSON.stringify({
  contacts: { one: "contact", title: "name", fields: { name: "text!", email: "email" } },
  leads: { one: "lead", title: "company", fields: { company: "text!", stage: "choice: New | Talking | Won", value: "number", followUp: "date", hot: "yesno", contact: "link: contacts", tags: "list", notes: "long", card: "file" } },
})}</script>`;
const tables = tablesOf(HTML);
const [contacts, leads] = tables as [(typeof tables)[number], (typeof tables)[number]];
const tools = recordTools(RECORD_LIMITS);
const rec = (id: string, fields: object, at = 1): AppRecord => ({ id, createdAt: at, updatedAt: at, ...fields }) as AppRecord;
const lead = (id: string, company: string, more: object = {}) => rec(id, { company, stage: "New", value: null, followUp: null, hot: false, contact: null, tags: [], notes: "", card: null, ...more });
const PEOPLE = [rec("p1", { name: "Jo Park", email: "" }), rec("p2", { name: "Kim", email: "" }), rec("p3", { name: "Kim", email: "" })];

const take = (rows: unknown[], here: AppRecord[] = [], o: Partial<TakeOptions> = {}) => {
  const t = rowTaker(tools, tables, leads, (n) => (n === "leads" ? here : PEOPLE), { limit: 5000, ...o });
  rows.forEach((r, i) => t.take(i + 1, r));
  return t.done();
};

describe("rows into a table", () => {
  it("keeps the rules of mini.table, and says by row what does not fit", () => {
    const out = take([{ company: "Acme", stage: "won", value: "$1,200", contact: "jo park" }, { stage: "New" }, { company: "B", stage: "Lost" }, { company: "C", contact: "Kim" }, { company: "D", owner: "me" }, "x", { company: "E", contact: "Nobody" }]);
    expect(out.added).toHaveLength(1);
    expect(out.added[0]).toMatchObject({ company: "Acme", stage: "Won", value: 1200, contact: "p1", tags: [] });
    expect(out.problems.map((p) => p.row)).toEqual([2, 3, 4, 5, 6, 7]);
    expect(out.problems.map((p) => p.message).join(" ")).toMatch(/Give the company of the lead\..*"Lost" is not a stage.*Several contacts are called "Kim".*There is no "owner" on the leads.*not a record.*There is no contact called "Nobody"/);
  });
  it("keeps what no two records may share, also between the rows", () => {
    const [items] = tablesOf('<script type="application/json" data-mini-tables>{"items":{"one":"item","title":"name","fields":{"name":"text!","sku":"text! unique"}}}</script>') as [(typeof tables)[number]];
    const here = [rec("a", { name: "Chair", sku: "C1" }), rec("b", { name: "Desk", sku: "D1" })];
    const t = rowTaker(tools, [items], items, () => here, { limit: 5000, each: true, match: "name" });
    [{ name: "Lamp", sku: "c1" }, { name: "Shelf", sku: "S1" }, { name: "Box", sku: "s1" }, { name: "Desk", sku: "C1" }, { name: "Chair", sku: "C2" }, { name: "Stool", sku: "C1" }].forEach((r, i) => t.take(i + 1, r));
    const out = t.done();
    // The chair gave its number up in row 5, so row 6 may have it.
    expect(out.added.map((r) => r.name)).toEqual(["Shelf", "Stool"]);
    expect(out.updated.map((u) => u.to.sku)).toEqual(["C2"]);
    expect(out.problems.map((p) => [p.row, p.message])).toEqual([[1, 'There is already an item with the sku "c1": Chair.'], [3, 'There is already an item with the sku "s1": Shelf.'], [4, 'There is already an item with the sku "C1": Chair.']]);
  });
  it("changes what is here by the match field, or skips it; a cell left empty changes nothing", () => {
    const here = [lead("a", "Acme", { value: 5, stage: "Won" }), lead("d1", "Twin"), lead("d2", "twin ")];
    const out = take([{ company: " ACME", value: 9 }, { company: "Twin" }, { company: "New one" }, { company: "Acme", value: 9 }], here, { match: "company" });
    expect(out.updated.map((u) => [u.from.value, u.to.value, u.to.stage, u.to.id])).toEqual([[5, 9, "Won", "a"]]);
    expect(out).toMatchObject({ skipped: 1, problems: [{ row: 2, message: expect.stringContaining("Several leads have the company") }] });
    expect(out.added.map((r) => r.company)).toEqual(["New one"]);
    const skip = take([{ company: "acme" }, { company: "twin" }, { company: "Z" }, { company: "Z" }], here, { match: "company", found: "skip" });
    expect([skip.skipped, skip.added.length, skip.problems.length]).toEqual([2, 2, 0]);
  });
  it("takes the same words under two different records for two", () => {
    const [customers, plans] = tablesOf('<script type="application/json" data-mini-tables>{"customers":{"one":"customer","title":"name","fields":{"name":"text!"}},"plans":{"one":"plan","title":"what","fields":{"what":"text!","customer":"link!: customers","seats":"number"}}}</script>') as [(typeof tables)[number], (typeof tables)[number]];
    const who = [rec("c1", { name: "Lark" }), rec("c2", { name: "Moss" })], here = [rec("p1", { what: "Team plan", customer: "c1", seats: 5 })];
    const bring = (rows: unknown[], o: Partial<TakeOptions>) => {
      const t = rowTaker(tools, [customers, plans], plans, (n) => (n === "plans" ? here : who), { limit: 5000, match: "what", each: true, ...o });
      rows.forEach((r, i) => t.take(i + 1, r));
      return t.done();
    };
    const rows = [{ what: "Team plan", customer: "Lark", seats: 9 }, { what: "Team plan", customer: "Moss", seats: 3 }, { what: "team plan", customer: "Moss", seats: 4 }];
    const out = bring(rows, {});
    expect(out.updated.map((u) => [u.to.id, u.to.seats])).toEqual([["p1", 9]]);
    expect(out.added.map((r) => [r.customer, r.seats])).toEqual([["c2", 4]]);
    const skip = bring(rows, { found: "skip" });
    expect([skip.skipped, skip.updated.length, skip.added.map((r) => r.customer)]).toEqual([1, 0, ["c2"]]);
    // A row that does not say whose it is means the only one of that name.
    expect(bring([{ what: "Team plan", seats: 7 }], {}).updated.map((u) => u.to.seats)).toEqual([7]);
  });
  it("compares the rows with each other only when asked", () => {
    const out = take([{ company: "Z", value: 1 }, { company: "z", value: 2 }], [], { match: "company", each: true });
    expect(out.added.map((r) => r.value)).toEqual([2]);
    expect(out.put).toEqual([{ table: "leads", records: out.added }]);
  });
  it("keeps the order of the rows after what is here, and refuses more than there is room for", () => {
    const last = Date.now() + 5000, out = take([{ company: "A" }, { company: "B" }, { company: "C" }], [lead("x", "Old", { createdAt: last })]);
    expect([...out.added].sort(tools.order).map((r) => r.company)).toEqual(["A", "B", "C"]);
    expect(out.added[0].createdAt).toBeGreaterThan(last);
    expect(() => take([{ company: "A" }, { company: "B" }], [lead("x", "Old")], { limit: 2 })).toThrow("There is room for 2 leads, and this would make 3.");
  });
  it("is quick with two thousand rows that link to thousands of others", () => {
    const people = Array.from({ length: 4000 }, (_, i) => rec(`p${i}`, { name: `Person ${i}`, email: "" }));
    const t = performance.now();
    const taker = rowTaker(tools, tables, leads, (n) => (n === "leads" ? [] : people), { limit: 5000, match: "company" });
    for (let i = 0; i < 2000; i++) taker.take(i, { company: `C${i}`, contact: `person ${i * 2}`, value: i });
    expect(taker.done().added).toHaveLength(2000);
    expect(performance.now() - t).toBeLessThan(1500);
  });
});

describe("columns to fields", () => {
  const cells = cellReader(tools, columnReader("en-GB"));
  const guess = (head: string, ...rows: string[]) => {
    const t = sheetTable(readSheetText([head, ...rows].join("\n")));
    return cells.guess(leads, inferColumns([t.headers, ...t.rows], "en-GB"));
  };
  it("knows a list by the words in the column, whatever it is called", () => {
    const [desk] = tablesOf(`<script type="application/json" data-mini-tables>{"requests":{"one":"request","title":"request","fields":{"request":"text!","takenBy":"text","urgency":"choice: Normal | Urgent | Can wait","status":"choice: New | Waiting | Done"}}}</script>`) as [(typeof tables)[number]];
    const of = (...rows: string[]) => { const t = sheetTable(readSheetText(rows.join("\n"))); return cells.guess(desk, inferColumns([t.headers, ...t.rows], "en-GB")); };
    expect(of("Request,Assigned,Priority", "Badges,Ben,Urgent", "Desk,Priya,Normal")).toEqual(["request", "takenBy", "urgency"]);
    expect(of("Request,How bad", "Badges,urgent", "Desk,can wait")).toEqual(["request", "urgency"]);
    // One word that is not in the list, or two columns that would both do: it is left to the person.
    expect(of("Request,How bad", "Badges,Urgent", "Desk,Terrible")).toEqual(["request", null]);
    expect(of("Request,First,Second", "Badges,Urgent,Normal", "Desk,Normal,Urgent")).toEqual(["request", null, null]);
  });
  it("guesses by name, by words that mean the same, and by what is in them", () => {
    expect(guess("Company;Status;Deal value;Next call;Contact;Labels;Comments;Card", "A;New;5;2026-01-02;Jo;x;y;z")).toEqual(["company", "stage", "value", "followUp", "contact", "tags", "notes", null]);
    expect(guess("Organisation,E-mail\nAcme,a@b.co")).toEqual(["company", null]);
    // A column of words is no number, whatever a like name says.
    expect(guess("Company,Amount\nA,31/12/2026\nB,30/11/2026")).toEqual(["company", "followUp"]);
  });
  it("reads the list that another tool saved: a number is no name, and its words are matched to ours", () => {
    const [desk] = tablesOf(`<script type="application/json" data-mini-tables>{"requests":{"one":"request","title":"title","fields":{"title":"text!","from":"text!","reach":"text","text":"long","topic":"choice: How to | Something broken | Money | Wish","urgent":"yesno","who":"text","came":"text","state":"choice: To answer | Waiting for them | Done","ended":"text"},"labels":{"title":"what they need","from":"who asks","reach":"how to reach them"}}}</script>`) as TableSpec[];
    const t = sheetTable(readSheetText(["Ticket #,Subject,Requester,Requester email,Description,Created at,Status,Priority,Assignee,Category,Solved at", '2041,Cannot sign in,Ines,ines@x.example,"The code is wrong, always.",27/12/2026 09:14,Open,High,Priya,Bug,', "2040,Old address,Tom,tom@x.example,We moved.,26/12/2026 16:40,Pending,Normal,Ben,Billing,", "2039,A second user?,Lena,lena@x.example,Where?,22/12/2026 11:02,Solved,Low,Priya,Question,22/12/2026 13:30"].join("\n")));
    const map = cells.guess(desk, inferColumns([t.headers, ...t.rows], "en-GB"));
    expect(map).toEqual([null, "title", "from", "reach", "text", "came", "state", "urgent", "who", "topic", "ended"]);
    const near = (field: string) => cells.unknown(cells.goes(desk, map).find((g) => g.field.name === field) as never, t.rows, () => false).map((w) => w.near);
    expect(near("state").sort()).toEqual(["Done", "To answer", "Waiting for them"]);
    expect(near("topic").sort()).toEqual(["How to", "Money", "Something broken"]);
    const field = (name: string) => desk.fields.find((f) => f.name === name) as TableField;
    const how = { order: "day" as const, comma: false };
    expect([cells.value(field("urgent"), "High", how), cells.value(field("urgent"), "Low", how), cells.value(field("urgent"), "yes", how)]).toEqual([true, false, true]);
    expect(() => cells.value(field("urgent"), "Blue", how)).toThrow("not yes or no");
    // A column of dates in a field of words can be read by everybody; words that only look like one stay as they are.
    expect(cells.value(field("came"), "27/12/2026 09:14", { ...how, dates: true })).toBe("2026-12-27 09:14");
    expect(cells.value(field("came"), "27/12/2026 09:14", how)).toBe("27/12/2026 09:14");
    // With nothing else to call it by, the number is its name.
    const few = sheetTable(readSheetText("Ticket #\nA-1\nA-2"));
    expect(cells.guess(desk, inferColumns([few.headers, ...few.rows], "en-GB"))).toEqual(["title"]);
    expect(cells.needs(desk, [field("title"), field("from")])).toBe('Choose a column for "what they need" and "who asks": each request needs them.');
  });
  it("joins a first and a last name", () => {
    const t = sheetTable(readSheetText("First name,Last name,Mail\nJo,Park,jo@x.co"));
    const map = cells.guess(contacts, inferColumns([t.headers, ...t.rows], "en-GB"));
    expect(map).toEqual(["name", "name", "email"]);
    expect(cells.cellOf(cells.goes(contacts, map)[0], t.rows[0])).toBe("Jo Park");
  });
  it("knows the columns of the list a club or a school keeps", async () => {
    const [members] = tablesOf((await makeReady("members")).html).filter((x) => x.name === "members") as [TableSpec];
    const t = sheetTable(readSheetText("First name,Surname,Section,Mobile,E-mail,Mother/Father,Member since,Status\nDina,Holm,Juniors,07700 900123,d@x.co,Eva Holm,14/09/2025,Active\nEmre,Kaya,Seniors,07700 900456,e@x.co,,03/02/2024,Trial\nFinn,Olsen,Juniors,07700 900789,,Per Olsen,21/01/2026,Lapsed"));
    const map = cells.guess(members, inferColumns([t.headers, ...t.rows], "en-GB"));
    expect(map).toEqual(["name", "name", "group", "phone", "email", "family", "joined", "state"]);
    expect(cells.unknown(cells.goes(members, map).find((g) => g.field.name === "state") as never, t.rows, () => false).map((w) => [w.word, w.near])).toEqual([["Active", "Member"], ["Trial", "Trying it out"], ["Lapsed", "Left"]]);
  });
  it("lists the words that are no choice yet, with the closest one", () => {
    const g = cells.goes(leads, ["stage"])[0];
    expect(cells.unknown(g, [["won!"], ["Lost"], ["lost "], ["New"]], (w) => w === "New")).toEqual([{ word: "Lost", times: 2 }, { word: "won!", times: 1, near: "Won" }]);
  });
});

describe("a table as a spreadsheet", () => {
  const here = [lead("a", 'Ann "A", Co', { value: -5, contact: "p1", hot: true, followUp: "2026-03-31", tags: ["x, y", "z"], notes: "one\ntwo", card: { id: "f1234567", name: "card.png", type: "image/png", size: 3 } }), lead("b", "=HYPERLINK(1)", { notes: "+44 20 7946", contact: "gone" }), lead("c", "@cmd", { notes: "-1+cmd|x" })];
  const rowsOf = (n: string) => (n === "leads" ? here : PEOPLE);
  const csv = () => sheetWriter(tools, tables, rowsOf).csv({ t: leads, fields: leads.fields, records: here });
  it("opens right in Excel, and no text runs as a formula", () => {
    const text = csv();
    expect(text.startsWith("\ufeffCompany,Stage,Value,Follow up,Hot,Contact,Tags,Notes,Card\r\n")).toBe(true);
    expect(text).toContain('"Ann ""A"", Co",New,-5,2026-03-31,Yes,Jo Park,"x, y; z","one\ntwo",card.png\r\n');
    expect(text).toContain("\r\n'=HYPERLINK(1),New,,,No,,,+44 20 7946,\r\n'@cmd,");
    expect(text).toContain(",'-1+cmd|x,");
  });
  it("comes back the same", () => {
    const cells = cellReader(tools, columnReader("en-GB"));
    const t = sheetTable(readSheetText(csv()));
    const cols = inferColumns([t.headers, ...t.rows], "en-GB");
    const map = cells.guess(leads, cols);
    expect(map).toEqual(["company", "stage", "value", "followUp", "hot", "contact", "tags", "notes", null]);
    const back = take(t.rows.map((row) => Object.fromEntries(cells.goes(leads, map).flatMap((g) => { const v = cells.value(g.field, cells.cellOf(g, row), { order: "day", comma: false }); return v === undefined ? [] : [[g.field.name, v]]; }))));
    expect(back.problems).toEqual([]);
    const bare = ({ id: _i, createdAt: _c, updatedAt: _u, card: _f, ...r }: AppRecord) => r;
    expect(back.added.map(bare)).toEqual(here.map((r) => bare({ ...r, contact: r.contact === "gone" ? null : r.contact })));
  });
});

describe("a copy of everything", () => {
  const writer = recordWriter(tools, COPY_KIND);
  const here = [lead("a", "Acme", { contact: "p1", addedBy: "Ann" })];
  const text = writer.copy("Pipeline", tables, (n) => (n === "leads" ? here : PEOPLE), { f1234567: "data:image/png;base64,AAAA" });
  it("comes back as it was", () => {
    const back = writer.read(text, tables, 5000);
    expect(back).toMatchObject({ app: "Pipeline", odd: 0, strange: 0, files: { f1234567: "data:image/png;base64,AAAA" } });
    expect(back.tables.map((t) => t.records)).toEqual([PEOPLE, here]);
  });
  it("still knows which spreadsheet a record came from, so that can be taken back", () => {
    const book = importBook(tools, tables, BROUGHT_IN), mine = lead("a", "Acme", { value: 1 });
    const came = book.stamp([{ table: "leads", from: null, to: lead("b", "Birch") }, { table: "leads", from: mine, to: { ...mine, value: 2 } }]).map((m) => m.to as AppRecord);
    const back = writer.read(writer.copy("Pipeline", tables, (n) => (n === "leads" ? came : []), {}), tables, 5000).tables;
    const of = (n: string) => back.find((x) => x.table.name === n)?.records ?? [];
    expect(book.back(book.list(of)[0]?.id ?? "", of, () => true)).toMatchObject({ removed: 1, restored: 1, later: [] });
    // Too long to be kept beside it: the record itself still comes back.
    const long = { ...came[1], broughtIn: { i: "x", t: 1, w: { notes: ["n".repeat(65_000), "1"] } } } as unknown as AppRecord;
    expect(writer.read(writer.copy("Pipeline", tables, (n) => (n === "leads" ? [long] : []), {}), tables, 5000)).toMatchObject({ odd: 0, tables: [{}, { records: [{ id: "a", value: 2 }] }] });
  });
  it("is checked: another file, a newer one, and records that do harm", () => {
    for (const bad of ["{", "[]", '{"kind":"x","tables":{}}', "null", `{"kind":"${COPY_KIND}","version":1,"tables":{"leads":5}}`]) expect(() => writer.read(bad, tables, 5000)).toThrow("not a copy of an app's records");
    expect(() => writer.read(`{"kind":"${COPY_KIND}","version":2,"tables":{}}`, tables, 5000)).toThrow("Update Mini");
    const wild = { kind: COPY_KIND, version: 1, app: "<b>", savedAt: "nope", tables: { constructor: [], leads: [{ id: "../x" }, null, { id: "ok", company: { a: 1 }, stage: "Gone", value: "NaN", __proto__: { x: 1 }, extra: "no", updatedAt: "1" }] }, files: { f1234567: "javascript:1", "../": "data:a/b;base64,AA" } };
    const back = writer.read(JSON.stringify(wild), tables, 5000);
    expect(back).toMatchObject({ savedAt: null, odd: 2, strange: 1, files: {} });
    expect(back.tables[1].records[0]).toEqual({ ...lead("ok", ""), "~value": "NaN", createdAt: expect.any(Number), updatedAt: expect.any(Number) });
    expect(() => writer.read(JSON.stringify({ ...wild, tables: { leads: Array(11).fill({ id: "a" }) } }), tables, 10)).toThrow("There is room for 10.");
  });
});
