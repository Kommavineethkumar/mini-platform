// "Put a PDF where it belongs" (Labs): what the rules say an everyday paper is, and the many papers they must say nothing about.
import { describe, expect, it } from "vitest";
import { type BillPaper, type Paper, type ReceiptPaper, readPaper, type RecipePaper, type TravelPaper } from "../src/paper/kinds";
import type { PageItems } from "../src/pdf";
import { extractModel } from "../src/reading/extract";
import { bytesModel } from "./pdf-node";
import { synthPdf } from "./synth-pdf";
import { on, paper, type Row, TODAY } from "./paper-kit";

const read = (...pages: (readonly Row[])[]): Paper | null => { const p = paper(...pages); return readPaper(p.model, TODAY, p.items); };
const lit = (f: { at: { text: string; marks: [number, number][] } } | null) => f?.at.text.slice(...(f.at.marks[0] as [number, number]));

const POWER: Row[] = [["# City Power Ltd", ""], "# City Power Ltd", "Your electricity bill", "accounts@citypower.example", "",
  ["Account number", "8812 4410"], ["Bill date", "1 December 2026"], ["Amount due", "€84.20"], ["Pay by", "3 January 2027"], "", "Billing period: 1 November 2026 to 30 November 2026", "",
  ["Electricity", "€70.17"], ["VAT 20%", "€14.03"], ["Total", "€84.20"]].slice(1) as Row[];

describe("a bill", () => {
  const bill = (...rows: Row[]) => read(rows) as BillPaper;
  it("a utility bill in two columns", () => {
    const b = bill(...POWER);
    expect(b).toMatchObject({ kind: "bill", amount: { value: { amount: 84.2, currency: "EUR" } }, due: { value: on(2027, 1, 3) }, name: { value: "City Power Ltd" }, rhythm: { value: "1 month" }, auto: false });
    expect([lit(b.amount), lit(b.due), lit(b.name), lit(b.rhythm)]).toEqual(["€84.20", "3 January 2027", "City Power Ltd", "1 November 2026 to 30 November 2026"]);
  });
  it("an invoice with its facts in a row of headings", () => {
    expect(bill("# Northwind Studio Ltd INVOICE", "hello@northwindstudio.example", "", ["Invoice number", "Invoice date", "Due date", "Amount due"], ["INV-1042", "1 Dec 2026", "31 Dec 2026", "£1,234.50"], "", ["Description", "Amount"], ["Logo design", "£1,028.75"], ["VAT 20%", "£205.75"], ["Total", "£1,234.50"]))
      .toMatchObject({ kind: "bill", amount: { value: { amount: 1234.5, currency: "GBP" } }, due: { value: on(2026, 12, 31) }, name: { value: "Northwind Studio Ltd" }, rhythm: null });
  });
  it.each([["1.234,50 EUR", 1234.5, "EUR"], ["84,20 EUR", 84.2, "EUR"], ["€84.20", 84.2, "EUR"], ["1 234,50 €", 1234.5, "EUR"], ["$1,234.50", 1234.5, "$"], ["US$ 99.00", 99, "USD"], ["₹1,00,499.00", 100499, "INR"], ["CHF 45.60", 45.6, "CHF"], ["£12", 12, "GBP"]])("reads %s", (raw, amount, currency) => {
    expect(bill("# INVOICE", "Invoice no. 2026-118", `Total amount due: ${raw}`, "Due date: 5 January 2027").amount.value).toEqual({ amount, currency });
  });
  it("a sentence that holds both", () => {
    expect(bill("# Invoice 7731", "Please pay £48.00 by 6 January 2027 to avoid a late fee.", "Payable by 6 January 2027")).toMatchObject({ amount: { value: { amount: 48 } }, due: { value: on(2027, 1, 6) } });
  });
  it("a day that is only said in the sentence that asks for the money", () => {
    for (const raw of ["$74.50", "74,50 €", "GBP 74.50"]) expect(bill("# Electricity bill", "Bill date: 2 December 2026", ["Amount due", raw], `Please pay ${raw} by 6 January 2027.`)).toMatchObject({ amount: { value: { amount: 74.5 } }, due: { value: on(2027, 1, 6) } });
  });
  it("a subscription taken by itself, by the words for how often", () => {
    expect(bill("# Your bill", "Bill number: B-20991", ["Monthly plan", "$12.00"], ["Total due", "$12.00"], "Payment will be taken on 2 January 2027 by direct debit.")).toMatchObject({ due: { value: on(2027, 1, 2) }, rhythm: { value: "1 month" }, auto: true });
    expect(bill("# Premium invoice", "Policy number: HX-4410992", "Annual premium", ["Amount payable", "€310.00"], ["Payment due", "15/01/2027"])).toMatchObject({ rhythm: { value: "1 year" }, due: { value: on(2027, 1, 15) } });
  });
  it("a numeric date is read when the paper itself shows its order, and not otherwise", () => {
    const rows = (issued: string): Row[] => ["# Invoice", "Invoice number: 88121", ["Invoice date", issued], ["Due date", "03/01/2027"], ["Amount due", "€20.00"]];
    expect(bill(...rows("24/12/2026")).due.value).toBe(on(2027, 1, 3));
    expect(bill(...rows("12/24/2026")).due.value).toBe(on(2027, 3, 1));
    expect(read(rows("04/12/2026"))).toBeNull();
    expect(read([...rows("24/12/2026"), "Printed 12/24/2026"])).toBeNull();
  });
  it("a rhythm that is only said about interest, or two that differ, is none", () => {
    const base: Row[] = ["# Invoice", "Invoice number: 88121", ["Due date", "3 January 2027"], ["Amount due", "€20.00"]];
    expect(bill(...base, "Interest of 1% per month is charged on late payments.").rhythm).toBeNull();
    expect(bill(...base, "Monthly plan", "Annual subscription").rhythm).toBeNull();
    expect(bill(...base, "Quarterly charge").rhythm?.value).toBe("3 months");
  });
  it("leaves the name out when the paper does not make it certain", () => {
    expect(bill("# Invoice", "Invoice number: 88121", "Bill to: Dana Okafor Ltd", ["Due date", "3 January 2027"], ["Amount due", "€20.00"]).name).toBeNull();
    expect(bill("# Invoice", "Invoice number: 88121", "From: Paper Crane Books", ["Due date", "3 January 2027"], ["Amount due", "€20.00"]).name?.value).toBe("Paper Crane Books");
  });
});

