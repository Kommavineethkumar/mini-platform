// Work with a table on the page (Labs): which columns are figures, what the pencil says, and the check of the PDF's own total,
// which must be exact when it speaks and silent when it cannot be sure. The tables go through the real table finder.
import { describe, expect, it } from "vitest";
import { tablesOnPage } from "../src/labs/tables";
import { columnLine, nextOp, numberColumns, opsOf, pencil, rowsIn, spoken, type Grid, type NumberColumn, type Op, type Range } from "../src/tablemath/columns";
import { laid, must, type Laid } from "./labs-kit";

const PAGE = { width: 600, height: 800 };
/** As the finder gives it, on page 1, well below its top. */
const found = (rows: string[][], more: Partial<Laid> = {}, at: Partial<Grid> = {}): Grid => {
  const xs = [60, 300, 420, 540], t = must(tablesOnPage(laid({ rows, xs, right: [1, 2, 3], top: 300, ...more }), PAGE)[0]);
  expect(t.rows).toEqual(rows);
  return { ...t, page: 1, nth: 1, ...at };
};
/** Straight from cells, where the finder has nothing to add. */
const grid = (rows: string[][], at: Partial<Grid> = {}): Grid => ({ rows, header: true, unsure: false, page: 1, nth: 1, box: { x: 0.1, y: 0.4, w: 0.8, h: 0.3 },
  spots: rows.map((r, i) => r.map((c, k) => (c ? { x: 0.1 + k * 0.2, y: 0.4 + i * 0.02, w: 0.1, h: 0.015 } : null))), ...at });
const column = (g: Grid, name: string): NumberColumn => must(numberColumns(g).find((c) => c.name === name));
const says = (g: Grid, name = "Amount", op: Op = "total", range: Range | null = null) => { const p = pencil(column(g, name), op, range); return `${p.figure} | ${p.note}`; };
const money = (...rows: [string, string][]) => [["Item", "Amount"], ...rows];
const RENT: [string, string][] = [["Rent", "1,200.00"], ["Heat", "64.50"], ["Water", "10.00"]];

describe("which columns are figures", () => {
  it("finds them, names them, and leaves words, codes, dates, years and counts of rows alone", () => {
    const g = grid([["No.", "Item", "Code", "Date", "Year", "Qty", "Price", "Paid"], ["1", "Alpha", "1001", "12/03/2024", "2021", "16", "$1,315.00", "yes"], ["2", "Beta", "1002", "13/03/2024", "2022", "2", "$49.50", "no"], ["3", "Gamma", "1007", "14/03/2024", "2024", "140", "$0.07", "yes"]]);
    expect(numberColumns(g).map((c) => c.name)).toEqual(["Qty", "Price"]);
  });
  it("takes a first column that only goes up for the names of the rows, and one that does not for figures", () => {
    expect(numberColumns(grid([["Dose", "Mean"], ["5", "1.20"], ["10", "3.40"], ["20", "2.10"]])).map((c) => c.name)).toEqual(["Mean"]);
    expect(numberColumns(grid([["Qty", "Item", "Price"], ["5", "a", "1.20"], ["2", "b", "3.40"], ["20", "c", "2.10"]])).map((c) => c.name)).toEqual(["Qty", "Price"]);
  });
  it("uses the marks of the whole table for a column that does not tell", () => {
    const g = grid([["Artikel", "Menge", "Betrag"], ["a", "1.234", "12,50"], ["b", "2.345", "7,25"], ["c", "3.111", "1,00"]]);
    expect(says(g, "Menge")).toBe("= 6.690 | 3 figures");
    expect(numberColumns(grid([["a", "b"], ["x", "1.234"], ["y", "2.345"], ["z", "3.111"]]))).toEqual([]);
  });
  it("reads headings over two lines, and a line of units under them", () => {
    const g = grid([["", "2024", "2023"], ["", "£000", "£000"], ["Sales", "1,200", "1,100"], ["Costs", "(400)", "(350)"], ["Rent", "(100)", "(90)"]]);
    expect(numberColumns(g).map((c) => pencil(c, "total").figure)).toEqual(["= 700", "= 660"]);
    expect(numberColumns(g).map((c) => pencil(c, "total").note)).toEqual(["3 figures", "3 figures"]);
  });
  it("adds nothing up where a sum means nothing", () => {
    const g = grid([["Item", "Share", "Unit price", "Growth %", "Paid in"], ["a", "10%", "4.00", "3", "€5"], ["b", "20%", "6.00", "4", "$6"], ["c", "31%", "9.00", "6", "€7"]]);
    expect(numberColumns(g).map((c) => opsOf(c)[0])).toEqual(["average", "average", "average", "count"]);
    expect(says(g, "Share")).toBe("≈ 20.33% | average of 3 figures");
    expect(says(g, "Paid in")).toBe("3 | figures in different currencies, not added up");
  });
});

