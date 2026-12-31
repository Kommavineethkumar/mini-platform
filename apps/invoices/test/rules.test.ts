// Numbers, days, where an invoice stands, years, the text and the paper.
import { readAmount, readQuantity, readRate } from "../src/money";
import { describe, expect, it } from "vitest";
import { addDays, dueText, isDay, overdueText } from "../src/days";
import { byUrgency, readInvoice, readRows, type Row, stateOf, waitingOf } from "../src/invoice";
import { after, freeFrom, inYear, nextAfter, onDay, upcomingFor, upcomingMissed } from "../src/numbers";
import { breakRows, paperHtml, paperName, paperPage } from "../src/paper";
import { invoiceText, overdueSum, plainWriter, reminderText, type Sheet, standsText, waitingText } from "../src/words";
import { entriesOf, yearCsv, yearsOf, yearSums } from "../src/year";

const TODAY = "2026-12-20";
const row = (over: Partial<Row> = {}): Row => ({ id: "i1", number: "2026-001", client: "Lindgren", currency: "EUR", date: "2026-12-01", due: "2026-12-15", beforeTax: 1000, taxes: [], total: 1000, payments: [], sent: "2026-12-01", ...over });

describe("numbers", () => {
  it("counts on from what the person wrote, and keeps its width", () => {
    expect(["2026-009", "INV-012", "R/9", "A7b", "099", "2026"].map(after)).toEqual(["2026-010", "INV-013", "R/10", "A8b", "100", "2027"]);
  });
  it("starts again at 1 with a new year in it, and leaves other numbers alone", () => {
    expect([inYear("2026-041", 2027), inYear("INV/2026/0007", 2028), inYear("INV-012", 2027), inYear("2026-041", 2025), inYear("2026", 2027)]).toEqual(["2027-001", "INV/2028/0001", "INV-012", "2026-041", "2026"]);
  });
  it("knows a year that goes over two, and the month it starts in", () => {
    expect([["2026-27/009", "2027-03-31"], ["2026-27/009", "2027-04-01"], ["2026/2027-09", "2027-06-30"], ["2026–2027 7", "2027-05-01"], ["2099-00/7", "2100-04-02"], ["2026-27", "2027-05-01"], ["2026-12/7", "2027-01-05"]].map(([n = "", day = ""]) => onDay(n, day, "INR")))
      .toEqual(["2026-27/009", "2027-28/001", "2027/2028-01", "2027–2028 1", "2100-01/1", "2027-01", "2027-12/1"]);
    expect([onDay("2026-27/009", "2027-05-01", "AUD"), onDay("2026-27/009", "2027-07-01", "AUD")]).toEqual(["2026-27/009", "2027-28/001"]);
  });
  it("go by the day of the invoice, and never back before where they began", () => {
    const got = (next: string, day: string, currency = "INR", used: string[] = []): string => upcomingFor(next, day, "2027-04-02", currency, new Set(used));
    expect([got("2026-27/041", "2027-03-31"), got("2026-27/041", "2027-04-01"), got("2026-27/041", "2027-03-31", "INR", ["2026-27/041"])]).toEqual(["2026-27/041", "2027-28/001", "2026-27/042"]);
    expect([got("041/2026", "2026-12-31"), got("INV-041", "2026-12-31"), got("2027-003", "2026-12-31"), got("2027-28/003", "2027-03-31")]).toEqual(["041/2026", "INV-041", "2027-003", "2027-28/003"]);
  });
  it("of a repeating draft go on in their own year, also once the next one counts", () => {
    const on = (next: string, day: string, today: string, used: string[], money = "EUR") => upcomingMissed(next, day, today, money, new Set(used));
    // The new year has not begun to count, or it has.
    expect([on("2026-041", "2026-12-31", "2027-01-02", ["2026-040"]), on("2027-003", "2026-12-31", "2027-01-08", ["2026-040", "2026-007", "2027-002"])]).toEqual(["2026-041", "2026-041"]);
    expect([on("03/2027", "2026-12-31", "2027-01-08", ["12/2026"]), on("2027-28/004", "2027-03-31", "2027-04-09", ["2026-27/009"], "INR")]).toEqual(["13/2026", "2026-27/010"]);
    // No year in it, none of that year, or a day of this one.
    expect([on("INV-041", "2026-12-31", "2027-01-02", []), on("2027-003", "2026-12-31", "2027-01-08", ["2027-002"]), on("2026-041", "2027-01-01", "2027-01-02", ["2026-040"]), on("2026-041", "2026-12-31", "2026-12-31", [])]).toEqual(["INV-041", "2027-003", "2027-001", "2026-041"]);
  });
  it("counts the number before a year at the end, and starts again with the year", () => {
    expect(["7/2026", "FV 09-2026", "INV/012/2026-27", "2026-2030", "2026/7", "5-2026-26", "5-2026-27", "R2/2019"].map(after)).toEqual(["8/2026", "FV 10-2026", "INV/013/2026-27", "2026-2031", "2026/8", "5-2026-27", "5-2026-28", "R2/2020"]);
    expect([onDay("41/2026", "2027-01-02", "PLN"), onDay("041/2026-27", "2027-01-02", "INR"), onDay("041/2026-27", "2027-04-01", "INR")]).toEqual(["01/2027", "041/2026-27", "001/2027-28"]);
    expect([nextAfter("7/2026", "2026-001", true), nextAfter("12/2026", "8/2026", false), nextAfter("12/2025", "8/2026", false)]).toEqual(["8/2026", "13/2026", "8/2026"]);
  });
  it("skips what is used, however it was typed", () => { expect(freeFrom("INV-1", new Set(["inv-1", "inv-2"]))).toBe("INV-3"); });
  it("follows a higher number of the same row, and lets a stranger pass", () => {
    expect([nextAfter("2026-020", "2026-003", false), nextAfter("2026-001", "2026-003", false), nextAfter("X-9", "2026-003", false), nextAfter("X-9", "2026-001", true), nextAfter("none", "2026-003", true)]).toEqual(["2026-021", "2026-003", "2026-003", "X-10", "2026-003"]);
  });
});

