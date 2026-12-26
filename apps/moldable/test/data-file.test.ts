import { describe, expect, it } from "vitest";
import { DATA_MAX_BYTES, isWorkbook, openedLine, parseCsv, pastedTable, readData, separatorOf, variableFor } from "../src/core/dataFile";
import { Session } from "../src/core/session";

describe("a data file", () => {
  it("reads a CSV as records, with numbers as numbers and codes as text", () => {
    expect(parseCsv('\uFEFFname,total,zip,phone\r\n"Lee, Ana",12.5,00501,+44 20\r\n"The ""Old"" Mill",-3,90210,\r\n\r\n')).toEqual([
      { name: "Lee, Ana", total: 12.5, zip: "00501", phone: "+44 20" },
      { name: 'The "Old" Mill', total: -3, zip: 90210, phone: "" },
    ]);
  });
  it("finds the separator, keeps a line break in quotes, and names every column once", () => {
    expect(separatorOf('"a,b,c";d;e')).toBe(";");
    expect(parseCsv('a;a;\n"one\ntwo";2;3;4')).toEqual([{ a: "one\ntwo", "a 2": 2, "Column 3": 3, "Column 4": 4 }]);
    expect(parseCsv("id\tn\n12345678901234567890\t1")).toEqual([{ id: "12345678901234567890", n: 1 }]);
  });
  it("reads JSON and JSON lines, and says in plain words what is wrong", () => {
    expect(readData("a.json", '{"n":[1]}')).toEqual({ n: [1] });
    expect(readData("a.jsonl", '{"n":1}\n\n{"n":2}\n')).toEqual([{ n: 1 }, { n: 2 }]);
    expect(readData("notes.txt", "hi\nthere")).toBe("hi\nthere");
    expect(() => readData("a.json", "{")).toThrow("The file is not valid JSON.");
    expect(() => readData("a.ndjson", "1\n{")).toThrow("Line 2 is not valid JSON.");
    expect(() => readData("a.csv", "\n ")).toThrow("The file is empty.");
  });
  it("gets a name a script can use, and is there for the next run", async () => {
    expect(["Orders 2026.csv", "SALES.csv", "2026-01.json", "été.csv", "???.csv", "class.csv"].map((n) => variableFor(n))).toEqual(["orders2026", "sales", "data202601", "ete", "data", "classData"]);
    const s = new Session();
    expect(s.addData("table.csv", [{ n: 1 }, { n: 2 }])).toBe("tableData"); // `table` is a view builder
    const r = await s.run("tableData.length");
    expect(r.result).toMatchObject({ ok: true, value: 2 });
    expect(s.addData("table.csv", [])).toBe("tableData"); // the same file again replaces it
    expect(s.variables().tableData).toEqual([]);
  });
});

describe("a file that holds no text", () => {
  it("is not opened as one, and a spreadsheet no reader here knows says what to do instead", () => {
    for (const name of ["sheet.ods", "Budget.numbers"]) expect(() => readData(name, "PK\u0003\u0004\u0000"), name).toThrow("Save it as .xlsx or CSV and open that");
    for (const [name, body] of [["photo.png", "\uFFFDPNG\r\n\u001a\n\u0000\u0000"], ["report.pdf", "%PDF-1.7\n1 0 obj"], ["data.zip", "PK\u0003\u0004abc"], ["notes.txt", "a\u0000b\u0000"]] as const) expect(() => readData(name, body), name).toThrow("It is not a text file.");
    expect(readData("PK.csv", "PK,n\nx,1")).toEqual([{ PK: "x", n: 1 }]);
  });
});

describe("a workbook", () => {
  it("is known by its name, and says which sheet is open when there are more", () => {
    expect(["Orders.xlsx", "old.XLS", "a.xlsm", "b.xlsb"].every(isWorkbook)).toBe(true);
    expect(["xlsx", "Orders.xlsx.csv", "sheet.ods"].some(isWorkbook)).toBe(false);
    expect(openedLine("a.csv")).toBe("a.csv is open. Scripts can use it as");
    expect(openedLine("a.xlsx", { sheet: "One", others: 0 })).toBe("a.xlsx is open. Scripts can use it as");
    expect(openedLine("a.xlsx", { sheet: "May", others: 1 })).toBe("The sheet “May” of a.xlsx is open, not its other one. Scripts can use it as");
    expect(openedLine("a.xlsx", { sheet: "May", others: 3 })).toBe("The sheet “May” of a.xlsx is open, not its 3 others. Scripts can use it as");
  });
});

