// Two tables that share a column, as real files hold them: which rows go together, what is told about it, and what differs.
import { describe, expect, it } from "vitest";
import { openTable, withCells } from "../src/file";
import { alike, compareTables, differenceRows, differing, matchRows, namesFor, sharedColumns, suggestKey, suggestPairs, unmatched } from "../src/match";
import type { FileSheet } from "../src/types";
import { book, bytesOf, zip } from "./fileKit";

const csv = async (text: string, dayFirst = true): Promise<FileSheet> => (await openTable(bytesOf(text), "a.csv", { dayFirst })).sheet(0);
const lines = (...l: string[]): string => `${l.join("\n")}\n`;
const names = (s: FileSheet, p: { mine: number; theirs: number } | null | undefined, t: FileSheet) => p && [s.columns[p.mine]?.name, t.columns[p.theirs]?.name];

const customers = lines("Number,Name,City,Since", "1001,Lin Berg,Oslo,2020-03-01", "1002,Omar Haddad,Lyon,2021-07-14", "1003,Ana Ruiz,Vigo,2019-11-30", "1004,Kofi Mensah,Accra,2022-01-09", "1005,Mia Lund,Aarhus,2018-05-22");
const orders = lines("Order,Customer no,Quantity,Amount", "1,1002,3,$40.00", "2,1001,1,$12.50", "3,1002,2,$31.00", "4,1009,5,$90.00", "5,,1,$8.00", "6,1005,4,$66.00");

describe("which columns go together", () => {
  it("goes by names that mean the same and by the values found", async () => {
    const a = await csv(orders), b = await csv(customers), [best] = await suggestPairs(a, b, { file: "Customers.xlsx" });
    expect([names(a, best?.pair, b), best?.hits]).toEqual([["Customer no", "Number"], 0.75]);
    expect([alike("Customer no", "customer_no"), alike("customerId", "Customer number"), alike("Amount", "City")]).toEqual([0.95, 0.95, 0]);
  });

  it("finds the column by its values when the names say nothing, and is not taken in by a quantity", async () => {
    const a = await csv(lines("Count,Who", "1,x-12", "2,x-14", "3,x-15", "2,x-12")), b = await csv(lines("Row,Stands for,Tag", "1,Pear,X-12", "2,Fig,X-13", "3,Apple,X-14"));
    const [best] = await suggestPairs(a, b);
    expect(names(a, best?.pair, b)).toEqual(["Who", "Tag"]);
  });

  it("has no hits when nothing is shared, and still names a pair to start from", async () => {
    const a = await csv(lines("Code,Price", "a1,3", "a2,4")), b = await csv(lines("Town,Code", "Oslo,z7", "Lyon,z8")), [best] = await suggestPairs(a, b);
    expect([names(a, best?.pair, b), best?.hits]).toEqual([["Code", "Code"], 0]);
  });

  it("can be held to one column of the table in front", async () => {
    const a = await csv(orders), b = await csv(customers), all = await suggestPairs(a, b, { mine: 0 });
    expect(new Set(all.map((s) => s.pair.mine))).toEqual(new Set([0]));
  });
});