describe("a receipt", () => {
  it("one thing, with its warranty and return days", () => {
    const r = read(["# Harbour Electronics Ltd", "Sales receipt", "Receipt no: 55-20931", ["Date", "18 December 2026"], "", ["Description", "Qty", "Price"], ["Bosch washing machine", "1", "€449.00"], ["Subtotal", "", "€374.17"], ["VAT 20%", "", "€74.83"], ["Total", "", "€449.00"], "",
      "Paid by Visa", "2 year warranty", "Serial number: FD9812-00417", "Returns accepted within 30 days with this receipt."]) as ReceiptPaper;
    expect(r).toMatchObject({ kind: "receipt", total: { value: { amount: 449, currency: "EUR" } }, date: { value: on(2026, 12, 18) }, shop: { value: "Harbour Electronics Ltd" }, item: { value: "Bosch washing machine" }, serial: { value: "FD9812-00417" }, warranty: { value: { months: 24 } }, back: { value: { days: 30 } } });
    expect(lit(r.item)).toBe("Bosch washing machine");
  });
  it("a till receipt with several things", () => {
    expect(read(["# Green Basket", "Receipt 004412", "19 Dec 2026", ["Bread", "£2.40"], ["Milk", "£1.15"], ["Total", "£3.55"], "Paid by contactless card", "Thank you for shopping at Green Basket"]))
      .toMatchObject({ kind: "receipt", total: { value: { amount: 3.55 } }, date: { value: on(2026, 12, 19) }, shop: { value: "Green Basket" }, item: null, warranty: null, back: null });
  });
  it("an order that was paid, and an invoice marked paid", () => {
    expect(read(["# Order confirmation", "Order number: A-99120", ["Order date", "2 December 2026"], ["Order total", "$64.10"], "Payment method: Visa", "Sold by: Paper Crane Books"])).toMatchObject({ kind: "receipt", total: { value: { amount: 64.1, currency: "$" } }, shop: { value: "Paper Crane Books" } });
    expect(read(["# Invoice", "Invoice number: 88121", ["Invoice date", "2 December 2026"], ["Total", "€20.00"], "PAID"])).toMatchObject({ kind: "receipt" });
  });
  it("a warranty by its last day", () => {
    expect((read(["# Receipt", "Receipt no: 1209", ["Purchase date", "2 December 2026"], ["Total paid", "€120.00"], "Paid in cash", "Warranty valid until 2 December 2029"]) as ReceiptPaper).warranty?.value).toEqual({ until: on(2029, 12, 2) });
  });
});

