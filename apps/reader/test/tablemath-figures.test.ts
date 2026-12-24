// Work with a table on the page (Labs): reading the figures of a column as people write them, and exact sums of them.
import { describe, expect, it } from "vitest";
import { add, average, compare, highest, looksLikeFigure, lowest, markIn, minus, readFigures, trim, write, type Amount, type Mark } from "../src/tablemath/figures";
import { must } from "./labs-kit";

/** A cell read beside plain ones, as "value" with its decimals; what it is when it is no figure. */
const one = (text: string, others: string[] = ["10", "20", "30"], hint: Mark | null = null): string => {
  const r = readFigures([text, ...others], hint), c = r?.cells[0];
  if (!r || !c) return "refused";
  return c.is === "figure" ? plain(c) : c.is;
};
const plain = ({ n, places }: Amount): string => { const d = (n < 0n ? -n : n).toString().padStart(places + 1, "0"); return `${n < 0n ? "-" : ""}${d.slice(0, d.length - places)}${places ? `.${d.slice(-places)}` : ""}`; };
const amount = (text: string): Amount => { const [w = "", p = ""] = text.replace("-", "").split("."); const n = BigInt(w + p); return { n: text.startsWith("-") ? -n : n, places: p.length }; };

describe("one figure", () => {
  const dot = ["1.50", "2.25", "3.75"], comma = ["1,50", "2,25", "3,75"];
  it.each([
    ["1,234.50", "1234.50"], ["1,234,567.89", "1234567.89"], ["0.07", "0.07"], [".5", "0.5"], ["12", "12"], ["12.", "12"], ["+12.5", "12.5"], ["0", "0"], ["0.00", "0.00"],
    ["1,234", "1234"], ["1.234", "1.234"], ["1 234.50", "1234.50"], ["1'234.50", "1234.50"], ["1’234.50", "1234.50"], ["12 345 678.90", "12345678.90"],
    ["1\u2009234.50", "1234.50"], ["1\u202f234.50", "1234.50"], ["1\u00a0234.50", "1234.50"], ["1\u2007234.50", "1234.50"],
    ["1,23,456.00", "123456.00"], ["12,34,567", "1234567"], ["1,00,00,000", "10000000"], ["99,999.00", "99999.00"],
    ["(120)", "-120"], ["(1,234.50)", "-1234.50"], ["( 120 )", "-120"], ["-120", "-120"], ["−120", "-120"], ["–120", "-120"], ["‑120", "-120"], ["- 120", "-120"], ["120-", "-120"], ["120.50 −", "-120.50"],
    ["12.5*", "12.5"], ["12.5 *", "12.5"], ["12.5†", "12.5"], ["12.5**", "12.5"], ["12.5¹", "12.5"], ["12.5¹,²", "12.5"], ["1,234[1]", "1234"], ["1,234 [a]", "1234"], ["1,234 (a)", "1234"], ["(120)*", "-120"], ["1,234 1", "1234"],
    ["\u200e12.50\u200f", "12.50"], ["１，２３４．５０", "1234.50"], ["١٢٣", "123"], ["१,२३,४५६", "123456"],
  ])("%s among points", (text, want) => { expect(one(text, dot)).toBe(want); });
  it.each([
    ["1.234,50", "1234.50"], ["1.234.567,89", "1234567.89"], ["0,07", "0.07"], ["1.234", "1234"], ["1,234", "1.234"], ["1 234,50", "1234.50"], ["1\u202f234,5", "1234.5"], ["-1.234,50", "-1234.50"], ["(1.234,50)", "-1234.50"],
    ["5,-", "5"], ["5,–", "5"], ["1.250,—", "1250"], ["12,5*", "12.5"],
  ])("%s among commas", (text, want) => { expect(one(text, comma)).toBe(want); });
  it.each([
    "abc", "Q1", "12.03.2024", "12/03/2024", "2024-03-12", "10:30", "3/4", "1-3", "10–20", "~120", "<5", ">10", "±3", "c. 120", "007", "00.5", "1,23", "12,3456", "1,2,3", "1,234.5.6", "1.2e5", "12 Jan", "3 March", "1st", "2nd", "8am", "5 to 6", "3 of 8",
    "120 (5%)", "(12", "12)", "(-120)", "-(120)", "--5", "- -5", "120 CR", "$5 USD", "1,234 567", "12 34", "R5", "RM12", "5 6 7", "½", "1½", "0,123,456", "x".repeat(200), `1${"0".repeat(70)}`,
  ])("does not read %s", (text) => { expect(one(text, ["1.50", "2.25", "3.75", "4.00", "5.00"])).toBe("text"); });
  it("takes a dash, n/a and an empty cell for nothing, not for a figure that was missed", () => {
    for (const t of ["-", "–", "—", "−", "--", "n/a", "N/A", "n.a.", "nil", "$ -", "$–", "€ —"]) expect(one(t), t).toBe("nil");
    for (const t of ["", "  ", "\u00a0", "\u200b"]) expect(one(t), JSON.stringify(t)).toBe("blank");
  });
  it("tells a figure from a word on its own, either way its marks may go", () => {
    for (const t of ["1.234", "1,234", "12%", "€5", "(3)"]) expect(looksLikeFigure(t), t).toBe(true);
    for (const t of ["Total", "", "-", "12.3.4", "007"]) expect(looksLikeFigure(t), t).toBe(false);
  });
});

