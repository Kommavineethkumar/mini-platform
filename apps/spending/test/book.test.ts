import { describe, expect, it } from "vitest";
import { type Book, type Entry, findCategory, readBook, readMonth, signed, withCurrency, writeBook, writeMonth } from "../src/book";
import { readFile, toCsv } from "../src/csv";
import { guessCategory, learn } from "../src/guess";
import { addWords, leftWords, planImport } from "../src/importPlan";
import { plainMoney } from "../src/money";
import { byCategory, byDay, compareWords, limitWords, matcher, soFar } from "../src/month";

const TODAY = "2026-12-20";
const book = (over: Partial<Book> = {}): Book => ({ ...readBook(null, "INR"), ...over });
const INR = book(), say = (n: number): string => plainMoney(n, INR.cash);
let n = 0;
const entry = (date: string, amount: number, what = "lunch", over: Partial<Entry> = {}): Entry => ({ id: `e${++n}`, date, amount: amount * 100, what, cat: "food", at: n, ...over });

describe("what is kept", () => {
  it("reads back what it wrote, and survives junk", () => {
    const b = book({ limit: 2000000, categories: [{ id: "food", name: "Eating", limit: 50000 }, { id: "c_pets", name: "Pets", hidden: true }] });
    const again = readBook(JSON.parse(JSON.stringify(writeBook(b))), "USD");
    expect(again.cash).toEqual({ code: "INR", scale: 2 });
    expect(again.categories.slice(0, 2)).toEqual(b.categories);
    expect(again.categories.map((c) => c.id)).toContain("other");
    for (const junk of [null, 5, "x", [], { currency: "ZZZ", scale: -1, limit: "9", categories: [null, { id: "" }, { id: "a", name: " " }, { id: "food", name: "A" }, { id: "food", name: "B" }] }]) {
      const r = readBook(junk, "EUR");
      expect(r.cash).toEqual({ code: "EUR", scale: 2 });
      expect([r.decided, r.limit, r.categories.length]).toEqual([false, null, 10]);
    }
  });
  it("leaves out entries that are damaged or of another month, and orders the rest", () => {
    const good = [entry("2026-12-03", 1), entry("2026-12-05", 2), entry("2026-12-03", 3)];
    const kept = readMonth({ v: 1, scale: 2, entries: [...good, null, { id: "x" }, { ...good[0], id: "y", amount: -5 }, { ...good[0], id: "z", amount: 1.5 }, entry("2026-11-03", 4), { ...good[0], id: "w", date: "2026-12-32" }] }, "2026-12", INR.cash);
    expect(kept.map((e) => e.amount)).toEqual([200, 300, 100]);
    expect(readMonth("junk", "2026-12", INR.cash)).toEqual([]);
  });
  it("changes the currency without changing a number, also to one with more or fewer decimals", () => {
    const b = book({ decided: true, limit: 12050 });
    const kwd = withCurrency(b, "KWD");
    expect([kwd.cash, kwd.limit]).toEqual([{ code: "KWD", scale: 3 }, 120500]);
    const month = writeMonth([entry("2026-12-03", 120.5)], b.cash);
    expect(readMonth(month, "2026-12", kwd.cash)[0]?.amount).toBe(120500);
    const back = withCurrency(kwd, "INR");
    expect(plainMoney(readMonth(month, "2026-12", back.cash)[0]?.amount ?? 0, back.cash)).toBe("₹120.50");
    const yen = withCurrency(b, "JPY");
    expect(plainMoney(readMonth(month, "2026-12", yen.cash)[0]?.amount ?? 0, yen.cash)).toBe("¥120.50");
    expect(withCurrency(book(), "JPY").cash.scale).toBe(0);
  });
});

