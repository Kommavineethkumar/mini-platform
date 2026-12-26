// "Put a PDF where it belongs" (Labs): the papers the rules must say nothing about. A wrong tag costs more trust than a missing
// one, so each of these is close to a paper that gets one.
import { describe, expect, it } from "vitest";
import { readPaper } from "../src/paper/kinds";
import { paper, type Row, TODAY } from "./paper-kit";

const read = (...pages: (readonly Row[])[]) => { const p = paper(...pages); return readPaper(p.model, TODAY, p.items); };
const INVOICE: Row[] = ["# Invoice", "Invoice number: 88121", ["Invoice date", "2 December 2026"], ["Due date", "3 January 2027"], ["Amount due", "€20.00"]];
const RECEIPT: Row[] = ["# Receipt", "Receipt no: 1209", ["Purchase date", "2 December 2026"], ["Total paid", "€120.00"], "Paid in cash"];
const FLIGHT: Row[] = ["# Booking confirmation", "Booking reference: QX7RTL", "Passenger: D. Okafor", "Flight: AZ 611", ["Departure", "14 May 2027 10:15"], ["Arrival", "14 May 2027 11:20"]];
const HOTEL: Row[] = ["# Hotel Giotto", "Reservation confirmation", "Confirmation number: 88213391", ["Check-in", "14 May 2027"], ["Check-out", "18 May 2027"], "1 room, 2 guests"];
const DISH: Row[] = ["# Lemon lentil soup", "", "# Ingredients", "200 g red lentils", "1 onion, chopped", "2 carrots", "1 lemon", "", "# Method", "1. Fry the onion until soft.", "", "2. Add the lentils and simmer."];
const swap = (rows: Row[], label: string, to: Row | null): Row[] => rows.flatMap((r) => ((typeof r === "string" ? r : r[0] ?? "").includes(label) ? (to === null ? [] : [to]) : [r]));

/** Each of these gets a tag, so that what is changed below is what takes it away. */
it("the papers these are made from do say what they are", () => {
  expect([INVOICE, RECEIPT, FLIGHT, HOTEL, DISH].map((r) => read(r)?.kind)).toEqual(["bill", "receipt", "travel", "travel", "recipe"]);
});