describe("what the pencil says", () => {
  const g = grid([["Item", "Amount"], ["a", "1.10"], ["b", "~3"], ["c", "-"], ["d", "2.20"], ["e", "(0.30)"]]);
  it("turns from the total to the rest and back", () => {
    const c = column(g, "Amount"), seen: string[] = [];
    let op: Op = "total";
    for (let i = 0; i < 6; i++) { const p = pencil(c, op); seen.push(`${p.figure} | ${p.note}`); op = nextOp(c, op); }
    expect(seen).toEqual(["= 3.00 | 3 of 4 figures", "= 1.00 | average of 3 of 4 figures", "= 2.20 | highest of 3 of 4 figures", "= (0.30) | lowest of 3 of 4 figures", "3 | figures, 1 not read", "= 3.00 | 3 of 4 figures"]);
  });
  it("adds up only the cells chosen, from either end, and says when there are none", () => {
    expect(says(g, "Amount", "total", { from: 1, to: 4 })).toBe("= 3.30 | 2 of 3 figures");
    expect(says(g, "Amount", "total", { from: 5, to: 4 })).toBe("= 1.90 | 2 figures");
    expect(says(g, "Amount", "total", { from: 5, to: 5 })).toBe("= (0.30) | 1 figure");
    expect(says(g, "Amount", "total", { from: 3, to: 3 })).toBe(" | No figures here");
  });
  it("shows an average as money is written, and says when it is rounded", () => {
    const avg = (...c: string[]) => says(grid([["Item", "Amount"], ...c.map((t, i) => [`r${i}`, t])]), "Amount", "average").split(" | ")[0];
    expect(avg("$1.00", "$2.00")).toBe("= $1.50");
    expect(avg("$1", "$2")).toBe("= $1.50");
    expect(avg("$1,000", "$2,001")).toBe("≈ $1,501");
    expect(avg("$2", "$4")).toBe("= $3");
    expect(avg("1", "2")).toBe("= 1.5");
    expect(avg("1", "1", "2")).toBe("≈ 1.33");
    expect(avg("0.1234", "0.1235")).toBe("≈ 0.1235");
  });
  it("says the same to a screen reader, and in the list and the dialog", () => {
    const c = column(grid(money(...RENT, ["Total", "1,274.50"])), "Amount");
    expect(spoken(c, pencil(c, "total"))).toBe("Amount. Total 1,274.50, 3 figures, adds up.");
    expect(spoken(c, pencil(c, "average"))).toBe("Amount. Average about 424.83, 3 figures, total row left out.");
    expect(spoken(c, pencil(c, "count"))).toBe("Amount. 3 figures.");
    expect(columnLine(c)).toEqual({ name: "Amount", text: "total 1,274.50, average about 424.83, 3 figures, adds up" });
    expect(columnLine(c, true)).toEqual({ name: "Amount", text: "total 1,274.50" });
    expect(must(numberColumns(grid([["", ""], ["a", "1"], ["b", "3"], ["c", "3"]], { header: false }))[0]).name).toBe("");
  });
});

