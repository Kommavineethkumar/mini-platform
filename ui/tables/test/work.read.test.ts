// Plain words for a worked-out column: what each is read as, said back in the sentence, and what has to be refused.
import { beforeAll, describe, expect, it } from "vitest";
import type { FileSheet } from "../src/types";
import { nameFor, read, readWork, workWords } from "../src/work/index";
import { orders, sheetFrom } from "./workSheet";

let s: FileSheet;
beforeAll(async () => { s = await orders(); });
const said = (words: string, sheet = s): string => { const r = read(sheet, words); return r.work ? `${r.sure ? "" : "? "}${workWords(r.work, (c) => sheet.columns[c])}` : "no"; };

const TIMES = "Price times Stock", TAXED = "Amount plus 18%", LESS = "Amount minus 10%", DAYS = "the days from Ordered to Delivered", SHARE = "Amount as a percentage of the total", HIGH = "High when Amount is over $100, otherwise Low";
const MEANT: readonly (readonly [string, string])[] = [
  ["price times stock", TIMES], ["price x stock", TIMES], ["price*stock", TIMES], ["Price × Stock", TIMES], ["multiply price by stock", TIMES], ["the price multiplied by the stock please", TIMES], ["pirce times stock", TIMES], ["work out price times stock", TIMES],
  ["price times 2", "Price times 2"], ["double the price", "Price times 2"], ["price minus 5", "Price minus 5"], ["price + amount", "Price plus Amount"], ["sum of price and amount", "Price plus Amount"], ["take price from amount", "Amount minus Price"], ["difference between amount and price", "Amount minus Price"],
  ["amount divided by stock", "Amount divided by Stock"], ["amount per stock", "Amount divided by Stock"], ["price / stock", "Price divided by Stock"],
  ["10% of amount", "10% of Amount"], ["10 percent of the amount", "10% of Amount"], ["18% tax on amount", "18% of Amount"], ["half of amount", "50% of Amount"],
  ["amount plus 18% tax", TAXED], ["amount + 18%", TAXED], ["amount with 18% gst", TAXED], ["amount including 18% VAT", TAXED], ["add 18% to amount", TAXED], ["increase amount by 18%", TAXED],
  ["amount minus 10% discount", LESS], ["amount after 10% discount", LESS], ["10% off amount", LESS], ["take 10% from amount", LESS], ["amount reduced by 10%", LESS],
  ["amount times rate", "Amount times Rate"], ["amount plus rate", "Amount plus Rate"],
  ["share of amount", SHARE], ["amount as a percentage of the total", SHARE], ["percentage of total amount", SHARE], ["amount as % of total", SHARE],
  ["days between ordered and delivered", DAYS], ["how many days from ordered to delivered", DAYS], ["delivered minus ordered", DAYS], ["difference between ordered and delivered in days", DAYS],
  ["month of ordered", "the month of Ordered"], ["ordered month", "the month of Ordered"], ["month and year of ordered", "the month and year of Ordered"], ["year of delivered", "the year of Delivered"], ["weekday of ordered", "the day of the week of Ordered"], ["what day of the week ordered was", "the day of the week of Ordered"],
  ["first word of customer", "the first word of Customer"], ["last name of customer", "the last word of Customer"], ["first name from customer", "the first word of Customer"],
  ["customer and product together", "Customer and Product with a space between"], ["join customer and product with a comma", "Customer and Product with a comma between"], ["combine customer and status with a dash", "Customer and Status with a dash between"], ["customer plus product", "Customer and Product with a space between"],
  ["'High' when amount is over 100, otherwise 'Low'", HIGH], ['"High" if amount > 100 else "Low"', HIGH], ["high when amount over $100 otherwise low", HIGH], ["if amount is over 100 then High otherwise Low", HIGH],
  ["big if amount is at least 1,000 else small", "Big when Amount is at least $1,000, otherwise Small"], ["'Low' when stock is 5 or less", "Low when Stock is at most 5, otherwise nothing"], ["Late when delivered is empty", "Late when Delivered is empty, otherwise nothing"],
  ["Yes when status is paid, otherwise no", "Yes when Status is Paid, otherwise No"], ['"Follow up" when status is not paid', "Follow up when Status is not Paid, otherwise nothing"], ["'Spring' if ordered is in march 2026 otherwise 'Other'", "Spring when Ordered is from 1 Mar 2026 to 31 Mar 2026, otherwise Other"],
  // Read, but not without a word that it may be another.
  ["share of the total", `? ${SHARE}`],
];
const REFUSED: readonly (readonly [string, RegExp])[] = [
  ["=C2*D2", /in words instead of a formula/], ["SUM(C2:C9)", /in words instead/],
  ["price times stock plus 18% tax", /One step at a time/], ["High when amount is over 100 and status is paid", /One condition at a time/],
  ["price times bananas", /“bananas”/], ["hello there", /“hello” and “there”/], ["delete the price column", /“delete”/], ["sort by price", /“sort”/],
  ["customer times stock", /“Customer” holds words, and this needs numbers/], ["price times ordered", /“Ordered” holds dates/], ["month of customer", /“Customer” holds words, and this needs dates/],
  ["average price", /one figure for all the rows/], ["total amount", /one figure for all the rows/],
  ["weeks between ordered and delivered", /Only whole days/], ["amount without 18% tax", /Not sure what you mean/], ["5 plus 6", /Not sure/], ["10", /Not sure/], ["status", /Not sure/],
  ["'x' when the moon is full otherwise 'y'", /“moon”/],
];

