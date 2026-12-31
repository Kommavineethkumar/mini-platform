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
  it("never takes what came in for money spent when a word or a letter says so, as banks in Germany and the Netherlands write it", () => {
    const head = "Buchungstag;Valuta;Zahlungsempfänger;IBAN;Vorgang/Verwendungszweck;Währung;Umsatz", rows = (out: string, into: string) => `03.12.2026;03.12.2026;REWE;DE1;Einkauf;EUR;12,50;${out}\n01.12.2026;01.12.2026;Firma;DE2;Gehalt;EUR;3.000,00;${into}\n`;
    for (const [last, out, into] of [["Soll/Haben", "S", "H"], ['" "', "S", "H"], ["Soll/Haben", "Soll", "Haben"]] as const) expect(read(`${head};${last}\n${rows(out, into)}`, EUR), last).toMatchObject({ rows: [["2026-12-03", 1250, "Einkauf"]], left: ["in"] });
    const nl = '"Datum";"Naam / Omschrijving";"Rekening";"Tegenrekening";"Code";"Af Bij";"Bedrag (EUR)";"Mutatiesoort";"Mededelingen"\n"20261203";"Albert Heijn";"NL1";"";"BA";"Af";"12,50";"Betaalautomaat";"Pas"\n"20261201";"Werkgever";"NL1";"NL2";"OV";"Bij";"3000,00";"Overschrijving";"Salaris"\n';
    expect(read(nl, EUR)).toEqual({ rows: [["2026-12-03", 1250, "Albert Heijn"]], left: ["in"] });
    const cn = "交易时间,交易对方,商品,收/支,金额(元),支付方式\n2026-12-03 10:00:00,美团,外卖订单,支出,¥12.50,零钱\n2026-12-01 10:00:00,张三,转账,收入,¥500.00,/\n";
    expect(read(cn, { code: "CNY", scale: 2 })).toMatchObject({ rows: [["2026-12-03", 1250, expect.anything()]], left: ["in"] });
    // A column of letters beside amounts with a minus, or one that means something else, decides nothing.
    expect(read("Datum;Text;Betrag;Art\n03.12.2026;Laden;-12,50;S\n02.12.2026;Lohn;30,00;S\n", EUR)).toEqual({ rows: [["2026-12-03", 1250, "Laden"]], left: ["in"] });
    expect(read("Datum;Text;Betrag;Art\n03.12.2026;Laden;12,50;S\n02.12.2026;Kino;30,00;K\n", EUR).rows).toHaveLength(2);
  });
  it("does not take what is left in the account for the amount", () => {
    const text = "Umsatzanzeige;Datei erstellt am: 03.12.2026 10:00\nSaldo;1.234,56;EUR\n\nBuchung;Wertstellungsdatum;Auftraggeber/Empfänger;Buchungstext;Verwendungszweck;Saldo;Währung;Betrag;Währung\n03.12.2026;03.12.2026;REWE;Lastschrift;Einkauf;1.234,56;EUR;-12,50;EUR\n01.12.2026;01.12.2026;Firma;Gutschrift;Gehalt;1.247,06;EUR;3.000,00;EUR\n";
    expect(read(text, EUR)).toEqual({ rows: [["2026-12-03", 1250, "Einkauf"]], left: ["in"] });
  });
  it("takes the amount, not what was in the account before it, from a file without column names", () => {
    const abn = (rows: [string, string, string][], money = "EUR") => rows.map(([was, is, by], i) => ["123456789", money, `2026120${i + 1}`, was, is, `2026120${i + 1}`, by, `BEA, Betaalpas Winkel ${i},PAS042`].join("\t")).join("\r\n");
    const spent: [string, string, string] = ["1.000,00", "987,50", "-12,50"], salary: [string, string, string] = ["987,50", "3987,50", "3000,00"];
    expect(read(abn([spent, salary]), EUR)).toEqual({ rows: [["2026-12-01", 1250, "BEA, Betaalpas Winkel 0,PAS042"]], left: ["in"] });
    // One payment, only money that came in, and an account in the red.
    expect(read(abn([spent]), EUR).rows).toHaveLength(1);
    expect(read(abn([salary]), EUR)).toEqual({ rows: [], left: ["in"] });
    expect(read(abn([["-10,00", "-22,50", "-12,50"]]), EUR).rows).toMatchObject([["2026-12-01", 1250, expect.anything()]]);
    expect(read(abn([spent], "USD"), EUR)).toEqual({ rows: [], left: ["currency"] });
    // The same with the amount in front, or between the two.
    expect(read("01-12-2026;-12,50;100,00;87,50;Winkel\n02-12-2026;-7,50;87,50;80,00;Kiosk\n", EUR).rows).toEqual([["2026-12-01", 1250, "Winkel"], ["2026-12-02", 750, "Kiosk"]]);
    expect(read("01-12-2026;100,00;-12,50;87,50;Winkel\n02-12-2026;87,50;-7,50;80,00;Kiosk\n", EUR).rows).toEqual([["2026-12-01", 1250, "Winkel"], ["2026-12-02", 750, "Kiosk"]]);
  });
  it("says what each payment was for, whatever the bank calls that column", () => {
    expect(read('"Booking Date","Value Date","Partner Name",Type,"Payment Reference","Amount (EUR)"\n2026-12-03,2026-12-03,REWE,Presentment,,-12.50\n', EUR).rows).toEqual([["2026-12-03", 1250, "REWE"]]);
    expect(read("date,title,amount\n2026-12-03,Padaria,12.50\n", { code: "BRL", scale: 2 }).rows).toEqual([["2026-12-03", 1250, "Padaria"]]);
    expect(read("Bank Account,Date,Narrative,Debit Amount,Credit Amount,Balance,Categories\n123,03/12/2026,WOOLWORTHS,12.50,,100.00,POS\n", { code: "AUD", scale: 2 }).rows).toEqual([["2026-12-03", 1250, "WOOLWORTHS"]]);
    expect(read("Trans. Date,Post Date,Description,Amount,Category\n12/13/2026,12/14/2026,TARGET,12.50,Merchandise\n", USD).rows).toEqual([["2026-12-13", 1250, "TARGET"]]);
    // A name nobody told us: the column with the most to say, however short the first row of it is, so the next file reads the same.
    expect(read("dateOp;label;category;amount;accountLabel\n2026-12-03;CB LIDL;Alimentation;-12,50;Mon compte\n2026-12-04;PRLV ELECTRICITE DE FRANCE;Maison;-80,00;Mon compte\n", EUR).rows).toEqual([["2026-12-03", 1250, "CB LIDL"], ["2026-12-04", 8000, "PRLV ELECTRICITE DE FRANCE"]]);
    expect(read("2026-12-03,Shop,Card payment,-12.50\n2026-12-04,Electricity of the North,Card payment,-80.00\n", USD).rows).toEqual([["2026-12-03", 1250, "Shop"], ["2026-12-04", 8000, "Electricity of the North"]]);
    expect(read("Data;Valuta;Descrizione;Dare;Avere\n03/12/2026;03/12/2026;ESSELUNGA;12,50;\n01/12/2026;01/12/2026;STIPENDIO;;3.000,00\n", EUR)).toEqual({ rows: [["2026-12-03", 1250, "ESSELUNGA"]], left: ["in"] });
  });
  it("knows a payment again when an earlier version took its words from another column, or found none", () => {
    const file = readFile("Booking Date,Partner Name,Partner Iban,Type,Amount (EUR)\n2026-12-03,REWE,DE1,Card payment,-12.50\n2026-12-03,Kiosk,DE2,Card payment,-3.00\n2026-12-04,Bakery,DE3,Card payment,-3.00\n2026-12-05,Bus,DE4,Card payment,-2.00\n", EUR);
    if ("help" in file) throw new Error(file.help);
    const book = { cash: EUR, categories: [{ id: "other", name: "Other" }] } as unknown as Book;
    const kept = (date: string, amount: number, what: string, x: Partial<Entry> = {}): Entry => ({ id: `${date}${amount}${what}`, date, amount, what, cat: "other", at: 0, from: "i_1", ...x });
    const plan = planImport(file, [kept("2026-12-03", 1250, "Card payment"), kept("2026-12-03", 300, ""), kept("2026-12-04", 300, "Something else"), kept("2026-12-05", 200, "", { from: undefined })], book, []);
    // The words of another payment say nothing, and neither does one the person typed without words.
    expect([plan.known, plan.entries.map((e) => e.what)]).toEqual([2, ["Bakery", "Bus"]]);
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
  it("reads an amount written with the letters its currency goes by", () => {
    const one = (code: string, scale: number, cell: string) => read(`Date;Description;Amount\n2026-12-01;Shop;${cell}\n`, { code, scale }).rows[0]?.[1];
    for (const cell of ["-120,00 kr", "kr 120,00", "120 kr.", "-kr 120,00"]) expect(one("SEK", 2, cell), cell).toBe(12_000);
    for (const [code, scale, cell, minor] of [["PLN", 2, "-1 234,50 zł", 123_450], ["IDR", 2, "Rp50.000", 5_000_000], ["MYR", 2, "(RM12.00)", 1200], ["ZAR", 2, "R1 200,00", 120_000], ["JPY", 0, "1,250円", 1250], ["INR", 2, "500/-", 50_000], ["INR", 2, "Rs. 1,23,456.78 Dr", 12_345_678]] as const) expect(one(code, scale, cell), cell).toBe(minor);
    // Letters that are not this currency's still say nothing that can be trusted.
    for (const cell of ["120 zł", "ab 120", "12 kr 40"]) expect(one("SEK", 2, cell), cell).toBeUndefined();
  });
  it("never takes pay for money spent where the type is a deposit, an income or a transfer and no amount has a minus", () => {
    const file = (out: string, into: string, more = "") => `Date,Description,Type,Amount\n2026-12-01,Pay,${into},5000.00\n2026-12-02,Shop,${out},12.00\n${more}`;
    for (const [out, into] of [["Expense", "Income"], ["Withdrawal", "Deposit"], ["Money out", "Money in"], ["OUT", "IN"]] as const) expect(read(file(out, into), USD), out).toEqual({ rows: [["2026-12-02", 1200, "Shop"]], left: ["in"] });
    expect(read(file("Expense", "Income", "2026-12-03,To savings,Transfer,300.00\n"), USD)).toEqual({ rows: [["2026-12-02", 1200, "Shop"]], left: ["in", "move"] });
    expect(read(file("Debit", "Credit", "2026-12-03,Card,Fee,3.00\n"), USD)).toEqual({ rows: [["2026-12-02", 1200, "Shop"], ["2026-12-03", 300, "Card"]], left: ["in"] });
  });
  it("leaves out a payment that its status says did not go through", () => {
    const text = "Type,Product,Started Date,Completed Date,Description,Amount,Fee,Currency,State,Balance\nCARD_PAYMENT,Current,2026-12-01 10:00:00,2026-12-02 10:00:00,Shop,-12.50,0.00,EUR,COMPLETED,87.50\nCARD_PAYMENT,Current,2026-12-01 11:00:00,,Hotel,-200.00,0.00,EUR,REVERTED,\nCARD_PAYMENT,Current,2026-12-03 11:00:00,,Cafe,-3.00,0.00,EUR,PENDING,\n";
    expect(read(text, EUR)).toEqual({ rows: [["2026-12-02", 1250, "Shop"]], left: ["failed", "date"] });
    const upi = "Date,Paid to,Amount,Transaction Status\n01/12/2026,Tea stall,20,SUCCESS\n01/12/2026,Tea stall,20,Failed\n02/12/2026,Auto,90,Cancelled\n";
    expect(read(upi, INR)).toMatchObject({ rows: [["2026-12-01", 2000, "Tea stall"]], left: ["failed", "failed"] });
  });
  it("knows the two columns of amounts of banks in Spain, Italy and Portugal, whichever comes first", () => {
    for (const head of ["Fecha;Concepto;Abono;Cargo", "Data;Descrizione;Entrate;Uscite", "Data;Descrição;Entrada;Saída"]) {
      expect(read(`${head}\n30/12/2026;Sueldo;2.000,00;\n31/12/2026;Tienda;;12,50\n`, EUR), head).toEqual({ rows: [["2026-12-31", 1250, "Tienda"]], left: ["in"] });
    }
  });
  it("reads a day with its weekday, its time or 3rd in it, and one written in Japan or Korea", () => {
    const day = (cell: string): unknown => read(`Date\tDescription\tAmount\n${cell}\tShop\t5\n`, USD).rows[0]?.[0];
    for (const cell of ["Dec 3, 2026, 10:20 AM", "03 Dec, 2026, 10:20 am", "3rd Dec 2026", "December 3rd, 2026", "Thu, 3 Dec 2026", "Thursday 3 December 2026", "2026年12月3日", "2026년 12월 3일", '="03 Dec 2026"']) expect(day(cell), cell).toBe("2026-12-03");
    for (const cell of ["32nd Dec 2026", "Thu, 3", "3 Dec", "2026年13月3日"]) expect(day(cell), cell).toBeUndefined();
  });
  it("never takes pay for money spent in a file from Japan, Korea or China, whichever row comes first", () => {
    for (const head of ["日付,摘要,入金,出金", "거래일시,적요,입금액,출금액", "日期,摘要,收入,支出"]) {
      expect(read(`${head}\n2026/12/02,Pay,300000,\n2026/12/03,Shop,,500\n`, { code: "JPY", scale: 0 }), head).toEqual({ rows: [["2026-12-03", 500, "Shop"]], left: ["in"] });
    }
  });
  it("reads cells a bank wrote with an equals sign before them, also with a comma inside, and names a payment by who was paid", () => {
    expect(read('Date,Narration,Amount,Type\n="01/12/2026",="UPI A",="1,20,000.00",Dr\n"=""02/12/2026""",B,20.00,Cr\n', INR)).toEqual({ rows: [["2026-12-01", 12_000_000, "UPI A"]], left: ["in"] });
    const paypal = "Date,Time,TimeZone,Name,Type,Status,Currency,Gross,Fee,Net\n12/13/2026,10:00:00,PST,Book Shop,Express Checkout Payment,Completed,USD,-20.00,0.00,-20.00\n";
    expect(read(paypal, USD).rows).toEqual([["2026-12-13", 2000, "Book Shop"]]);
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
  it("finds the amount in dinars in a file without column names", () => {
    expect(read("2026-12-31,4471,Bakery,1.250\n2026-12-31,9020,Taxi,3.500\n", { code: "KWD", scale: 3 }).rows).toEqual([["2026-12-31", 1250, "Bakery"], ["2026-12-31", 3500, "Taxi"]]);
  });
  it("reads days with their weekday in front", () => {
    expect(read("Date,Description,Amount\nThu 31 Dec 2026,Rent,900\n\"Friday, 1 January 2027\",Tea,2.50\n\"Sat, Jan 2, 2027\",Bus,3\n", USD).rows.map((r) => r[0])).toEqual(["2026-12-31", "2027-01-01", "2027-01-02"]);
  });
  it("reads tabs, bars, Windows line ends and a mark at the front", () => {
    for (const d of ["\t", "|", ";"]) expect(read(`\ufeffDate${d}Description${d}Amount\r\n13/01/2026${d}A, B${d}5.50\r\n`, USD).rows).toEqual([["2026-01-13", 550, "A, B"]]);
  });
});

describe("the app's own file", () => {
  it("is read again after a spreadsheet wrote its amounts with a comma, and never takes one for thousands", () => {
    const own = (amount: string) => read(`Date;Description;Category;Amount spent;Currency;Note\n31.12.2026;Lunch;Food;${amount};EUR;\n`, EUR);
    expect([own("12,5").rows[0]?.[1], own("-1200,05").rows[0]?.[1], own("1200").rows[0]?.[1]]).toEqual([1250, 120_005, 120_000]);
    expect(own("1,000").left).toEqual(["amount"]);
  });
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
  it("comes back after a spreadsheet saved it again in its own way", () => {
    const head = ["Date", "Description", "Category", "Amount spent", "Currency", "Note", "Money in"];
    const back = (cash: Cash, d: string, rows: string[][]) => { const f = readFile([head, ...rows].map((r) => r.join(d)).join("\r\n"), cash); if ("help" in f) throw new Error(f.help); return [f.rows.map((r) => [r.date, r.back ? -r.amount : r.amount]), f.came.map((r) => r.amount), f.left.filter((l) => l.reason !== "in").map((l) => l.text)]; };
    const EUR: Cash = { code: "EUR", scale: 2 }, KWD: Cash = { code: "KWD", scale: 3 }, JPY: Cash = { code: "JPY", scale: 0 };
    // Set to German: semicolons, a comma before the decimals, the day first.
    expect(back(EUR, ";", [["31.12.2026", "Rent", "Home", "1.250,50", "EUR", "", ""], ["01.01.2027", "Tea", "Food", "12,5", "EUR", "", ""], ["01.01.2027", "Tea", "Food", "-3", "EUR", "", ""], ["01.01.2027", "Pay", "", "", "EUR", "", "2000,00"]]))
      .toEqual([[["2026-12-31", 125_050], ["2027-01-01", 1250], ["2027-01-01", -300]], [200_000], []]);
    expect(back(KWD, ";", [["31.12.2026", "Rent", "Home", "1,250", "KWD", "", ""]])).toEqual([[["2026-12-31", 1250]], [], []]);
    expect(back(JPY, ";", [["31.12.2026", "Rent", "Home", "1250", "JPY", "", ""]])).toEqual([[["2026-12-31", 1250]], [], []]);
    // Set to English, with thousands grouped and money back in brackets.
    expect(back(USD, ",", [["12/31/2026", "Rent", "Home", '"1,250.50"', "USD", "", ""], ["12/31/2026", "Shoes", "Shopping", "(12.50)", "USD", "", ""]])).toEqual([[["2026-12-31", 125_050], ["2026-12-31", -1250]], [], []]);
    expect(back({ code: "INR", scale: 2 }, ",", [["31/12/2026", "Rent", "Home", '"1,25,000.50"', "INR", "", ""]])).toEqual([[["2026-12-31", 12_500_050]], [], []]);
    // A thousand dinars or one and a quarter, a bracket that never closes, a slip: nothing is guessed.
    expect(back(KWD, ",", [["2026-12-31", "Rent", "Home", '"1,250"', "KWD", "", ""]])).toEqual([[], [], ["1,250"]]);
    expect(back(EUR, ",", [["2026-12-31", "Rent", "Home", "(12.50", "EUR", "", ""], ["2026-12-31", "Rent", "Home", "about 5", "EUR", "", ""]])).toEqual([[], [], ["(12.50", "about 5"]]);
  });
});