describe("rows of another table beside these", () => {
  it("finds one row for each, never for an empty cell, and tells which found none", async () => {
    const a = await csv(orders), b = await csv(customers), m = await matchRows(a, b, { mine: 1, theirs: 0 });
    expect([[...m.to], m.found, m.empty, unmatched(m)]).toEqual([[1, 0, 1, -1, -1, 4], 4, 1, [3, 4]]);
  });

  it("does not match empty with empty", async () => {
    const a = await csv(lines("Id,N", ",1", "x,2")), b = await csv(lines("Id,M", ",9", "x,8")), m = await matchRows(a, b, { mine: 0, theirs: 0 });
    expect([...m.to]).toEqual([-1, 1]);
  });

  it("forgives capitals, spaces at the ends and numbers kept as text, and says how many", async () => {
    // The workbook keeps 1042 as a number, 1,043 with a comma in its look, and 1044 as text with a space.
    const xlsx = zip(book('<row r="1"><c r="A1" t="inlineStr"><is><t>Number</t></is></c><c r="B1" t="inlineStr"><is><t>Name</t></is></c></row><row r="2"><c r="A2"><v>1042</v></c><c r="B2" t="inlineStr"><is><t>Lin</t></is></c></row><row r="3"><c r="A3" s="1"><v>1043</v></c><c r="B3" t="inlineStr"><is><t>Omar</t></is></c></row><row r="4"><c r="A4" t="inlineStr"><is><t xml:space="preserve">1044 </t></is></c><c r="B4" t="inlineStr"><is><t>Ana</t></is></c></row>', { formats: ["#,##0"] }));
    const b = await (await openTable(xlsx, "Customers.xlsx")).sheet(0), a = await csv(lines("Customer no", "1042", "1043", "1044", "A-7"));
    const m = await matchRows(a, b, { mine: 0, theirs: 0 });
    expect([[...m.to], m.eased.numbers, m.eased.spaces]).toEqual([[0, 1, 2, -1], 1, 1]);
    const c = await matchRows(await csv(lines("Name", "LIN", "omar ", "Anna")), b, { mine: 0, theirs: 1 });
    expect([[...c.to], c.eased.capitals]).toEqual([[0, 1, -1], 2]);
  });

  it("never matches what only comes near, and tells of zeros in front", async () => {
    const a = await csv(lines("Post code,N", "00731,1", "10115,2", "80331,3", "Lin B,4")), b = await csv(lines("Code,Town", "731,San Juan", "10115,Berlin", "80 331,Munich", "Lin,x"));
    const m = await matchRows(a, b, { mine: 0, theirs: 0 });
    expect([m.to[0], m.to[1], m.to[3], m.zeros]).toEqual([-1, 1, -1, { rows: 1, example: ["00731", "731"] }]);
  });

  it("keeps section 1.10 apart from section 1.1", async () => {
    const a = await csv(lines("Section", "1.1", "1.10", "2.a", "2.b", "2.c")), b = await csv(lines("Section,Title", "1.10,Ten", "2.a,A", "2.b,B", "2.c,C"));
    expect([...(await matchRows(a, b, { mine: 0, theirs: 0 })).to]).toEqual([-1, 0, 1, 2, 3]);
  });

  it("matches a day however it is written", async () => {
    const a = await csv(lines("Day,N", "01/04/2026,1", "17/04/2026,2", "30/04/2026,3")), b = await csv(lines("Date,Rate", "2026-04-17,5", "1 April 2026,6"));
    const m = await matchRows(a, b, { mine: 0, theirs: 0 });
    expect([[...m.to], m.eased.dates]).toEqual([[1, 0, -1], 2]);
  });

  it("takes the first of several rows with one key, adds none, and says so", async () => {
    const a = await csv(lines("Id", "7", "8", "7")), b = await csv(lines("Id,Name", "7,first", "7,second", "8,only")), m = await matchRows(a, b, { mine: 0, theirs: 0 });
    expect([m.to.length, [...m.to], m.several]).toEqual([3, [0, 2, 0], { rows: 2, example: "7" }]);
  });

  it("goes by what was typed over a file, not only by what is on disk", async () => {
    const a = withCells(await csv(orders), new Map([["3:1", "1004"], ["6:1", " 1003"]])), m = await matchRows(a, await csv(customers), { mine: 1, theirs: 0 });
    expect([m.to[3], m.to[6]]).toEqual([3, 2]);
  });

  it("gives a column whose name is taken another one", async () => {
    const a = await csv(lines("Name,City,City (Shops)", "x,y,z")), b = await csv(lines("City,Name,Phone", "a,b,c"));
    expect(namesFor(a, b, [0, 1, 2], "Shops")).toEqual(["City (Shops 2)", "Name (Shops)", "Phone"]);
  });

  it("can be stopped", async () => {
    const stop = new AbortController(), big = await csv(lines("Id", ...Array.from({ length: 60_000 }, (_, i) => `k${i}`)));
    const going = matchRows(big, big, { mine: 0, theirs: 0 }, { signal: stop.signal });
    stop.abort();
    await expect(going).rejects.toMatchObject({ code: "stopped" });
  });
});

const june = lines("Number,Name,City,Price", "1,Lin,Oslo,$10.00", "2,Omar,Lyon,$20.00", "3,Ana,Vigo,$30.00", "4,Kofi,Accra,$40.00");
/** Other columns first, one more and one less, a row gone, one new, one changed twice and one only written differently. */
const july = lines("Price,Number,Name,Phone", "10,1,LIN ,55", "$25.00,2,Omar H.,56", "$40.00,4,Kofi,57", "$50.00,5,Mia,58");