describe("a column in plain words", () => {
  it.each(MEANT)("%s", (words, meant) => { expect(said(words)).toBe(meant); });
  it.each(REFUSED)("refuses: %s", (words, why) => { const r = read(s, words); expect([r.work, why.test(r.note ?? "") || r.note]).toEqual([null, true]); });
  it("holds what is not to be between two numbers, or is less than or equal to one", () => {
    expect(said("'Odd' when amount is not between 50 and 200")).toBe("Odd when Amount is not from $50 to $200, otherwise nothing");
    expect(said("'Low' when stock is less than or equal to 5")).toBe("Low when Stock is at most 5, otherwise nothing");
  });
  it("tells a percentage of the whole from one of another column in the same row", async () => {
    const t = await sheetFrom("Customer,Price,Tax,Total\nLin,10,2,12\nBo,20,3,23\n"), of = (words: string): string => said(words, t);
    expect(of("tax as a percentage of total")).toBe("? Tax divided by Total");
    expect(of("tax as % of price")).toBe("? Tax divided by Price");
    expect([of("tax as a percentage of total tax"), of("percentage of total tax"), of("tax as a percentage of the total of all rows")]).toEqual(Array(3).fill("Tax as a percentage of the total"));
    // There is no such figure to be had in one step, and what is close to it is not passed off as it.
    expect(said("amount as a percentage of the total for each customer")).toBe("? Amount as a percentage of the total");
    expect(said("price as a percentage of total amount")).toBe("no");
  });
  it("does not take 10% of the tax for 10% of the price, nor two halves of a name for two columns", async () => {
    const t = await sheetFrom("Price,Tax,Cost - fixed\n10,2,4\n20,3,5\n");
    for (const w of ["price minus 10% of tax", "price plus 5 percent of the tax", "10% of price plus tax"]) expect(read(t, w), w).toMatchObject({ work: null, note: expect.stringMatching(/^One step at a time/) });
    expect([said("price minus 10% tax", t), said("price plus tax of 10%", t), said("10% of tax", t)]).toEqual(["Price minus 10%", "Price plus 10%", "10% of Tax"]);
    expect([said("cost - fixed", t), said("cost - fixed plus price", t), said("price times price", t)]).toEqual(["no", "Cost - fixed plus Price", "Price times Price"]);
  });
  it("says nothing of nothing", () => { expect(read(s, "  ")).toEqual({ work: null, sure: false }); });

  it("takes the name that is typed with it", () => {
    expect([read(s, "total = price times stock").name, read(s, "price times stock, call it Order value").name, read(s, "price times stock").name]).toEqual(["Total", "Order value", undefined]);
  });
  it("goes by the table's own names before any word of its own", async () => {
    const t = await sheetFrom("Time and date,Price x 2,Total,Days,Month\n2026-01-02,4,10,3,2026-02-01\n2026-01-03,5,20,4,2026-03-01\n");
    expect([said("month of time and date", t), said("price x 2 times days", t), said("10% of total", t), said("total divided by days", t), said("month of month", t)]).toEqual(["the month of Time and date", "Price x 2 times Days", "10% of Total", "Total divided by Days", "the month of Month"]);
  });
  it("does not hang on long or odd text", () => {
    const t = performance.now();
    for (const w of ["a and ".repeat(200), "price times ".repeat(60), "'".repeat(300), "when if otherwise ".repeat(40), "%".repeat(200), "9".repeat(300)]) expect(read(s, w).work).toBeNull();
    expect(performance.now() - t).toBeLessThan(3_000);
  });
});

describe("what it is called, and what is taken from storage", () => {
  it("has a name of its own that no other column has", async () => {
    const name = (w: string, t = s) => nameFor(t, read(t, w).work as NonNullable<ReturnType<typeof read>["work"]>);
    expect([name("price times stock"), name("amount per stock"), name("first name of customer"), name("month of ordered"), name("'High' when amount is over 5 otherwise 'Low'")]).toEqual(["Total", "Amount per Stock", "First name", "Month", "High or Low"]);
    expect(name("price times stock", await sheetFrom("Price,Stock,Total\n$2,3,\n"))).toBe("Total 2");
  });
  it("takes a work back whole or not at all", () => {
    for (const [w] of MEANT) { const { work } = read(s, w); const one = work?.do === "math" ? { ...work, digits: 2 } : work; expect(readWork(JSON.parse(JSON.stringify(one)))).toEqual(one); }
    for (const bad of [null, {}, { do: "share", col: -1, digits: 1 }, { do: "math", op: "power", a: { col: 1 }, b: { col: 2 }, digits: 2 }, { do: "math", op: "plus", a: { col: 1 }, b: {}, digits: 2 }, { do: "when", col: 0, test: { is: "eval" }, say: "", other: "" }, { do: "join", a: 0, b: 1, between: 5 }]) expect(readWork(bad)).toBeNull();
  });
});
