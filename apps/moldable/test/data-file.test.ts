import { describe, expect, it } from "vitest";
import { parseCsv, pastedTable, readData, separatorOf, variableFor } from "../src/core/dataFile";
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
