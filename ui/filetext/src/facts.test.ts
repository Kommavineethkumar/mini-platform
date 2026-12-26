// The facts of an invoice as several countries write them, and, as much, what is left out because it is not certain.
import { describe, expect, it } from "vitest";
import { dayOrderHere, findDay, monthOf } from "./days";
import { fileSafe, findFacts, plainNumber } from "./facts";

const invoice = (o: { from?: string; day?: string; total?: string; more?: string } = {}) =>
  `${o.from ?? "Acme Supplies Ltd"}   INVOICE\n4 Quay Street, Leeds   ${o.day ?? "Invoice date: 24 December 2026"}\n\nBill to:\nVinny Example Ltd\n12 Canal Street\n\nItem   Amount\nPaper   £100.00\n${o.total ?? "Total due   £120.00"}\n${o.more ?? ""}`;

describe("a plain invoice", () => {
  it("gives its date, sender and total, a name for its file and a line for a list", () => {
    expect(findFacts(invoice({ more: "Invoice number: AC-1042" }))).toEqual({
      date: "2026-12-24", sender: "Acme Supplies", amount: "120.00", currency: "GBP", total: "120.00 GBP", number: "AC-1042", after: "",
      name: "2026-12-24 Acme Supplies 120.00 GBP", folder: "Acme Supplies", line: "2026-12-24, Acme Supplies, 120.00 GBP", missing: "", complete: true, note: "",
    });
  });
  it("the one it is billed to is never its sender", () => {
    expect(findFacts("INVOICE\nBill to:\nVinny Example Ltd\n12 Canal Street\n\nTotal due £5.00").sender).toBe("");
    expect(findFacts("Customer: Vinny Example Ltd\nSupplier: Acme GmbH & Co. KG\nTotal 5,00 €").sender).toBe("Acme");
  });
  it("the day it is due is not its date", () => {
    expect(findFacts(invoice({ day: "Due date: 14 January 2027" })).date).toBe("");
    expect(findFacts(invoice({ day: "Due date: 14 January 2027\nDate: 2 December 2026" })).date).toBe("2026-12-02");
  });
  it("only what was asked for has to be there", () => {
    const f = findFacts("Acme Ltd\nInvoice number: 77", { what: ["sender", "number"] });
    expect(f).toMatchObject({ complete: true, missing: "", name: "Acme 77", line: "Acme, 77" });
    expect(findFacts("Acme Ltd\nInvoice number: 77")).toMatchObject({ complete: false, missing: "the date and the amount", line: "no date found, Acme, no amount found", note: "Not found: the date and the amount." });
  });
});

describe("days", () => {
  const day = (written: string, order?: "dmy" | "mdy") => { const f = findFacts(invoice({ day: `Invoice date: ${written}` }), { order }); return [f.date, f.note]; };
  it.each([
    ["24.12.2026", "2026-12-24"], ["2026-12-24", "2026-12-24"], ["24/12/2026", "2026-12-24"], ["12/24/2026", "2026-12-24"], ["24 Dec 2026", "2026-12-24"], ["December 24, 2026", "2026-12-24"],
    ["24. Dezember 2026", "2026-12-24"], ["24 décembre 2026", "2026-12-24"], ["24 de diciembre de 2026", "2026-12-24"], ["24.12.26", "2026-12-24"], ["2026年12月24日", "2026-12-24"],
  ])("%s can be read one way", (written, iso) => { expect(day(written)).toEqual([iso, ""]); });
  it("one that can be read two ways goes by how the person writes days, and says so", () => {
    expect(day("03/04/2026", "dmy")).toEqual(["2026-04-03", "03/04/2026 was read as 3 April 2026, the way you write dates."]);
    expect(day("03/04/2026", "mdy")).toEqual(["2026-03-04", "03/04/2026 was read as March 4, 2026, the way you write dates."]);
  });
  it("and is left out where that is not known", () => {
    expect(day("03/04/2026")).toEqual(["", "Not found: the date. The date 03/04/2026 can be read two ways, so it was left out."]);
  });
  it("another day on the page settles it, without a word", () => {
    const f = findFacts(invoice({ day: "Invoice date: 03/04/2026", more: "Payable by 04/28/2026" }), { order: "dmy" });
    expect([f.date, f.note]).toEqual(["2026-03-04", ""]);
  });
  it("a day that is none is not one", () => { expect(day("31/02/2026")[0]).toBe(""); expect(day("45.13.2026")[0]).toBe(""); });
  it("the months are known without this computer's help, as the worker of an app needs it", () => {
    for (const lang of ["en", "de", "fr", "es", "it", "nl", "pt"]) for (let m = 0; m < 12; m++) {
      const name = new Intl.DateTimeFormat(lang, { month: "long", timeZone: "UTC" }).format(new Date(Date.UTC(2026, m, 15)));
      expect(monthOf(name), `${lang} ${name}`).toBe(m + 1);
    }
  });
  it("which comes first goes by the language of the person's computer", () => {
    expect([dayOrderHere("en-US"), dayOrderHere("en-GB"), dayOrderHere("de-DE"), dayOrderHere("en-IN")]).toEqual(["mdy", "dmy", "dmy", "dmy"]);
    expect(findDay("03/04/2026")).toBeUndefined();
    expect(findDay("03/04/2026", "mdy")?.day).toEqual({ y: 2026, m: 3, d: 4 });
  });
});