describe("a table pasted from a spreadsheet", () => {
  it("is records named by its headings", () => {
    expect(pastedTable('City\tSold\nOslo\t12\n"New\nYork"\t1,200\n')).toEqual([{ City: "Oslo", Sold: 12 }, { City: "New\nYork", Sold: "1,200" }]);
  });
  it("keeps the first row when it is no heading", () => {
    expect(pastedTable("1\t2\n3\t4")).toEqual([{ "Column 1": 1, "Column 2": 2 }, { "Column 1": 3, "Column 2": 4 }]);
    expect(pastedTable("\tMon\nAna\t3")).toEqual([{ "Column 1": "", "Column 2": "Mon" }, { "Column 1": "Ana", "Column 2": 3 }]);
  });
  it("leaves scripts and plain text alone", () => {
    for (const text of ["", "one\ttwo", "a\tb\nc", "\tif (x)\n\treturn 1", "const a = 1;\t// one\nconst b = 2;\t// two", "rows.map((r) =>\tr.a)\nx\ty", "a,b\n1,2", "f(\t1)\ng(\t2)"]) expect(pastedTable(text), text).toBeNull();
  });
});

describe("CSV text pasted in Play", () => {
  const csv = 'Month,City,Price (INR),Note\nJan 2026,Pune,"1,45,000",\nJan 2026,"Goa, north","72,000",new\n\nFeb 2026,Pune,98,\n';
  it("is records, with amounts written with commas as numbers", () => {
    expect(pastedTable(csv)).toEqual([
      { Month: "Jan 2026", City: "Pune", "Price (INR)": 145000, Note: "" }, { Month: "Jan 2026", City: "Goa, north", "Price (INR)": 72000, Note: "new" }, { Month: "Feb 2026", City: "Pune", "Price (INR)": 98, Note: "" }]);
    expect(pastedTable("a;b\n1;x\n2;y", "const n = 1;\n")).toEqual([{ a: 1, b: "x" }, { a: 2, b: "y" }]);
  });
  it("stays a script or a text when it may be one", () => {
    for (const text of ["a, b", "one\ntwo\nthree", "a,b\n1,2", "a,b\n1,2\n3", "1,2\n3,4\n5,6", "foo,\nbar,\nbaz,", "const [a, b] = c,\nd = [1, 2],\ne = [3, 4]", "f(a, b)\nf(c, d)\nf(e, f)", "a, b = 1\nc, d = 2\ne, f = 3"]) expect(pastedTable(text), text).toBeNull();
    for (const before of ["const rows = ", "const csv = `"]) expect(pastedTable(csv, before), before).toBeNull();
    expect(pastedTable(csv, "const csv = `x`;\n")).toHaveLength(3);
  });
  it("leaves a column alone that is not all amounts, or may be decimals", () => {
    expect(parseCsv('a;b;c\n1,200;1,200;0,500\n1,300;x;0,250').map((r) => [r.a, r.b, r.c])).toEqual([[1200, "1,200", "0,500"], [1300, "x", "0,250"]]);
    expect(parseCsv("a;b\n1,200;1\n;2")).toEqual([{ a: "1,200", b: 1 }, { a: "", b: 2 }]);
  });
});

describe("JSON pasted in Play", () => {
  const json = '\uFEFF[\n  {"city": "Oslo", "sold": 12},\n  {"city": "Rome", "tags": ["a"]}\n]\n';
  const rows = [{ city: "Oslo", sold: 12 }, { city: "Rome", tags: ["a"] }];
  it("is records when it is a list of them, with tabs in it or not", () => {
    expect(pastedTable(json)).toEqual(rows);
    expect(pastedTable('[\n\t{\n\t\t"a": 1\n\t}\n]')).toEqual([{ a: 1 }]);
    expect(pastedTable(json, "const a = 1;\n")).toEqual(rows);
    expect(pastedTable(json, "i++\n")).toEqual(rows);
  });
  it("stays text where the script waits for a value", () => {
    for (const before of ["const rows = ", "const rows =\n", "table(", "f(1, ", "return ", "x ? ", "[...a, ", "1 + "]) expect(pastedTable(json, before), before).toBeNull();
  });
  it("leaves every other text alone", () => {
    for (const text of ["[]", "[{}]", "[1, 2]", '{"a": 1}', '[{"a": 1}, 2]', '[{"a": 1}, null]', '[{"a": 1}, [1]]', "[{ a: 1 }]", '[{"a": 1}].length', '[{"a": 1}']) expect(pastedTable(text), text).toBeNull();
  });
  it("keeps to the size a file has", () => {
    expect(pastedTable(`[{"a":"${"x".repeat(DATA_MAX_BYTES)}"}]`)).toBeNull();
  });
});
