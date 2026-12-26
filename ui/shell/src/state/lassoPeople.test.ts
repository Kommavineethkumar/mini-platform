// "Add to People" beside a selection: which text plainly holds someone's contact details, and when People can take it.
// Everyone here is made up; numbers are from ranges kept for examples where there are any.
import { describe, expect, it } from "vitest";
import { aboutPerson, isAddPerson, PEOPLE_ADD, peopleTakes } from "./lassoPeople";
import type { LassoAction } from "./lassoActions";

const YES: Record<string, string> = {
  "a name and an email": "Asha Rao, asha@example.com",
  "an email in angle brackets": "Asha Rao <asha.rao+home@mail.example.co.in>",
  "a mail header": "From: Ben Okafor <ben@example.org>",
  "an email and a full stop": "You can write to Mina at mina@example.com.",
  "an address in another script": "Zoë Müller zoë@müller.example",
  "a full-width at sign": "田中 花子 hanako＠example.jp",
  // Indian
  "an Indian mobile in fives": "Ravi 98765 43210",
  "an Indian mobile without a gap": "Call Ravi on 9876543210 after six",
  "an Indian mobile with +91": "Ravi Kumar +91 98765-43210",
  "an Indian mobile with a 0": "Ravi Kumar 098765 43210",
  "an Indian landline": "Dr. Meera Iyer, 044-2345 6789",
  "an Indian landline in brackets": "Dr. Meera Iyer (080) 2345 6789",
  "a mobile right after its label": "Ravi, Mob.98765 43210",
  "a mobile after a label and a dash": "Ravi Ph-9876543210",
  "two numbers with a slash": "Ravi 98765 43210 / 98400 12345",
  // US
  "a US number": "Sam Lee (415) 555-0142",
  "a US number with dots": "Sam Lee 415.555.0142",
  "a US number with dashes and an extension": "Sam Lee, 1-415-555-0142 x23",
  "a US number with +1": "Sam Lee +1 (415) 555-0142",
  "a bare US number with a label": "Sam Lee, cell: 4155550142",
  // German
  "a German landline": "Jonas Weber, 030 1234567",
  "a German mobile with a slash": "Jonas Weber 0171/1234567",
  "a German number with +49 (0)": "Jonas Weber, Tel. +49 (0)30 123456",
  "a German number in pairs": "Jonas Weber 0711 12 34 56",
  "a German number with 0049": "Jonas Weber 0049 30 1234567",
  // Japanese
  "a Tokyo number": "山田 太郎 03-1234-5678",
  "a Japanese mobile": "山田 090-1234-5678",
  "a one-character name": "林 090-1234-5678",
  "full-width digits right after the label": "山田太郎 電話０３－１２３４－５６７８",
  "a Japanese number with +81": "Yamada +81 3-1234-5678",
  // Others
  "a French number": "Chloé Martin 01 23 45 67 89",
  "a UK number": "Priya Shah 020 7946 0958",
  "a short number with a label": "Lin Tan, HP / Mobile: 9123 4567",
  "a number with a label in brackets": "Asha, Phone (work): 2345 6789",
  "a number with the plus in brackets": "Asha Rao (+44) 20 7946 0958",
  "customer service with +": "Customer care: +1 800 555 0100",
  "a signature": "Best regards,\nAsha Rao\nSenior Designer | Northwind Studio\n\nT:\t+44 20 7946 0958\nM: +44 7700 900123\nE: asha@example.com\nwww.example.com/team?id=4\n12 Hill Road, London N1 7AA",
  "a signature with only a number": "Thanks!\nJonas Weber\nNordlicht GmbH\nMobil 0171 1234567",
  "a number beside a date": "Met Ravi on 24.12.2026, his number is 98765 43210",
};

