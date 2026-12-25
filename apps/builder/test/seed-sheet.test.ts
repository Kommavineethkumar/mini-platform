// A table another app handed over whole, as the plan of an app with its rows: what each kind of cell becomes, and what never leaves.
import { makeAppRequest, readAppSeed, SEED_SHEET, type AppSeed, type AppSeedInput, type SeedColumn } from "@mini/sdk";
import { describe, expect, it } from "vitest";
import { appOf, NOT_SET, rowsOf, wordsOf } from "../src/core/fromSheet";
import { composeApp, planOf } from "../src/core/ready/compose";
import { ownApp } from "../src/core/ready/own";
import { materialOf, originOf, storedOrigins } from "../src/core/seed";
import { planSeed } from "../src/core/seedSheet";

const NOW = 1_800_000_000_000;
const seedOf = (input: AppSeedInput): AppSeed => readAppSeed(JSON.parse(JSON.stringify(makeAppRequest(input, NOW).data)), NOW) as AppSeed;
const table = (columns: (string | SeedColumn)[], rows: string[][], more: Partial<AppSeedInput> = {}) =>
  seedOf({ kind: "note", title: "Suppliers", table: { columns: columns.map((c) => (typeof c === "string" ? { name: c } : c)), rows, count: rows.length }, ...more });
const plan = (s: AppSeed) => { if (!s.sheet) throw new Error("no table came"); return planSeed(s.title, s.sheet); };
const kinds = (s: AppSeed) => plan(s).columns.map((c) => [c.label, c.kind]);