describe("days", () => {
  it("counts by the calendar, over month ends, leap days and clock changes", () => {
    expect([addDays("2028-02-28", 1), addDays("2027-02-28", 1), addDays("2026-12-24", 14), addDays("2026-03-28", 2), addDays("2026-10-24", 2)]).toEqual(["2028-02-29", "2027-03-01", "2027-01-07", "2026-03-30", "2026-10-26"]);
    expect([isDay("2026-02-29"), isDay("2028-02-29"), isDay("2026-13-01"), isDay(5)]).toEqual([false, true, false, false]);
  });
  it("says how late something is", () => {
    expect(["2026-12-19", "2026-12-07", "2026-12-05", "2026-09-01"].map((d) => overdueText(d, TODAY))).toEqual(["Overdue 1 day", "Overdue 13 days", "Overdue 2 weeks", "Overdue 3 months"]);
    expect(["2026-12-20", "2026-12-21", "2027-01-03"].map((d) => dueText(d, TODAY))).toEqual(["Due today", "Due tomorrow", "Due 3 Jan 2027"]);
  });
});

describe("where an invoice stands", () => {
  it("works overdue out from the day, and counts parts that were paid", () => {
    const paid = (amount: number) => ({ payments: [{ date: "2026-12-16", amount }] });
    expect([row(), row({ due: TODAY }), row({ due: TODAY, ...paid(400) }), row(paid(400)), row(paid(1000)), row({ sent: undefined }), row({ over: { on: TODAY } }), row({ over: { on: TODAY, by: { id: "i2", number: "2026-002" } } }), row({ total: 0 })].map((r) => stateOf(r, TODAY)))
      .toEqual(["overdue", "waiting", "partly", "overdue", "paid", "draft", "cancelled", "replaced", "paid"]);
    expect(standsText(row(paid(400)), TODAY, plainWriter)).toBe("Overdue 5 days, €4 of €10 paid");
    expect(standsText(row(paid(1000)), TODAY, plainWriter)).toBe("Paid 16 Dec");
  });
  it("adds up what waits for each currency by itself", () => {
    const all = waitingOf([row(), row({ due: "2027-01-01", total: 2550 }), row({ currency: "USD", due: "2027-01-01" }), row({ sent: undefined }), row({ over: { on: TODAY } })], TODAY);
    expect(waitingText(all, plainWriter)).toBe("€35.50 and $10 to be paid");
    expect(overdueSum(all, plainWriter)).toEqual({ late: "€10 overdue", rest: "3 invoices in all" });
    expect([waitingText([], plainWriter), overdueSum([], plainWriter).rest]).toEqual(["Nothing is waiting to be paid", ""]);
  });
  it("puts the latest first, then what is due next, then drafts and the rest, newest first", () => {
    const rows = [row({ id: "paid", payments: [{ date: TODAY, amount: 1000 }] }), row({ id: "draft", sent: undefined }), row({ id: "soon", due: "2026-12-22" }), row({ id: "late" }), row({ id: "later", due: "2026-12-02" })];
    expect(rows.sort(byUrgency(TODAY)).map((r) => r.id)).toEqual(["later", "late", "soon", "draft", "paid"]);
  });
  it("leaves out stored values that are no invoice, and mends what it can", () => {
    expect([null, 5, {}, { id: "a", number: "1", currency: "XXX", date: "2026-01-01" }].map(readInvoice)).toEqual([null, null, null, null]);
    expect(readInvoice({ id: "a", number: "1", currency: "EUR", date: "2026-01-01", lines: [{ price: -4 }, "x"], payments: [{ amount: 5 }] })).toMatchObject({ due: "2026-01-01", lines: [{ what: "", quantity: 0, price: 0 }], payments: [], client: { name: "" } });
    expect([readRows(undefined), readRows({ rows: [{}, 4] })]).toEqual([[], []]);
  });
});

