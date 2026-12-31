// Answers that looked right and were not, each found on a real file: they are never certain again, or they are right now.
import { describe, expect, it } from "vitest";
import { answer, fits, read, say, showNumber } from "../src/ask";
import type { Sheet } from "../src/types";
import { openTable } from "../src/file";
import { NOW } from "./askOn";
import { contacts, date, money, number, sheetOf, yesno } from "./askSheet";

const said = (sheet: Sheet, words: string): string => { const { question } = read(sheet, words, NOW); return question ? say(sheet, question).map((p) => p.text).join("") : ""; };
const csv = async (text: string): Promise<Sheet> => (await openTable(new TextEncoder().encode(text), "a.csv")).sheet(0);

describe("a column of money without figures", () => {
  // Every cell of Total is a formula that nothing has worked out yet.
  const sheet = sheetOf(["Region", number("Quantity"), money("Unit price"), "Total"], [["North", "2", "$5.00", ""], ["South", "3", "$4.00", ""], ["North", "1", "$9.00", ""]]);
  it.each(["total total by region", "total by region", "total sum by region"])("%s: names the word instead of adding up something else", (words) => {
    const got = read(sheet, words, NOW);
    expect(got.sure).toBe(false);
    expect(got.missed).toEqual(["total"]);
  });
  it.each(["how much by region", "the 2 biggest", "average by region"])("%s: is not certain", (words) => { expect(read(sheet, words, NOW).sure).toBe(false); });
  it("still reads what names its column", () => { expect(read(sheet, "quantity by region", NOW)).toMatchObject({ sure: true, question: { measure: { of: "sum", column: 1 } } }); });
});

describe("money in and money out in one column", () => {
  const rows = [["2026-01-03", "Rent", "Housing", "-900.00"], ["2026-01-04", "Lidl", "Groceries", "-40.10"], ["2026-01-28", "Salary", "Income", "2000.00"], ["2026-02-03", "Rent", "Housing", "-900.00"], ["2026-02-09", "Lidl", "Groceries", "-15.50"], ["2026-02-11", "Tesco", "Groceries", "-60.00"]];
  const sheet = sheetOf([date("Date"), "Description", "Category", number("Amount", 2)], rows);
  it("is certain once only money that went out is kept, and the most is what lies lowest", () => {
    expect(read(sheet, "how much did I spend on groceries each month", NOW).sure).toBe(true);
    expect(said(sheet, "how much did I spend on groceries each month")).toBe("Add up Amount for each month of Date, only where Category is Groceries");
    const most = read(sheet, "which month did I spend the most on groceries", NOW);
    expect(most.sure).toBe(true);
    expect(most.question && answer(sheet, most.question).groups[0]?.label).toBe("Feb 2026");
    const big = read(sheet, "2 most expensive groceries", NOW).question;
    expect(big && answer(sheet, big).rows).toEqual([5, 1]);
  });
  it("otherwise takes what lies below nought, and names the word", () => {
    const got = read(sheet, "spending by category", NOW);
    expect(got).toMatchObject({ sure: false, missed: ["spending"] });
    expect(said(sheet, "spending by category")).toBe("Add up Amount for each Category, only where Amount is under 0, lowest first");
    expect(read(sheet, "3 biggest expenses", NOW)).toMatchObject({ sure: false, missed: ["expenses"] });
    expect(said(sheet, "3 biggest expenses")).toBe("Show the 3 rows with the lowest Amount among those where Amount is under 0");
  });
  it("does not say more of figures below nought, where it would be heard as more spent", () => {
    const { question } = read(sheet, "total groceries in january vs february", NOW), a = question && answer(sheet, question);
    expect(a?.groups.map((g) => g.shown)).toEqual(["−40.1", "−75.5"]);
    expect(a?.change).toMatchObject({ shown: "35.4 lower", words: "Feb 2026 is 35.4 lower than Jan 2026." });
  });
  it("leaves alone what does not speak of spending, and a list of costs with a refund in it", () => {
    expect(read(sheet, "total amount by month", NOW).sure).toBe(true);
    const costs = sheetOf(["What", money("Cost")], [["Bread", "$4.00"], ["Train", "$30.00"], ["Refund", "-$12.00"]]);
    expect(read(costs, "how much did we spend", NOW).sure).toBe(false);
    expect(said(costs, "how much did we spend")).toBe("Add up Cost");
  });
});