describe("a table that was handed over", () => {
  it("is the plan of an app: its name, what one row is, and each column's kind", () => {
    const s = table(["Company", "Contact", "Since", "Price", "Site", "Mail"], [["Harbor Paper", "Ana Ruiz", "2026-01-04", "$1,200.50", "https://harbor.example", "a@harbor.example"], ["Lakeside Ink", "Bo Lind", "2026-02-09", "$80", "https://lake.example", "b@lake.example"]]);
    expect(plan(s)).toMatchObject({ name: "Suppliers", one: "supplier", unsure: false });
    expect(kinds(s)).toEqual([["Company", "text"], ["Contact", "text"], ["Since", "date"], ["Price", "number"], ["Site", "url"], ["Mail", "email"]]);
    expect(rowsOf(plan(s))).toMatchObject({ at: [1, 2], odd: [], records: [{ company: "Harbor Paper", since: "2026-01-04", price: 1200.5 }, { price: 80 }] });
  });
  it("reads ticks as people draw them, and an x beside ticks as a cross", () => {
    const paid = (cells: string[]) => { const p = plan(table(["Name", "Paid"], cells.map((c, i) => [`P${i}`, c]))); return [p.columns[1]?.kind, rowsOf(p).records.map((r) => r.paid)]; };
    expect(paid(["[x]", "[ ]", ""])).toEqual(["yesno", [true, false, undefined]]);
    expect(paid(["x", "", "x"])).toEqual(["yesno", [true, undefined, true]]);
    expect(paid(["✅", "❌", "-"])).toEqual(["yesno", [true, false, false]]);
    expect(paid(["✓", "x", "✓"])).toEqual(["yesno", [true, false, true]]);
    expect(paid(["yes", "no", "Yes"])).toEqual(["yesno", [true, false, true]]);
    expect(paid(["x", "later", ""])[0]).toBe("text");
  });
  it("takes a dash as nothing to say, also among numbers", () => {
    const p = plan(table(["Name", "Hours", "Empty"], [["A", "3", "-"], ["B", "-", "-"], ["C", "1,200.5", "n/a"]]));
    expect(p.columns.map((c) => c.kind)).toEqual(["text", "number", null]);
    expect(rowsOf(p)).toMatchObject({ odd: [], records: [{ hours: 3 }, { name: "B" }, { hours: 1200.5 }] });
  });
  it("asks about dates that can be read two ways, and leaves dates without a year as words", () => {
    const p = plan(table(["What", "Due", "Birthday"], [["A", "03/04/2026", "4 May"], ["B", "05/06/2026", "7 Jun"]]));
    expect(p.columns[1]).toMatchObject({ kind: "date", found: { assumed: true } });
    expect(p.columns[2]?.kind).toBe("text");
  });
  it("keeps set words in their order, also the ones no row has, and never a person's name in them", () => {
    const status: SeedColumn = { name: "Status", type: "choice", known: true, choices: ["To do", "Doing", "Blocked", "Done"] }, prio: SeedColumn = { name: "Size", type: "choice", known: true, choices: ["Small", "Large", "Huge"] };
    const s = table([{ name: "Task", type: "text", known: true }, status, prio, { name: "Client", type: "choice", known: true, choices: ["Ana Ruiz", "Bo Lind"] }], [["A", "Done", "Large", "Ana Ruiz"], ["B", "To do", "", "Bo Lind"], ["C", "Doing", "Huge", ""]]);
    const app = appOf(plan(s));
    expect(app.fields.map((f) => [f.label, f.type, f.options])).toEqual([["Task", "text", undefined], ["Status", "choice", status.choices], ["Size", "choice", [NOT_SET, "Small", "Large", "Huge"]], ["Client", "text", undefined]]);
    expect(rowsOf(plan(s)).records[0]).toMatchObject({ status: "Done", size: "Large", client: "Ana Ruiz" });
    expect(composeApp(ownApp(app)).html).not.toMatch(/Ana Ruiz|Bo Lind/);
  });
  it("takes the kind the other app keeps over a guess, and says which cells do not fit", () => {
    const s = table([{ name: "Task", type: "text", known: true }, { name: "Estimate", type: "number", known: true }], [["2026", "3"], ["2027", "lots"]]);
    expect(kinds(s)).toEqual([["Task", "text"], ["Estimate", "number"]]);
    expect(rowsOf(plan(s)).odd).toEqual([{ row: 2, message: expect.stringContaining("Estimate") }]);
  });
  it("too many set words for a choice stay text", () => {
    const choices = Array.from({ length: 24 }, (_, i) => `Word ${i}`);
    const p = plan(table(["What", { name: "Room", type: "choice", known: true, choices }], [["A", "Word 1"]]));
    expect(wordsOf(p, 1)).toBeNull();
    expect(ownApp(appOf(p)).tables).toBeTruthy();
  });
  it("copes with names that are missing or the same, cells that are missing or left over, breaks in a cell, and empty rows", () => {
    const s = table(["Item", "", "Note", "Note", "", "Left"], [["Rice", "2 kg", "a<br>b", "", "", "1", "extra", "cells"], ["Oats"], ["", "", "", "", "", ""], ["Flour", "", "", "x y", "", "4"]]);
    const p = plan(s);
    expect(p.columns.map((c) => [c.label, c.kind])).toEqual([["Item", "text"], ["Column 2", "text"], ["Note", "long"], ["Note 2", "text"], ["Left", "number"]]);
    const { records, at } = rowsOf(p);
    expect(at).toEqual([1, 2, 4]);
    expect(records).toEqual([{ item: "Rice", column2: "2 kg", note: "a\nb", left: 1 }, { item: "Oats" }, { item: "Flour", note2: "x y", left: 4 }]);
  });
  it("carries 2,000 rows whole, and says so when only the first of more came", () => {
    const rows = Array.from({ length: 2000 }, (_, i) => [`Person ${i}`, `p${i}@mail.example`, `2026-0${(i % 9) + 1}-1${i % 9}`, i % 3 ? "Open" : "Paid"]);
    const s = table(["Name", "Mail", "Joined", "State"], rows);
    expect(s.table?.rows).toHaveLength(5);
    expect(rowsOf(plan(s)).records).toHaveLength(2000);
    expect(plan(s)).not.toHaveProperty("of");
    const many = table(["Name"], Array.from({ length: SEED_SHEET.rows + 9 }, (_, i) => [`n${i}`]));
    expect([plan(many).table.rows.length, plan(many).of]).toEqual([SEED_SHEET.rows, SEED_SHEET.rows + 9]);
    const heavy = table(["Note"], Array.from({ length: 200 }, () => ["é".repeat(9000)]));
    expect(JSON.stringify(heavy).length).toBeLessThan(850_000);
    expect(plan(heavy).of).toBe(200);
    expect(plan(heavy).table.rows.length).toBeLessThan(200);
  });
  it("is named by the heading over it before the note it is in", () => {
    const t = { columns: [{ name: "What" }], rows: [["Tent"]], count: 1 };
    expect(plan(seedOf({ kind: "note", title: "Trip to Rome", table: t, sheet: { name: "Packing", ...t } })).name).toBe("Packing");
    expect(plan(seedOf({ kind: "note", title: "Trip to Rome", table: t, sheet: { name: "Table 2", ...t } })).name).toBe("Trip to Rome");
  });
});

describe("the rows of it", () => {
  const rows = Array.from({ length: 12 }, (_, i) => [`Zebra ${i} </script><b>`, i % 2 ? "Red" : "Blue"]);
  const s = table(["Name", "Team"], rows);
  it("are not in the app, nor in what is kept of where it came from; a model sees the first few at most", () => {
    const spec = ownApp(appOf(plan(s))), { html } = composeApp(spec);
    expect(html + planOf(spec)).not.toMatch(/Zebra/);
    const { material: _, ...origin } = originOf("p1", s, "dev.mini.notes", "Notes", NOW);
    expect(JSON.stringify(storedOrigins([origin]))).not.toMatch(/Zebra/);
    expect(materialOf(s, "dev.mini.notes").match(/Zebra/g)).toHaveLength(5);
  });
});
