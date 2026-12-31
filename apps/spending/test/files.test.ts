// Files as banks and other money apps write them, made up here from memory of each one's export. None is a real person's.
import { describe, expect, it } from "vitest";
import { readBook } from "../src/book";
import { type FileChoices, readFile } from "../src/csv";
import { leftWords, planImport } from "../src/importPlan";
import type { Entry } from "../src/book";

const book = readBook({ currency: "USD", scale: 2 }, "USD");
const read = (text: string, choices: FileChoices = {}, cash = book.cash) => {
  const f = readFile(text, cash, choices);
  if ("help" in f) throw new Error(f.help);
  return { ...f, short: f.rows.map((r) => [r.date, `${r.back ? "+" : ""}${r.amount}`, r.what, r.category, r.note].filter(Boolean).join(" | ")), why: f.left.map((l) => `${l.text}: ${l.reason}`) };
};
const plan = (files: ReturnType<typeof read>[], kept: Entry[] = [], of = book) => planImport(files, kept, of, []);
const keep = (p: ReturnType<typeof plan>): Entry[] => p.entries.map((e, i) => ({ ...e, id: `e${i}`, at: i, from: "i1" }));

const SGML = `OFXHEADER:100
DATA:OFXSGML
VERSION:102
SECURITY:NONE
ENCODING:USASCII
CHARSET:1252

<OFX><SIGNONMSGSRSV1><SONRS><STATUS><CODE>0<SEVERITY>INFO</STATUS><DTSERVER>20261205<LANGUAGE>ENG</SONRS></SIGNONMSGSRSV1>
<BANKMSGSRSV1><STMTTRNRS><STMTRS><CURDEF>USD
<BANKACCTFROM><BANKID>111000<ACCTID>987654321<ACCTTYPE>CHECKING</BANKACCTFROM>
<BANKTRANLIST><DTSTART>20261101<DTEND>20261205
<STMTTRN><TRNTYPE>DEBIT<DTPOSTED>20261203120000.000[-5:EST]<TRNAMT>-12.50<FITID>A1<NAME>JOE&amp;S COFFEE<MEMO>CARD 1234</STMTTRN>
<STMTTRN>
<TRNTYPE>DEBIT
<DTPOSTED>20261203
<TRNAMT>-12.50
<FITID>A2
<NAME>JOE&amp;S COFFEE
<MEMO>JOE&amp;S COFFEE SEATTLE WA
</STMTTRN>
<STMTTRN><TRNTYPE>CHECK<DTPOSTED>20261204<TRNAMT>-1200.00<FITID>A3<CHECKNUM>1042</STMTTRN>
<STMTTRN><TRNTYPE>CREDIT<DTPOSTED>20261204<TRNAMT>+2500.00<FITID>A4<NAME>PAYROLL<BANKACCTTO><BANKID>9<ACCTID>5</BANKACCTTO></STMTTRN>
</BANKTRANLIST><LEDGERBAL><BALAMT>100.00<DTASOF>20261205</LEDGERBAL></STMTRS></STMTTRNRS></BANKMSGSRSV1></OFX>`;
const XML = `<?xml version="1.0" encoding="UTF-8" standalone="no"?>
<?OFX OFXHEADER="200" VERSION="211" SECURITY="NONE" OLDFILEUID="NONE" NEWFILEUID="NONE"?>
<OFX><CREDITCARDMSGSRSV1><CCSTMTTRNRS><CCSTMTRS><CURDEF>USD</CURDEF><CCACCTFROM><ACCTID>4111</ACCTID></CCACCTFROM><BANKTRANLIST>
<STMTTRN><TRNTYPE>POS</TRNTYPE><DTPOSTED>20261110</DTPOSTED><TRNAMT>45,10</TRNAMT><FITID>x</FITID><PAYEE><NAME>Bookshop</NAME><CITY>Oslo</CITY></PAYEE><CURRENCY><CURRATE>1</CURRATE><CURSYM>USD</CURSYM></CURRENCY></STMTTRN>
<STMTTRN><TRNTYPE>PAYMENT</TRNTYPE><DTPOSTED>20261111</DTPOSTED><TRNAMT>12.345</TRNAMT><FITID>y</FITID><NAME>Odd</NAME></STMTTRN>
<STMTTRN><TRNTYPE>FEE</TRNTYPE><DTPOSTED>20261112</DTPOSTED><TRNAMT>9.00</TRNAMT><FITID>z</FITID><NAME>Abroad</NAME><CURRENCY><CURSYM>NOK</CURSYM></CURRENCY></STMTTRN>
<STMTTRN><TRNTYPE>CREDIT</TRNTYPE><DTPOSTED>20261113</DTPOSTED><TRNAMT>50</TRNAMT><FITID>w</FITID><NAME>Payment, thank you</NAME></STMTTRN>
</BANKTRANLIST></CCSTMTRS></CCSTMTTRNRS></CREDITCARDMSGSRSV1></OFX>`;

