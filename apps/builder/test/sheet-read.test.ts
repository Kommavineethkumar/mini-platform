// @vitest-environment node
// The spreadsheet reader (core/sheet): real-world CSV and .xlsx files, and files made to do harm.
import { describe, expect, it } from "vitest";
import { inferColumns, openSheet, readSheetText, sheetTable, SHEET_LIMITS } from "../src/core/sheet";
import { columnReader } from "../src/core/sheet/columns";
import { sheetReader } from "../src/core/sheet/read";
import { makeXlsx, xlsxFiles, zip } from "./makeXlsx";

const bytes = (s: string) => new TextEncoder().encode(s);
const rowsOf = async (b: Uint8Array, i = 0) => (await (await openSheet(b)).sheet(i)).rows;

describe("text", () => {
  it("reads quotes, line breaks in quotes, a BOM and Windows line ends", () => {
    const s = readSheetText('\ufeffName,Note\r\n"Smith, Ann","Said ""hello""\r\nthen left"\r\n\r\nBo,\r\n');
    expect(s.rows).toEqual([["Name", "Note"], ["Smith, Ann", 'Said "hello"\nthen left'], ["Bo"]]);
    expect(s.at).toEqual([1, 2, 4]);
  });
  it("finds what stands between the cells", () => {
    expect(readSheetText("Name;Price;Tax\nA;1,50;0,20\nB;2,00;0,30").rows[1]).toEqual(["A", "1,50", "0,20"]);
    expect(readSheetText("Name\tCity\nSmith, Ann\tOslo, Norway").rows[1]).toEqual(["Smith, Ann", "Oslo, Norway"]);
    expect(readSheetText("a|b|c\n1|2|3").rows[1]).toEqual(["1", "2", "3"]);
    expect(readSheetText("sep=;\r\nA;B\r\n1,5;2").rows).toEqual([["A", "B"], ["1,5", "2"]]);
    expect(readSheetText("sep=;\r\nA;B\r\n1,5;2").at).toEqual([2, 3]);
  });
  it("keeps one column of names with commas as one column", () => {
    expect(readSheetText("Name\nSmith, Ann\nDoe, Bo").rows).toEqual([["Name"], ["Smith, Ann"], ["Doe, Bo"]]);
  });
  it("takes a quote that is part of a name as one, and a quote that never closes", () => {
    expect(readSheetText('Name\tCity\n"Big" Bob\tOslo\n5" pipe\tBergen').rows.slice(1)).toEqual([['"Big" Bob', "Oslo"], ['5" pipe', "Bergen"]]);
    expect(readSheetText('Name,City\n"Ann,Oslo\nBo,Rome').rows).toEqual([["Name", "City"], ['"Ann', "Oslo"], ["Bo", "Rome"]]);
  });
  it("reads what Excel writes: UTF-16 text and the old Windows letters", async () => {
    const wide = new Uint8Array(2 + 2 * 8);
    wide.set([0xff, 0xfe]);
    [..."Næ\tB\n1\t2"].forEach((c, i) => new DataView(wide.buffer).setUint16(2 + i * 2, c.charCodeAt(0), true));
    expect(await rowsOf(wide)).toEqual([["Næ", "B"], ["1", "2"]]);
    expect(await rowsOf(new Uint8Array([0x4e, 0xe9, 0x2c, 0x42, 0x0a, 0x80, 0x2c, 0x32]))).toEqual([["Né", "B"], ["€", "2"]]);
  });
  it("says when there are more rows or columns than it takes", () => {
    const many = readSheetText(`Name\n${"x\n".repeat(SHEET_LIMITS.rows + 50)}`);
    expect(many.more).toBe(true);
    expect(many.rows.length).toBe(SHEET_LIMITS.rows + 10);
    const wide = readSheetText(`${Array.from({ length: 80 }, (_, i) => `c${i}`).join(",")}\n1,2`);
    expect(wide.wide).toBe(true);
    expect(wide.rows[0]).toHaveLength(SHEET_LIMITS.columns);
    // Blank columns to the right, as formatting leaves them, are nothing.
    expect(readSheetText(`a,b${",".repeat(200)}\n1,2${",".repeat(200)}`).wide).toBeUndefined();
  });
  it("refuses in plain words what is no spreadsheet", async () => {
    await expect(openSheet(new Uint8Array())).rejects.toThrow("This file is empty.");
    await expect(openSheet(bytes("  \n "))).rejects.toThrow("This file is empty.");
    await expect(openSheet(bytes("<html><table><tr><td>1"))).rejects.toThrow("web page");
    await expect(openSheet(new Uint8Array([0x25, 0x50, 0x44, 0x46, 0, 1, 2]))).rejects.toThrow("not a spreadsheet");
    await expect(openSheet(new Uint8Array(SHEET_LIMITS.bytes + 1))).rejects.toThrow("over 10 MB");
  });
  it("is quick with a file as large as it may be", () => {
    const line = `${Array.from({ length: 30 }, (_, i) => `"value ${i}, more"`).join(",")}\r\n`;
    const t = performance.now();
    expect(readSheetText(line.repeat(5000)).rows).toHaveLength(5000);
    readSheetText(`${'"a""b"x,'.repeat(200_000)}\n`);
    readSheetText(`"${",\n".repeat(1_000_000)}`);
    expect(performance.now() - t).toBeLessThan(6000);
  });
});