describe("a booking", () => {
  const trip = (...rows: Row[]) => read(rows) as TravelPaper;
  it("a flight one way", () => {
    const t = trip("# Booking confirmation", "Booking reference: QX7RTL", "Passenger: D. Okafor", "Flight: AZ 611", "Rome (FCO) to Pisa (PSA)", ["Departure", "14 May 2027 10:15"], ["Arrival", "14 May 2027 11:20"], "Booked on 2 December 2026", ["Total paid", "€96.00"]);
    expect(t).toMatchObject({ kind: "travel", type: "flight", title: { value: "Flight to Pisa" }, code: { value: "QX7RTL" }, from: { value: on(2027, 5, 14) }, to: null, fromTime: { value: "10:15" }, toTime: { value: "11:20" } });
    expect(lit(t.fromTime)).toBe("10:15");
  });
  it("a flight that lands the next day, on a 12-hour clock", () => {
    expect(trip("# E-ticket", "PNR: QX7RTL", "Passenger: D. Okafor", "Flight no: 6E 204", ["Departs", "14 May 2027 11:40 pm"], ["Arrives", "15 May 2027 5:05 am"], "Seat 12A")).toMatchObject({ type: "flight", title: { value: "Flight 6E 204" }, to: { value: on(2027, 5, 15) }, fromTime: { value: "23:40" }, toTime: { value: "05:05" } });
  });
  it("a hotel, a car, a train and a ticket", () => {
    expect(trip("# Hotel Giotto", "Reservation confirmation", "Confirmation number: 88213391", ["Check-in", "14 May 2027 from 15:00"], ["Check-out", "18 May 2027 until 11:00"], "1 room, 2 guests, 4 nights", "Free cancellation until 10 May 2027")).toMatchObject({ type: "stay", title: { value: "Hotel Giotto" }, from: { value: on(2027, 5, 14) }, to: { value: on(2027, 5, 18) }, code: { value: "88213391" } });
    expect(trip("# Car rental booking", "Booking reference: CR-55102", "Driver: D. Okafor", ["Pick-up", "14 May 2027 12:00"], ["Drop-off", "18 May 2027 09:30"])).toMatchObject({ type: "car", title: null, from: { value: on(2027, 5, 14) }, to: { value: on(2027, 5, 18) }, fromTime: { value: "12:00" }, toTime: { value: "09:30" } });
    expect(trip("# Your train ticket", "Booking reference: TRN4481X", "1 adult, Coach B, Seat 14", "London to York", "Date of travel: 6 February 2027", ["Departs", "09:30"], ["Arrives", "11:22"])).toMatchObject({ type: "train", title: { value: "Train to York" }, fromTime: { value: "09:30" }, toTime: { value: "11:22" } });
    expect(trip("# Your ticket", "Event: The Winter Orchestra", "Venue: Harbour Hall", "Order number: 5510-2291", "Date: 16 January 2027", "Doors open 19:00", "Row F, Seat 12")).toMatchObject({ type: "ticket", title: { value: "The Winter Orchestra" }, from: { value: on(2027, 1, 16) } });
  });
});

describe("a recipe", () => {
  const DISH: Row[] = ["# Lemon lentil soup", "Serves 4", "Total time: 1 hour 10 minutes", "", "# Ingredients", "200 g red lentils", "1 onion, chopped", "2 carrots", "1 lemon", "Salt", "", "# Method", "1. Fry the onion and carrots in a little oil until soft.", "", "2. Add the lentils and a litre of water, and simmer for 25 minutes.", "", "3. Stir in the lemon juice and season."];
  it("its name, how many it serves, its lists", () => {
    const r = read(DISH) as RecipePaper;
    expect(r).toMatchObject({ kind: "recipe", name: { value: "Lemon lentil soup" }, serves: { value: 4 }, minutes: { value: 70 } });
    expect(r.ingredients.value).toEqual(["200 g red lentils", "1 onion, chopped", "2 carrots", "1 lemon", "Salt"]);
    expect(r.steps.value).toHaveLength(3);
    expect(r.steps.value[0]).toBe("Fry the onion and carrots in a little oil until soft.");
  });
  it("leaves out a range, and what follows the method", () => {
    const r = read([...DISH.map((l) => (l === "Serves 4" ? "Serves 4 to 6" : l)), "", "# Notes", "It keeps for three days."]) as RecipePaper;
    expect(r.serves).toBeNull();
    expect(r.steps.value).toHaveLength(3);
  });
});

