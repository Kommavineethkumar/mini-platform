import { parseCsv } from "@mini/bring/csv";
import { readIcs } from "@mini/bring/icsRead";
import { createTestHost } from "@mini/sdk/testing";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import manifest from "../manifest.json";
import worker, { type Actions } from "../src/worker";
import { misfit, type Schema } from "./schema";

let host: ReturnType<typeof createTestHost>, restore: () => void;
const start = (now = new Date(2026, 11, 24, 10)) => { host = createTestHost({ manifest, now }); restore = host.clock.install(); };
beforeEach(async () => { start(); await run("bills.currency.set.v1", { currency: "USD" }); });
afterEach(() => restore());

async function run<K extends keyof Actions>(action: K, input: Actions[K]["input"]): Promise<Actions[K]["output"]> {
  const out = await host.run<Actions[K]["output"]>(worker, action, input);
  expect(misfit(out, (manifest.actions.find((a) => a.id === action)?.output ?? {}) as Schema), action).toBeNull();
  return out;
}
const list = async () => (await run("bills.list.v1", {})).bills;
const look = (text: string, x: object = {}) => run("bills.import.preview.v1", { text, ...x });
const bring = (text: string, x: object = {}) => run("bills.import.v1", { text, name: "list.csv", ...x });
const csv = async () => (await run("bills.export.v1", {})).text;
/** What is stored of each bill, without what a new record cannot share: its id and its count of changes. */
const kept = () => [...host.kv].filter(([k]) => k.startsWith("bill:")).map(([, v]) => { const { id: _id, rev: _rev, ...rest } = v as Record<string, unknown>; return rest; }).sort((a, b) => String(a.name).localeCompare(String(b.name)));

async function fill() {
  await run("bills.add.v1", { name: "Music", amount: 9.99, howOften: "1 month", next: "2026-10-05" });
  const music = (await list())[0];
  await run("bills.update.v1", { id: music?.id ?? "", amount: 11.99, priceFrom: "2027-02-05" });
  await run("bills.add.v1", { name: "Rent", amount: "1,200", howOften: "1 month", next: "2026-10-31", lastDayOfMonth: true, payMyself: true, paidWith: "Bank transfer", note: "Ask Sam,\n\"quietly\"" });
  await run("bills.paid.v1", { name: "Rent" });
  await run("bills.add.v1", { name: "=SUM(A1)", amount: 40, howOften: "3 months", next: "2027-01-10", changesEachTime: true });
  await run("bills.add.v1", { name: "Films", amount: 15, howOften: "1 year", next: "2027-01-02", freeTrial: true, cancelDaysBefore: 3 });
  await run("bills.add.v1", { name: "Gym", amount: 30, howOften: "2 weeks", next: "2027-01-02", ends: "2027-06-30", kind: "Other" });
  await run("bills.add.v1", { name: "News", amount: 5, howOften: "1 week", next: "2026-12-01" });
  await run("bills.cancel.v1", { name: "News" });
}

it("takes how often from beside the amount where no column says it", async () => {
  await bring("Name,Price\nDomain,$14.50/yr\nPaper,$3 per week\nMusic,$9.99/mo\nTax,$80 per quarter\nStorage,$20 per annum\nRent,$900\n");
  expect((await list()).map((b) => [b.name, b.amount, b.howOften, b.perYear]).sort()).toEqual([["Domain", 14.5, "every year", 14.5], ["Music", 9.99, "every month", 119.88], ["Paper", 3, "every week", 156], ["Rent", 900, "every month", 10800], ["Storage", 20, "every year", 20], ["Tax", 80, "every 3 months", 320]]);
});
it("goes on from a day without a year that has just been, and does not wait for it until next year", async () => {
  // Today is 24 December: the 20th was four days ago.
  await bring("Name,Amount,Due,How often\nMusic,10,20 Dec,monthly\nPaper,3,22 Dec,weekly\nDomain,12,20 Dec,yearly\nPhone,25,5 Jan,monthly\n");
  expect((await list()).map((b) => [b.name, b.next]).sort()).toEqual([["Domain", "2027-12-20"], ["Music", "2027-01-20"], ["Paper", "2026-12-29"], ["Phone", "2027-01-05"]]);
});
it("cuts a long name before an emoji, never through it", async () => {
  const long = `${"n".repeat(59)}😀 more`;
  await bring(`Name,Amount\n${long},5\n`);
  expect((await list()).map((b) => b.name)).toEqual(["n".repeat(59)]);
  await bring(`Name,Amount\n${"m".repeat(57)}😀,5\n`);
  await bring(`Name,Amount\n${"m".repeat(57)}😀,6\n`);
  expect((await list()).map((b) => b.name).sort()).toEqual([`${"m".repeat(57)} 2`, `${"m".repeat(57)}😀`, "n".repeat(59)]);
});

