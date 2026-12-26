// Where a quote stands by the day, in what order quotes are, what waits, and the quote on paper.
import { describe, expect, it } from "vitest";
import type { Row } from "../src/invoice";
import { byAnswer, expiringSoon, invoiceFrom, quotesNote, quotesWaiting, quotesWaitingText, type QuoteRow, quoteStands, quoteState, readQuote, readQuoteRows } from "../src/quote";
import { paperHtml, paperName } from "../src/paper";
import { invoiceText, plainWriter, type Sheet } from "../src/words";

const TODAY = "2026-12-20";
const row = (over: Partial<QuoteRow> = {}): QuoteRow => ({ id: "q1", number: "Q-0001", client: "Lindgren", currency: "INR", date: "2026-12-01", until: "2026-12-31", beforeTax: 2_800_000, taxes: [], total: 2_800_000, sent: "2026-12-01", ...over });
const said = (is: "accepted" | "declined", on: string) => ({ answer: { is, on } });

describe("where a quote stands", () => {
  it("holds through its last day, and has expired the day after", () => {
    const q = row({ until: "2027-02-28" });
    expect(["2027-02-27", "2027-02-28", "2027-03-01"].map((d) => quoteState(q, d))).toEqual(["sent", "sent", "expired"]);
    expect(["2027-02-28", "2027-02-27", "2027-02-20", "2027-03-01", "2027-03-05", "2027-04-01"].map((d) => quoteStands(q, d))).toEqual(["Last day today", "Holds until tomorrow", "Holds until 28 Feb", "Expired yesterday", "Expired 5 days ago", "Expired 28 Feb"]);
    expect(["2028-02-29", "2028-03-01"].map((d) => quoteState(row({ until: "2028-02-29" }), d))).toEqual(["sent", "expired"]);
  });
  it("never says a draft or an answered one has expired, and says how late a yes came", () => {
    const old = { until: "2026-12-10" };
    expect([row({ ...old, sent: undefined }), row({ ...old, ...said("accepted", "2026-12-10") }), row({ ...old, ...said("accepted", "2026-12-11") }), row({ ...old, ...said("accepted", "2026-12-14") }), row({ ...old, ...said("declined", "2026-12-14") }), row({ ...old, over: { on: TODAY, by: { id: "q2", number: "Q-0002" } } })].map((q) => quoteStands(q, TODAY)))
      .toEqual(["Draft", "Accepted 10 Dec", "Accepted 11 Dec, 1 day late", "Accepted 14 Dec, 4 days late", "Declined 14 Dec", "Replaced by Q-0002"]);
  });
  it("puts what expires soonest first, then what has no invoice yet, drafts, what expired and the rest", () => {
    const all = [row({ id: "no", ...said("declined", TODAY) }), row({ id: "billed", ...said("accepted", TODAY), became: { id: "i1", number: "1" } }), row({ id: "gone", until: "2026-12-10" }), row({ id: "draft", sent: undefined }), row({ id: "yes", ...said("accepted", TODAY) }), row({ id: "later", until: "2027-01-20" }), row({ id: "soon", until: "2026-12-22" })];
    expect(all.sort(byAnswer(TODAY, (q) => !!q.became)).map((q) => q.id).slice(0, 5)).toEqual(["soon", "later", "yes", "draft", "gone"]);
  });
  it("adds up what waits for each currency by itself, without expired, answered and draft ones", () => {
    const all = [row(), row(), row(), row({ currency: "USD", total: 50_000, until: "2026-12-27" }), row({ until: "2026-12-19" }), row({ sent: undefined }), row(said("accepted", TODAY)), row(said("declined", TODAY))];
    expect(quotesWaitingText(quotesWaiting(all.slice(0, 3), TODAY), plainWriter)).toBe("₹84,000 in 3 quotes waiting for an answer");
    expect(quotesWaitingText(quotesWaiting(all, TODAY), plainWriter)).toBe("₹84,000 in 3 quotes and $500 in 1 quote waiting for an answer");
    expect([quotesWaitingText([], plainWriter), expiringSoon(all, TODAY), quotesNote(1, 2), quotesNote(0, 0)]).toEqual(["No quote is waiting for an answer", 1, "1 expires within a week, 2 accepted without an invoice", ""]);
  });
  it("finds the invoice it became, also under another number or as the corrected copy that took its place, and none once it is deleted", () => {
    const q = row({ became: { id: "i1", number: "2026-014" } }), inv = (id: string, over: Partial<Row> = {}) => ({ id, number: `n-${id}`, quote: "q1", ...over });
    expect(invoiceFrom(q, [inv("i1")])).toEqual({ id: "i1", number: "n-i1" });
    expect(invoiceFrom(q, [inv("i1", { over: { on: TODAY, by: { id: "i2", number: "n-i2" } } }), inv("i2")])?.id).toBe("i2");
    expect([invoiceFrom(q, [inv("i1", { over: { on: TODAY } })])?.id, invoiceFrom(q, [{ id: "i9", number: "9" }]), invoiceFrom(row(), [])]).toEqual(["i1", null, null]);
  });
  it("leaves out stored values that are no quote, and mends what it can", () => {
    expect([null, 5, {}, { id: "a", number: "1", currency: "XXX", date: "2026-01-01" }].map(readQuote)).toEqual([null, null, null, null]);
    expect(readQuote({ id: "a", number: "Q-1", currency: "EUR", date: "2026-01-05", until: "2025-01-01", answer: { is: "maybe", on: TODAY }, lines: ["x"] })).toMatchObject({ until: "2026-01-05", lines: [], opening: "", pay: false });
    expect(readQuote({ id: "a", number: "Q-1", currency: "EUR", date: "2026-01-05", answer: { is: "maybe", on: TODAY } })).not.toHaveProperty("answer");
    expect([readQuoteRows(undefined), readQuoteRows({ rows: [{}, 4] })]).toEqual([[], []]);
    expect(readQuoteRows({ rows: [row(said("accepted", TODAY))] })).toEqual([row(said("accepted", TODAY))]);
  });
});