describe("set in other ways", () => {
  it.each<[string, Row[], Record<string, unknown>]>([
    ["an American bill, its last payment named", ["# Lakeside Water Company", "Water Bill", "www.lakesidewater.example", ["Account Number", "Bill Date", "Due Date", "Total Amount Due"], ["004-1123", "12/20/2026", "01/15/2027", "$61.18"], "Service Period: 11/18/2026 - 12/18/2026", "Previous balance $58.00", "Payment received, thank you -$58.00"], { amount: { value: { amount: 61.18, currency: "$" } }, due: { value: on(2027, 1, 15) }, name: { value: "Lakeside Water Company" }, rhythm: { value: "1 month" } }],
    ["an Indian tax invoice", ["# TAX INVOICE", "Invoice No: BLR/26-27/118", "Invoice Date: 20-Dec-2026", "Due Date: 15-Jan-2027", ["Sub Total", "Rs. 1,000.00"], ["IGST 18%", "Rs. 180.00"], ["Total", "Rs. 1,180.00"], ["Balance Due", "Rs. 1,180.00"]], { amount: { value: { amount: 1180, currency: "Rs" } }, due: { value: on(2027, 1, 15) } }],
    ["dates with points", ["# Rechnung / Invoice 2026-0091", "Invoice number: 2026-0091", "Invoice date: 20.12.2026", ["Total amount", "1.234,50 EUR"], "Payable by 15.01.2027"], { amount: { value: { amount: 1234.5, currency: "EUR" } }, due: { value: on(2027, 1, 15) } }],
    ["each value under its label", ["# Invoice", "Invoice number", "INV-771", "Amount due", "£40.00", "Due date", "15 January 2027"], { amount: { value: { amount: 40 } }, due: { value: on(2027, 1, 15) } }],
    ["a higher amount after the day", ["# Electricity bill", "Bill no: 99120", ["Amount payable", "₹1,840.00"], ["Amount payable after due date", "₹1,890.00"], ["Due date", "4 January 2027"]], { amount: { value: { amount: 1840, currency: "INR" } } }],
    ["a boarding pass", ["# Boarding pass", "PNR QX7RTL", "Passenger name D OKAFOR", ["Flight", "Date", "Seat", "Gate"], ["6E 204", "14 May 2027", "12A", "B4"], ["Departure", "10:15"], ["Arrival", "11:20"], "Delhi to Mumbai"], { type: "flight", title: { value: "Flight to Mumbai" }, from: { value: on(2027, 5, 14) }, fromTime: { value: "10:15" } }],
    ["a code with points is whole", ["# Your booking is confirmed", "Confirmation number: 4417.220.991", "Hotel Giotto", ["Check-in", "Friday, 14 May 2027 from 15:00"], ["Check-out", "Tuesday, 18 May 2027 until 11:00"], "4 nights, 1 room"], { code: { value: "4417.220.991" }, fromTime: { value: "15:00" }, toTime: { value: "11:00" } }],
    ["a recipe with plain steps", ["# Banana bread", "Prep time: 10 min | Cook time: 50 min | Total time: 1 hr", "Makes 8 slices", "# Ingredients", "3 ripe bananas", "75g butter, melted", "1 egg", "190g flour", "# Directions", "Preheat the oven to 180 C.", "", "Mash the bananas and stir in the butter.", "", "Mix in the rest and bake for 50 minutes."], { minutes: { value: 60 }, serves: null, name: { value: "Banana bread" } }],
  ])("%s", (_name, rows, facts) => { expect(read(rows)).toMatchObject(facts); });
  it("a code in groups is not read as its first group", () => {
    expect(read(["# Hotel Giotto", "Reservation confirmation", "Confirmation number: 8821 3391", ["Check-in", "14 May 2027"], ["Check-out", "18 May 2027"], "1 room, 2 guests"])).toBeNull();
  });
});

