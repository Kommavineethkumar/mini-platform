import { describe, expect, it } from "vitest";
import { measure, readMoney, readNumber, sameValue, spanText } from "./compareValues";

describe("numbers as pages write them", () => {
  it.each([["1,299.00", 1299], ["1.299,00", 1299], ["1'299.50", 1299.5], ["12 000", 12000], ["1,29,999", 129999], ["1.234.567", 1234567], ["14", 14], ["0.125", 0.125], ["4,5", 4.5]])("%s", (s, n) => { expect(readNumber(s)).toBe(n); });
  it("does not guess what 1,234 is without the page's language", () => {
    expect(readNumber("1,234")).toBeNull();
    expect(readNumber("1,234", "en")).toBe(1234);
    expect(readNumber("1,234", "de")).toBe(1.234);
    expect(readNumber("1.234", undefined, true)).toBe(1234);
    for (const s of ["", "12a", "1,2,3", "1.2.3", "1,23,4"]) expect(readNumber(s, "en")).toBeNull();
  });
});

describe("money", () => {
  it.each([["€1,199.00", 1199, "EUR"], ["1.049,00 €", 1049, "EUR"], ["US$130 per night", 130, "USD/night"], ["£950 pcm", 950, "GBP/month"], ["€900/month", 900, "EUR/month"], ["1 299 zł", 1299, "PLN"], ["CHF 1'299.–", 1299, "CHF"], ["From €20", 20, "EUR"]])("%s", (s, n, u) => { expect(readMoney(s, {})).toEqual({ n, u }); });
  it("a dollar is only like the same site's dollar until the page says which", () => {
    expect(readMoney("$20", { currency: "CAD" })?.u).toBe("CAD");
    expect(readMoney("$20", { currency: "EUR", site: "a.example" })?.u).toBe("$ a.example");
    expect(readMoney("$20", { site: "a.example" })?.u).not.toBe(readMoney("$20", { site: "b.example" })?.u);
  });
  it("leaves alone what is not one price", () => { for (const s of ["€100 – €200", "€20 €30", "ABC 12", "20", "save €20 today", "€"]) expect(readMoney(s, {})).toBeNull(); });
});

describe("what a value is", () => {
  it.each([["16 GB", "number", 16, "GB"], ['14"', "number", 14, "in"], ["1390 g", "number", 1.39, "kg"], ["18 hours", "number", 1080, "min"], ["4.6 out of 5", "rating", 4.6, "/5"], ["8.9/10", "rating", 8.9, "/10"], ["Yes", "yesno", 1, undefined], ["✗", "yesno", 0, undefined]] as const)("%s", (s, type, n, u) => { expect(measure(s, { lang: "en" })).toEqual({ type, n, ...(u ? { u } : {}) }); });
  it("keeps as words what is not plainly one number", () => { for (const s of ["Orion 7, 8 cores", "10–12 kg", "up to 18 hours", "14 quux", "Wi-Fi 6E", "2880 × 1800"]) expect(measure(s, { lang: "en" }).n).toBeUndefined(); });
  it("knows the same thing said two ways, and nothing across units", () => {
    const v = (s: string) => ({ text: s, ...measure(s, { lang: "en" }) });
    expect(sameValue(v("14 inches"), v('14"'))).toBe(true);
    expect(sameValue(v("1300 g"), v("1.3 kg"))).toBe(true);
    expect(sameValue(v("Midnight-Blue"), v("midnight blue"))).toBe(true);
    expect(sameValue(v("1 TB"), v("1 GB"))).toBe(false);
    expect(sameValue(v("€5"), v("£5"))).toBe(false);
  });
  it("reads a length of time", () => { expect(spanText("PT45M")).toEqual({ min: 45, text: "45 min" }); expect(spanText("P1DT2H")?.min).toBe(1560); expect(spanText("PT")).toBeNull(); expect(spanText("soon")).toBeNull(); });
});