describe("a year", () => {
  const vat = (amount: number) => [{ name: "VAT", rate: 25_000, amount }];
  const rows = [
    row({ number: "2025-009", client: "=Old", date: "2025-12-20", beforeTax: 800, taxes: vat(200), payments: [{ date: "2025-12-30", amount: 333 }, { date: "2026-01-05", amount: 667 }] }),
    row({ number: "2026-001", beforeTax: 1000, taxes: vat(250), total: 1250 }), row({ number: "2026-002", currency: "JPY", total: 5000, beforeTax: 5000, payments: [{ date: "2026-05-01", amount: 5000 }] }),
    row({ number: "2026-003", sent: undefined }), row({ number: "2026-004", over: { on: TODAY } }),
  ];
  it("counts by the day of the invoice, without drafts and cancelled ones", () => {
    expect(yearSums(entriesOf(rows, 2026, "invoiced"))).toEqual([{ currency: "EUR", count: 1, beforeTax: 1000, taxes: vat(250), tax: 250, total: 1250 }, { currency: "JPY", count: 1, beforeTax: 5000, taxes: [], tax: 0, total: 5000 }]);
    expect(yearsOf(rows, "2027-01-02")).toEqual([2027, 2026, 2025]);
  });
  it("is its four quarters together, each day in one of them", () => {
    for (const by of ["invoiced", "paid"] as const) for (const year of [2025, 2026]) expect([1, 2, 3, 4].flatMap((q) => entriesOf(rows, year, by, q))).toEqual(entriesOf(rows, year, by));
    const on = (date: string): number[] => [1, 2, 3, 4].filter((q) => entriesOf([row({ date })], 2026, "invoiced", q).length);
    expect(["2026-01-01", "2026-03-31", "2026-04-01", "2026-06-30", "2026-07-01", "2026-09-30", "2026-10-01", "2026-12-31"].map(on)).toEqual([[1], [1], [2], [2], [3], [3], [4], [4]]);
  });
  it("counts by the day of payment, and the tax in the parts adds up to the tax of the invoice", () => {
    const [before] = yearSums(entriesOf(rows, 2025, "paid")), [now] = yearSums(entriesOf(rows, 2026, "paid"));
    expect([before?.total, before?.tax, now?.total, now?.tax]).toEqual([333, 67, 667, 133]);
  });
  it("writes a table that adds up and runs no formula", () => {
    const csv = yearCsv(entriesOf(rows, 2026, "invoiced"), "invoiced").split("\r\n");
    expect(csv[0]).toBe('\uFEFF"Date","Number","Client","Currency","Before tax","VAT 25%","Total"');
    expect(csv.slice(1, 3)).toEqual(['2026-12-01,"2026-001","Lindgren",EUR,10.00,2.50,12.50', '2026-12-01,"2026-002","Lindgren",JPY,5000,,5000']);
    expect(yearCsv(entriesOf(rows, 2026, "paid"), "paid")).toContain('"\'=Old"');
  });
});

const sheet: Sheet = {
  title: "Invoice", number: "2026-004", state: "partly", currency: "EUR", from: { name: "Rowan <Reed>", address: "1 Lane\nCork", taxLabel: "VAT number", taxNumber: "IE1", howToPay: "Bank" }, client: { name: "Tern / Films", address: "", taxNumber: "" },
  date: "2026-12-01", due: "2026-12-15", lines: [{ what: "Poster", quantity: 1000, price: 1000, amount: 1000 }, { what: "Hours", quantity: 1500, price: 2000, amount: 3000 }], subtotal: 4000, discount: 400, discountRate: 10_000,
  beforeTax: 3600, taxes: [{ name: "VAT", rate: 23_000, amount: 828 }], inclusive: false, total: 4428, payments: [{ date: "2026-12-05", amount: 1000 }], note: "Thanks", corrects: "2026-003",
};