describe("the PDF's own total", () => {
  const ADDS = "= 1,274.50 | 3 figures, adds up";
  it("is left out of the sum, and ticked when it adds up", () => {
    for (const name of ["Total", "TOTAL", "Total:", "Grand total", "Total due", "Total (EUR)", "Totals", "Gesamtsumme", "Total général", "合计"]) {
      const c = column(grid(money(...RENT, [name, "1,274.50"])), "Amount");
      expect(c.check, name).toEqual({ row: 4, rounded: false, off: null });
      expect(c.left).toEqual([4]);
      expect(c.counted).toEqual([1, 2, 3]);
    }
    expect(says(found(money(...RENT, ["Total", "1,274.50"])))).toBe(ADDS);
    // In any column, with its word in any cell of the row.
    const wide = grid([["Item", "Qty", "Net", "Sum"], ["a", "2", "1.00", "2.00"], ["b", "3", "2.00", "6.00"], ["c", "1", "4.00", "4.00"], ["", "", "Total", "12.00"]]);
    expect(says(wide, "Sum")).toBe("= 12.00 | 3 figures, adds up");
    expect(says(wide, "Qty")).toBe("= 6 | 3 figures");
  });
  it("is known without a name, when it is exactly what the rest come to", () => {
    expect(says(grid(money(...RENT, ["", "1,274.50"])))).toBe(ADDS);
    expect(says(grid(money(...RENT, ["To pay", "1,274.50"])))).toBe(ADDS);
    // A few small figures can come to the last one by chance.
    expect(says(grid(money(["a", "1"], ["b", "2"], ["c", "3"], ["d", "6"])))).toBe("= 12 | 4 figures");
    expect(says(grid(money(["a", "120.00"], ["b", "120.00"])))).toBe("= 240.00 | 2 figures");
    expect(says(grid(money(["a", "100.00"], ["b", "20.00"], ["c", "120.00"])))).toBe("= 240.00 | 3 figures");
    // Unnamed and not the sum: it is left out, and nothing is said against it.
    expect(says(grid(money(...RENT, ["", "1,284.50"])))).toBe("= 1,274.50 | 3 figures, last row left out");
  });
  it("says by how much it does not add up", () => {
    expect(says(found(money(...RENT, ["Total", "1,284.50"])))).toBe("= 1,274.50 | 3 figures. The total here is 10.00 more");
    expect(says(found(money(...RENT, ["Total", "1,274.00"])))).toBe("= 1,274.50 | 3 figures. The total here is 0.50 less");
    expect(says(grid([["Item", "Amount"], ["a", "€1.200,00"], ["b", "€64,50"], ["Total", "€1.264,00"]]))).toBe("= €1.264,50 | 2 figures. The total here is €0,50 less");
    expect(says(grid(money(["a", "(120.00)"], ["b", "(30.00)"], ["Total", "(160.00)"])))).toBe("= (150.00) | 2 figures. The total here is 10.00 less");
    // A row somebody forgot is a slip too.
    expect(says(grid(money(["a", "101.10"], ["b", "57.25"], ["c", "12.40"], ["Total", "158.35"])))).toBe("= 170.75 | 3 figures. The total here is 12.40 less");
  });
  it("counts one in the last place as rounding, and says nothing for a little more", () => {
    expect(says(grid(money(["a", "33.3"], ["b", "33.3"], ["c", "33.3"], ["Total", "100.0"])))).toBe("= 99.9 | 3 figures, adds up but for rounding");
    expect(says(grid(money(["a", "1,234"], ["b", "2,345"], ["c", "3,456"], ["Total", "7,036"])))).toBe("= 7,035 | 3 figures, adds up but for rounding");
    expect(says(grid(money(["a", "10.4"], ["b", "10.4"], ["Total", "21"])))).toBe("= 20.8 | 2 figures, adds up but for rounding");
    // Six rounded rows can be three out together.
    const six: [string, string][] = ["1,234", "2,345", "3,456", "1,111", "2,222", "4,444"].map((v, i) => [`r${i}`, v]);
    expect(says(grid(money(...six, ["Total", "14,814"])))).toBe("= 14,812 | 6 figures, total row left out");
    expect(says(grid(money(...six, ["Total", "14,912"])))).toBe("= 14,812 | 6 figures. The total here is 100 more");
    // Five people and three are not nine but for rounding.
    expect(says(grid(money(["a", "5"], ["b", "3"], ["Total", "9"])))).toBe("= 8 | 2 figures, total row left out");
    // A total with cents over rows without them.
    expect(says(grid(money(["a", "$10"], ["b", "$20"], ["Total", "$30.40"])))).toBe("= $30 | 2 figures, total row left out");
  });

  const LEFT = /, (?:total|last) rows? left out$/;
  const off = (g: Grid) => { const c = column(g, "Amount"); expect(c.check).toBeNull(); return pencil(c, "total").note; };
  it("is silent about a wrong total when anything else could explain it", () => {
    const wrong = money(...RENT, ["Total", "1,284.50"]);
    expect(off(grid(wrong, { unsure: true }))).toMatch(LEFT);
    // Without a row of names the first rows may be on the page before.
    const g = { ...grid(wrong.slice(1)), header: false }, [c] = numberColumns(g);
    expect(must(c).check).toBeNull();
    expect(pencil(must(c), "total").note).toMatch(LEFT);
  });
  it.each([
    ["subtotals", money(["a", "60.00"], ["b", "40.00"], ["Subtotal", "100.00"], ["c", "20.00"], ["Total", "125.00"])],
    ["subtotals that add up", money(["a", "60.00"], ["b", "40.00"], ["Subtotal", "100.00"], ["VAT", "20.00"], ["Total", "120.00"])],
    ["several totals", money(["a", "60.00"], ["b", "40.00"], ["Net total", "100.00"], ["Gross total", "125.00"])],
    ["a discount", money(["a", "60.00"], ["b", "40.00"], ["Discount", "13.00"], ["Total", "85.00"])],
    ["a row that is taken off without saying so", money(["a", "60.00"], ["b", "40.00"], ["Paid before", "13.00"], ["Total", "87.00"])],
    ["a part of another row", money(["a", "60.00"], ["of which b", "40.00"], ["c", "12.00"], ["Total", "72.50"])],
    ["a subtotal with a name of its own", money(["Cash", "60.00"], ["Stock", "40.00"], ["Assets", "100.00"], ["Other", "7.00"], ["Total", "108.00"])],
    ["a heading that holds what is under it", money(["Assets", "100.00"], ["Cash", "60.00"], ["Stock", "40.00"], ["Other", "7.00"], ["Total", "108.00"])],
    ["a total of the last part only", money(["a", "60.00"], ["b", "41.00"], ["c", "27.00"], ["Total", "68.00"])],
    ["what was carried over", money(["Brought forward", "60.00"], ["b", "41.00"], ["Total", "161.00"])],
    ["a total far from the rows", money(["a", "60.00"], ["b", "41.00"], ["Total", "861.00"])],
    ["a total of the other sign", money(["a", "60.00"], ["b", "41.00"], ["Total", "(91.00)"])],
    ["a cell that was not read", money(["a", "60.00"], ["b", "~41"], ["c", "8.00"], ["d", "9.00"], ["Total", "118.00"])],
    ["words that only hold the word", money(["a", "60.00"], ["b", "41.00"], ["Total Gas & Power", "111.00"])],
    ["figures under the total", money(["a", "60.00"], ["b", "41.00"], ["Total", "111.00"], ["Members", "12.00"])],
    ["an average among the rows", money(["a", "60.00"], ["b", "41.00"], ["Average", "50.50"], ["Total", "111.00"])],
  ])("is silent with %s", (_what, rows) => { off(grid(rows)); });
  it("is silent when rows stand under others, or the table may go on from the page before", () => {
    const wrong = money(...RENT, ["Total", "1,284.50"]), g = grid(wrong);
    expect(column(g, "Amount").check?.off).toBeTruthy();
    const spots = must(g.spots).map((r, i) => r.map((b, k) => (b && i === 2 && k === 0 ? { ...b, x: b.x + 0.02 } : b)));
    off({ ...g, spots });
    off({ ...g, page: 2, box: { x: 0.1, y: 0.1, w: 0.8, h: 0.3 } });
    expect(column({ ...g, page: 2 }, "Amount").check?.off).toBeTruthy();
    expect(column({ ...g, page: 2, nth: 2, box: { x: 0.1, y: 0.2, w: 0.8, h: 0.3 } }, "Amount").check?.off).toBeTruthy();
    const { spots: _s, box: _b, ...bare } = g;
    off(bare);
    // What does add up is said all the same: that needs no guess.
    const right = grid(money(...RENT, ["Total", "1,274.50"]), { unsure: true, page: 3, box: { x: 0, y: 0, w: 1, h: 1 } });
    expect(says(right)).toBe(ADDS);
  });
  it("has nothing to say of percentages, and leaves their 100% out", () => {
    const g = grid([["Item", "Share"], ["a", "60%"], ["b", "30%"], ["Total", "100%"]]);
    expect(says(g, "Share", "average")).toBe("= 45% | average of 2 figures, total row left out");
    expect(column(g, "Share").check).toBeNull();
  });
  it("sets apart what stands under a total that adds up", () => {
    const c = column(grid(money(["a", "60.00"], ["b", "41.00"], ["Total", "101.00"], ["Of which tax", "12.00"])), "Amount");
    expect(pencil(c, "total")).toMatchObject({ figure: "= 101.00", note: "2 figures, adds up" });
    expect(rowsIn(c, { from: 1, to: 3 })).toEqual([1, 2]);
    expect(rowsIn(c, { from: 3, to: 3 })).toEqual([3]);
    expect(rowsIn(c, { from: 4, to: 4 })).toEqual([4]);
  });
  it("never says a sum that is not the sum of the rows it names", () => {
    // Every table made here has rows in whole cents; the claim is worked out again in cents.
    let seed = 7;
    const next = (n: number) => { seed = (seed * 48271) % 2147483647; return seed % n; };
    const cents = (n: number) => `${n < 0 ? "-" : ""}${Math.floor(Math.abs(n) / 100).toLocaleString("en-US")}.${String(Math.abs(n) % 100).padStart(2, "0")}`;
    let ticks = 0, wrongs = 0;
    for (let i = 0; i < 400; i++) {
      const v = Array.from({ length: 2 + next(9) }, () => next(500_000) - (next(6) ? 0 : 200_000)), sum = v.reduce((a, b) => a + b, 0), slip = next(2) ? 0 : next(9000) - 4500;
      const c = numberColumns(grid(money(...v.map((x, k): [string, string] => [`Row ${"abcdefghijk"[k]}`, cents(x)]), ["Total", cents(sum + slip)])))[0];
      if (!c?.check) continue;
      const { off: by, rounded } = c.check;
      if (by) { wrongs++; expect(Number(by.n) * (by.places === 2 ? 1 : 100)).toBe(slip); } else { ticks++; expect(Math.abs(slip)).toBeLessThanOrEqual(rounded ? 1 : 0); }
      expect(pencil(c, "total").bare).toBe(cents(sum).replace("-", "−"));
    }
    expect(ticks).toBeGreaterThan(100);
    expect(wrongs).toBeGreaterThan(60);
  });
});