describe("what a month adds up to", () => {
  const entries = [entry("2026-12-20", 100), entry("2026-12-20", 40, "bus", { cat: "transport" }), entry("2026-12-03", 500, "shoes", { cat: "shopping" }), entry("2026-12-02", 200, "shoes back", { cat: "shopping", back: true })].sort((a, b) => (a.date < b.date ? 1 : -1));
  it("sums days and categories, money back taking away", () => {
    expect(byDay(entries, signed).map((d) => [d.date, d.total, d.entries.length])).toEqual([["2026-12-20", 14000, 2], ["2026-12-03", 50000, 1], ["2026-12-02", -20000, 1]]);
    expect(byCategory(entries, INR).map((c) => [c.name, c.total, c.count])).toEqual([["Shopping", 30000, 2], ["Food", 10000, 1], ["Transport", 4000, 1]]);
    expect(byCategory([entry("2026-12-01", 5, "x", { cat: "gone" })], INR)[0]?.name).toBe("Other");
    const limited = book({ categories: INR.categories.map((c) => (c.id === "travel" ? { ...c, limit: 100 } : c)) });
    expect(byCategory(entries, limited, true).map((c) => c.name)).toContain("Travel");
    expect(byCategory([], INR)).toEqual([]);
  });
  it("compares with the same point of the month before", () => {
    const before = [entry("2026-11-25", 900), entry("2026-11-19", 1000)];
    expect(compareWords(soFar(entries, true, TODAY), soFar(before, true, TODAY), "2026-12", TODAY, say)).toBe("₹560 less than by this day in November");
    expect(compareWords(200000, 190000, "2026-11", TODAY, say)).toBe("₹100 more than in October");
    expect(compareWords(5, 5, "2026-01", TODAY, say)).toBe("The same as in December 2025");
    // The 31st: a shorter month before counts whole.
    expect(soFar([entry("2026-11-30", 1)], true, "2026-12-31")).toBe(100);
  });
  it("says what is left of a limit", () => {
    const words = (total: number, today = TODAY, month = "2026-12"): string => limitWords(total * 100, 2000000, month, today, INR.cash, say);
    expect(words(16600)).toBe("₹3,400 left of ₹20,000, about ₹280 a day");
    expect(limitWords(990, 1000, "2026-12", "2026-12-02", { code: "JPY", scale: 0 }, (n) => `¥${n}`)).toBe("¥10 left of ¥1000");
    expect(words(16600, "2026-12-21")).toBe("₹3,400 left of ₹20,000, about ₹310 a day");
    expect(words(16600, "2026-12-31")).toBe("₹3,400 left of ₹20,000 for today");
    expect(words(20600)).toBe("₹600 over ₹20,000");
    expect(words(20000)).toBe("All of ₹20,000 is spent");
    expect(words(16600, TODAY, "2026-11")).toBe("₹3,400 left of ₹20,000");
  });
  it("finds entries by words, note, category and amount", () => {
    const e = entry("2026-12-03", 1250, "Shoes for Ana", { cat: "shopping", note: "size 38" });
    for (const q of ["shoe", "ANA shoes", "size", "shopping", "1,250", "1250", "₹1,250", "shoes 1250"]) expect(matcher(q, INR)(e), q).toBe(true);
    for (const q of ["shoes bus", "12", "250"]) expect(matcher(q, INR)(e), q).toBe(false);
  });
});

describe("guessing the category", () => {
  const cats = INR.categories, guess = (what: string, before: Entry[] = []): string => guessCategory(what, learn(before), cats);
  it("takes the person's own choice first, the newest one", () => {
    expect(guess("Lunch", [entry("2026-12-01", 1, "lunch", { cat: "gifts", at: 1 })])).toBe("gifts");
    expect(guess("lunch", [entry("2026-12-01", 1, "lunch", { cat: "gifts", at: 1 }), entry("2026-11-01", 1, "Lunch!", { cat: "fun", at: 2 })])).toBe("fun");
    expect(guess("uber", [entry("2026-12-01", 1, "uber airport", { cat: "travel" })])).toBe("travel");
    expect(guess("Café Luna 2 people", [entry("2026-12-01", 1, "cafe luna", { cat: "fun" })])).toBe("fun");
  });
  it("does not follow one shared word out of many", () => {
    expect(guess("coffee with mum", [entry("2026-12-01", 1, "gift for mum", { cat: "gifts" })])).toBe("food");
  });
  it("then common words, then Other", () => {
    expect(["groceries", "Taxi home", "electricity bill", "movies", "birthday present", "xyzzy", "", "42"].map((w) => guess(w))).toEqual(["food", "transport", "bills", "fun", "gifts", "other", "other", "other"]);
  });
  it("never offers a hidden category, and knows the person's own by name", () => {
    const own = [...cats.map((c) => (c.id === "food" ? { ...c, hidden: true as const } : c)), { id: "c_pets", name: "Pets" }];
    expect(guessCategory("lunch", learn([entry("2026-12-01", 1, "lunch")]), own)).toBe("other");
    expect(guessCategory("pets food", [], own)).toBe("c_pets");
  });
});