describe("OFX and QFX", () => {
  it("reads the older form, where values have no closing tag, and asks nothing about signs or dates", () => {
    const f = read(SGML);
    expect(f.short).toEqual(["2026-12-03 | 1250 | JOE&S COFFEE | CARD 1234", "2026-12-03 | 1250 | JOE&S COFFEE SEATTLE WA", "2026-12-04 | 120000 | Cheque 1042"]);
    expect(f.why).toEqual(["PAYROLL: in"]);
    expect([f.signsMixed, f.dayFirstUnclear, f.makes]).toEqual([false, null, false]);
  });
  it("reads the XML form, goes by the type when no amount has a minus, and never takes 12.345 for thousands", () => {
    const f = read(XML);
    expect(f.short).toEqual(["2026-11-10 | 4510 | Bookshop"]);
    expect(f.why).toEqual(["12.3450: amount", "Abroad: currency", "Payment, thank you: in"]);
  });
  it("knows a payment by the bank's id when its words changed, and lets two equal ones in", () => {
    const first = plan([read(SGML)]);
    expect(first.entries).toHaveLength(3);
    const again = SGML.replace("<NAME>JOE&amp;S COFFEE<MEMO>CARD 1234", "<NAME>Joe and S");
    expect(plan([read(again)], keep(first))).toMatchObject({ known: 3, entries: [] });
    // The person changed the amount: then the id alone is not enough, and the mark of the row as it was is.
    const edited = keep(first).map((e, i) => (i === 0 ? { ...e, amount: 1300, src: undefined } : e)) as Entry[];
    expect(plan([read(SGML)], edited).entries).toHaveLength(1);
  });
  it("does not double what two files both hold, nor what came from a CSV of the same bank", () => {
    expect(plan([read(SGML), read(SGML)])).toMatchObject({ known: 3 });
    const csv = read("Date,Description,Amount\n12/03/2026,JOE&S COFFEE,-12.50\n12/04/2026,Cheque 1042,-1200\n12/20/2026,Bus,-2\n");
    expect(plan([read(SGML)], keep(plan([csv]))).entries.map((e) => e.what)).toEqual(["JOE&S COFFEE SEATTLE WA"]);
  });
  it("keeps no account number, and is not led astray by damaged or hostile text", () => {
    expect(JSON.stringify(read(SGML).rows)).not.toContain("987654321");
    const odd = "<OFX><STMTTRN><FITID>1<DTPOSTED>20261203<TRNAMT>-5<NAME>&lt;script&gt;alert(1)&lt;/script&gt;<__PROTO__>x<STMTTRN><FITID>1<DTPOSTED>99999999<TRNAMT>-5<NAME>b<STMTTRN><DTPOSTED>20261203<TRNAMT>-<NAME>c";
    const f = read(odd);
    expect(f.short).toEqual(["2026-12-03 | 500 | <script>alert(1)</script>"]);
    expect(f.why).toEqual(["99999999: date", "-: amount"]);
    expect(readFile("<OFX></OFX>", book.cash)).toMatchObject({ help: expect.stringContaining("no payments") });
    const from = Date.now();
    readFile(`<OFX>${"<STMTTRN><".repeat(100_000)}`, book.cash);
    expect(Date.now() - from).toBeLessThan(2000);
  });
});

