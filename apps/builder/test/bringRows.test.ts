// Bring in your rows (core/bringRows.ts): which list and which column, what each value becomes, and which rows came in before.
import { describe, expect, it } from "vitest";
import { recordManifestActions, tablesOf, type FieldType, type TableField, type TableSpec } from "../src/core/app/records";
import { AT_ONCE, convert, markOf, matchAgain, matchColumns, openLists, pickList, planNotes, planRows, readBrought, withoutRows, withRows, type ListedAction, type SourceRows } from "../src/core/bringRows";
import { readRows } from "../src/core/readRows";
import { book, rowsXml, zip } from "../../../ui/tables/test/fileKit";

const csv = async (text: string, name = "Suppliers.csv"): Promise<SourceRows> => (await readRows(new TextEncoder().encode(text), `\${workspace}/${name}`, "Suppliers")) as SourceRows;
const tables = (def: unknown): TableSpec[] => tablesOf(`<script type="application/json" data-mini-tables>${JSON.stringify(def)}</script>`);
const SUPPLIERS = { suppliers: { one: "supplier", title: "name", fields: { name: "text!", status: "choice: New | Active | Paused", nextOrder: "date", yearlySpend: "number", email: "email", preferred: "yesno", notes: "long" } } };
const [suppliers] = tables(SUPPLIERS) as [TableSpec];
const FILE = [
  "Supplier,Status,Next order,Yearly-Spend,Contact e-mail,Preferred,Rating",
  'Harbor Paper,active,2026-01-04,"$1,200.50",ann@harbor.example,yes,5',
  "Lakeside Ink,New,2026-01-09,300,ink@lakeside.example,no,4",
  "Old Mill,Closed,2026-02-11,(40),mill@old.example,yes,3",
].join("\n");
const field = (type: FieldType, options?: string[]): TableField => ({ name: "x", type, required: false, ...(options ? { options } : {}) });

describe("which column fills which field", () => {
  it("goes by name whatever the case and the marks, by the list's own name, and by the words of a name", async () => {
    const src = await csv(FILE);
    const { match } = matchColumns(suppliers, src);
    expect(match).toEqual({ name: 0, status: 1, nextOrder: 2, yearlySpend: 3, email: 4, preferred: 5 });
  });
  it("then by what a column holds, when only one could be meant", async () => {
    const [t] = tables({ orders: { one: "order", title: "item", fields: { item: "text!", due: "date", site: "url" } } }) as [TableSpec];
    const src = await csv("Item,When,Page\nInk,2026-01-04,www.ink.example\nPens,2026-01-05,https://pens.example/a");
    expect(matchColumns(t, src).match).toEqual({ item: 0, due: 1, site: 2 });
    const two = await csv("Item,From,Until\nInk,2026-01-04,2026-02-04");
    expect(matchColumns(t, two).match).toEqual({ item: 0 });
  });
  it("picks the list that suits, and none when no field has the name of a column", async () => {
    const lists = tables({ tags: { one: "tag", title: "word", fields: { word: "text!" } }, ...SUPPLIERS });
    expect(pickList(lists, await csv(FILE))?.table.name).toBe("suppliers");
    expect(pickList(lists, await csv("Colour,Size\nred,4\nblue,5"))).toBeNull();
    // A link that has to be given names a record of another list: nothing here can give it.
    const linked = tables({ ...{ clients: { one: "client", title: "label", fields: { label: "text!" } } }, jobs: { one: "job", title: "title", fields: { title: "text!", client: "link!: clients" } } });
    expect(pickList(linked, await csv("Title,Customer\nPaint,Ann"))).toBeNull();
  });
  it("keeps to the lists and fields the app in this Mini has, in whatever order Mini lists a schema", () => {
    const actions = recordManifestActions("local.a", "A", [suppliers]).map((a) => ({ id: String(a.id), input: a.input }));
    const turned = (v: unknown): unknown => (Array.isArray(v) || typeof v !== "object" || v === null ? v : Object.fromEntries(Object.entries(v).reverse().map(([k, x]) => [k, turned(x)])));
    const listed = actions.map((a) => ({ ...a, input: turned(a.input) })) as ListedAction[];
    expect(openLists([suppliers], "local.a", listed)[0]?.fields.map((f) => f.name)).toEqual(suppliers.fields.map((f) => f.name));
    expect(openLists([suppliers], "local.b", listed)).toEqual([]);
    const [newer] = tables({ suppliers: { ...SUPPLIERS.suppliers, fields: { ...SUPPLIERS.suppliers.fields, city: "text", nextOrder: "text" } } }) as [TableSpec];
    expect(openLists([newer], "local.a", listed)[0]?.fields.map((f) => f.name)).toEqual(["name", "status", "yearlySpend", "email", "preferred", "notes"]);
  });
});

