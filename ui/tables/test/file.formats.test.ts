// Excel's number formats as text, and written cells as numbers and days.
import { describe, expect, it } from "vitest";
import { builtIn, decimalsOf, general, makeFormat, toMs, toSerial } from "../src/file/formats";
import { readClock, readNumber, readWhen } from "../src/file/values";
import { namesThings } from "../src/file/column";

const show = (code: string, n: number): string => makeFormat(code, false).show(n);

describe("numbers as Excel shows them", () => {
  it.each([
    ["0", 2.5, "3"], ["0.00", 1.005, "1.01"], ["#,##0", 1234567, "1,234,567"], ["#,##0.00", -1234.5, "-1,234.50"], ["0%", 0.12, "12%"], ["0.0%", 0.0725, "7.3%"],
    ['"$"#,##0.00', -5, "-$5.00"], ["[$₹-4009] #,##0", 1200, "₹ 1,200"], ["#,##0.00 [$€-407]", 1200.5, "1,200.50 €"], ["#,##0.00_);(#,##0.00)", -3, "(3.00)"], ["#,##0;[Red]-#,##0", -3, "-3"],
    ['_("$"* #,##0.00_);_("$"* \\(#,##0.00\\);_("$"* "-"??_);_(@_)', 1234.5, "$1,234.50"], ['_("$"* #,##0.00_);_("$"* \\(#,##0.00\\);_("$"* "-"??_);_(@_)', 0, "$-"],
    ['0.0" kg"', 2.25, "2.3 kg"], ["00000", 731, "00731"], ["000-00-0000", 123456789, "123-45-6789"], ["0.00E+00", 1234, "1.23E+03"], ["#,##0,", 12345, "12"], ["[>=1000]#,##0;0.0", 5, "5.0"], ["+0;-0;0", 4, "+4"],
  ])("%s of %d is %s", (code, n, text) => { expect(show(code, n)).toBe(text); });

  it("shows a plain number without the noise of its last digits", () => {
    expect([0.1 + 0.2, 1 / 3, 1234567.891, 12345678901234, 1e-10, -0.5].map(general)).toEqual(["0.3", "0.333333333", "1234567.891", "12345678901234", "1E-10", "-0.5"]);
    expect([5, 0.5, 5000.25, 0.1 + 0.2, 1 / 3].map(decimalsOf)).toEqual([0, 1, 2, 1, 9]);
  });

  it("shows a number that its format hides, as it would still count", () => { expect(show(";;;", 5)).toBe("5"); });

  it("knows what stands beside the figures", () => {
    expect(makeFormat("[$₹-4009] #,##0.0", false)).toMatchObject({ is: "number", sign: "₹", form: "₹ ", before: true, decimals: 1 });
    expect(makeFormat("0%", false)).toMatchObject({ percent: true, form: "%", before: false });
    expect(makeFormat("00000", false).code).toBe(true);
    expect(makeFormat('#,##0,"K"', false).sign).toBe("");
  });
});

describe("days as Excel shows them", () => {
  it.each([
    ["dd/mm/yyyy", 46054, "01/02/2026"], ["d-mmm-yy", 46054, "1-Feb-26"], ["dddd, mmmm d, yyyy", 46054, "Sunday, February 1, 2026"], ["yyyy-mm-dd hh:mm:ss", 46054.5, "2026-02-01 12:00:00"],
    ["h:mm AM/PM", 0.75, "6:00 PM"], ["[h]:mm", 1.5, "36:00"], ["mm:ss.0", 0.5 / 1440, "00:30.0"], ["m/d/yy", 1, "1/1/00"], ["dd/mm/yyyy", 61, "01/03/1900"],
  ])("%s of %d is %s", (code, n, text) => { expect(show(code, n)).toBe(text); });

  it("tells a day from a time, and which of day and month comes first", () => {
    expect([makeFormat("h:mm", false).is, makeFormat("mmm-yy", false).is, makeFormat("0.00", false).is]).toEqual(["time", "date", "number"]);
    expect([makeFormat("dd/mm/yy", false).dayFirst, makeFormat("m/d/yy", false).dayFirst, makeFormat("yyyy-mm-dd", false).dayFirst]).toEqual([true, false, undefined]);
    expect([builtIn(14, true), builtIn(14, false)]).toEqual(["dd/mm/yyyy", "m/d/yyyy"]);
  });

  it("goes from Excel's count to a time and back, in both of its calendars", () => {
    expect(toMs(46054, false)).toBe(Date.UTC(2026, 1, 1));
    expect(toMs(44592, true)).toBe(Date.UTC(2026, 1, 1));
    for (const n of [1, 59, 61, 46054.604166]) for (const since of [false, true]) expect(toSerial(toMs(n, since), since)).toBeCloseTo(n, 6);
  });
});

describe("written cells", () => {
  it("reads numbers as people write them, and leaves codes alone", () => {
    expect(["1,250.40", "$12", "(30)", "4.5%", "−5", "12,34,567", "1 250", "USD 5", "3 kg"].map((s) => readNumber(s)?.n)).toEqual([1250.4, 12, -30, 4.5, -5, 1234567, 1250, 5, 3]);
    expect(["00731", "1234567890123456", "12 Main", "12A", "1.2.3", "", "Tea"].map((s) => readNumber(s))).toEqual([null, null, null, null, null, null, null]);
    expect([readNumber("1.250,40", true)?.n, readNumber("1,5", true)?.n, readNumber("1,5")]).toEqual([1250.4, 1.5, null]);
  });
  it("reads days in the common ways, and not versions or years", () => {
    const feb3 = Date.UTC(2026, 1, 3);
    for (const s of ["2026-02-03", "2026/2/3", "03.02.2026", "3 Feb 2026", "3-Feb-26", "February 3, 2026", "Tue, 3 February 2026"]) expect(readWhen(s)?.day, s).toBe(feb3);
    expect(readWhen("2/3/26")).toEqual({ day: Date.UTC(2026, 2, 2), month: feb3, timed: false });
    expect(["2026", "1.2.10", "31/02/2026", "Maybe 3, 2026", "12:30"].map(readWhen)).toEqual([null, null, null, null, null]);
    expect([readClock("14:30"), readClock("2:30 pm"), readClock("36:00"), readClock("9:75")]).toEqual([14.5 / 24, 14.5 / 24, 1.5, null]);
  });
  it("knows a name for figures that name things", () => {
    expect(["Order id", "customerId", "Phone no.", "Year", "Order #", "SKU", "Fiscal year"].map(namesThings)).not.toContain(false);
    expect(["Amount", "Cost per year", "Paid", "Number of items", "Price", "Yearly"].map(namesThings)).not.toContain(true);
  });
});