describe(".xlsx", () => {
  // 46112 is 2026-03-31.
  const book = makeXlsx({
    formats: [0, 14, "dd/mm/yyyy hh:mm", 9, "00000", "[$€-2] #,##0.00", "h:mm AM/PM", '"day" 0', "[h]:mm"],
    sheets: [
      { name: "Hidden", state: "hidden", rows: [["secret"]] },
      {
        name: "Ann & Bo",
        rows: [
          ["Name", "When", "At", "Share", "Zip", "Price", "Open", "Paid", "Days", "Hours"],
          [],
          ["rich:Bold and not", { v: 46112, s: 1 }, { v: 46112.604166666664, s: 2 }, { v: 0.125, s: 3 }, { v: 1234, s: 4 }, { v: 1234.5, s: 5 }, { v: 0.375, s: 6 }, true, { v: 3, s: 7 }, { v: 1.0625, s: 8 }],
          [{ v: "in <line>\nnext", t: "inline" }, null, { v: 46112, s: 2 }, null, null, { v: 0.1 + 0.2 }, null, false, { v: "#REF!", t: "e" }, { v: "made", t: "str" }],
        ],
      },
      { name: "Other", rows: [["x"], [1]] },
    ],
  });
  it("reads every kind of cell as the person sees it", async () => {
    const b = await openSheet(book);
    expect(b.names).toEqual(["Ann & Bo", "Other"]);
    const s = await b.sheet(0);
    expect(s.at).toEqual([1, 3, 4]);
    expect(s.rows[1]).toEqual(["rich:Bold and not".slice(5), "2026-03-31", "2026-03-31T14:30", "12.5%", "01234", "1234.5", "09:00", "TRUE", "3", "25:30"]);
    expect(s.rows[2]).toEqual(["in <line>\nnext", "", "2026-03-31", "", "", "0.3", "", "FALSE", "", "made"]);
    expect((await b.sheet(1)).rows).toEqual([["x"], ["1"]]);
  });
  it("knows the other calendar and the first days of 1900", async () => {
    expect((await rowsOf(makeXlsx({ date1904: true, formats: [0, 14], sheets: [{ name: "a", rows: [[{ v: 44650, s: 1 }]] }] })))[0]).toEqual(["2026-03-31"]);
    expect((await rowsOf(makeXlsx({ formats: [0, 14], sheets: [{ name: "a", rows: [[{ v: 1, s: 1 }, { v: 61, s: 1 }]] }] })))[0]).toEqual(["1900-01-01", "1900-03-01"]);
  });
  it("reads names with a prefix, single quotes, CDATA, and cells that do not say where they are", async () => {
    const files = xlsxFiles({ sheets: [{ name: "a", rows: [["x"]] }] });
    files["xl/worksheets/sheet1.xml"] = `<x:worksheet><x:sheetData><x:row><x:c t='inlineStr'><x:is><x:t><![CDATA[A & B]]></x:t></x:is></x:c><x:c><x:v>2</x:v></x:c></x:row><x:row><x:c/><x:c><x:v>3</x:v></x:c></x:row></x:sheetData></x:worksheet>`;
    expect(await rowsOf(zip(files))).toEqual([["A & B", "2"], ["", "3"]]);
  });
  it("refuses an old, a protected and another app's file with what to do", async () => {
    const ole = new Uint8Array(4096);
    ole.set([0xd0, 0xcf, 0x11, 0xe0, 0xa1, 0xb1, 0x1a, 0xe1]);
    await expect(openSheet(ole)).rejects.toThrow("old Excel file (.xls)");
    [..."EncryptedPackage"].forEach((c, i) => { ole[1024 + i * 2] = c.charCodeAt(0); });
    await expect(openSheet(ole)).rejects.toThrow("has a password");
    await expect(openSheet(zip({ "content.xml": "<x/>" }))).rejects.toThrow("save it as .xlsx");
    await expect(openSheet(zip({ "xl/workbook.bin": "x" }))).rejects.toThrow("save it as .xlsx");
    await expect(openSheet(zip({ "word/document.xml": "<x/>" }))).rejects.toThrow("not a spreadsheet");
    await expect(openSheet(zip(xlsxFiles({ sheets: [{ name: "a", rows: [["x"]] }] }), { flags: 1 }))).rejects.toThrow("has a password");
  });
  it("stops at a part that unpacks to more than it may, whatever it says about its size", async () => {
    const small = sheetReader({ ...SHEET_LIMITS, part: 100_000 });
    const files = xlsxFiles({ sheets: [{ name: "a", rows: [["x"]] }] });
    files["xl/worksheets/sheet1.xml"] = `<worksheet><sheetData>${" ".repeat(5_000_000)}</sheetData></worksheet>`;
    await expect(small.open(zip(files, { lie: 10 })).then((b) => b.sheet(0))).rejects.toThrow("too large");
  });
  it("refuses a document type, broken bytes and a cut file, and never hangs", async () => {
    const files = xlsxFiles({ sheets: [{ name: "a", rows: [["x"]] }] });
    const evil = { ...files, "xl/sharedStrings.xml": '<!DOCTYPE x [<!ENTITY a "aaaa">]><sst><si><t>&a;</t></si></sst>' };
    await expect(rowsOf(zip(evil))).rejects.toThrow("damaged");
    const good = zip(files);
    await expect(rowsOf(good.slice(0, good.length - 40))).rejects.toThrow("damaged");
    for (let i = 30; i < good.length; i += 7) {
      const bad = good.slice();
      bad[i] = (bad[i] ?? 0) ^ 0xff;
      const said = await rowsOf(bad).then(() => "", (e: Error) => e.message);
      if (said) expect(said).toMatch(/\.$/);
    }
  });
  it("takes a sheet formatted to the last row for what is in it, and says when there is more than it takes", async () => {
    const files = xlsxFiles({ sheets: [{ name: "a", rows: [["Name"], ["x"]] }] });
    files["xl/worksheets/sheet1.xml"] = (files["xl/worksheets/sheet1.xml"] ?? "").replace("</sheetData>", `${Array.from({ length: 40_000 }, (_, i) => `<row r="${i + 3}"><c r="A${i + 3}" s="0"/></row>`).join("")}</sheetData>`);
    expect(await rowsOf(zip(files))).toEqual([["Name"], ["x"]]);
    const many = await (await openSheet(makeXlsx({ sheets: [{ name: "a", rows: Array.from({ length: 5100 }, (_, i) => [i]) }] }))).sheet(0);
    expect(many.more).toBe(true);
  });
});