describe("a CSV of its own", () => {
  it("comes back exactly, on another day and in another copy of the app", async () => {
    await fill();
    const before = kept(), text = await csv();
    expect(parseCsv(text).rows[0]?.slice(0, 5)).toEqual(["Name", "Amount", "Currency", "How often", "Next payment"]);
    expect(text).toContain("'=SUM(A1)");
    restore(); start(new Date(2027, 2, 9, 10)); await run("bills.currency.set.v1", { currency: "INR" });
    expect((await look(text)).notes).toContain("Amounts will be in US dollars, as in this file.");
    expect(await bring(text)).toMatchObject({ added: 6, alreadyHere: 0, leftOut: 0, message: "Added 6 bills from list.csv." });
    expect(kept()).toEqual(before);
    expect((await run("bills.list.v1", {})).currency.code).toBe("USD");
  });
  it("goes by what the person changed in a spreadsheet", async () => {
    await fill();
    const text = (await csv()).replace("Music,9.99,USD,every month,2027-01-05", "Music,12.5,USD,every 3 months,2027-01-20");
    restore(); start(); await bring(text);
    expect((await list()).find((b) => b.name === "Music")).toMatchObject({ amount: 12.5, every: 3, next: "2027-01-20" });
  });
  it("keeps one on the 30th there when its price is changed in a spreadsheet in February", async () => {
    restore(); start(new Date(2027, 1, 10, 10)); await run("bills.currency.set.v1", { currency: "USD" });
    await run("bills.add.v1", { name: "Gym", amount: 30, howOften: "1 month", next: "2026-12-30" });
    await run("bills.add.v1", { name: "Boat", amount: 90, howOften: "3 months", next: "2027-02-28" });
    const text = (await csv()).replace("Gym,30,USD,every month,2027-02-28", "Gym,35,USD,every month,2027-02-28").replace("Boat,90,", "Boat,95,");
    restore(); start(new Date(2027, 1, 10, 10)); await bring(text);
    const days = (await run("bills.payments.v1", { from: "2027-02-01", to: "2027-05-31" })).payments.map((p) => `${p.name} ${p.date} ${p.amount}`);
    expect(days).toEqual(["Boat 2027-02-28 95", "Gym 2027-02-28 35", "Gym 2027-03-30 35", "Gym 2027-04-30 35", "Boat 2027-05-28 95", "Gym 2027-05-30 35"]);
  });
  it("adds nothing the second time", async () => {
    await fill();
    expect(await look(await csv())).toMatchObject({ adds: 0, message: "Nothing to add.", notes: ["6 are already here, so they are not added again."] });
    expect(await bring(await csv())).toMatchObject({ added: 0, alreadyHere: 6 });
  });
  it("takes a currency back only while it is the one that was chosen then", async () => {
    const { undo } = await run("bills.currency.set.v1", { currency: "EUR" });
    await run("bills.currency.set.v1", { currency: "INR" });
    await expect(run("bills.currency.set.v1", undo?.input as never)).rejects.toThrow("The currency was changed again since, so it was left as it is.");
    expect((await run("bills.currency.set.v1", { currency: "INR" })).undo).toBeNull();
    await run("bills.currency.set.v1", { currency: "EUR" });
    expect((await run("bills.currency.set.v1", undo?.input as never)).currency.code).toBe("USD");
  });
  it("keeps amounts with more decimals than the currency has", async () => {
    expect((await run("bills.currency.set.v1", { currency: "KWD" })).undo).toMatchObject({ action: "bills.currency.set.v1", title: expect.stringContaining("Back to ") });
    await run("bills.add.v1", { name: "Fibre", amount: "1.234", howOften: "1 month", next: "2027-01-05" });
    await run("bills.currency.set.v1", { currency: "USD" });
    const text = await csv(), before = kept();
    await run("bills.delete.v1", { name: "Fibre" });
    await bring(text);
    expect(kept()).toEqual(before);
    // An app that never held dinars has no place for the last decimal. It is left out, and never taken for one thousand and more.
    restore(); start(); await run("bills.currency.set.v1", { currency: "USD" });
    expect(await look(text)).toMatchObject({ adds: 0, leftRows: [{ text: "Fibre", reason: "has an amount that was not understood" }] });
  });
});