describe("the words that are named as not understood", () => {
  it("are the ones the table does not know, not the small ones round them", () => {
    const jobs = sheetOf(["Job", money("Profit")], [["Job 1", "$4.00"], ["Job 2", "$5.00"]]);
    expect(read(jobs, "jobs where the job is zebra", NOW).missed).toEqual(["zebra"]);
    expect(read(contacts(), "contacts where the city is atlantis", NOW).missed).toEqual(["atlantis"]);
  });
});

describe("how figures are written", () => {
  it("keeps to the decimals most cells have", async () => {
    const sheet = await csv("Day,Amount,Pieces\n1,959.90,3\n2,17.25,4\n3,647.71,2\n"), [, amount, pieces] = sheet.columns;
    if (!amount || !pieces) throw new Error("columns");
    expect([showNumber(amount, 959.9), showNumber(amount, 17100), showNumber(amount, 647.71)]).toEqual(["959.90", "17,100.00", "647.71"]);
    expect(showNumber(pieces, 9)).toBe("9");
    const few = await csv("Kilos\n1\n2\n2.5\n4\n");
    expect(few.columns[0] && showNumber(few.columns[0], 7)).toBe("7");
  });
});

describe("months nothing happened in", () => {
  const sheet = sheetOf([date("Date"), money("Amount")], [["2026-01-03", "$5.00"], ["2026-03-03", "$1.00"]]);
  it("have the least", () => {
    const { question } = read(sheet, "which month had the least amount", NOW);
    expect(question && answer(sheet, question).groups.map((g) => [g.label, g.shown])).toEqual([["Feb 2026", "$0.00"], ["Mar 2026", "$1.00"], ["Jan 2026", "$5.00"]]);
  });
});

describe("times in words", () => {
  const sheet = sheetOf([date("Date"), money("Amount")], [["2025-11-03", "$5.00"], ["2025-12-03", "$1.00"], ["2026-01-02", "$2.00"], ["2026-11-03", "$2.00"], ["2026-12-03", "$2.00"]]), sum = { of: "sum", column: 1 } as const, d = (iso: string): number => Date.parse(`${iso}T00:00:00Z`);
  it.each([
    ["in Mar 2026", "2026-03-01", "2026-04-01"], ["in Q1 2026", "2026-01-01", "2026-04-01"], ["in 2026", "2026-01-01", "2027-01-01"], ["in the week of 2 Mar 2026", "2026-03-02", "2026-03-09"], ["on 2 Mar 2026", "2026-03-02", "2026-03-03"], ["from 2 Mar 2026 to 4 Mar 2026", "2026-03-02", "2026-03-05"],
  ])("%s", (words, from, to) => {
    const at = { column: 0, from: d(from), to: d(to) - 1 };
    const text = (is: "between" | "outside"): string => say(sheet, { measure: sum, only: [{ ...at, is }] }).map((p) => p.text).join("");
    expect(text("between")).toBe(`Add up Amount, only ${words}`);
    expect(text("outside")).toBe(`Add up Amount, only where Date is not ${words}`);
    // What it says, it reads.
    for (const is of ["between", "outside"] as const) { const back = read(sheet, text(is), NOW); if (back.sure) expect(back.question?.only).toEqual([{ ...at, is }]); }
  });
  it("lets the year of one month go for the other", () => {
    expect(said(sheet, "total amount november vs december 2026")).toBe("Add up Amount, comparing Nov 2026 with Dec 2026");
    expect(said(sheet, "total amount january 2026 against december")).toBe("Add up Amount, comparing Dec 2025 with Jan 2026");
    expect(read(sheet, "total amount november vs december 2026", NOW).sure).toBe(true);
  });
});

