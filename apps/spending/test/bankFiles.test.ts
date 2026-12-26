// CSV files: the app's own comes back as it was, and one from a bank is never read into another amount, day or way.
import { describe, expect, it } from "vitest";
import type { Book, Entry } from "../src/book";
import { type FileChoices, readFile, toCsv } from "../src/csv";
import { planImport } from "../src/importPlan";
import type { Cash } from "../src/money";

const INR: Cash = { code: "INR", scale: 2 }, EUR: Cash = { code: "EUR", scale: 2 }, USD: Cash = { code: "USD", scale: 2 };
function read(text: string, cash: Cash, choices: FileChoices = {}) {
  const f = readFile(text, cash, choices);
  if ("help" in f) throw new Error(f.help);
  return { rows: f.rows.map((r) => [r.date, r.amount, r.what]), left: f.left.map((l) => l.reason) };
}

describe("a bank's file", () => {
  it("counts money spent only, when a column says which way it went", () => {
    const lines = (head: string, out: string, into: string) => `Date,Description,Amount,${head}\n01-04-2025,Shop,"1,00,000.00",${out}\n15-04-2025,Salary,"90,000.00",${into}\n`;
    for (const [head, out, into] of [["Dr / Cr", "DR", "CR"], ["Debit / Credit", "Debit", "Credit"], ["Type", "D", "C"]] as const) {
      expect(read(lines(head, out, into), INR), head).toEqual({ rows: [["2025-04-01", 10_000_000, "Shop"]], left: ["in"] });
    }
  });
  it("knows the short names of the columns", () => {
    const text = "Tran Date,CHQNO,PARTICULARS,DR,CR,BAL\n01-04-2025,,Salary,,90000.00,95000.00\n15-04-2025,000123,UPI/Shop,500.00,,94500.00\n";
    expect(read(text, INR)).toEqual({ rows: [["2025-04-15", 50_000, "UPI/Shop"]], left: ["in"] });
  });
  it("does not take a card's number, a cheque's number or a counted row for the amount", () => {
    expect(read("Date,Debit card,Description,Amount\n13/01/2026,1234,Shop,500.00\n", INR).rows).toEqual([["2026-01-13", 50_000, "Shop"]]);
    expect(read("1,13/04/2025,UPI/Shop,000123,500.00\n2,14/04/2025,UPI/Bus,000124,70.00\n", INR).rows).toEqual([["2025-04-13", 50_000, "UPI/Shop"], ["2025-04-14", 7000, "UPI/Bus"]]);
    expect(read("1,13/04/2025,Shop,500\n2,14/04/2025,Bus,70\n", INR).rows).toEqual([["2025-04-13", 50_000, "Shop"], ["2025-04-14", 7000, "Bus"]]);
  });
  it("leaves out an amount that says it is in other money", () => {
    const text = "Date,Description,Amount\n2026-01-13,A,€5.00\n2026-01-13,B,USD 5.00\n2026-01-13,C,5.00 USD\n2026-01-13,D,₹5.00\n2026-01-13,E,Rs. 5.00\n2026-01-13,F,INR 5.00\n";
    expect(read(text, INR)).toEqual({ rows: [["2026-01-13", 500, "D"], ["2026-01-13", 500, "E"], ["2026-01-13", 500, "F"]], left: ["currency", "currency", "currency"] });
    expect(read("Date,Description,Amount\n2026-01-13,A,$5.00\n2026-01-14,B,A$5.00\n", { code: "AUD", scale: 2 }).rows).toEqual([["2026-01-13", 500, "A"]]);
    expect(read("Date,Description,Amount (USD)\n2026-01-13,A,5.00\n", INR)).toEqual({ rows: [], left: ["currency"] });
    expect(read("Date,Remarks,Withdrawal Amount (INR ),Deposit Amount (INR )\n2026-01-13,A,5.00,\n", INR).rows).toEqual([["2026-01-13", 500, ""]]);
  });
  it("finds the separator when the words are full of commas", () => {
    const text = "Datum;Verwendungszweck;Betrag\n01.02.2026;Laden, Berlin, Mitte, DE, EC, Karte;-12,50\n02.02.2026;A, B, C, D;-1.234,56\n";
    expect(read(text, EUR).rows).toEqual([["2026-02-01", 1250, "Laden, Berlin, Mitte, DE, EC, Karte"], ["2026-02-02", 123_456, "A, B, C, D"]]);
  });
  it("reads two digits of a year as the years there have been", () => {
    expect(read("Date,Description,Amount\n31/12/99,A,5\n01/01/70,B,5\n31-Dec-99,C,5\n31/12/26,D,5\n", INR).rows.map((r) => r[0])).toEqual(["1999-12-31", "1970-01-01", "1999-12-31", "2026-12-31"]);
  });
  it("reads amounts as they are written in other places", () => {
    const amounts = (cash: Cash, ...cells: string[]) => read(`Date;Text;Amount\n${cells.map((c) => `2026-01-13;x;${c}`).join("\n")}`, cash).rows.map((r) => r[1]);
    expect(amounts(INR, "1,00,000.00", "(500.00)", "500.00-", "-500.00", "500.00 DR", "1'234.50")).toEqual([10_000_000, 50_000, 50_000, 50_000, 50_000, 123_450]);
    expect(amounts(EUR, "-1.234,56", "-0,99", "-1 234,56", "-12,5")).toEqual([123_456, 99, 123_456, 1250]);
    expect(amounts({ code: "JPY", scale: 0 }, "¥1,200", "￥1,200", "9999999999")).toEqual([1200, 1200, 9_999_999_999]);
    expect(amounts({ code: "KWD", scale: 3 }, "1.234", "1,234", "0.001", "12.5")).toEqual([1234, 1_234_000, 1, 12_500]);
  });
  it("loses no row to a quotation mark that never closes, or that only seems to further down", () => {
    const text = (fifth: string) => `Date,Description,Amount\n2026-01-01,Rent,900\n2026-01-02,"THE GRILL,12.50\n2026-01-03,Shoes,80\r\n2026-01-04,Books,20\n${fifth}\n`;
    const four = [["2026-01-01", 90_000, "Rent"], ["2026-01-02", 1250, '"THE GRILL'], ["2026-01-03", 8000, "Shoes"], ["2026-01-04", 2000, "Books"]];
    expect(read(text('2026-01-05,"Food, wine",30'), USD)).toEqual({ rows: [...four, ["2026-01-05", 3000, "Food, wine"]], left: [] });
    expect(read(text("2026-01-05,Food,30"), USD)).toEqual({ rows: [...four, ["2026-01-05", 3000, "Food"]], left: [] });
    // A cell that really holds more than one line, or doubled marks, is one cell as before.
    expect(read('Date,Description,Amount\n2026-01-01,"Rent\nfor ""May"" , June" ,900\n2026-01-02,"5"" pipe","1,250.00"', USD).rows.map((r) => r[1])).toEqual([90_000, 125_000]);
  });
  it("reads tabs, bars, Windows line ends and a mark at the front", () => {
    for (const d of ["\t", "|", ";"]) expect(read(`\ufeffDate${d}Description${d}Amount\r\n13/01/2026${d}A, B${d}5.50\r\n`, USD).rows).toEqual([["2026-01-13", 550, "A, B"]]);
  });
});