describe("lists from elsewhere", () => {
  it("leaves out amounts whose column says they are in other money", async () => {
    await run("bills.currency.set.v1", { currency: "INR" });
    await run("bills.add.v1", { name: "Rent", amount: 900, howOften: "1 month", next: "2027-01-05" });
    expect(await look("Name,Price (USD)\nFilms,15\n")).toMatchObject({ adds: 0, leftRows: [{ text: "Films", reason: "is in another currency" }] });
    expect(await look("Name,Price (INR)\nFilms,15\n")).toMatchObject({ adds: 1, sample: [["Films", "24 Jan", "every month", "₹15"]] });
  });
  it("goes by the last day of a bill too to see which number is the month", async () => {
    await run("bills.currency.set.v1", { currency: "INR" });
    const p = await look("Name,Amount,Next payment,Ends\nGym,30,1/2/2027,6/30/2027\n");
    expect([p.sample[0]?.[1], p.dayExample, p.dayFirst]).toEqual(["2 Jan", undefined, false]);
  });
  it("reads a cell in quotes that stands a space after the comma", async () => {
    expect((await look('Name, Price, Next payment\n"Rent", "1,200.00", 2027-01-05\n')).sample).toEqual([["Rent", "5 Jan", "every month", "$1,200"]]);
  });

  it("says where a damaged file stops", async () => {
    const p = await look('Name,Price\nRent,1200\n"Films,15\nMusic,10\n');
    expect([p.adds, p.notes[0]]).toEqual([1, "The file could be read only up to row 3: a quotation mark there never closes, so nothing from that row on is here. Get the file again, or take that mark out, and choose it once more."]);
    expect((await look("Name,Price\nRent,1200\n")).notes.join()).not.toContain("quotation");
  });
  it("reads a tracker's export, says what does not come, and leaves rows out with a reason", async () => {
    // Shapes from memory of common trackers' exports, not of one named tool.
    const text = "Subscription,Price,Currency,Billing Cycle,Next Billing Date,Logo,Status\nCloud,$2.99,USD,Monthly,01/15/2027,x.png,Active\nPaper,\"$1,040.00\",USD,Yearly,03/02/2027,,Active\nOld,5,USD,Monthly,01/02/2027,,Cancelled\nTéléphone,20,EUR,Monthly,01/02/2027,,Active\nGift,20,USD,Once,01/02/2026,,Active\nFree,0,USD,Monthly,01/02/2027,,Active\n,3,USD,Monthly,01/02/2027,,Active\nOdd,3,USD,sometimes,01/02/2027,,Active\nBad,3,USD,Monthly,31/31/2027,,Active\nWords,lots,USD,Monthly,,,Active\n";
    const p = await look(text);
    expect(p).toMatchObject({ adds: 2, message: "2 bills to add.", used: { name: 0, amount: 1, often: 3, due: 4 }, dayFirst: false, leftOut: 8 });
    expect(p.dayExample).toBeUndefined();
    expect(p.sample).toEqual([["Cloud", "15 Jan", "every month", "$2.99"], ["Paper", "2 Mar", "every year", "$1,040"]]);
    expect(p.notes).toContain("These columns do not come along: Logo.");
    expect(p.leftRows.map((r) => [r.line, r.text, r.reason])).toEqual([
      [4, "Old", "is marked as not running"], [5, "Téléphone", "is in another currency"], [6, "Gift", "is paid only once, and has no day to come"], [7, "Free", "has an amount of 0"], [8, "3, USD, Monthly, 01/02/2027, Active", "has no name"],
      [9, "Odd", "does not say how often in words Bills knows"], [10, "Bad", "has a day that was not understood"], [11, "Words", "has an amount that was not understood"],
    ]);
  });
  it("understands a day of the month, a weekday and a day without its year", async () => {
    await bring("Bill;Amount;Due;Frequency\nRent;800;31st;monthly\nWater;30;15;monthly\nCleaner;25;Friday;weekly\nInsurance;300;3 Mar;yearly\nToday;1;24;monthly");
    expect(Object.fromEntries((await list()).map((b) => [b.name, b.next]))).toEqual({ Rent: "2026-12-31", Water: "2027-01-15", Cleaner: "2026-12-25", Insurance: "2027-03-03", Today: "2026-12-24" });
    const rent = [...host.kv.values()].find((v) => (v as { name?: string }).name === "Rent") as { terms: { start: string; day?: number }[] };
    expect(rent.terms[0]?.start).toBe("2026-12-31");
  });
  it("keeps the 31st through a short month it begins in", async () => {
    restore(); start(new Date(2027, 1, 10, 10)); await run("bills.currency.set.v1", { currency: "USD" });
    await bring("Bill,Amount,Due\nRent,800,30\n");
    expect((await run("bills.upcoming.v1", { days: 60 })).payments.map((p) => p.date)).toEqual(["2027-02-28", "2027-03-30"]);
  });
  it("asks which number is the day only when the file does not say, and goes by the answer", async () => {
    const text = "name,amount,due\nA,1,03/02/2027\n";
    expect(await look(text)).toMatchObject({ dayFirst: false, dayExample: { text: "03/02/2027", date: "2027-03-02" } });
    expect(await look(text, { dayFirst: true })).toMatchObject({ dayFirst: true, dayExample: { date: "2027-02-03" } });
  });
  it("lets the person choose the columns, and reads a file without column names", async () => {
    const text = "Wer,Was,Zahl\nx,Miete,800\n";
    expect(await look(text)).toMatchObject({ adds: 0, message: "Choose which columns hold the name and the amount.", columns: ["Wer", "Was", "Zahl"], used: { name: -1, amount: -1 } });
    expect(await look(text, { columns: { name: 1, amount: 2 } })).toMatchObject({ adds: 1, sample: [["Miete", "24 Jan", "every month", "$800"]] });
    expect(await look("Rent,800,2027-01-05\nPhone,20,2027-01-06\n")).toMatchObject({ adds: 2, columns: ["Column 1", "Column 2", "Column 3"] });
    await expect(look(text, { columns: { name: 1, amount: 99, often: -7, __proto__: 1 } })).resolves.toMatchObject({ used: { amount: -1, often: -1 } });
  });
  it("skips a bill that is here at any price it has had, and numbers a name that is taken by another", async () => {
    await fill();
    const p = await look("name,amount,frequency\nmusic,11.99,monthly\nMusic,9.99,monthly\nGym,99,monthly\nLoan,200,monthly\nLoan,300,monthly\nLoan,300,monthly\n");
    expect(p).toMatchObject({ adds: 3, sample: [["Gym 2", "24 Jan", "every month", "$99"], ["Loan", "24 Jan", "every month", "$200"], ["Loan 2", "24 Jan", "every month", "$300"]] });
    expect(p.notes[0]).toBe("3 are already here, so they are not added again.");
    await bring("name,amount,frequency\nGym,99,monthly\n");
    expect(await look("name,amount,frequency\nGym,99,monthly\n")).toMatchObject({ adds: 0 });
  });
  it("leaves out what comes round less often than it can hold", async () => {
    expect(await look("name,amount,frequency\nA,1,every 40 years\nB,2,bi-weekly\n")).toMatchObject({ adds: 1, sample: [["B", "7 Jan", "every 2 weeks", "$2"]], leftRows: [{ text: "A", reason: "does not say how often in words Bills knows" }] });
  });
});