it("turns a value into what its field keeps, or says it does not fit", async () => {
  const as = async (f: TableField, cell: string) => convert(f, await csv(`A,B\nwords,"${cell}"\nmore,words\nthen,others`), 0, 1);
  expect(await as(field("number"), "$1,200.50")).toEqual({ value: 1200.5 });
  expect(await as(field("number"), "about 40")).toBeUndefined();
  expect(await as(field("date"), "Jan 4, 2026")).toEqual({ value: "2026-01-04" });
  expect(await as(field("date"), "31/01/2026")).toEqual({ value: "2026-01-31" });
  expect(await as(field("date"), "soon")).toBeUndefined();
  expect(await as(field("datetime"), "2026-01-04 9:30 pm")).toEqual({ value: "2026-01-04T21:30" });
  expect(await as(field("yesno"), "Y")).toEqual({ value: true });
  expect(await as(field("yesno"), "maybe")).toBeUndefined();
  expect(await as(field("choice", ["In progress", "Done"]), "IN-PROGRESS")).toEqual({ value: "In progress" });
  expect(await as(field("email"), "mailto:a@b.example")).toEqual({ value: "a@b.example" });
  expect(await as(field("url"), "www.b.example/x")).toEqual({ value: "https://www.b.example/x" });
  expect(await as(field("list"), "red, blue; green")).toEqual({ value: ["red", "blue", "green"] });
  expect(await as(field("text"), "a".repeat(600))).toEqual({ value: "a".repeat(500), cut: true });
});

describe("what would come in", () => {
  const plan = async (text: string, before = null as Parameters<typeof planRows>[3], has = 0) => {
    const src = await csv(text), match = matchColumns(suppliers, src).match;
    return { src, match, plan: planRows(suppliers, src, match, before, has) };
  };
  it("counts what fits, and says what does not", async () => {
    const { plan: p } = await plan(`${FILE}\n,New,2026-02-12,1,x@y.example,no,1\nBay Print,,someday,2,not an address,no,2`);
    expect(p.ready.map((r) => r.input)).toEqual([
      { name: "Harbor Paper", status: "Active", nextOrder: "2026-01-04", yearlySpend: 1200.5, email: "ann@harbor.example", preferred: true },
      { name: "Lakeside Ink", status: "New", nextOrder: "2026-01-09", yearlySpend: 300, email: "ink@lakeside.example", preferred: false },
      { name: "Old Mill", nextOrder: "2026-02-11", yearlySpend: -40, email: "mill@old.example", preferred: true },
      { name: "Bay Print", yearlySpend: 2, preferred: false },
    ]);
    expect(planNotes(p, suppliers, false)).toEqual([
      "Not used: Rating.",
      "2 values do not fit their field and stay empty: 1 in Next order and 1 in Email.",
      "1 value of Status is not one of the app's choices and becomes “New”.",
      "1 row without name stays out, because the app needs it.",
    ]);
  });
  it("never brings the same row twice, takes two rows alike as two, and sees a changed one as new", async () => {
    const twin = "Harbor Paper,active,2026-01-04,1,a@b.example,yes,5";
    const { src, match, plan: p } = await plan(`${FILE}\n${twin}\n${twin}`);
    expect(p.ready).toHaveLength(5);
    const b = withRows(null, { app: "local.a", table: "suppliers", at: 1, src, match, marks: p.ready.slice(0, 4).map((r) => r.mark) });
    expect(readBrought(JSON.parse(JSON.stringify(b)), "local.a")).toEqual(b);
    expect(readBrought(b, "local.b")).toBeNull();
    expect(JSON.stringify(b)).not.toContain("Harbor");
    expect(matchAgain(b, suppliers, src)).toEqual(match);
    expect(planRows(suppliers, src, match, b, 4).ready).toHaveLength(1);
    // A column the rows did not use may change, and a new one may come.
    const later = await csv(FILE.replace("Rating", "Stars,City").replace(/,(\d)$/gm, ",$1,Pune").replace("Lakeside Ink,New", "Lakeside Ink,Active"));
    const next = planRows(suppliers, later, matchAgain(b, suppliers, later), b, 4);
    expect(next.ready.map((r) => r.input.status)).toEqual(["Active"]);
    expect(planNotes(next, suppliers, true)[0]).toBe("These rows are new or changed since the last time. A changed row comes in as a new supplier; the earlier one stays.");
    // A column that is gone would make every row look new.
    const renamed = await csv(FILE.replace("Next order", "Order day"));
    expect(planRows(suppliers, renamed, match, b, 4).ready).toEqual([]);
    expect(withoutRows(b, b.rows.slice(1))?.rows).toEqual([b.rows[0]]);
    expect(withoutRows(b, b.rows)).toBeNull();
  });
  it("keeps to one press's worth and to what the app has room for, and says so", async () => {
    const many = `Supplier,Status\n${Array.from({ length: 1200 }, (_, i) => `Shop ${i},New`).join("\n")}`;
    const { plan: p } = await plan(many);
    expect([p.ready.length, p.now, p.noRoom]).toEqual([1200, AT_ONCE, 0]);
    expect(planNotes(p, suppliers, false)).toContain("500 rows come in at a time. Bring in the rest after that.");
    const { plan: full } = await plan(many, null, 4900);
    expect([full.now, full.noRoom]).toEqual([100, 1100]);
    expect(planNotes(full, suppliers, false)).toContain("The app can keep 5,000 suppliers, so 1,100 rows have no room.");
  });
  it("marks tell rows apart", () => {
    expect(new Set(Array.from({ length: 5000 }, (_, i) => markOf(`["Shop ${i}"]`))).size).toBe(5000);
  });
});