it("takes the biggest order for a row, and an order total for its column", () => {
  const sheet = sheetOf(["Order no", date("Date"), number("Quantity"), money("Total")], [["SO-1", "2026-03-01", "2", "$5.00"], ["SO-2", "2026-03-02", "9", "$3.00"], ["SO-3", "2026-04-02", "1", "$8.00"]]);
  expect(said(sheet, "biggest order in march")).toBe("Show the row with the highest Total among those in Mar 2026");
  expect(read(sheet, "biggest order in march", NOW).sure).toBe(true);
  expect(read(sheet, "average order total", NOW)).toMatchObject({ sure: true, question: { measure: { of: "average", column: 3 }, only: [] } });
});
it("never hides a group that was asked for by name among everything else", () => {
  const sheet = sheetOf(["Who", money("Amount")], [["Ann", "$9.00"], ["Bo", "$5.00"], ["Cy", "$3.00"], ["Di", "$1.00"]]);
  const q = fits(sheet, { measure: { of: "sum", column: 1 }, by: { column: 0 }, only: [], share: true, mark: ["Cy"], top: 1 }), a = q && answer(sheet, q);
  expect(a?.groups.map((g) => [g.label, g.partShown, g.marked, g.rest])).toEqual([["Ann", "50%", undefined, undefined], ["Cy", "17%", true, undefined], ["Everything else", "33%", undefined, true]]);
});
it("reads a limit on what groups come to when it is said to be of the total", () => {
  const sheet = sheetOf(["Category", money("Actual")], [["Food", "$900.00"], ["Food", "$300.00"], ["Travel", "$80.00"]]);
  expect(read(sheet, "categories with actual over 1000 in total", NOW)).toMatchObject({ sure: true, question: { by: { column: 0 }, groupsWhere: { from: 1000.01 } } });
});

describe("orders with a number of their own", () => {
  // The file reader sees that Order only numbers the rows, so it is not added up.
  const rows = [["1001", "2026-01-05", "S-01", "Leeds", "145.00", "No"], ["1002", "2026-01-09", "S-02", "York", "79.00", "Yes"], ["1003", "2026-02-02", "S-01", "Leeds", "610.00", "No"], ["1004", "2026-02-20", "S-02", "York", "574.00", "Yes"], ["1005", "2026-03-03", "S-01", "Leeds", "820.00", "Yes"]];
  const sheet = sheetOf([{ name: "Order", kind: "number", adds: false }, date("Date"), "Supplier", "Town", number("Amount", 2), yesno("Paid")], rows);
  it.each([
    ["orders over 500", "Count the rows, only where Amount is over 500"], ["orders over 500 not paid", "Count the rows, only where Amount is over 500 and Paid is no"],
    ["orders under 100", "Count the rows, only where Amount is under 100"], ["orders between 500 and 700", "Count the rows, only where Amount is from 500 to 700"],
    // No amount reaches that far, and the numbers do.
    ["orders over 1003", "Count the rows, only where Order is 1004 or more"], ["orders 1002 to 1004", "Count the rows, only where Order is from 1002 to 1004"], ["order 1003", "Count the rows, only where Order is 1003"],
  ])("%s", (words, meant) => { expect(said(sheet, words)).toBe(meant); });
  it("knows orders for its rows, and does not call the word strange", () => {
    expect(read(sheet, "unpaid orders from leeds", NOW)).toMatchObject({ sure: true, missed: [], question: { measure: { of: "rows" } } });
    expect(said(sheet, "unpaid orders from leeds")).toBe("Count the rows, only where Paid is no and Town is Leeds");
  });
  it("takes the biggest supplier for the one with the most to its name, as a guess that says so", () => {
    for (const words of ["biggest supplier", "who is our largest supplier"]) { expect(said(sheet, words)).toBe("Add up Amount for each Supplier, highest first"); expect(read(sheet, words, NOW)).toMatchObject({ sure: false, missed: [] }); }
    expect(said(sheet, "smallest town")).toBe("Add up Amount for each Town, lowest first");
    expect(said(sheet, "biggest order")).toBe("Show the row with the highest Amount");
    expect(said(sheet, "the 2 biggest orders")).toBe("Show the 2 rows with the highest Amount");
    expect(said(sheet, "3 biggest orders in leeds")).toBe("Show the 3 rows with the highest Amount among those where Town is Leeds");
    expect(said(sheet, "latest order")).toBe("Show the row with the latest Date");
    expect(said(sheet, "cheapest order")).toBe("Show the row with the lowest Amount");
  });
  it("draws groups when asked for a chart, and names the kind it does not draw", () => {
    for (const words of ["amount by month as a chart", "chart of amount by month", "bar chart of amount by month"]) expect(read(sheet, words, NOW)).toMatchObject({ sure: true, question: { by: { column: 1, every: "month" } } });
    expect(read(sheet, "pie chart of amount by town", NOW)).toMatchObject({ sure: false, missed: ["pie"] });
  });
});