const QIF = `!Option:AutoSwitch
!Account
NChecking
TBank
^
!Type:Cat
NGroceries
E
^
!Type:Bank 
D12/ 3'26
T-54.20
U-54.20
PCorner Shop
MWeekly
LFood:Groceries/Home
^
D12/14'26
T-100.00
PSuperstore
SFood:Groceries
EApples
$-60.00
SHousehold
$-40.00
^
D12/15/26
T-10.00
PBad split
LFun
SFood
$-1.00
SFun
$-2.00
^
D12/16/2026
T-300.00
PMove
L[Savings]
^
D12/17/2026
T1,000.00
PEmployer
LSalary
^
D1/1/2026
T50.00
POpening Balance
L[Checking]
^
!Type:Invst
D12/18'26
NBuy
YFund
T-500.00
^`;

describe("files of Mini's own apps", () => {
  // As Invoices saves "Total for a year" by payment date, and by invoice date (apps/invoices/src/year.ts).
  const HEAD = '"Number","Client","Currency","Before tax","VAT 19%","Total"';
  it("brings in what was paid on invoices as money that came in, with its tax", () => {
    const f = read(`\uFEFF"Paid on",${HEAD},"Invoice date","For invoice"\r\n2026-12-31,"2026-001","Lindgren",USD,100.00,19.00,119.00,2026-12-01,""\r\n2027-01-02,"CN-0001","Lindgren",USD,-10.00,-1.90,-11.90,2026-12-01,"2026-001"\r\n2026-12-31,"2026-002","Tern",EUR,50.00,9.50,59.50,2026-12-01,""\r\n`);
    expect(f.came.map((r) => [r.date, r.amount, r.what, r.note])).toEqual([["2026-12-31", 11_900, "Lindgren", "2026-001"]]);
    // What was given back is money that went out.
    expect(f.short).toEqual(["2027-01-02 | 1190 | Lindgren | CN-0001"]);
    expect([f.from, f.why]).toEqual(["Invoices", ["Lindgren: in", "Tern: currency"]]);
  });
  it("takes neither unpaid invoices nor what others paid for spending, and says where to get the right thing", () => {
    expect(() => read(`"Date",${HEAD}\r\n2026-12-31,"2026-001","Lindgren",USD,100.00,19.00,119.00\r\n`)).toThrow("choose By payment date");
    expect(() => read('Date,Kind,What,Paid by,For,Amount,Currency,Amount as paid,Currency as paid,Rate,Note,"Me","Ana",Kept by Mini\r\n2026-12-31,Cost,"Hotel","Ana","Me, Ana",900.00,USD,,,,"",-450.00,450.00,\r\n')).toThrow("My shares in Spending");
  });
});

describe("QIF", () => {
  it("reads payments, splits and Quicken's dates, and leaves out moves between accounts", () => {
    const f = read(QIF);
    expect(f.short).toEqual([
      "2026-12-03 | 5420 | Corner Shop | Groceries | Weekly", "2026-12-14 | 6000 | Superstore | Groceries | Apples", "2026-12-14 | 4000 | Superstore | Household", "2026-12-15 | 1000 | Bad split | Fun",
    ]);
    expect(f.why).toEqual(["Move: move", "Employer: in", "Opening Balance: start"]);
    expect(leftWords(f.left)).toContain("1 row is money moved between your own accounts.");
    expect([f.from, f.signsMixed]).toEqual(["Quicken", false]);
  });
  it("makes the wider category when the exact one is not here", () => {
    const p = plan([read(QIF)]);
    expect(p.newCategories.map((c) => c.name)).toEqual(["Household"]);
    expect(p.entries.map((e) => e.cat)).toEqual(["food", "food", "c_household", "fun"]);
    expect(plan([read(QIF, { theirCategories: false })]).newCategories).toEqual([]);
  });
  it("reads a bank's plain one, with days first when the money is not dollars, or as the person says", () => {
    const text = "!Type:CCard\nD03/12/2026\nT12.00\nPShop\n^\nD04.12.26\nT3,50\nPBus\n^\n";
    expect(read(text, {}, { code: "EUR", scale: 2 }).short).toEqual(["2026-12-03 | 1200 | Shop", "2026-12-04 | 350 | Bus"]);
    expect(read(text).dayFirstUnclear).toEqual({ text: "03/12/2026", date: "2026-03-12" });
    expect(read("!Type:Bank\nD3/1'98\nT-1\nPa\n^\nD3/1/98\nT-1\nPb\n^\n").short).toEqual(["2098-03-01 | 100 | a", "1998-03-01 | 100 | b"]);
  });
});

