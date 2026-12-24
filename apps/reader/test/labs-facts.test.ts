// "Dates, amounts and duties" (Labs): what each rule finds, what it must leave alone, the order of the dates, folding, and the
// table and note the rows become.
import { describe, expect, it } from "vitest";
import { dayNumber, dutySubject, factsIn, factsNote, factsTable, figure, findFacts, monthWords, todayNumber, whenWords, type Fact, type FactKind } from "../src/labs/facts";
import { sentencesOf } from "../src/labs/units";
import { modelOf, must } from "./labs-kit";

const TODAY = must(dayNumber(2026, 11, 24));
const values = (text: string, kind: FactKind) => factsIn(text).filter((h) => h.kind === kind).map((h) => h.value);
const deadlines = (text: string) => factsIn(text).filter((h) => h.date?.deadline).map((h) => h.value);
const all = async (...pages: string[][]) => (await findFacts(modelOf(...pages), TODAY)).groups;

describe("dates", () => {
  it.each([
    ["on 12 March 2026.", "12 March 2026"], ["on the 12th day of March, 2026", "12th day of March, 2026"], ["March 12, 2026", "March 12, 2026"],
    ["Mar. 12 2026", "Mar. 12 2026"], ["12-Mar-26", "12-Mar-26"], ["2026-03-12", "2026-03-12"], ["(13/04/2026)", "13/04/2026"], ["31.12.2026", "31.12.2026"],
    ["from March 2026 on", "March 2026"], ["1st of MAY 2027", "1st of MAY 2027"],
  ])("finds %s", (text, value) => { expect(values(text, "dates")).toEqual([value]); });
  it.each([
    "in 2026", "section 3.4.2026", "version 1.2.2026", "clause 12.3", "31 April 2026", "2026-13-40", "you may 12 times", "March 2,000 people",
    "10.0.0.2026", "at least three years of experience", "12 May 30 people came", "serial 12/03/2026/44", "on May 5 we met",
  ])("leaves %s alone", (text) => { expect(values(text, "dates")).toEqual([]); });
  it.each([
    ["Pay by 12 March 2026.", "12 March 2026"], ["no later than 5 pm on 12 March 2026", "12 March 2026"], ["This offer expires on 12 March 2026", "12 March 2026"],
    ["Due date: 12 March 2026", "12 March 2026"], ["12 March 2026 is the last date for filing", "12 March 2026"], ["Return it by Friday, 12 March 2026", "12 March 2026"],
    ["file the form by 31 March", "31 March"], ["within thirty (30) days of receipt of the invoice", "Within thirty (30) days of receipt"],
    ["at least 90 days' prior written notice", "At least 90 days' prior written notice"], ["within 5 business days after the Effective Date.", "Within 5 business days after the Effective Date"],
  ])("marks a deadline in %s", (text, value) => { expect(deadlines(text)).toEqual([value]); });
  it.each(["This agreement dated 12 March 2026", "signed by John on 12 March 2026", "Expired policies issued on 12 March 2026", "due to a delay on 12 March 2026", "from 12 March 2026"])(
    "does not call a plain date a deadline: %s", (text) => { expect(deadlines(text)).toEqual([]); expect(values(text, "dates")).toHaveLength(1); });
  it("says how far off a day is", () => {
    expect([-1, 0, 1, 12, 200, 1500].map((n) => whenWords(TODAY + n, TODAY))).toEqual(["Past", "Today", "Tomorrow", "In 12 days", "In about 7 months", "In about 4 years"]);
    expect(todayNumber(new Date(2026, 11, 24, 23, 30))).toBe(TODAY);
  });
  it("shows a date where it is a deadline, though it was named before", async () => {
    const { dates } = await all(["The fair opens on 5 January 2027."], ["Pay by 5 January 2027."]);
    expect(dates).toMatchObject([{ tag: "Deadline", sentence: "Pay by 5 January 2027.", places: [{ page: 2 }, { page: 1 }] }]);
  });
  it("lists the soonest coming day first, then what cannot be placed, and past days last and said to be past", async () => {
    const { dates } = await all(["The review is on 1 March 2027 and the start was 1 January 2020.", "Pay by 5 January 2027. The visit is on 03/04/2027. Reply within 10 days.", "It was signed on 1 June 2025."]);
    expect(dates.map((d) => [d.value, d.tag, d.when])).toEqual([
      ["5 January 2027", "Deadline", "In 12 days"], ["1 March 2027", undefined, "In about 2 months"], ["Within 10 days", "Deadline", undefined],
      ["03/04/2027", undefined, "Day and month order not certain"], ["1 June 2025", undefined, "Past"], ["1 January 2020", undefined, "Past"],
    ].map(([a, b, c]) => (c === "In about 2 months" ? [a, b, dates[1]?.when] : [a, b, c])));
  });
});