describe("short lists of everyday tables", () => {
  it("counts invoices and never adds up their numbers", async () => {
    const sheet = await csv("Invoice,Client,Issued,Total,Status\n301,Acme,2026-02-01,$400.00,Paid\n302,Birch,2026-02-12,$950.00,Overdue\n303,Acme,2026-03-02,$120.00,Paid\n304,Cedar,2026-03-20,$2300.00,Overdue\n305,Birch,2026-04-05,$640.00,Sent\n");
    for (const [words, meant] of [["how many invoices are overdue", "Count the rows, only where Status is Overdue"], ["invoices for acme", "Count the rows, only where Client is Acme"], ["biggest invoice", "Show the row with the highest Total"], ["latest invoice", "Show the row with the latest Issued"]]) {
      expect(said(sheet, words)).toBe(meant);
      expect(read(sheet, words, NOW).sure).toBe(true);
    }
    expect(said(sheet, "invoices over 500")).toBe("Count the rows, only where Total is over $500");
    expect(read(sheet, "clients with overdue invoices", NOW)).toMatchObject({ sure: false, missed: [], question: { measure: { of: "different", column: 1 } } });
  });
  it("goes by the marks for who is best and who is below 50", async () => {
    const sheet = await csv("Student,Subject,Mark,Absent\nAsha,Maths,88,1\nAsha,Science,91,0\nBen,Maths,54,4\nBen,Science,61,2\nDev,Maths,39,6\nDev,Science,47,3\n");
    for (const [words, meant] of [["best student", "Average of Mark for each Student, highest first"], ["worst subject", "Average of Mark for each Subject, lowest first"], ["best student by absent", "Add up Absent for each Student, highest first"], ["students below 50", "Count the different values of Student, only where Mark is 49 or less"]]) {
      expect(said(sheet, words)).toBe(meant);
      expect(read(sheet, words, NOW)).toMatchObject({ sure: false, missed: [] });
    }
  });
  it("knows what is out of stock", async () => {
    const sheet = await csv("Product,Category,In stock,Price\nTrowel,Tools,12,$8.50\nSpade,Tools,3,$24.00\nCompost,Soil,0,$6.75\nGrit,Soil,22,$4.20\n");
    for (const words of ["out of stock", "what is out of stock", "how many products are out of stock"]) expect(said(sheet, words)).toBe("Count the rows, only where In stock is 0 or less");
    expect(read(sheet, "products in tools", NOW)).toMatchObject({ sure: true, question: { measure: { of: "rows" } } });
  });
});

describe("a status that says Paid", () => {
  const sheet = sheetOf(["Name", number("Amount"), "Status"], [["Ravi", "500", "Paid"], ["Asha", "100", "Unpaid"], ["Om", "50", "Cancelled"], ["Ravi", "20", "Paid"], ["Asha", "30", "Unpaid"]]);
  it.each([
    ["how many are not paid", "Count the rows, only where Status is not Paid"], ["total not paid", "Add up Amount, only where Status is not Paid"],
    ["how many are paid", "Count the rows, only where Status is Paid"], ["how much was paid", "Add up Amount, only where Status is Paid"],
  ])("%s", (words, meant) => { expect([said(sheet, words), read(sheet, words, NOW).missed]).toEqual([meant, []]); });
});