describe("other money apps", () => {
  it("YNAB: spent and refunded, not moves, income or starting balances", () => {
    const f = read(`"Account","Flag","Date","Payee","Category Group/Category","Category Group","Category","Memo","Outflow","Inflow","Cleared"
"Visa","","12/03/2026","Corner Shop","Everyday: Groceries","Everyday","Groceries","milk",$12.50,$0.00,"Cleared"
"Visa","","12/04/2026","Shoe Shop","Everyday: Clothes","Everyday","Clothes","",$0.00,$80.00,"Cleared"
"Visa","","12/05/2026","Transfer : Checking","","","","",$0.00,$500.00,"Cleared"
"Bank","","12/05/2026","Employer","Inflow: Ready to Assign","Inflow","Ready to Assign","",$0.00,"$2,000.00","Cleared"
"Bank","","12/01/2026","Starting Balance","Inflow: Ready to Assign","Inflow","Ready to Assign","",$0.00,$10.00,"Reconciled"
"Bank","","12/06/2026","Rent","Home: Rent","Home","Rent","","$1,500.00",$0.00,"Uncleared"
`);
    expect(f.from).toBe("YNAB");
    expect(f.short).toEqual(["2026-12-03 | 1250 | Corner Shop | Groceries | milk", "2026-12-04 | +8000 | Shoe Shop | Clothes", "2026-12-06 | 150000 | Rent | Rent"]);
    expect(f.why).toEqual(["Transfer : Checking: move", "Employer: in", "Starting Balance: start"]);
    const p = plan([f]);
    expect([p.newCategories.map((c) => c.name), p.entries.map((e) => e.cat)]).toEqual([["Groceries", "Clothes"], ["c_groceries", "c_clothes", "home"]]);
  });
  it("Mint: the type says which way, and dates are month first", () => {
    const f = read(`"Date","Description","Original Description","Amount","Transaction Type","Category","Account Name","Labels","Notes"
"2/03/2026","Trader Joe's","TRADER JOE'S #123","45.10","debit","Groceries","CREDIT CARD","","party"
"2/04/2026","Paycheck","ACME PAYROLL","2000.00","credit","Paycheck","CHECKING","",""
"2/05/2026","Card payment","ONLINE PMT","300.00","debit","Credit Card Payment","CHECKING","",""
"2/06/2026","Odd","ODD","3.00","debit","Uncategorized","CHECKING","",""
`, {}, { code: "CAD", scale: 2 });
    expect(f.short).toEqual(["2026-02-03 | 4510 | Trader Joe's | Groceries | party", "2026-02-06 | 300 | Odd"]);
    expect(f.why).toEqual(["Paycheck: in", "Card payment: move"]);
    expect(f.dayFirstUnclear?.date).toBe("2026-02-03");
  });
  it("Monarch and Copilot: each has its own sign for money spent, so nothing is asked", () => {
    const monarch = read("Date,Merchant,Category,Account,Original Statement,Notes,Amount,Tags\n2026-12-03,Netflix,Entertainment,Visa,NETFLIX.COM,,-15.49,\n2026-12-04,Refund,Shopping,Visa,X,,20.00,\n2026-12-05,Visa payment,Credit Card Payment,Bank,X,,-300.00,\n");
    expect([monarch.short, monarch.why, monarch.signsMixed]).toEqual([["2026-12-03 | 1549 | Netflix | Entertainment"], ["Refund: in", "Visa payment: move"], false]);
    const copilot = read('date,name,amount,status,category,parent category,excluded,tags,type,account,account mask,note,recurring\n2026-12-03,Blue Bottle,6.5,posted,Coffee,Food,false,,regular,Visa,1234,with Sam,\n2026-12-03,Payroll,-2000,posted,,,false,,income,Bank,1,,\n2026-12-03,Move,50,posted,,,false,,internal transfer,Bank,1,,\n2026-12-03,Work trip,90,posted,Travel,,true,,regular,Visa,1,,\n');
    expect(copilot.short).toEqual(["2026-12-03 | 650 | Blue Bottle | Coffee | with Sam"]);
    expect(copilot.why).toEqual(["Payroll: in", "Move: move", "Work trip: excluded"]);
    expect(plan([copilot]).entries[0]?.cat).toBe("food");
  });
  it("Money Manager, Wallet, Spendee and Toshl", () => {
    expect(read("Date\tAccount\tCategory\tSubcategory\tNote\tUSD\tIncome/Expense\tDescription\tAmount\tCurrency\tAccount\n12/03/2026 10:11:12\tCash\tFood\tLunch\tNoodles\t8.5\tExp.\twith Bo\t8.5\tUSD\t8.5\n12/03/2026 10:11:12\tCash\tBank\t\tTo bank\t50\tTransfer-Out\t\t50\tUSD\t50\n12/13/2026 10:11:12\tCash\tFood\t\tX\t50\t???\t\t50\tUSD\t50\n")).toMatchObject({ short: ["2026-12-03 | 850 | Noodles | Food | with Bo"], why: ["To bank: move", "X: kind"] });
    const wallet = "account;category;currency;amount;ref_currency_amount;type;payment_type;payment_type_local;note;date;gps_latitude;gps_longitude;gps_accuracy_in_meters;warranty_in_month;transfer;payee;labels;envelope_id;custom_category\nCash;Groceries;USD;-20.5;-20.5;Expenses;CASH;Cash;Apples;2026-12-03 09:15:00;;;;0;false;Market;;1000;false\nCash;TRANSFER;USD;-100;-100;Expenses;TRANSFER;Transfer;;2026-12-03 09:15:00;;;;0;true;;;20001;false\nCash;Income;EUR;100;110;Income;CASH;Cash;;2026-12-03 09:15:00;;;;0;false;;;10000;false\n";
    expect(read(wallet)).toMatchObject({ from: "Wallet", short: ["2026-12-03 | 2050 | Market | Groceries | Apples"], why: ["TRANSFER: move", ": currency"] });
    expect(read('Date,Wallet,Type,Category name,Amount,Currency,Note,Labels,Author\n2026-12-03T18:30:00+00:00,Cash,Expense,Food & Drink,-12.00,USD,Beer,,Me\n').short).toEqual(["2026-12-03 | 1200 | Beer | Food & Drink"]);
    expect(read('"Date","Account","Category","Tags","Expense amount","Income amount","Currency","In main currency","Main currency","Description"\n"2026-12-03","Cash","Food","","1,012.00","0","USD","1012","USD","Party"\n').short).toEqual(["2026-12-03 | 101200 | Party | Food"]);
  });
  it("brings the categories used most when there is no room for all", () => {
    const rows = Array.from({ length: 60 }, (_, i) => `2026-12-03,Shop ${i},Cat ${i % 45},A,X,,-1,`).join("\n");
    const p = plan([read(`Date,Merchant,Category,Account,Original Statement,Notes,Amount,Tags\n${rows}\n`)]);
    expect([p.newCategories.length, p.noRoom.length]).toEqual([30, 15]);
    expect(p.newCategories.slice(0, 15).map((c) => c.name)).toEqual(Array.from({ length: 15 }, (_, i) => `Cat ${i}`));
    expect(p.entries).toHaveLength(60);
  });
  it("takes names like __proto__ as names", () => {
    const f = read("Date,Merchant,Category,Account,Original Statement,Notes,Amount,Tags\n2026-12-03,__proto__,constructor,A,X,,-1,\n2026-12-03,=1+1,<b>x</b>,A,X,,-1,\n");
    expect(plan([f]).newCategories.map((c) => c.name)).toEqual(["constructor", "<b>x</b>"]);
  });
});
