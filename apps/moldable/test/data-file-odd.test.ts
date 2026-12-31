// Data files as other programs really write them: other encodings, decimal commas, rows longer than the first ones.
import { describe, expect, it } from "vitest";
import { parseCsv, pastedTable, readData, separatorOf, textOf } from "../src/core/dataFile";
import { Session } from "../src/core/session";

const bytes = (...b: number[]) => new Uint8Array(b);
const latin = (s: string) => bytes(...[...s].map((c) => (c === "€" ? 0x80 : c.charCodeAt(0))));

describe("the text of a file", () => {
  it("saved by Excel in the old Windows encoding keeps its accents", () => {
    expect(textOf(latin("Stadt;Preis\nZürich;5 €"))).toBe("Stadt;Preis\nZürich;5 €");
  });
  it("in UTF-16 is read, and UTF-8 stays UTF-8", () => {
    expect(textOf(bytes(0xff, 0xfe, 0x61, 0x00, 0x09, 0x00, 0xfc, 0x00))).toBe("a\tü");
    expect(textOf(new TextEncoder().encode("नमस्ते 😀,1"))).toBe("नमस्ते 😀,1");
  });
  it("that holds none still says so by its bytes", () => {
    expect(textOf(bytes(0x50, 0x4b, 3, 4, 0, 0))).toContain("\u0000");
  });
});

describe("a CSV", () => {
  it("keeps the cells of a row that is longer than the ones above it, however far down it is", () => {
    const text = `a,b\n${"1,2\n".repeat(80)}3,4,5`;
    expect(parseCsv(text).at(-1)).toEqual({ a: 3, b: 4, "Column 3": 5 });
  });

  it("with semicolons and decimal commas has numbers that can be added up", () => {
    const rows = parseCsv("Artikel;Betrag;Kurs\nA;1.234,50;0,500\nB;-12,5;1,25\nC;;2\nD;2.000;3");
    expect(rows.map((r) => r.Betrag)).toEqual([1234.5, -12.5, "", 2000]);
    expect(rows.map((r) => r.Kurs)).toEqual([0.5, 1.25, 2, 3]);
  });

  it("leaves what may be something else alone", () => {
    expect(parseCsv("v;w\n1,2,3;1,5\n4,5;x").map((r) => [r.v, r.w])).toEqual([["1,2,3", "1,5"], ["4,5", "x"]]);
    expect(parseCsv('v,w\n"1,5",a\n"2,5",b').map((r) => r.v)).toEqual(["1,5", "2,5"]);
    expect(parseCsv("v;w\n1,5;a\n1.5;b").map((r) => r.v)).toEqual(["1,5", 1.5]);
    expect(parseCsv("d;e\n1.234;1,5\n2.345;2,5").map((r) => r.d)).toEqual([1.234, 2.345]);
  });

  it("with a line break inside a heading keeps its columns apart", () => {
    expect(parseCsv('"Name\nfull";Betrag;"Ort"\nA;1,5;Bonn\nB;2,5;Ulm')).toEqual([{ "Name\nfull": "A", Betrag: 1.5, Ort: "Bonn" }, { "Name\nfull": "B", Betrag: 2.5, Ort: "Ulm" }]);
    expect(separatorOf('"a;b;c","d\r\n;e",f\r\n1;2;3;4;5')).toBe(",");
    expect(separatorOf('5" pipe;"cost;\n1,2,3,4')).toBe(";");
  });

  it("whose first line only names the separator, as Excel has it, begins after that line", () => {
    for (const end of ["\r\n", "\n"]) expect(parseCsv(["\uFEFFsep=;", "a,x;b", "1;2"].join(end))).toEqual([{ "a,x": 1, b: 2 }]);
    expect(parseCsv("sep=1,b\n2,3")).toEqual([{ "sep=1": 2, b: 3 }]);
  });

  it("whose lines end in separators has no columns without a name or a cell for it", () => {
    expect(parseCsv("a,b,,\n1,2,,\n3,4,,")).toEqual([{ a: 1, b: 2 }, { a: 3, b: 4 }]);
    expect(parseCsv("a,,\n1,,x\n2,,")).toEqual([{ a: 1, "Column 2": "", "Column 3": "x" }, { a: 2, "Column 2": "", "Column 3": "" }]);
  });

  it("from an old Mac has its rows, and a lone return in another file stays in its cell", () => {
    expect(parseCsv('a,b\r1,"x\ry"\r3,4')).toEqual([{ a: 1, b: "x\ry" }, { a: 3, b: 4 }]);
    expect(parseCsv("a,b\n1,x\ry\n3,4")).toEqual([{ a: 1, b: "x\ry" }, { a: 3, b: 4 }]);
  });

  it("with a quote that is never closed keeps every row after it", () => {
    expect(parseCsv('a,b\n"x,1\ny,2\nz,""')).toEqual([{ a: '"x', b: 1 }, { a: "y", b: 2 }, { a: "z", b: "" }]);
    expect(parseCsv('a,b\nx,1\ny,"')).toEqual([{ a: "x", b: 1 }, { a: "y", b: '"' }]);
  });

  it("written by hand with a space after the comma keeps a quoted cell whole", () => {
    expect(parseCsv('city, note\nOslo, "cold, dark"\nRome, "say ""ciao"""')).toEqual([{ city: "Oslo", note: "cold, dark" }, { city: "Rome", note: 'say "ciao"' }]);
  });
});

