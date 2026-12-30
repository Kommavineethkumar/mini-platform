// Data files as other programs really write them: other encodings, decimal commas, rows longer than the first ones.
import { describe, expect, it } from "vitest";
import { parseCsv, textOf } from "../src/core/dataFile";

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
});