describe("taking an import back", () => {
  it("removes what came in, and leaves what was changed since", async () => {
    const r = await bring("name,amount\nA,1\nB,2\nC,3\n");
    expect((await run("bills.import.last.v1", {})).last).toMatchObject({ id: r.id, name: "list.csv", count: 3 });
    await run("bills.update.v1", { id: (await list()).find((b) => b.name === "B")?.id ?? "", amount: 5 });
    expect(await run("bills.import.undo.v1", { id: r.id })).toEqual({ removed: 2, message: "Took back 2 bills from list.csv. 1 you changed or deleted since was left as it is." });
    expect((await list()).map((b) => b.name)).toEqual(["B"]);
    expect((await run("bills.import.last.v1", {})).last).toBeNull();
    await expect(run("bills.import.undo.v1", { id: r.id })).rejects.toThrow("can no longer be taken back");
  });
  it("puts the currency back when the file had brought its own", async () => {
    const r = await bring("name,amount\nA,€1\n");
    expect((await run("bills.list.v1", {})).currency.code).toBe("EUR");
    await run("bills.import.undo.v1", { id: r.id });
    expect((await run("bills.list.v1", {})).currency.code).toBe("USD");
  });
});

describe("hostile files", () => {
  it("refuses what is too large and holds the rest to the rules", async () => {
    await expect(look("x".repeat(1_000_001))).rejects.toThrow();
    await expect(look(`name,amount\n${"a,1\n".repeat(2001)}`)).rejects.toThrow("more than 2,000 rows");
    await expect(look("")).rejects.toThrow("This file is empty.");
    expect(await look(`name,amount\n${Array.from({ length: 305 }, (_, i) => `b${i},1`).join("\n")}`)).toMatchObject({ adds: 300, leftOut: 5, leftReasons: ["5 rows do not fit: Bills holds at most 300."] });
    const p = await look("name,amount,note\n<img src=x onerror=alert(1)>,1,\n__proto__,2,\n4111 1111 1111 1111,3,\n\"open,4");
    expect(p.sample.map((s) => s[0])).toEqual(["<img src=x onerror=alert(1)>", "__proto__"]);
    expect(p.leftReasons).toEqual(["1 row holds what looks like a whole card number."]);
  });
  it("does not trust its own last column", async () => {
    for (const cell of ["{", "{}", '{"on":"2026-12-24","terms":[]}', '{"on":"2026-12-24","scale":2,"terms":[{"from":"2026-12-01","start":"2026-12-01","every":1,"unit":"month","amount":-5}]}', '{"on":"2026-12-24","__proto__":{"off":true},"terms":"x"}', "[1]"]) {
      expect(await look(`name,amount,next payment,kept by mini\nA,1,2027-01-05,"${cell.replaceAll('"', '""')}"\n`), cell).toMatchObject({ adds: 1, sample: [["A", "5 Jan", "every month", "$1"]] });
    }
  });
});