describe("columns", () => {
  const typed = (cells: string[], header = "Thing", lang = "en-GB") => inferColumns([[header], ...cells.map((c) => [c])], lang)[0];
  it("tells what a column holds", () => {
    expect(typed(["ann@acme.com", "bo@x.co.uk"]).type).toBe("email");
    expect(typed(["https://acme.com/x", "www.acme.com"]).type).toBe("url");
    expect(typed(["Yes", "no", "Y"]).type).toBe("yesno");
    expect(typed(["$1,200.00", "(35)", "7"]).type).toBe("number");
    expect(typed(["a long note ".repeat(30), "b"]).type).toBe("long");
    expect(typed(["31/03/2026", "1/4/26"])).toMatchObject({ type: "date", order: "day" });
    expect(typed(["2026-03-31T14:30", "2026-04-01"]).type).toBe("datetime");
    expect(typed(["New", "new ", "Won", "New", "Won", "New", "New", "Won"])).toMatchObject({ type: "choice", options: ["New", "Won"], required: true });
    expect(typed(["Ann", "", "Bo"])).toMatchObject({ type: "text", filled: 2, samples: ["Ann", "Bo"] });
    expect(typed(["", ""])).toMatchObject({ type: "text", filled: 0 });
  });
  it("keeps codes and phone numbers as text", () => {
    expect(typed(["0123", "0456"]).type).toBe("text");
    expect(typed(["+44 20 7946 0958", "+47 22 33 44 55"]).type).toBe("text");
    expect(typed(["90210", "10001"], "Zip code").type).toBe("text");
    expect(typed(["555-1234", "555-9876"]).type).toBe("text");
    expect(typed(["90210", "10001"], "Amount").type).toBe("number");
  });
  it("says which order of day and month it took, and when that was only a guess", () => {
    expect(typed(["03/04/2026", "05/06/2026"])).toMatchObject({ type: "date", order: "day", assumed: true });
    expect(typed(["03/04/2026", "05/06/2026"], "Due", "en-US")).toMatchObject({ order: "month", assumed: true });
    expect(typed(["03/04/2026", "03/25/2026"]).order).toBe("month");
    expect(typed(["03/04/2026", "03/25/2026"]).assumed).toBeUndefined();
    expect(typed(["01.02.2026"], "Due", "en-US")).toMatchObject({ order: "day" });
  });
  it("allows a few cells that do not fit, and counts them", () => {
    expect(typed([...Array.from({ length: 60 }, (_, i) => String(i)), "n/a"])).toMatchObject({ type: "number", odd: 1 });
    expect(typed(["1", "2", "n/a"]).type).toBe("text");
  });
  it("finds the names under a title, and that there are none", () => {
    const t = sheetTable({ rows: [["Customers 2026"], ["Made", "2026-01-02"], ["Name", "", "City", "Name"], ["Ann", "", "Oslo", "x"], ["Bo", "", "Rome", "y"]], at: [1, 2, 4, 5, 6] });
    expect(t).toEqual({ headers: ["Name", "City", "Name 2"], rows: [["Ann", "Oslo", "x"], ["Bo", "Rome", "y"]], at: [5, 6], named: 2 });
    const none = sheetTable({ rows: [["Ann", "ann@x.com", "12"], ["Bo", "bo@x.com", "13"]] });
    expect(none).toMatchObject({ named: -1, headers: ["Column 1", "Column 2", "Column 3"] });
    expect(none.rows).toHaveLength(2);
    expect(sheetTable({ rows: [["Ann"], ["Bo"]] }, -1).rows).toHaveLength(2);
    expect(sheetTable({ rows: [] })).toEqual({ headers: [], rows: [], at: [], named: -1 });
  });
});