describe("a paper with a line gone, or one more", () => {
  /** The facts that go out, by kind; what is not needed may be missing, but never different. */
  const facts = (p: Paper | null): Record<string, unknown> => Object.fromEntries(Object.entries(p ?? {}).map(([k, v]) => [k, v && typeof v === "object" && "value" in v ? JSON.stringify(v.value) : v]));
  const PAPERS: Record<string, Row[]> = {
    bill: [...POWER, "Thank you for being with City Power Ltd"],
    receipt: ["# Harbour Electronics Ltd", "Sales receipt", "Receipt no: 55-20931", ["Date", "18 December 2026"], "", ["Description", "Price"], ["Bosch washing machine", "€449.00"], ["VAT 20%", "€74.83"], ["Total", "€449.00"], "", "Paid by Visa", "2 year warranty", "Returns accepted within 30 days."],
    flight: ["# Booking confirmation", "Booking reference: QX7RTL", "Passenger: D. Okafor", "Flight: AZ 611", "Rome (FCO) to Pisa (PSA)", ["Departure", "14 May 2027 10:15"], ["Arrival", "14 May 2027 11:20"], "Booked on 2 December 2026"],
    stay: ["# Hotel Giotto", "Reservation confirmation", "Confirmation number: 88213391", ["Check-in", "14 May 2027 from 15:00"], ["Check-out", "18 May 2027 until 11:00"], "1 room, 2 guests"],
    recipe: ["# Lemon lentil soup", "Serves 4", "", "# Ingredients", "200 g red lentils", "1 onion, chopped", "2 carrots", "1 lemon", "", "# Method", "1. Fry the onion until soft.", "", "2. Add the lentils and simmer."],
  };
  const LISTS = new Set(["ingredients", "steps"]);
  const agrees = (got: Paper | null, whole: Paper | null, at: string) => {
    if (!got) return;
    const a = facts(got), b = facts(whole);
    for (const [k, v] of Object.entries(a)) if (v !== null && !LISTS.has(k) && !(k === "auto")) expect([at, k, v]).toEqual([at, k, k === "title" && a.type === "flight" && String(v).startsWith('"Flight AZ') ? v : b[k]]);
  };
  it.each(Object.keys(PAPERS))("%s: says nothing, or the same", (name) => {
    const rows = PAPERS[name] as Row[], whole = read(rows);
    expect(whole).not.toBeNull();
    rows.forEach((r, i) => { agrees(read(rows.filter((_, k) => k !== i)), whole, `without ${JSON.stringify(r)}`); });
    for (const more of ["Interest of 2% a month is added to late payments.", "Call us on +44 20 7946 0000, 9 to 5.", "Your next reading is on 4 February 2027.", "You spent €3.10 less than last month.", "Order again by 10 January 2027 and save €10.00.", ["Gift card balance", "€25.00"], ["Loyalty points", "1,204"], "Page 1 of 1", "Terms and conditions apply. See www.shop.example/terms."] as Row[]) {
      for (let i = 1; i <= rows.length; i++) agrees(read([...rows.slice(0, i), "", more, "", ...rows.slice(i)]), whole, `${JSON.stringify(more)} at ${i}`);
    }
  });
});

it("reads a real PDF through pdf.js, line by line", async () => {
  const lines = async (...l: string[]) => {
    const { doc } = await bytesModel(synthPdf([{ lines: l }])), items = new Map<number, PageItems>();
    const model = await extractModel(doc, { onItems: (n, i) => { items.set(n, i); } });
    return model && readPaper(model, TODAY, (n) => items.get(n));
  };
  expect(await lines("City Power Ltd", "Your electricity bill", "Account number: 8812 4410", "Bill date: 24/12/2026", "Amount due: EUR 1,084.20", "Pay by: 03/01/2027", "Billing period: 1 November 2026 to 30 November 2026"))
    .toMatchObject({ kind: "bill", amount: { value: { amount: 1084.2, currency: "EUR" } }, due: { value: on(2027, 1, 3) }, rhythm: { value: "1 month" }, name: { value: "City Power Ltd" } });
  expect(await lines("Lemon lentil soup", "Ingredients", "200 g red lentils", "1 onion, chopped", "2 carrots", "Method", "1. Fry the onion until soft.", "2. Add the lentils and simmer."))
    .toMatchObject({ kind: "recipe", ingredients: { value: ["200 g red lentils", "1 onion, chopped", "2 carrots"] }, steps: { value: ["Fry the onion until soft.", "Add the lentils and simmer."] } });
  expect(await lines("Services Agreement", "Each invoice is due 30 days after it is received.", "Total: EUR 4,000.00", "Due date: 3 January 2027")).toBeNull();
});