describe("a column", () => {
  const read = (...c: string[]) => readFigures(c);
  const values = (...c: string[]) => read(...c)?.cells.map((x) => (x.is === "figure" ? plain(x) : x.is));
  it("works out the decimal mark from all of its cells", () => {
    expect(values("1.234", "12,50")).toEqual(["1234", "12.50"]);
    expect(values("1.234", "12.5")).toEqual(["1.234", "12.5"]);
    expect(values("1.234", "2.345.678")).toEqual(["1234", "2345678"]);
    expect(values("1,234", "950")).toEqual(["1234", "950"]);
    expect(values("0.125", "1.234")).toEqual(["0.125", "1.234"]);
    expect(values("1,234", "0,125")).toEqual(["1.234", "0.125"]);
  });
  it("says nothing when it could be read either way, unless the rest of the table tells", () => {
    expect(read("1.234", "2.345")).toBeNull();
    expect(read("1.234", "950")).toBeNull();
    expect(read("1.50", "2,50")).toBeNull();
    expect(readFigures(["1.234", "2.345"], ",")?.cells[0]).toMatchObject({ n: 1234n, places: 0 });
    expect(readFigures(["1.234", "2.345"], ".")?.cells[0]).toMatchObject({ n: 1234n, places: 3 });
    expect(markIn(["Rent", "12,5", "1.234", "3,25"])).toBe(",");
    expect(markIn(["Rent", "1,234", "12"])).toBeNull();
    expect(markIn(["1.5", "1,5"])).toBeNull();
  });
  it("leaves out one odd figure among many, and counts it as not read", () => {
    expect(values("1.50", "2.50", "3.50", "4,50")).toEqual(["1.50", "2.50", "3.50", "text"]);
  });
  it("is no column of figures when most of it is words, or there is one figure", () => {
    expect(read("Rent", "Heat", "5", "6")).toBeNull();
    expect(read("5", "", "")).toBeNull();
    expect(read("", "")).toBeNull();
    expect(values("5", "6", "7", "TBC")).toEqual(["5", "6", "7", "text"]);
  });
  it("knows its currency, set before or after, and lets bare figures share it", () => {
    for (const [cells, unit] of [[["€84.20", "€1.10"], "EUR"], [["84,20 €", "1,10 €"], "EUR"], [["$1,200", "300", "$1,500"], "$"], [["USD 5", "USD 6"], "USD"], [["US$5", "6 USD"], "USD"], [["₹1,23,456.00", "₹5"], "INR"], [["£(5)", "£6"], "GBP"], [["-$5", "$-6", "($7)"], "$"], [["CHF 5.–", "CHF 6.50"], "CHF"], [["12 kr", "13 kr"], "kr"], [["R 5", "R 6"], "ZAR"]] as const) {
      const r = readFigures(cells);
      expect(r?.unit, cells.join()).toBe(unit);
      expect(r?.kind).toBe("sum");
      expect(r?.cells.every((c) => c.is === "figure"), cells.join()).toBe(true);
    }
    expect(values("-$5", "$-6", "($7)", "$(8)")).toEqual(["-5", "-6", "-7", "-8"]);
  });
  it("never mixes: two currencies are only counted, two units are no column, percentages are not added up", () => {
    expect(read("€5", "$6")?.kind).toBe("mixed");
    expect(read("$5", "US$6")?.kind).toBe("mixed");
    expect(read("5 kg", "300 g")).toBeNull();
    expect(read("40 GB", "25", "12")).toBeNull();
    expect(read("12%", "13")).toBeNull();
    expect(read("$5", "6%")).toBeNull();
    for (const c of [["12%", "13.5 %"], ["(12%)", "4%"], ["3‰", "4‰"], ["20 °C", "21 °C"], ["50 km/h", "60 km/h"], ["$5/h", "$6/h"], ["1.2x", "3x"], ["25 bps", "50 bps"]]) expect(readFigures(c)?.kind, c.join()).toBe("rate");
    expect(read("5 kg", "6 kg")).toMatchObject({ kind: "sum", unit: "kg" });
    expect(read("120 m²", "4 m²")).toMatchObject({ kind: "sum", unit: "m²" });
    expect(read("€1.2m", "€3.4m")).toMatchObject({ kind: "sum", unit: "EUR m" });
    expect(read("€1.2m", "€300k")).toBeNull();
    expect(read("5", "6", "7", "8 kg")?.cells.at(-1)).toEqual({ is: "text" });
  });
  it("takes a lone digit after a space for a note mark on a few figures, never on many", () => {
    expect(values("1,234 1", "2,000", "3,000")).toEqual(["1234", "2000", "3000"]);
    expect(values("1,234 1", "2,000 2", "3,000 5", "4,000", "5,000", "6,000", "7,000")).toEqual(["text", "text", "text", "4000", "5000", "6000", "7000"]);
  });
  it("does not stop on a hostile cell", () => {
    const t = performance.now();
    for (const c of [" ".repeat(50_000), "*".repeat(50_000), "¹".repeat(59), "1,".repeat(29), "1 ".repeat(29), "-".repeat(59), "(".repeat(59)]) readFigures([c, "1", "2"]);
    expect(performance.now() - t).toBeLessThan(500);
  });
});