describe("CSV out", () => {
  it("is safe to open in a spreadsheet, and comes back the same", () => {
    const own = book({ categories: [...INR.categories, { id: "c_x", name: "=Pets" }] });
    const nasty = ['=HYPERLINK("http://x")', "+1", "-1", "@SUM(A1)", "'=1", 'say "hi", now', "plain"];
    const entries = nasty.map((what, i) => entry(`2026-12-${String(20 - i).padStart(2, "0")}`, i + 1.5, what, { cat: "c_x", note: what, ...(i === 2 ? { back: true as const } : {}) }));
    const csv = toCsv(entries, own);
    expect(csv.startsWith("\uFEFFDate,Description,Category,Amount spent,Currency,Note\r\n")).toBe(true);
    for (const row of csv.trim().split("\r\n").slice(1)) for (const cell of row.match(/"(?:[^"]|"")*"|[^,]+/g) ?? []) expect(/^"?[=+@\t\r]/.test(cell), cell).toBe(false);
    expect(csv).toContain("-3.50");
    const file = readFile(csv, own.cash);
    if ("help" in file) throw new Error(file.help);
    expect(file.rows.map((r) => [r.date, r.amount, r.back, r.what, r.note, r.category])).toEqual([...entries].reverse().map((e) => [e.date, e.amount, !!e.back, e.what, e.note, "=Pets"]));
    expect(planImport(file, entries, own, []).entries).toEqual([]);
  });
});

const rowsOf = (text: string, choices = {}, cash = { code: "GBP", scale: 2 }) => {
  const f = readFile(text, cash, choices);
  if ("help" in f) throw new Error(f.help);
  return { ...f, short: f.rows.map((r) => `${r.date} ${r.amount} ${r.what}`) };
};

describe("CSV in", () => {
  it("reads a bank file with a minus for money spent, and leaves out money coming in", () => {
    const f = rowsOf("Account: 1234\nSome Bank\n\nTransaction Date,Description,Amount,Balance\n13/11/2026,TESCO STORES,-12.40,500.00\n14/11/2026,SALARY,2000.00,2500.00\n14/11/2026,\"BUS, LONDON\",\"-1,002.80\",0\n");
    expect(f.short).toEqual(["2026-11-13 1240 TESCO STORES", "2026-11-14 100280 BUS, LONDON"]);
    expect(f.left).toEqual([{ line: 6, reason: "in", text: "SALARY" }]);
    expect(leftWords(f.left)).toEqual(["1 row is money coming in."]);
    expect([f.signsMixed, f.spentHasMinus, f.dayFirstUnclear]).toEqual([true, true, null]);
  });
  it("lets the person say which sign is money spent", () => {
    const text = "date,payee,amount\n2026-11-13,Shop,40.00\n2026-11-14,Payment,-90.00\n2026-11-15,Shop,5\n";
    expect(rowsOf(text).short).toEqual(["2026-11-13 4000 Shop", "2026-11-15 500 Shop"]);
    expect(rowsOf(text, { spentHasMinus: true }).short).toEqual(["2026-11-14 9000 Payment"]);
  });
  it("reads debit and credit columns, words for them, and brackets", () => {
    expect(rowsOf("Date;Narration;Debit;Credit\n01-11-26;ATM;500,00;\n30-11-26;Interest;;12,10\n").short).toEqual(["2026-11-01 50000 ATM"]);
    expect(rowsOf("Date\tParticulars\tAmount\tDr/Cr\n30 Nov 2026\tShop\t1,00,500.00\tDR\n29-Nov-26\tRefund\t20\tCR\n").short).toEqual(["2026-11-30 10050000 Shop"]);
    expect(rowsOf("Date,Details,Amount\n2026-11-30,Shop,120.00 Dr\n2026-11-30,Pay,120.00 CR\n2026-11-30,Shop,£3.00\n").short).toEqual(["2026-11-30 12000 Shop", "2026-11-30 300 Shop"]);
    expect(rowsOf("Date,Type,Details,Amount\n2026-11-30,Direct Debit,Gas,(30.00)\n2026-11-29,Card,Shop,(4.00)\n").short).toEqual(["2026-11-30 3000 Gas", "2026-11-29 400 Shop"]);
  });
  it("decides day or month first from the whole file, else says it is unclear", () => {
    expect(rowsOf("date,what,amount\n03/11/2026,a,1\n28/11/2026,b,1\n").short).toEqual(["2026-11-03 100 a", "2026-11-28 100 b"]);
    expect(rowsOf("date,what,amount\n11/03/2026,a,1\n11/28/2026,b,1\n").short).toEqual(["2026-11-03 100 a", "2026-11-28 100 b"]);
    const unclear = "date,what,amount\n03/11/2026,a,1\n04/11/2026,b,1\n";
    expect(rowsOf(unclear).dayFirstUnclear).toEqual({ text: "03/11/2026", date: "2026-11-03" });
    expect(rowsOf(unclear, { dayFirst: false }).short[0]).toBe("2026-03-11 100 a");
    expect(rowsOf(unclear, {}, { code: "USD", scale: 2 }).short[0]).toBe("2026-03-11 100 a");
    expect(rowsOf("date,what,amount\n03.11.2026,a,1\n2026-11-04T10:22:01,b,1\n20261105,c,1\n").short).toEqual(["2026-11-03 100 a", "2026-11-04 100 b", "2026-11-05 100 c"]);
  });
  it("keeps every other row and says why one is left out", () => {
    const f = rowsOf("date,description,amount,currency\n2026-02-30,a,1,GBP\nsoon,b,1,GBP\n2026-11-02,c,many,GBP\n2026-11-02,d,0.00,GBP\n2026-11-02,e,5,USD\n2026-11-02,f,5,GBP\n,,,\n");
    expect(f.short).toEqual(["2026-11-02 500 f"]);
    expect(f.left.map((l) => [l.line, l.reason])).toEqual([[2, "date"], [3, "date"], [4, "amount"], [5, "zero"], [6, "currency"]]);
    expect(leftWords(f.left)[0]).toBe("2 rows have a date that was not understood.");
  });
  it("reads a file without column names, quotes over lines, and old line ends", () => {
    expect(rowsOf("2026-11-02,Corner shop,-4.20\r2026-11-03,Bakery,-2.10\r").short).toEqual(["2026-11-02 420 Corner shop", "2026-11-03 210 Bakery"]);
    expect(rowsOf('date,what,amount\n2026-11-02,"two\nlines ""x""",1\n').short).toEqual(['2026-11-02 100 two lines "x"']);
  });
  it("says what is wrong with a file it cannot read", () => {
    const help = (t: string): string => { const f = readFile(t, INR.cash); return "help" in f ? f.help : "read"; };
    expect(help("")).toBe("This file is empty.");
    expect(help("PK\u0003\u0004\u0000")).toContain("can’t be read");
    expect(help("hello\nworld")).toContain("No columns for a date and an amount");
    expect(help("x".repeat(3_000_001))).toContain("too large");
    expect(help(`date,what,amount\n${"2026-11-02,a,1\n".repeat(10_001)}`)).toContain("10001 rows");
  });
});