describe("a last row that adds up the others", () => {
  const read = (...rows: string[][]) => sheetTable({ rows, at: rows.map((_, i) => i + 5) });
  it("is no row of its own, and is said", () => {
    const got = read(["Name", "Date", "Amount"], ["Rent", "01/12/2026", "₹1,200.50"], ["Fuel", "02/12/2026", "(200)"], ["", "", ""], ["Total", "", "₹1,000.50"]);
    expect(got).toMatchObject({ rows: [["Rent", "01/12/2026", "₹1,200.50"], ["Fuel", "02/12/2026", "(200)"]], at: [6, 7], total: 9 });
    expect(read(["Name", "Preis"], ["A", "1.234,50"], ["B", "0,1"], ["C", "0,2"], ["Summe:", "1.234,80"]).total).toBe(9);
    // As in a sheet that counts them too.
    expect(read(["Name", "Pieces", "Price"], ["A", "2", "5"], ["B", "3", "7"], ["Grand total", "5", "31"]).total).toBe(8);
  });
  it("is kept where it is anything else", () => {
    for (const last of [["Total", "31"], ["Total", ""], ["Total Cleaning Ltd", "30"], ["C", "30"], ["Total", "thirty"]]) {
      const got = read(["Name", "Amount"], ["A", "10"], ["B", "20"], last);
      expect([got.rows.length, got.total]).toEqual([3, undefined]);
    }
    expect(read(["Name", "Amount"], ["A", "10"], ["Total", "10"]).rows).toHaveLength(2);
  });
});

