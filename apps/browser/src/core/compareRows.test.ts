import { describe, expect, it } from "vitest";
import type { Fact } from "./compareFacts";
import { cellWords, compareRows, rowKey, sameValue, sourceLine, sourceShort, toSheet, toText, type CompareRow } from "./compareRows";
import { toTsv } from "./tableExport";

const f = (label: string, text: string, more: Partial<Fact> = {}): Fact => ({ label, text, from: "table", ...more });
const page = (...facts: Fact[]) => ({ facts });
const row = (rows: CompareRow[], label: string): CompareRow => { const r = rows.find((x) => x.label === label); if (!r) throw new Error(`no ${label}`); return r; };
const texts = (r: CompareRow) => r.cells.map((c) => c?.text ?? null);

describe("lining the facts up", () => {
  it("matches names apart from case, punctuation, plurals, spelling and other names for the same thing", () => {
    expect(rowKey("  COLOR: ")).toBe(rowKey("Colours"));
    expect(rowKey("Number of USB ports")).toBe(rowKey("USB port"));
    const rows = compareRows([page(f("Make", "Tarn"), f("Cord-length", "70 cm"), f("Wattage", "3000 W")), page(f("brand:", "Fell"), f("cord length", "0.7 m"), f("Power", "2200 W"))]);
    expect(rows.map((r) => [r.label, ...texts(r)])).toEqual([["Brand", "Tarn", "Fell"], ["Cord-length", "70 cm", "0.7 m"], ["Power", "3000 W", "2200 W"]]);
    expect(row(rows, "Brand").cells[0]).toMatchObject({ called: "Make" });
    expect(row(rows, "Power").cells[1]).not.toHaveProperty("called");
  });

  it("keeps different things apart", () => {
    const rows = compareRows([page(f("Battery life (video)", "10 h"), f("Battery life (audio)", "30 h")), page(f("Battery life", "12 h"))]);
    expect(rows).toHaveLength(3);
  });

  it("moves a unit from the name to the value and converts nothing", () => {
    const rows = compareRows([page(f("Weight (kg)", "1.2"), f("Size (H x W x D)", "20 x 15 x 15 cm")), page(f("Weight", "1200 g"), f("Size", "1"))]);
    expect(texts(row(rows, "Weight"))).toEqual(["1.2 kg", "1200 g"]);
    expect(row(rows, "Weight").differs).toBe(true);
    expect(texts(row(rows, "Size"))).toEqual(["20 x 15 x 15 cm (H x W x D)", "1"]);
  });

  it("says what differs, what is the same and what only one page says", () => {
    const rows = compareRows([page(f("Colour", "Black"), f("Voltage", "230V"), f("Lid", "Hinged"), f("Filter", "Yes")), page(f("Colour", "White"), f("Voltage", "230 v."), f("Filter", "yes")), page(f("Colour", "Black"), f("Voltage", "230V"))]);
    expect(rows.map((r) => [r.label, r.stated, r.differs, r.same, r.lone])).toEqual([["Colour", 3, true, false, false], ["Voltage", 3, false, true, false], ["Filter", 2, false, false, false], ["Lid", 1, false, false, true]]);
    expect(sameValue("1.7 L")).toBe(sameValue("1.7l"));
    expect(sameValue("2 years")).toBe(sameValue("2 Years."));
    expect(sameValue("1.7 litres")).toBe(sameValue("1.7L"));
    for (const other of ["17 L", "1700 ml", "1.7 lb"]) expect(sameValue("1.7 L")).not.toBe(sameValue(other));
  });

  it("puts price, rating and the like first, also when only one page has them, and leaves the name to the column", () => {
    const rows = compareRows([page(f("Colour", "Black"), f("Product name", "K1"), f("Rating", "4", { id: "rating", from: "data" })), page(f("Colour", "Red"), f("Price", "£9", { id: "price", from: "data" }))]);
    expect(rows.map((r) => [r.label, r.lone])).toEqual([["Price", false], ["Rating", false], ["Colour", false]]);
  });

  it("does not count a page that was not read", () => {
    const rows = compareRows([page(f("Colour", "Black")), null, page(f("Colour", "black"))]);
    expect(row(rows, "Colour")).toMatchObject({ same: true, stated: 2, cells: [{ text: "Black" }, null, { text: "black" }] });
    expect(cellWords(row(rows, "Colour"), 1, { read: false })).toBe("Not read");
    expect(cellWords(row(rows, "Colour"), 1, { read: true })).toBe("Not stated");
  });

  it("keeps what the page says first, and tells what it says elsewhere", () => {
    const [price] = compareRows([page(f("Price", "£49", { id: "price", from: "data" }), f("Price", "£ 49."), f("Our price", "£45", { where: "Offers" })), page()]);
    expect(price?.cells[0]).toMatchObject({ text: "£49", from: "data", also: [{ text: "£ 49.", from: "table" }, { text: "£45", from: "table", where: "Offers" }] });
    const cell = price?.cells[0];
    if (!cell) throw new Error("no price");
    expect(sourceLine(cell)).toContain("From the data this page gives search engines. Also says");
    expect(sourceShort({ text: "Tarn", from: "table", where: "Specs", called: "Make", also: [] })).toBe("Table “Specs”, as “Make”");
  });
});

describe("copying", () => {
  const cols = [{ name: "=HYPERLINK(1)", url: "https://a.example/k", read: true }, { name: "Fell", url: "https://b.example/k", read: true }];
  const rows = compareRows([page(f("Price", "£9"), f("Lid", "+cmd|x")), page(f("Price", "£8"))]);
  it("gives a spreadsheet one column for each page, and nothing in it runs", () => {
    expect(toTsv(toSheet(cols, rows)).split("\n").map((l) => l.split("\t"))).toEqual([
      ["Fact", "'=HYPERLINK(1)", "Fell"], ["Price", "£9", "£8"], ["Lid", "'+cmd|x", "Not stated"], ["Web address", "https://a.example/k", "https://b.example/k"],
    ]);
  });
  it("gives a message each fact with what each page says", () => {
    expect(toText(cols.slice(1), compareRows([page(f("Price", "£8"))]))).toBe("Price\n- Fell: £8\n\nPages\n- Fell: https://b.example/k");
  });
});