const NO: Record<string, string> = {
  nothing: "",
  "plain words": "The quick brown fox jumps over the lazy dog",
  "an email alone": "asha@example.com",
  "a number alone": "+91 98765 43210",
  "a number with only its label": "Tel: +49 30 1234567",
  "an email with only its label": "Email: asha@example.com",
  "a handle": "Follow @asharao for more",
  "an address nobody reads": "This was sent from no-reply@example.com",
  "a file name": "Use logo@2x.png for the header",
  "a package and its version": "Upgrade to preact@10.24.3 today",
  // Dates and times
  "a date": "The meeting is on 24.12.2026",
  "an ISO date": "Released 2026-12-24 at noon",
  "a date and a time": "Due 04/05/2026 10:30",
  "a date and a time with a dot": "Am 04.05.2026 10.30 Uhr",
  "two dates": "Open 01.02.2026 - 03.02.2026",
  "a date and time run together": "Backup 20261224 103000 finished",
  "years": "The war of 1939-1945 and 2001-2010",
  "times": "Doors 09:30, start 10:15, end 12:45",
  "a timestamp": "Created at 1766570000 by the job",
  // Money and numbers
  "a price": "It costs $1,234,567.89 in all",
  "a price in rupees": "Total ₹ 9876543210",
  "a price with the currency after": "Budget 9876543210 INR",
  "Rs.": "Paid Rs. 98765 43210",
  "a big number with commas": "A population of 98,765,432 people",
  "a percentage": "Grew 98765.43210% this year",
  "columns of a table": "Berlin  9120  4431  8872\nMunich  5521  9931  7741",
  // Orders, invoices, parcels, accounts
  "an order": "Order 9876543210 has shipped",
  "an order with a number sign": "Your order #9876543210 is on its way",
  "an online order": "Order 112-5551234-1234567",
  "an invoice": "Invoice INV-2026-004217\nDate 2026-12-24\nAmount due 12,400.00",
  "an invoice number like a mobile": "Invoice no. 98765 43210 is due",
  "a German invoice": "Rechnungsnummer 0171 1234567 vom 24.12.2026",
  "a Japanese order": "注文番号 090-1234-5678",
  "a parcel": "Tracking 1Z999AA10123456784",
  "a long parcel number": "Parcel 9400 1000 0000 0000 0000 00",
  "a courier's number": "FedEx 7712 3456 7890 arrives Monday",
  "a German IBAN": "IBAN DE89 3704 0044 0532 0130 00",
  "a UK IBAN": "Pay to GB29 NWBK 6016 1331 9268 19",
  "a Norwegian IBAN": "Konto NO93 8601 1117 947",
  "an account": "Account number 0123 456789",
  "a card": "Card 4111 1111 1111 1111",
  "an Aadhaar-like number": "ID 1234 5678 9012",
  "a social security number": "SSN 078-05-1120",
  "an ISBN": "ISBN 978-3-16-148410-0",
  "a part number": "Part AB-98765-43210 is out of stock",
  // Machines
  "an IP address": "The server is at 192.168.100.200",
  "an IP address with a 0": "Ping 010.020.030.040 first",
  "a version": "Chrome 131.0.6778.205 is out",
  "coordinates": "At 12.9715987, 77.5945627 in the city",
  "a link with digits": "See https://example.com/item/9876543210 for more",
  "a link with a sign-in": "Open https://asha:secret@example.com/start now",
  "a git address": "Clone from git@github.com:acme/app.git and build",
  "a command": "ssh asha@example.com",
  "code with an email": "const owner = \"asha@example.com\";",
  "JSON": "\"author\": \"asha@example.com\", \"name\": \"Asha\"",
  "a call": "notify(asha@example.com, now())",
  "a setting": "git user.email=asha@example.com set for Asha",
  "code with a number": "if (id === 9876543210) return user",
  // More than one person
  "a list of addresses": "Asha a@example.com, Ben b@example.com, Chi c@example.com, Dee d@example.com",
  "many lines": Array.from({ length: 13 }, (_, i) => (i ? `Line ${i}` : "Asha asha@example.com")).join("\n"),
  "a long text": `Asha asha@example.com ${"and more words ".repeat(45)}`,
};

describe("aboutPerson", () => {
  for (const [what, text] of Object.entries(YES)) it(`yes: ${what}`, () => expect(aboutPerson(text)).toBe(true));
  for (const [what, text] of Object.entries(NO)) it(`no: ${what}`, () => expect(aboutPerson(text)).toBe(false));
  it("holds at the edges: just under 600 characters, and twelve lines with empty ones between", () => {
    const start = "Asha asha@example.com ";
    expect(aboutPerson(start + "a".repeat(599 - start.length))).toBe(true);
    expect(aboutPerson(start + "a".repeat(600 - start.length))).toBe(false);
    expect(aboutPerson(["Asha asha@example.com", ...Array.from({ length: 11 }, () => "Line")].join("\n\n"))).toBe(true);
  });
  it("is quick on text made to slow it down", () => {
    const t = performance.now();
    for (const s of ["1 ".repeat(299), "0".repeat(599), "(+".repeat(299), "a.".repeat(299), "a@".repeat(299), `a@${"b.".repeat(290)}`, "tel ".repeat(149), "1/".repeat(299), "a = ".repeat(149), "x".repeat(4000)]) aboutPerson(s);
    expect(performance.now() - t).toBeLessThan(200);
  });
});

describe("where it can go", () => {
  const people = (o: Record<string, unknown> = {}) => ({ id: "dev.mini.people", enabled: true, manifest: { intents: [{ intent: "share.text", view: "main" }] }, ...o });
  it("needs People installed, on, and taking text", () => {
    expect(peopleTakes([people()], "dev.mini.notes")).toBe(true);
    expect(peopleTakes([], "dev.mini.notes")).toBe(false);
    expect(peopleTakes([people({ enabled: false })], "dev.mini.notes")).toBe(false);
    expect(peopleTakes([people({ manifest: {} })], "dev.mini.notes")).toBe(false);
    expect(peopleTakes([people({ manifest: { intents: [{ intent: "share.file", view: "main" }] } })], "dev.mini.notes")).toBe(false);
  });
  it("is not offered inside People", () => expect(peopleTakes([people()], "dev.mini.people")).toBe(false));
  it("is the built-in only while it goes to People", () => {
    const a = (run: LassoAction["run"], id = "add-person"): LassoAction => ({ id, label: "x", icon: "user", enabled: true, on: "text", run });
    expect(isAddPerson(a({ kind: "intent", intent: "share.text", handler: PEOPLE_ADD }))).toBe(true);
    expect(isAddPerson(a({ kind: "intent", intent: "share.text" }))).toBe(false);
    expect(isAddPerson(a({ kind: "copy" }))).toBe(false);
    expect(isAddPerson(a({ kind: "intent", intent: "share.text", handler: PEOPLE_ADD }, "custom-1"))).toBe(false);
  });
});