describe("one cell", () => {
  const c = columnReader("nb-NO");
  it("reads numbers as people write them", () => {
    const right: [string, number, boolean?][] = [["1,234.50", 1234.5], ["1 234,5", 1234.5, true], ["1.234,50 €", 1234.5, true], ["$1,200", 1200], ["-$5", -5], ["(12.5)", -12.5], ["12.5%", 12.5], ["₹1,50,000", 150000], ["USD 300", 300], ["1 200 kr", 1200], ["5-", -5], ["−7", -7], ["1'234.5", 1234.5], ["1e3", 1000], ["1.234", 1234, true], [".5", 0.5],
      ["Rs. 500/-", 500], ["₹1,20,000/-", 120000], ["12.-", 12], ["CHF 1'250.–", 1250], ["1.234,- €", 1234, true], ["-12.-", -12]];
    for (const [cell, n, comma] of right) expect([cell, c.number(cell, comma)]).toEqual([cell, n]);
    for (const cell of ["", "abc", "12 apples", "1,2,3", "1.2.3", "--5", "12-14", "/-", "5/2"]) expect([cell, c.number(cell)]).toEqual([cell, null]);
    expect(c.usesComma(["1.234,50", "3"])).toBe(true);
    expect(c.usesComma(["12,5"])).toBe(true);
    expect(c.usesComma(["1,234", "2,500"])).toBe(false);
    expect(c.usesComma(["1.5"])).toBe(false);
  });
  it("reads dates as people write them", () => {
    const right: [string, string, string?][] = [["2026-3-1", "2026-03-01"], ["31/3/2026", "2026-03-31"], ["1/2/26", "2026-02-01"], ["3/31/26", "2026-03-31"], ["31 March 2026", "2026-03-31"], ["31-Mar-26", "2026-03-31"], ["Mar 31, 2026", "2026-03-31"], ["Tue, 31st March 2026", "2026-03-31"], ["3. mai 2026", "2026-05-03"], ["31.12.2026 14:30", "2026-12-31", "14:30"], ["1/2/2026 2:05 PM", "2026-02-01", "14:05"], ["2026-01-02T03:04:05", "2026-01-02", "03:04"], ["31.12.1999", "1999-12-31"]];
    for (const [cell, day, time = ""] of right) expect([cell, c.date(cell, "day")]).toEqual([cell, { day, time }]);
    for (const cell of ["", "soon", "31/2/2026", "2026", "12.5", "32/13/2026", "March", "2026-13-01", "1/2/2026 25:00"]) expect([cell, c.date(cell, "day")]).toEqual([cell, null]);
    expect(c.date("3/4/2026", "month")?.day).toBe("2026-03-04");
  });
  it("runs from its own source, as the page of an app gets it", () => {
    const made = new Function(`return [(${sheetReader.toString()})(${JSON.stringify(SHEET_LIMITS)}),(${columnReader.toString()})("en-US")]`)() as [ReturnType<typeof sheetReader>, ReturnType<typeof columnReader>];
    const t = made[1].table(made[0].text("Name,Due\nAnn,3/4/2026"));
    expect(made[1].columns(t).map((x) => x.type)).toEqual(["text", "date"]);
  });
});