describe("arithmetic", () => {
  const list = (...t: string[]) => t.map(amount);
  it("adds decimals exactly, where floats do not", () => {
    expect(plain(add(list("0.1", "0.2")))).toBe("0.3");
    expect(plain(add(list("1.005", "2", "-0.5")))).toBe("2.505");
    expect(plain(add(Array.from({ length: 1000 }, () => amount("0.01"))))).toBe("10.00");
    expect(plain(add(list("9007199254740993", "0.01")))).toBe("9007199254740993.01");
    expect(plain(add(list("99999999999999999999.99", "0.01")))).toBe("100000000000000000000.00");
    expect(plain(minus(amount("10.5"), amount("10.25")))).toBe("0.25");
    expect(plain(add([]))).toBe("0");
  });
  it("compares figures with different decimals", () => {
    expect(compare(amount("1.5"), amount("1.50"))).toBe(0);
    expect(plain(highest(list("1.5", "1.45", "-9")))).toBe("1.5");
    expect(plain(lowest(list("1.5", "1.45", "-9")))).toBe("-9");
  });
  it("rounds an average half away from zero, and knows when it did", () => {
    expect(average(list("1", "2"), 2)).toEqual({ n: 150n, places: 2, exact: true });
    expect(average(list("1", "1", "2"), 2)).toEqual({ n: 133n, places: 2, exact: false });
    expect(average(list("2", "2", "1"), 2)).toEqual({ n: 167n, places: 2, exact: false });
    expect(average(list("0.01", "0.02"), 2)).toEqual({ n: 2n, places: 2, exact: false });
    expect(average(list("-0.01", "-0.02"), 2)).toEqual({ n: -2n, places: 2, exact: false });
    expect(trim({ n: 1500n, places: 3 }, 1)).toEqual({ n: 15n, places: 1 });
  });
});

describe("writing a figure in the column's own hand", () => {
  const sum = (...c: string[]) => { const r = must(readFigures(c)); return write(add(r.cells.flatMap((x) => (x.is === "figure" ? [x] : []))), r.hand); };
  it.each([
    [["1,200.00", "84.50"], "1,284.50"], [["1.200,00", "84,50"], "1.284,50"], [["900", "950"], "1,850"], [["9000", "9500"], "18500"], [["1 200", "9 900"], "11\u00a0100"], [["1'200", "9'900"], "11’100"],
    [["1,23,456", "2,00,000"], "3,23,456"], [["99,99,999", "1"], "1,00,00,000"], [["€84.20", "€1.80"], "€86.00"], [["84,20 €", "1,80 €"], "86,00\u00a0€"], [["$ 5", "6"], "$\u00a011"], [["USD 5", "USD 6"], "USD\u00a011"],
    [["(120)", "20"], "(100)"], [["-120", "20"], "−100"], [["$(1,200)", "$200"], "($1,000)"], [["5 kg", "6 kg"], "11\u00a0kg"], [["0.05", "0.01"], "0.06"], [["0.50", "-0.50"], "0.00"], [["900,5", "900,5"], "1.801,0"],
  ])("%j is %s", (cells, want) => { expect(sum(...cells)).toBe(want); });
});