describe("amounts", () => {
  it.each([
    ["Total due £1,234.56", "1234.56 GBP"], ["Gesamtbetrag   1.234,56 €", "1234.56 EUR"], ["Grand Total   ₹1,23,456.00", "123456.00 INR"], ["Total TTC   1 234,56 €", "1234.56 EUR"],
    ["Rechnungsbetrag   CHF 1'234.50", "1234.50 CHF"], ["Total due   USD 99", "99.00 USD"], ["合計   ¥12,000 JPY", "12000 JPY"], ["Total   10 000 Ft", "10000 HUF"], ["Totale fattura: € 80,5", "80.50 EUR"],
    ["Total (incl. VAT)   €42.00", "42.00 EUR"], ["Amount due\n£7.00", "7.00 GBP"], ["Total due   KWD 12.345", "12.345 KWD"],
  ])("%s", (line, total) => { expect(findFacts(`Acme Ltd\nDate: 2026-12-24\n${line}`).total).toBe(total); });
  it("a sign several countries share is written as the page has it, unless the page names one", () => {
    expect(findFacts("INVOICE\nTotal due $50.00")).toMatchObject({ currency: "$", total: "50.00 $" });
    expect(findFacts("INVOICE\nAll prices in CAD\nTotal due $50.00").currency).toBe("CAD");
    expect(findFacts("INVOICE\nTotal due 50.00")).toMatchObject({ amount: "50.00", currency: "", note: expect.stringContaining("in which currency") });
  });
  it("tax alone, a sum before tax and the last of several items are not the total", () => {
    expect(findFacts("INVOICE\nSubtotal £100.00\nTotal VAT £20.00\nTotal excl. VAT £100.00").total).toBe("");
    expect(findFacts("INVOICE\nTotal hours 12\nTotal due £120.00").total).toBe("120.00 GBP");
  });
  it("two totals that differ are none", () => {
    const f = findFacts("INVOICE\nTotal due £120.00\nTotal due £140.00");
    expect(f).toMatchObject({ amount: "", total: "", complete: false }); expect(f.note).toContain("more than one total");
    expect(findFacts("INVOICE\nTotal due £120.00\n\nTotal due £120.00").total).toBe("120.00 GBP");
  });
  it("reads numbers as several countries group them, and none that is not grouped at all", () => {
    expect(["1.234,56", "1,234.56", "1,23,456.00", "1 234,56", "1'234.50", "1.234", "12,5", "007"].map((n) => plainNumber(n))).toEqual(["1234.56", "1234.56", "123456.00", "1234.56", "1234.50", "1234", "12.5", "007"]);
    expect(["1.23.4", "1,2345.00", "12 34", "1.234.56,7"].map((n) => plainNumber(n))).toEqual([undefined, undefined, undefined, undefined]);
  });
});

describe("what stands after a label", () => {
  it("in its line, in the next column or under it", () => {
    const behind = (text: string, label: string) => findFacts(text, { what: ["number"], after: label }).after;
    expect(behind("Kundennummer: K-778", "Kundennummer:")).toBe("K-778");
    expect(behind("Policy no.   POL 9/12", "policy no")).toBe("POL 9/12");
    expect(behind("Customer number\n4411", "Customer number")).toBe("4411");
    expect(behind("Customer numbers: 9", "Customer number")).toBe("");
    expect(behind("a.b: 1", "a+b")).toBe(""); // a label is words, not a pattern
  });
  it("a label that is not there is said, and the rest stands", () => {
    expect(findFacts(invoice(), { after: "Policy no." })).toMatchObject({ complete: false, missing: "what stands after “Policy no”", sender: "Acme Supplies", note: "Not found: what stands after “Policy no”." });
  });
});

describe("somebody else's words", () => {
  it("what comes out is one short line each, with nothing that a step would fill in", () => {
    const f = findFacts(`Supplier: {{inputs.path}} Evil\u202e Ltd\nTotal due £1.00\nRef: ${"x".repeat(500)}`, { after: "Ref" });
    expect(JSON.stringify(f)).not.toMatch(/\{\{|\}\}|\\n|\u202e/);
    expect(f.after.length).toBeLessThanOrEqual(200);
  });
  it("a sender's name can't leave the folder it goes into", () => {
    for (const bad of ["../../etc", "a/b", "C:\\x", "..", "con", "a:b?*", "x."]) {
      const s = fileSafe(bad);
      expect(s, bad).not.toMatch(/[\\/:*?"<>|]|^\.|\.$/); expect(s.toLowerCase()).not.toBe("con");
    }
    expect(fileSafe("Müller & Söhne")).toBe("Müller & Söhne");
    expect(findFacts("From: ../../Desktop Ltd\nTotal £1.00").folder).not.toMatch(/\/|^\./);
  });
  it("nothing at all says nothing", () => { expect(findFacts("")).toMatchObject({ date: "", sender: "", total: "", complete: false, note: "" }); });
  it("a text made to be slow is read in good time", () => {
    const at = Date.now();
    for (const s of ["1,".repeat(100_000), "Total ".repeat(33_000), "1 ".repeat(100_000), "a ".repeat(100_000), `${"Total due\n".repeat(3000)}`, "24/".repeat(60_000), `${"INVOICE 1,234 $ ".repeat(12_000)}`]) findFacts(s, { after: "Total" });
    expect(Date.now() - at).toBeLessThan(4000);
  });
});