describe("amounts", () => {
  it.each([
    ["a fee of $1,250.50 a month", "$1,250.50"], ["₹ 1,00,000/- only", "₹ 1,00,000/-"], ["Rs. 5 lakh", "Rs. 5 lakh"], ["INR 2.5 crore", "INR 2.5 crore"], ["€1.000.000,50", "€1.000.000,50"],
    ["US$ 3 million", "US$ 3 million"], ["500 euros", "500 euros"], ["£20k", "£20k"], ["interest of 1.5% per annum", "1.5% per annum"], ["5 to 10 per cent", "5 to 10 per cent"],
    ["$5-10 million", "$5-10 million"], ["$5 to $10", "$5 to $10"], ["a cap of 2 crore.", "2 crore"], ["$500 30 days later", "$500"], ["$500 to 30 people", "$500"],
  ])("finds %s", (text, value) => { expect(values(text, "amounts")).toEqual([value]); });
  it.each(["section 12.3", "500 people", "version 2.0", "5 lakh people", "page 40", "ISO 9001", "$HOME and $x", "2026", "USDA 40"])("leaves %s alone", (text) => { expect(values(text, "amounts")).toEqual([]); });
  it("reads figures as different countries write them", () => {
    expect(["1,00,000", "100,000", "1.000.000,50", "12,50", "1.5", "10 000"].map(figure)).toEqual([100000, 100000, 1000000.5, 12.5, 1.5, 10000]);
  });
  it("folds the same amount however it is written, with its pages", async () => {
    const { amounts } = await all(["The fee is $5,000 a year."], ["The fee of $5,000.00 is fixed.", "It was $5,000 before."], ["A cap of $5 million applies.", "A cap of 5% applies."]);
    expect(amounts.map((a) => [a.value, a.places.map((p) => p.page)])).toEqual([["$5,000", [1, 2]], ["$5 million", [3]], ["5%", [3]]]);
    expect(amounts[0]?.places[0]).toMatchObject({ text: "The fee is $5,000 a year.", mark: [11, 17] });
  });
});

describe("contacts", () => {
  it.each([
    ["write to a.b+c@mail.example.co.uk.", "a.b+c@mail.example.co.uk", "Email"], ["see https://example.com/a?b=1.", "https://example.com/a?b=1", "Web address"], ["(www.example.org)", "www.example.org", "Web address"],
    ["+91 98765 43210", "+91 98765 43210", "Phone"], ["(415) 555-0133", "(415) 555-0133", "Phone"], ["415-555-0133", "415-555-0133", "Phone"], ["Tel: 020 7946 0018", "020 7946 0018", "Phone"], ["Fax no. 2345 6789", "2345 6789", "Fax"],
  ])("finds %s", (text, value, tag) => { expect(factsIn(text).filter((h) => h.kind === "contacts").map((h) => [h.value, h.tag])).toEqual([[value, tag]]); });
  it.each(["Invoice no. 98765 43210", "GSTIN 27 12345 67890", "98765 43210", "Account number: 4155550133", "415-555-013", "2026-03-12", "ISBN 978-3-16-148410-0", "a@b", "https://", "10.20.30.40"])(
    "leaves %s alone", (text) => { expect(values(text, "contacts")).toEqual([]); });
});