describe("the app's own file", () => {
  const words = ["=SUM(A1:A9)", "+1 pizza", "-2 beers", "@home", "'quoted'", "'=not a formula", "Tea, \"green\"; milk", "चाय और समोसा ☕🎉", "a|b", "", "31/12/99"];
  it("comes back with the same amounts, days and words, and adds nothing the second time", () => {
    for (const [cash, amounts] of [[USD, [1, 999_999_999_999, 105, 50]], [{ code: "JPY", scale: 0 }, [1, 9_999_999_999, 1200]], [{ code: "KWD", scale: 3 }, [1, 9_999_999_999_999, 1234, 500]], [{ code: "USD", scale: 3 }, [1, 1234, 12_500]]] as [Cash, number[]][]) {
      const book: Book = { v: 1, cash, categories: [{ id: "c1", name: "=Food, \"out\"" }, { id: "c2", name: "घर" }], budgets: {}, learned: {} } as unknown as Book;
      const days = ["2028-02-29", "2027-12-31", "1970-01-01", "2199-12-31"];
      const entries = words.flatMap((what, i) => amounts.map((amount, k): Entry => ({ id: `${i}.${k}`, date: days[(i + k) % 4] ?? "", amount, what, cat: i % 2 ? "c1" : "c2", at: 0, ...(k % 2 ? { back: true } : {}), ...(i % 3 ? {} : { note: `=${what}` }) }) as Entry));
      const text = toCsv(entries, book), file = readFile(text, cash);
      if ("help" in file) throw new Error(file.help);
      expect(file.left).toEqual([]);
      const plan = planImport(file, [], book, new Map() as never), bare = (e: Partial<Entry>) => JSON.stringify([e.date, e.amount, e.back ?? false, e.what, e.cat, e.note ?? ""]);
      expect(plan.newCategories).toEqual([]);
      expect(plan.entries.map(bare)).toEqual([...entries].reverse().map(bare));
      expect(planImport(file, entries, book, new Map() as never)).toMatchObject({ entries: [], known: entries.length });
    }
  });
});