describe("matching a file with what is there", () => {
  const text = "date,what,amount\n2026-11-02,Coffee,3\n2026-11-02,Coffee,3\n2026-11-03,Bus,2\n";
  const file = rowsOf(text, {}, INR.cash);
  it("brings in two equal rows once each, and nothing the second time", () => {
    const first = planImport(file, [], INR, []);
    expect(first.entries.map((e) => [e.what, e.cat])).toEqual([["Coffee", "food"], ["Coffee", "food"], ["Bus", "transport"]]);
    expect(addWords(first, TODAY, say)).toBe("3 entries to add, from 2 November to 3 November, ₹8 in all.");
    const kept = first.entries.map((e, i): Entry => ({ ...e, id: `k${i}`, at: i }));
    expect(planImport(file, kept, INR, [])).toMatchObject({ entries: [], known: 3 });
    expect(planImport(file, kept.slice(1), INR, [])).toMatchObject({ known: 2, entries: [{ what: "Coffee" }] });
  });
  it("makes the person's own categories again, but never a bank's", () => {
    const own = rowsOf("Date,Description,Category,Amount spent,Currency\n2026-11-02,Seeds,Garden!,3.00,INR\n2026-11-02,Seeds,garden!,4.00,INR\n2026-11-02,Tea,food,4.00,INR\n", {}, INR.cash);
    const plan = planImport(own, [], INR, []);
    expect(plan.newCategories.map((c) => c.name)).toEqual(["Garden!"]);
    expect(plan.entries.map((e) => e.cat)).toEqual([plan.newCategories[0]?.id, plan.newCategories[0]?.id, "food"]);
    expect(planImport(rowsOf("Date,Description,Category,Amount\n2026-11-02,Seeds,POS 42,3\n", {}, INR.cash), [], INR, []).newCategories).toEqual([]);
    expect(findCategory(INR, "FOOD")?.id).toBe("food");
  });
});