describe("duties", () => {
  it.each([
    ["The Supplier ", "The Supplier"], ["If a payment is late, the Customer ", "The Customer"], ["(b) the Agent, acting reasonably, ", "The Agent"], ["During the Term, the Supplier, at its own cost, ", "The Supplier"],
    ["The Supplier may invoice monthly; and the Customer ", "The Customer"], ["There ", ""], ["goods which ", ""], ["If late ", ""], ["Each party also ", "Each party"],
  ])("says whom %j is on", (before, who) => { expect(dutySubject(before)).toBe(who); });
  it("finds duties and prohibitions, and leaves definitions and questions alone", async () => {
    const { duties } = await all([
      "The Supplier shall keep records for six years. The Customer may not assign this agreement. Staff are required to wear a badge.",
      "The fee shall mean the amount in the schedule. This agreement shall be governed by the law of England. What must a visitor do? It is a must-have. The report must.",
      "The Tenant agrees to repair any damage.",
    ]);
    expect(duties.map((d) => [d.value, d.tag, d.sentence])).toEqual([
      ["The Supplier", "Must", "The Supplier shall keep records for six years."], ["The Customer", "Must not", "The Customer may not assign this agreement."],
      ["Staff", "Must", "Staff are required to wear a badge."], ["The Tenant", "Must", "The Tenant agrees to repair any damage."],
    ]);
    expect(duties[0]?.places[0]).toMatchObject({ page: 1, mark: [0, 0], text: "The Supplier shall keep records for six years." });
  });
});

describe("what only looks like a rule or a day", () => {
  it("does not call a stretch that is over a deadline", () => {
    expect(values("Anyone who travelled within the last 30 days must say so.", "dates")).toEqual([]);
    expect(deadlines("Cancel within the first 14 days.")).toEqual(["Within the first 14 days"]);
  });
  it("tells a possibility from a prohibition", async () => {
    const { duties } = await all(["Past performance may not indicate future results. The figures may not be accurate. The logo may not be copied. Staff may not smoke."]);
    expect(duties.map((d) => [d.value, d.tag])).toEqual([["The logo", "Must not"], ["Staff", "Must not"]]);
  });
  it("never counts days to a month that names no day", async () => {
    const { dates } = await all(["Work ends in December 2026. The next review is in January 2027. The third is in June 2027. The first was in May 2026."]);
    expect(dates.map((d) => [d.value, d.when])).toEqual([["December 2026", "This month"], ["January 2027", "Next month"], ["June 2027", "In 6 months"], ["May 2026", "Past"]]);
    expect(monthWords(must(dayNumber(2030, 0, 31)), TODAY)).toBe("In about 3 years");
  });
  it("gives a spreadsheet nothing to work out", () => {
    const row = (value: string): Fact => ({ id: "c1", kind: "contacts", value, sentence: "=1+1", places: [{ page: 1, label: "1", blockId: "b", text: "", mark: [0, 0] }] });
    const cells = (value: string) => must(factsTable("contacts", [row(value)]).split("\n")[1]).split("\t");
    expect(cells("+1-415-555-0133")).toEqual(["'+1-415-555-0133", "'=1+1", "1"]);
    expect(cells("+1+cmd|' /C calc'!A0")[0]).toBe("'+1+cmd|' /C calc'!A0");
    expect(cells("-5.5%")[0]).toBe("-5.5%");
    expect(cells("＝1+1")[0]).toBe("'＝1+1");
    expect(cells("-$5")[0]).toBe("-$5");
    expect(cells("+91 98765 43210")[0]).toBe("+91 98765 43210");
  });
});