describe("what is different between two lists", () => {
  it("tells new, gone and changed rows apart, and in which columns", async () => {
    const a = await csv(july), b = await csv(june), key = await suggestKey(a, b), c = await compareTables(a, b, key), at = (p: number) => a.columns[c.shared[p]?.mine ?? -1]?.name;
    expect(names(a, key, b)).toEqual(["Number", "Number"]);
    expect([[...c.mine], [...c.theirs], [...c.changed.mine], [...c.changed.theirs], [...c.same.mine], c.eased]).toEqual([[3], [2], [1], [1], [0, 2], 1]);
    expect([c.onlyMine.map((i) => a.columns[i]?.name), c.onlyTheirs.map((i) => b.columns[i]?.name)]).toEqual([["Phone"], ["City"]]);
    expect(differing(a, b, c.shared)(1, 1).map(at)).toEqual(["Price", "Name"]);
    expect(c.counts).toEqual([1, 0, 1]);
  });

  it("writes every difference as a line of its own, the rows as they read last", async () => {
    const a = await csv(july), b = await csv(june), c = await compareTables(a, b, { mine: 1, theirs: 0 });
    expect(await differenceRows(a, b, c, "theirs")).toEqual([
      ["Difference", "What changed", "Price", "Number", "Name", "Phone", "City"],
      ["New", "", "$50.00", "5", "Mia", "58", ""],
      ["Gone", "", "$30.00", "3", "Ana", "", "Vigo"],
      ["Changed", "Price: $20.00 → $25.00; Name: Omar → Omar H.", "$25.00", "2", "Omar H.", "56", "Lyon"],
    ]);
    const back = await differenceRows(a, b, c, "mine");
    expect([back[1]?.[0], back[1]?.[3], back[3]?.[1]]).toEqual(["New", "3", "Price: $25.00 → $20.00; Name: Omar H. → Omar"]);
  });

  it("counts another currency as a change, and a missing sign as none", async () => {
    const a = await csv(lines("Id,Cost,Share", "a,$12,5%", "b,12,5%")), b = await csv(lines("Id,Cost,Share", "a,€12,5%", "b,$12.00,5"));
    const c = await compareTables(a, b, { mine: 0, theirs: 0 });
    expect(c.counts).toEqual([0, 1, 1]);
  });

  it("compares whole rows when no column names them, each as often as it stands there", async () => {
    const a = await csv(lines("Item,Cost", "Tea,3", "Tea,3", "Bun,2", "Jam,4")), b = await csv(lines("Cost,Item", "3,Tea", "2,Bun", "2,Bun", "5,Jam"));
    expect(await suggestKey(a, b)).toBeNull();
    const c = await compareTables(a, b, null);
    expect([[...c.mine], [...c.theirs], c.changed.mine.length, [...c.same.mine]]).toEqual([[1, 3], [2, 3], 0, [0, 2]]);
  });

  it("does not take a price for a name, though every price is another", async () => {
    const a = await csv(lines("Item,Price", "Tea,3.10", "Tea,4.20", "Bun,2.30")), b = await csv(lines("Item,Price", "Tea,3.10", "Bun,2.30", "Bun,7.70"));
    expect(await suggestKey(a, b)).toBeNull();
  });

  it("puts rows with one key together that read the same, and the rest as they stand", async () => {
    const a = await csv(lines("Id,Size", "7,L", "7,XL", "8,S")), b = await csv(lines("Id,Size", "7,M", "7,L", "8,S", "8,M")), c = await compareTables(a, b, { mine: 0, theirs: 0 });
    expect([[...c.same.mine], [...c.same.theirs], [...c.changed.mine], [...c.changed.theirs], [...c.theirs], c.several]).toEqual([[0, 2], [1, 2], [1], [0], [3], 6]);
  });

  it("never pairs rows without a key unless all of them reads the same, and passes empty rows over", async () => {
    const a = await csv(lines("Id,What", "1,x", ",Total 5", ",note", ",")), b = await csv(lines("Id,What", "1,x", ",Total 5", ",other", ",")), c = await compareTables(a, b, { mine: 0, theirs: 0 });
    expect([[...c.same.mine], [...c.mine], [...c.theirs], c.empty]).toEqual([[0, 1], [2], [2], 4]);
  });

  it("puts two columns together that the person chose, whatever they are called", async () => {
    const a = await csv(lines("Customer,City", "1,Oslo", "2,Lyon")), b = await csv(lines("Nr,City", "2,Lyon", "1,Bergen")), key = { mine: 0, theirs: 0 }, c = await compareTables(a, b, key);
    expect([c.shared, c.onlyMine, c.onlyTheirs, c.counts]).toEqual([[key, { mine: 1, theirs: 1 }], [], [], [0, 1]]);
  });

  it("tells which line of an order is gone, and which one changed", async () => {
    const a = await csv(lines("Order,Item,Qty", "1,Tea,5", "1,Jam,6", "1,Oil,7", "2,Tea,1")), b = await csv(lines("Order,Item,Qty", "1,Jam,6", "1,Oil,8", "2,Tea,1"));
    const c = await compareTables(a, b, { mine: 0, theirs: 0 });
    expect([[...c.mine], [...c.theirs], [...c.changed.mine], [...c.changed.theirs], c.counts]).toEqual([[0], [], [2], [1], [0, 0, 1]]);
    const d = await compareTables(b, a, { mine: 0, theirs: 0 });
    expect([[...d.mine], [...d.theirs], [...d.changed.mine], [...d.changed.theirs]]).toEqual([[], [0], [1], [2]]);
  });

  it("pairs columns by name in any order, two of one name as they stand", async () => {
    const a = await csv(lines("Order Date,Note,Note", "x,y,z")), b = await csv(lines("Note,note,order_date", "x,y,z"));
    expect(sharedColumns(a, b).shared).toEqual([{ mine: 0, theirs: 2 }, { mine: 1, theirs: 0 }, { mine: 2, theirs: 1 }]);
  });
});