describe("cells copied from a sheet", () => {
  it("with decimal commas are numbers, unless a decimal point says that the commas mean something else", () => {
    expect(pastedTable("Artikel\tPreis\nTee\t12,50\nKaffee\t1.234,50")?.map((r) => r.Preis)).toEqual([12.5, 1234.5]);
    expect(pastedTable("Item\tRooms\tPrice\nA\t1,2\t4.50\nB\t3,4\t5.25")?.map((r) => r.Rooms)).toEqual(["1,2", "3,4"]);
  });
  it("with years over their columns keep them as names", () => {
    expect(pastedTable("Region\t2024\t2025\nNorth\t10\t12\nSouth\t7\t9")).toEqual([{ Region: "North", 2024: 10, 2025: 12 }, { Region: "South", 2024: 7, 2025: 9 }]);
    expect(pastedTable("Region,2024,2025\nNorth,10,12\nSouth,7,9")?.[1]).toEqual({ Region: "South", 2024: 7, 2025: 9 });
    expect(pastedTable("Rent\t2024\t1500\nFood\t1990\t800")?.[0]).toEqual({ "Column 1": "Rent", "Column 2": 2024, "Column 3": 1500 });
  });
  it("shows the years behind the names, as in the sheet", async () => {
    const spec = await new Session().views.viewsFor([{}]).find((v) => v.title === "Table")?.build(parseCsv("Region,2024,2025\nNorth,10,12"));
    expect(spec?.kind === "table" && [spec.columns, spec.rows[0]?.cells]).toEqual([["Region", "2024", "2025"], ["North", "10", "12"]]);
  });
});

it("a CSV that names its separator in a line of its own, as Excel writes it, begins after that line", () => {
  expect(parseCsv("\uFEFFsep=;\r\nName;Preis\r\nA;1,5\r\nB;2,25")).toEqual([{ Name: "A", Preis: 1.5 }, { Name: "B", Preis: 2.25 }]);
});
describe("JSON", () => {
  it("keeps every digit of a long id, as a CSV does, and leaves its other numbers and texts alone", () => {
    const text = '{"id":1234567890123456789,"list":[-9007199254740993,9007199254740991,0.12345678901234567],"note":"say \\"1234567890123456789\\", 1234567890123456789"}';
    expect(readData("a.json", text)).toEqual({ id: "1234567890123456789", list: ["-9007199254740993", 9007199254740991, 0.12345678901234567], note: 'say "1234567890123456789", 1234567890123456789' });
    expect(readData("a.jsonl", '{"id":1234567890123456789}\n{"id":2}')).toEqual([{ id: "1234567890123456789" }, { id: 2 }]);
    expect(pastedTable('[{"id":1234567890123456789}]')).toEqual([{ id: "1234567890123456789" }]);
  });

  it("with a value on each line is a list, though the file is called .json", () => {
    expect(readData("export.json", '\uFEFF{"a":1}\r\n{"a":2}\r\n')).toEqual([{ a: 1 }, { a: 2 }]);
    for (const bad of ["{", '{"a":1}\n{"a":', '{"a":1,}']) expect(() => readData("a.json", bad)).toThrow("The file is not valid JSON.");
  });
});