it("reads a table under a title line, with semicolons and commas in its numbers", async () => {
  const src = await csv("Suppliers 2026\n\nSupplier;Yearly spend\nHarbor;1.200,50\nLakeside;12,5\nMill;3.000,75\n");
  const { match } = matchColumns(suppliers, src);
  expect(planRows(suppliers, src, match, null, 0).ready.map((r) => r.input)).toEqual([{ name: "Harbor", yearlySpend: 1200.5 }, { name: "Lakeside", yearlySpend: 12.5 }, { name: "Mill", yearlySpend: 3000.75 }]);
});

it("reads the sheet of a workbook the app was made from, and none when it can't tell which", async () => {
  const REL = "http://schemas.openxmlformats.org/officeDocument/2006/relationships";
  const one = book(rowsXml([["Supplier", "Yearly spend"], ["Harbor", 12], ["Mill", 30]]));
  const read = (parts: typeof one, title: string) => readRows(zip(parts), "${workspace}/Shop/Costs.xlsx", title);
  expect((await read(one, "Costs"))?.rows).toBe(2);
  const two = {
    ...one,
    "xl/workbook.xml": `<workbook xmlns:r="${REL}"><sheets><sheet name="Notes" r:id="rId9"/><sheet name="March" r:id="rId1"/></sheets></workbook>`,
    "xl/_rels/workbook.xml.rels": (one["xl/_rels/workbook.xml.rels"] as string).replace("</Relationships>", `<Relationship Id="rId9" Type="${REL}/worksheet" Target="worksheets/sheet2.xml"/></Relationships>`),
    "xl/worksheets/sheet2.xml": `<worksheet><sheetData>${rowsXml([["Word"], ["Hello"]])}</sheetData></worksheet>`,
  };
  const march = await read(two, "Costs, March");
  expect(march && planRows(suppliers, march, matchColumns(suppliers, march).match, null, 0).ready.map((r) => r.input)).toEqual([{ name: "Harbor", yearlySpend: 12 }, { name: "Mill", yearlySpend: 30 }]);
  expect(await read(two, "Costs")).toBeNull();
});