const NOTHING: Record<string, (readonly Row[])[]> = {
  "a services contract that speaks of invoices": [["# Services Agreement", "This Agreement is made on 1 December 2026 between Northwind Ltd and Harbour Ltd.", "", "The Customer shall pay each invoice within 30 days of receipt. The fee is €4,000.00 per month, due on 3 January 2027.", "", "1. Term", "The contract number is C-2291 and it ends on 31 December 2027."]],
  "a contract whose schedule is called Invoice": [["# Consulting contract", "Invoice", "Invoice number: 1", ["Due date", "3 January 2027"], ["Amount due", "€4,000.00"]]],
  "a tenancy with its rent": [["# Tenancy Agreement", "Rent: £900.00 per month", "Due on 1 January 2027", "Deposit: £900.00"]],
  "a paper about invoices": [["# Late payment of invoices in small firms", "Abstract", "We study 1,204 invoices with an amount due of €84.20 on average, due 3 January 2027.", "", "1. Introduction", "An invoice is a request for payment [1]."]],
  "a paper about recipes": [["# How recipes describe quantity", "Ingredients and method are the two parts most recipes share (Table 1).", "", "We read 400 recipes. Total time was 40 minutes."]],
  "a bank statement": [["# Account statement", "Account number: 8812 4410", "Statement date: 1 December 2026", ["Opening balance", "€1,200.00"], ["2 Dec 2026 City Power bill", "€84.20"], ["3 Dec 2026 Rent", "€900.00"], ["Closing balance", "€215.80"]]],
  "a card statement with a payment due": [["# Your credit card bill", "Account number: 8812 4410", ["Statement date", "2 December 2026"], ["Minimum payment", "€25.00"], ["Payment due", "3 January 2027"], ["Balance due", "€412.00"], ["Credit limit", "€2,000.00"]]],
  "a price list": [["# Price list 2027", ["Item", "Price"], ["Logo design", "€1,028.00"], ["Business cards", "€120.00"], "Prices are valid until 31 December 2027. An invoice is sent with each order."]],
  "a quote": [["# Quote", "Quote number: Q-1881", ["Date", "2 December 2026"], ["Valid until", "3 January 2027"], ["Total", "€1,234.50"]]],
  "an estimate that looks like an invoice": [[...swap(INVOICE, "# Invoice", "# Estimate"), "Invoice to follow"]],
  "a pro forma invoice": [swap(INVOICE, "# Invoice", "# Pro forma invoice")],
  "a purchase order": [["# Purchase order", "Order number: PO-7718", ["Order date", "2 December 2026"], ["Total", "€540.00"], "Payment method: bank transfer"]],
  "a payment reminder": [swap(INVOICE, "# Invoice", "# Payment reminder: invoice 88121")],
  "a reminder in its words": [[...INVOICE, "This is a reminder that your bill has not been paid."]],
  "an overdue notice": [["# Overdue invoice", ...INVOICE.slice(1)]],
  "a credit note": [swap(INVOICE, "# Invoice", "# Credit note")],
  "a page that says it is no invoice": [[...INVOICE, "This is not an invoice."]],
  "an invoice template": [["# Invoice template", ...INVOICE.slice(1)]],
  "a guide to invoices": [["# How to write an invoice", "Invoice number: 001", ["Due date", "3 January 2027"], ["Amount due", "€20.00"]]],
  "a leaflet that explains a bill": [["# Understanding your bill", "The amount due is on the front of the bill, with the date it is due.", "", "For example, €84.20 due 3 January 2027."]],
  "a bill with no day to pay by": [swap(INVOICE, "Due date", null)],
  "a bill due on receipt": [swap(INVOICE, "Due date", ["Due", "On receipt"])],
  "a bill whose day can be read two ways": [[...swap(swap(INVOICE, "Due date", ["Due date", "03/01/2027"]), "Invoice date", ["Invoice date", "02/12/2026"])]],
  "a bill with two amounts due": [[...INVOICE, ["Total due", "€48.00"]]],
  "a bill with two due dates": [[...INVOICE, ["Payment due", "10 January 2027"]]],
  "a payment plan": [["# Invoice", "Invoice number: 88121", ["Instalment", "Due date", "Amount due"], ["1", "3 January 2027", "€50.00"], ["2", "3 February 2027", "€50.00"], ["Total due", "", "€100.00"]]],
  "two invoices in one file": [INVOICE, swap(INVOICE, "Invoice number", "Invoice number: 88122")],
  "a bill of long ago": [[...swap(swap(INVOICE, "Due date", ["Due date", "3 January 2025"]), "Invoice date", ["Invoice date", "2 December 2024"])]],
  "a bill with nothing to pay": [swap(INVOICE, "Amount due", ["Amount due", "€0.00"])],
  "a bill with an amount that could be one or a thousand": [swap(INVOICE, "Amount due", ["Amount due", "€1.234"])],
  "a bill with an amount and no currency": [swap(INVOICE, "Amount due", ["Amount due", "20.00"])],
  "a bill due before it was written": [swap(INVOICE, "Due date", ["Due date", "1 December 2026"])],
  "a thirteen page document that begins like a bill": [INVOICE, ...Array.from({ length: 12 }, (_, i) => [`Part ${i} of the text that follows, which is long.`])],
  "a parliamentary bill": [["# Data Protection Bill", "Bill 41 of 2026", "A bill to make provision about data; to come into force on 3 January 2027.", "", "The fee payable is £40.00."]],
  "a payslip": [["# Payslip", ["Pay date", "20 December 2026"], ["Total paid", "€2,100.00"], "Employee number: 5512"]],
  "a refund": [["# Refund receipt", "Receipt no: 1209", ["Date", "2 December 2026"], ["Amount refunded", "€20.00"], "Paid to Visa"]],
  "an order that is not paid": [["# Order confirmation", "Order number: A-99120", ["Order date", "2 December 2026"], ["Order total", "€64.10"], ["Amount due", "€64.10"], "Payment method: bank transfer"]],
  "a receipt with no total": [swap(RECEIPT, "Total paid", null)],
  "a receipt with no day": [swap(RECEIPT, "Purchase date", null)],
  "a receipt from the future": [swap(RECEIPT, "Purchase date", ["Purchase date", "2 March 2027"])],
  "a receipt with two totals": [[...RECEIPT, ["Total paid", "€90.00"]]],
  "a policy on receipts": [["# Expense policy", "Keep each receipt. A receipt must show the date, such as 2 December 2026, and the total paid, such as €12.00.", "", "Claims paid by card need a receipt number."]],
  "an expense report": [["# Expense report", "Receipt no: 1209", ["Date", "2 December 2026"], ["Total", "€120.00"], "Paid by Visa"]],
  "a warranty card": [["# Warranty card", "2 year warranty", "Serial number: FD9812-00417", "Purchase date:"]],
  "a manual with a warranty": [["# Washing machine manual", "Keep your receipt. The 2 year warranty starts on the purchase date.", "", "Model: WAN28281GB"]],
  "a delivery note": [["# Delivery note", "Order number: A-99120", ["Date", "2 December 2026"], ["Total items", "3"]]],
  "an itinerary of several trips": [["# Your itinerary", "Booking reference: QX7RTL", "Booking reference: MM4KPD", "Passenger: D. Okafor", "Flight: AZ 611", ["Departure", "14 May 2027 10:15"], ["Arrival", "14 May 2027 11:20"], "Flight: AZ 233", ["Departure", "2 June 2027 08:00"], ["Arrival", "2 June 2027 09:40"]]],
  "a flight there and back": [[...FLIGHT, "Flight: AZ 616", ["Departure", "21 May 2027 18:00"], ["Arrival", "21 May 2027 19:05"]]],
  "a flight with a change": [[...FLIGHT, "Flight: AZ 233", ["Departure", "14 May 2027 13:00"], ["Arrival", "14 May 2027 14:10"]]],
  "a flight that was cancelled": [[...FLIGHT, "Your booking has been cancelled."]],
  "a flight of last year": [FLIGHT.map((r) => (typeof r === "string" ? r : r.map((c) => c.replace("2027", "2025"))))],
  "a flight with no code": [swap(FLIGHT, "Booking reference", null)],
  "a timetable": [["# Train times", "London to York", ["Departs", "09:30"], ["Arrives", "11:22"], ["Departs", "10:30"], ["Arrives", "12:22"], "Valid from 14 May 2027"]],
  "a suggested holiday plan": [["# Suggested itinerary: Tuscany", "Day 1: arrive in Pisa", "Day 2: Florence", ["Check-in", "14 May 2027"], ["Check-out", "18 May 2027"], "Hotel Giotto, 2 guests"]],
  "two hotels": [HOTEL, ["# Hotel Dante", "Confirmation number: 99120012", ["Check-in", "18 May 2027"], ["Check-out", "20 May 2027"]]],
  "a booking request": [[...HOTEL, "This is a booking request and is not confirmed."]],
  "a hotel leaflet": [["# Hotel Giotto", "Rooms from €90.00 a night. Check-in from 15:00, check-out until 11:00. Reservation by phone."]],
  "a parking penalty": [["# Penalty charge notice", "Ticket number: PCN-88120", "Date: 16 January 2027", "Entry 09:00, gate B", ["Amount due", "£40.00"]]],
  "a support ticket": [["# Support ticket 88120", "Ticket number: 88-1204", "Date: 16 January 2027", "Event: login failed at the gate, no entry."]],
  "a cookery article": [["# Why lentils are good for you", "Lentils are cheap. Our favourite soup needs 200 g red lentils, 1 onion and 2 carrots.", "", "Fry the onion, add the lentils and simmer for 25 minutes."]],
  "an article with two recipes": [[...DISH, "", "# Carrot salad", "", "# Ingredients", "4 carrots", "1 lemon", "2 spoons of oil", "", "# Method", "1. Grate the carrots."]],
  "a list of ingredients on a label": [["# Oat biscuits", "", "# Ingredients", "Oats (48%)", "Sugar", "Palm oil", "Syrup"]],
  "a laboratory protocol": [["# Buffer protocol", "", "# Materials", "10 g salt", "1 l water", "", "# Method", "1. Weigh the salt."]],
  "a cookery book": [DISH, ["More"], ["More"], ["More"], ["More"]],
  "a letter": [["# Dear customer", "Thank you for your letter of 2 December 2026. We have looked at your account and the €84.20 you asked about."]],
  "a CV": [["# Dana Okafor", "Booking and reservations manager, Hotel Giotto, 14 May 2020 to 18 May 2024", "Led invoicing of €1,234.50 a month."]],
  "an insurance policy": [["# Travel insurance policy", "Policy number: TI-77120", ["From", "14 May 2027"], ["To", "18 May 2027"], ["Premium", "€31.00"], "Booking reference: QX7RTL"]],
  "a list of invoices": [["# Open invoices", "Invoice", ["Invoice number", "Due date", "Amount due"], ["INV-101", "3 January 2027", "€10.00"], ["INV-102", "9 January 2027", "€12.00"]]],
  "an explanation of benefits": [["# Explanation of benefits", "This is not a bill", ["Amount due", "$20.00"], ["Date", "2 December 2026"]]],
  "a concert poster": [["# Winter concert", "Tickets from €20.00", "Venue: Harbour Hall", "Doors open 19:00", "16 January 2027", "Row and seat are chosen at the door"]],
  "a notice that a plan renews": [["# Your subscription renews soon", "Your plan renews on 3 January 2027 for €12.00 a month."]],
  "a lease offer": [["# Car lease offer", ["Monthly payment", "€310.00"], ["Offer valid until", "3 January 2027"], "Account number: 8812"]],
  "a tax notice": [["# Notice of assessment", "Reference number: 8812-1", ["Balance due", "€310.00"], ["Pay by", "3 January 2027"]]],
  "a table booked for dinner": [["# Reservation confirmation", "Confirmation number: 88120", "Table for 2 guests", "Date: 5 January 2027", "Time: 19:00"]],
  "a doctor's appointment": [["# Booking confirmation", "Booking reference: GP-4410", "Your appointment is on 5 January 2027 at 09:30 with Dr Okafor", "Room 4"]],
  "a holiday with a flight and a hotel": [[...FLIGHT, "Hotel Giotto, 1 room", ["Check-in", "14 May 2027"], ["Check-out", "18 May 2027"]]],
  "a menu": [["# Lunch menu", "Lentil soup €6.00", "Ingredients: lentils, onion, carrot", "Served 12:00 to 14:00"]],
  "the minutes of a meeting": [["# Minutes of the meeting", "2 December 2026", "Invoice 7731 was approved. Total: €84.20. Due date: 3 January 2027."]],
  "a receipt that does not agree with itself": [[...RECEIPT, ["Total", "€90.00"]]],
  "a deposit": [["# Deposit receipt", "Receipt no: 1209", ["Date", "2 December 2026"], ["Total", "€900.00"], "Deposit paid: €200.00"]],
  "a blank form": [["# Invoice", ["Invoice number", ""], ["Due date", ""], ["Amount due", ""]]],
  "an empty page": [[""]],
};
describe("says nothing about", () => {
  it.each(Object.entries(NOTHING))("%s", (_name, pages) => { expect(read(...pages)).toBeNull(); });
  it("a model that is not whole yet", () => {
    const p = paper(INVOICE);
    expect(readPaper({ ...p.model, partial: true }, TODAY, p.items)).toBeNull();
  });
});