describe("the calendar file", () => {
  it("holds each running bill once, repeating as it is paid", async () => {
    await fill();
    await run("bills.add.v1", { name: "Leap", amount: 1, howOften: "1 year", next: "2028-02-29" });
    const f = await run("bills.export.v1", { format: "ics" });
    expect(f.name).toBe("bills-2026-12-24.ics");
    const events = readIcs(f.text).events;
    expect(f.count).toBe(events.length);
    expect(events.map((e) => [e.title, e.start.day, e.repeat])).toEqual([
      ["Rent, $1,200", "2026-12-31", "FREQ=MONTHLY;BYMONTHDAY=28,29,30,31;BYSETPOS=-1"],
      ["Films, $15", "2027-01-02", "FREQ=YEARLY"],
      ["Gym, $30", "2027-01-02", "FREQ=WEEKLY;INTERVAL=2;UNTIL=20270630"],
      ["Music, $9.99", "2027-01-05", "FREQ=MONTHLY;UNTIL=20270204"],
      ["=SUM(A1), about $40", "2027-01-10", "FREQ=MONTHLY;INTERVAL=3"],
      ["Music, $11.99", "2027-02-05", "FREQ=MONTHLY"],
      ["Leap, $1", "2028-02-29", "FREQ=YEARLY;BYMONTH=2;BYMONTHDAY=28,29;BYSETPOS=-1"],
    ]);
    expect(events[0]?.note).toContain("Paid with: Bank transfer.");
    expect(new Set(events.map((e) => e.uid)).size).toBe(7);
  });
});