describe("a quote on paper", () => {
  const sheet = (quote: Partial<NonNullable<Sheet["quote"]>> = {}): Sheet => ({
    title: "Quote", number: "Q-0001", state: "waiting", currency: "EUR", from: { name: "Rowan", address: "", taxLabel: "VAT", taxNumber: "", howToPay: "IBAN 12" }, client: { name: "Lindgren", address: "", taxNumber: "" }, date: "2026-12-01", due: "2026-12-31",
    lines: [{ what: "Logo", quantity: 1000, price: 5000, amount: 5000 }], subtotal: 5000, discount: 0, discountRate: null, beforeTax: 5000, taxes: [], inclusive: false, total: 5000, payments: [], note: "", corrects: null, quote: { opening: "", terms: "", pay: false, ...quote },
  });
  it("says until when it holds, and asks for no money unless the person wants that", () => {
    const html = paperHtml(sheet({ opening: "Thank you <b>", terms: "Half first" }), plainWriter, null);
    expect(html).toContain("<h1>Quote</h1>");
    expect(html).toContain("<dt>Holds until</dt><dd>31 December 2026</dd>");
    expect(html).toContain("Thank you &#60;b&#62;");
    expect(html).toContain("<h2>Terms</h2><p>Half first</p>");
    for (const word of ["Due", "How to pay", "IBAN", "Still to pay"]) expect(html).not.toContain(word);
    expect(paperHtml(sheet({ pay: true }), plainWriter, null)).toContain("IBAN 12");
    expect(paperName(sheet())).toBe("Q-0001 Lindgren");
  });
  it("is the same as text", () => {
    const text = invoiceText(sheet({ opening: "Thank you", terms: "Half first" }), plainWriter);
    expect(text).toContain("Quote Q-0001\nDate: 1 December 2026\nHolds until: 31 December 2026");
    expect(text).toContain("Thank you\n\nLogo: €50.00");
    expect(text).toContain("Terms:\nHalf first");
    expect(text).not.toMatch(/Due|pay/i);
    expect(invoiceText(sheet({ pay: true }), plainWriter)).toContain("How to pay:\nIBAN 12");
  });
});