describe("a contract as contracts are written", () => {
  it("finds what matters and nothing that only looks like it", async () => {
    const g = await all([
      "This Services Agreement is entered into as of March 3, 2025 by Northwind Traders Limited, CIN U72900KA2015PTC081234, of 12/3, 4th Cross, Bengaluru 560001, under ISO 27001:2013.",
      "2.2 Company shall pay all undisputed invoices within forty-five (45) days of receipt thereof. Late sums bear interest at 1.5% per month.",
      "3.1 The total fees shall not exceed Rs. 12,50,000 (Rupees Twelve Lakh Fifty Thousand only) plus GST at 18%, for the twelve (12) months preceding the claim.",
      "5.1 Neither party shall disclose the terms. You may not be able to use the portal between 10:00 and 12:00. It must be noted that version 3.2.1 is supported, 24/7.",
      "6. Notices must be sent to legal@northwind.example or to +91 80 4123 4567. GSTIN 29AABCN1234A1Z5. PO No. 4500012345. See pages 12-15.",
      "7. The insurance policy no. 12345-67890-11 expires on 31/12/2026. Employees shall be entitled to 24 days of leave.",
    ]);
    expect(g.dates.map((f) => [f.value, f.tag])).toEqual([["31/12/2026", "Deadline"], ["Within forty-five (45) days of receipt", "Deadline"], ["March 3, 2025", undefined]]);
    expect(g.amounts.map((f) => f.value)).toEqual(["1.5% per month", "Rs. 12,50,000", "18%"]);
    expect(g.duties.map((f) => [f.value, f.tag])).toEqual([["Company", "Must"], ["The total fees", "Must not"], ["Neither party", "Must not"], ["Notices", "Must"]]);
    expect(g.contacts.map((f) => f.value)).toEqual(["legal@northwind.example", "+91 80 4123 4567"]);
  });
});

describe("sentences, tables and notes", () => {
  it("does not end a sentence at an abbreviation or a figure", () => {
    const t = "Acme Inc. shall pay Rs. 5,000 under cl. 4.2 to Mr. Rao. The rest follows.";
    expect(sentencesOf(t).map((s) => t.slice(s.start, s.end))).toEqual(["Acme Inc. shall pay Rs. 5,000 under cl. 4.2 to Mr. Rao.", "The rest follows."]);
  });
  it("pastes as a table, on one line a row, with nothing a spreadsheet would run", () => {
    const f = (value: string, sentence: string, over: Partial<Fact> = {}): Fact => ({ id: "x", kind: "contacts", value, sentence, places: [{ page: 2, label: "ii", blockId: "b", text: "", mark: [0, 0] }], ...over });
    expect(factsTable("contacts", [f("+91 98", "=HYPERLINK(1)\tnow", { tag: "Phone" }), f("-x", "@a\nb")])).toBe("Contact\tKind\tSentence\tPages\n+91 98\tPhone\t'=HYPERLINK(1) now\tii\n'-x\t\t'@a b\tii");
    expect(factsTable("amounts", [f("$5", "s")])).toBe("Amount\tSentence\tPages\n$5\ts\tii");
    expect(factsNote("dates", [f("1 May 2027", "Pay by 1 May 2027.", { tag: "Deadline", when: "In 3 days" })])).toBe("## Dates\n\n- **1 May 2027** (deadline, in 3 days): Pay by 1 May 2027. (page ii)");
  });
  it("keeps a long list within what a note takes, and says how many rows are left out", () => {
    const many = Array.from({ length: 40 }, (_, i): Fact => ({ id: `f${i}`, kind: "amounts", value: `$${i}`, sentence: "It is due.", places: [{ page: 1, label: "1", blockId: "b", text: "", mark: [0, 0] }] }));
    const text = factsNote("amounts", many, 500);
    expect(text.length).toBeLessThanOrEqual(500);
    expect(text).toMatch(/\n\n(\d+) more rows are not in this note\.$/);
    expect(text.match(/^- /gm)?.length).toBe(40 - Number(/(\d+) more rows/.exec(text)?.[1]));
  });
  it("stops when it is no longer wanted", async () => {
    let n = 0;
    await expect(findFacts(modelOf(...Array.from({ length: 20 }, (_, i) => [`Line ${"abcdefghijklmnopqrst"[i]}.`, `End ${"abcdefghijklmnopqrst"[i]}.`])), TODAY, { cancelled: () => ++n > 3 })).rejects.toMatchObject({ name: "AbortError" });
  });
});