it("repeats a bill in the calendar file at its price, and gives a next payment that comes to something else its own day", async () => {
  await run("bills.add.v1", { name: "Rent", amount: 900, howOften: "1 month", next: "2027-01-05", payMyself: true });
  await run("bills.paid.v1", { name: "Rent", date: "2027-01-05", amount: 1000, paid: false });
  const { count, text } = await run("bills.export.v1", { format: "ics" }), { events } = readIcs(text);
  expect(count).toBe(2);
  expect(text.match(/SUMMARY:.*/g)?.map((l) => l.trim().replaceAll("\\", ""))).toEqual(["SUMMARY:Rent, $1,000", "SUMMARY:Rent, $900"]);
  expect(text.match(/RRULE:.*/g)?.map((l) => l.trim())).toEqual(["RRULE:FREQ=MONTHLY"]);
  expect(text.match(/DTSTART.*/g)?.map((l) => l.trim().slice(-8))).toEqual(["20270105", "20270205"]);
  expect(events).toHaveLength(2);
  expect(text.replaceAll("\\", "")).toContain("$1,000 this time, then $900 every month.");
  // The last one of all says no more than itself.
  await run("bills.update.v1", { id: (await list())[0]?.id ?? "", ends: "2027-01-20" });
  const last = (await run("bills.export.v1", { format: "ics" })).text.replaceAll("\\", "");
  expect([last.match(/BEGIN:VEVENT/g)?.length, last.includes("$1,000 once."), last.includes("RRULE")]).toEqual([1, true, false]);
});

describe("a bill that comes once", () => {
  it("comes back from its own file as it was, paid or not, and stands in a calendar without repeating", async () => {
    await run("bills.add.v1", { name: "Deposit", amount: 500, howOften: "once", next: "2027-02-01", payMyself: true });
    await run("bills.add.v1", { name: "Tax", amount: 90, howOften: "once", next: "2026-12-20", payMyself: true });
    await run("bills.paid.v1", { name: "Tax" });
    const before = kept(), text = await csv(), events = readIcs((await run("bills.export.v1", { format: "ics" })).text).events;
    expect(events.map((e) => [e.title, e.start.day, e.repeat])).toEqual([["Deposit, $500", "2027-02-01", ""]]);
    restore(); start();
    expect(await bring(text)).toMatchObject({ added: 2, leftOut: 0 });
    expect(kept()).toEqual(before);
  });
  it("is read from another list when its day is still to come", async () => {
    const p = await look("name,amount,frequency,due\nDeposit,500,once,2027-02-01\nOld,5,one-time,2025-02-01\nNo day,5,once,\n");
    expect(p).toMatchObject({ adds: 1, sample: [["Deposit", "1 Feb", "once", "$500"]], leftRows: [{ text: "Old", reason: "is paid only once, and has no day to come" }, { text: "No day" }] });
    await bring("name,amount,frequency,due\nDeposit,500,once,2027-02-01\n");
    expect(await list()).toMatchObject([{ howOften: "once", next: "2027-02-01", payMyself: true }]);
  });
});