describe("getting it out", () => {
  it("says the whole invoice as text", () => {
    expect(invoiceText(sheet, plainWriter)).toBe(["Invoice 2026-004\nDate: 1 December 2026\nDue: 15 December 2026\nReplaces 2026-003", "From: Rowan <Reed>\n1 Lane\nCork\nVAT number: IE1", "To: Tern / Films", "Poster: €10.00\nHours: 1.5 × €20.00 = €30.00",
      "Subtotal: €40.00\nDiscount 10%: -€4.00\nVAT 23%: €8.28\nTotal: €44.28\nPaid 5 December 2026: -€10.00\nStill to pay: €34.28".replace("-€10.00", "€10.00"), "How to pay:\nBank", "Thanks"].join("\n\n"));
  });
  it("writes a reminder that says what is late, how much is left and how to pay", () => {
    expect(reminderText(sheet, plainWriter)).toBe(["Hello Tern / Films,", "A reminder about invoice 2026-004 for €44.28. It was due on 15 December 2026, and €34.28 of it is still to be paid.", "How to pay:\nBank",
      "If you have paid it in the meantime, thank you, and please ignore this.", "Rowan <Reed>"].join("\n\n"));
    const bare = reminderText({ ...sheet, payments: [], from: { ...sheet.from, name: "", howToPay: "" }, client: { ...sheet.client, name: "" } }, plainWriter);
    expect(bare).toContain("Hello,\n\n");
    expect(bare).toContain("and it has not been paid yet.");
    expect(bare).not.toContain("How to pay");
  });
  it("says which tax is in prices that have it, and asks for nothing once all is paid", () => {
    const text = invoiceText({ ...sheet, inclusive: true, discount: 0, total: 4000, beforeTax: 3252, taxes: [{ name: "VAT", rate: 23_000, amount: 748 }], payments: [{ date: "2026-12-05", amount: 4000 }] }, plainWriter);
    expect(text).toContain("Total: €40.00\nTotal before tax: €32.52\nVAT 23% in the total: €7.48");
    expect(text).not.toContain("How to pay");
  });
  it("draws the paper with every text as text, and only a logo that is a picture", () => {
    const html = paperHtml({ ...sheet, note: '<img src=x onerror="1">' }, plainWriter, "data:text/html,x");
    expect(html).not.toContain("<img");
    expect(html).toContain("Rowan &#60;Reed&#62;");
    expect(html).toContain("Still to pay (EUR)");
    expect(paperHtml(sheet, plainWriter, "data:image/png;base64,AAAA")).toContain('<img src="data:image/png;base64,AAAA"');
    expect(paperHtml({ ...sheet, state: "cancelled" }, plainWriter, null)).toContain("Cancelled");
    expect(paperName(sheet)).toBe("2026-004 Tern - Films");
    expect(paperPage("a<b", html)).toContain("<title>a&#60;b</title>");
  });
  it("leaves the quantity and price out when every line is one of a thing", () => {
    const [first] = sheet.lines;
    expect(paperHtml({ ...sheet, lines: first ? [first] : [] }, plainWriter, null)).not.toContain("Quantity");
  });
  it("repeats the head of the table on every page, and puts each line on exactly one", () => {
    const html = paperHtml(sheet, plainWriter, null, [1, 1]);
    expect(html.match(/<thead>/g)).toHaveLength(2);
    expect(html).toContain("Page 2 of 2");
    expect([html.match(/Poster/g), html.match(/Hours/g), html.match(/class="end"/g)].map((m) => m?.length)).toEqual([1, 1, 1]);
  });
  it("breaks between lines, never through one, and keeps a line with the total", () => {
    const h = { page: 100, top: 40, head: 10, again: 10, end: 30 };
    expect(breakRows({ ...h, rows: [] })).toEqual([0]);
    expect(breakRows({ ...h, rows: [10, 10] })).toEqual([2]);
    expect(breakRows({ ...h, rows: [10, 10, 10] })).toEqual([2, 1]);
    expect(breakRows({ ...h, rows: Array(14).fill(10) })).toEqual([5, 8, 1]);
    expect(breakRows({ ...h, rows: [200, 10] })).toEqual([0, 1, 1]);
    expect(breakRows({ page: 0, top: 0, head: 0, again: 0, rows: [0, 0], end: 0 })).toEqual([2]);
  });
});

describe("amounts as they are written in India and typed in Japan", () => {
  it("reads 500/- and wide digits, and nothing that only looks like them", () => {
    expect([readAmount("500/-", "INR"), readAmount("₹1,23,456/-", "INR"), readAmount("Rs. 500 /-", "INR"), readAmount("500/=", "KES")]).toEqual([{ value: 50_000 }, { value: 12_345_600 }, { value: 50_000 }, { value: 50_000 }]);
    expect([readAmount("￥１，２００", "JPY"), readQuantity("１．５"), readRate("１０％")]).toEqual([{ value: 1200 }, { value: 1500 }, { value: 10_000 }]);
    for (const odd of ["500/", "-500/-", "5²", "500/-/-", "/-"]) expect(readAmount(odd, "INR"), odd).toHaveProperty("help");
  });
});
