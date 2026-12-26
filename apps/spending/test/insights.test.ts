import { describe, expect, it } from "vitest";
import { type Book, type Entry, readBook } from "../src/book";
import { addMonths, isDay, monthOf } from "../src/days";
import { changeWords, dayStep, daysWith, fairly, firstPeriod, periodOf, periodsIn, periodSum, periodWords, shadeBounds, shadeOf, shopKey, shopName, shopsOf, twoMonths, twoWords, yearGrid } from "../src/insights";
import { findingWords, topFindings, unusual } from "../src/unusual";

const book: Book = readBook({ v: 1, currency: "INR", scale: 0 }, "INR"), TODAY = "2026-12-20";
let n = 0;
const e = (date: string, amount: number, what = "", cat = "food", more: Partial<Entry> = {}): Entry => ({ id: `e${++n}`, date, amount, what, cat, at: n, ...more });
const by = (...entries: Entry[]): Map<string, Entry[]> => { const m = new Map<string, Entry[]>(); for (const x of entries) m.set(monthOf(x.date), [x, ...(m.get(monthOf(x.date)) ?? [])]); return m; };
const say = (v: number): string => `₹${v}`;

describe("periods", () => {
  it("end with the month it is, and have as many months before them", () => {
    expect(periodOf("3-months", TODAY)).toEqual({ id: "3-months", months: ["2026-10", "2026-11", "2026-12"], before: ["2026-07", "2026-08", "2026-09"], running: true });
    expect(periodOf("this-year", "2026-02-10")).toEqual({ id: "this-year", months: ["2026-01", "2026-02"], before: ["2025-01", "2025-02"], running: true });
    const last = periodOf("last-year", TODAY);
    expect([last.months[0], last.months[11], last.before[0], last.running]).toEqual(["2025-01", "2025-12", "2024-01", false]);
  });
  it("are offered only where they reach something the shorter ones do not", () => {
    expect(periodsIn(["2026-12", "2026-11"], TODAY)).toEqual(["3-months", "this-year"]);
    expect(periodsIn(["2026-12", "2026-08", "2025-03"], TODAY)).toEqual(["3-months", "6-months", "this-year", "last-year"]);
    expect(periodsIn(["2026-01", "2025-12"], "2026-01-31")).toEqual(["3-months", "last-year"]);
    expect(periodsIn(["2019-01"], TODAY)).toEqual([]);
    expect(firstPeriod(["3-months", "6-months"])).toBe("6-months");
    expect(firstPeriod(["last-year"])).toBe("last-year");
  });
  it("counts the last month up to the same day in both, also where that month is shorter", () => {
    const m = by(e("2026-02-28", 5), e("2026-05-30", 10), e("2026-05-31", 20));
    expect(fairly(m, ["2026-05"], true, "2026-05-30").map((x) => x.amount)).toEqual([10]);
    expect(fairly(m, ["2026-02"], true, "2026-05-30").map((x) => x.amount)).toEqual([5]);
    expect(fairly(m, ["2026-05"], false, "2026-05-01")).toHaveLength(2);
  });
  it("compares like with like, and not at all with a time before the first entry", () => {
    const m = by(e("2026-07-01", 100), e("2026-09-10", 50), e("2026-09-25", 900), e("2026-10-01", 100), e("2026-12-01", 80), e("2026-12-28", 700, "", "travel"));
    const s = periodSum(m, periodOf("3-months", TODAY), "2026-07", book, TODAY);
    expect(s.compared).toEqual({ now: 180, before: 150 });
    expect(s.total).toBe(880);
    expect(s.months.map((x) => [x.month, x.total, x.running])).toEqual([["2026-10", 100, false], ["2026-11", 0, false], ["2026-12", 780, true]]);
    expect(s.average).toBe(50);
    // One category that is new, or gone, is compared as long as there is something from before at all.
    const travel = new Map([...m].map(([k, l]) => [k, l.filter((x) => x.cat === "travel")]));
    expect(periodSum(travel, periodOf("3-months", TODAY), "2026-07", book, TODAY, m).compared).toEqual({ now: 0, before: 0 });
    expect(periodSum(m, periodOf("3-months", TODAY), "2026-08", book, TODAY).compared).toBeNull();
    expect(periodSum(m, periodOf("6-months", TODAY), "2026-10", book, TODAY).months).toHaveLength(3);
  });
  it("gives each category its share, its months and its change, with money back taken off", () => {
    const m = by(e("2026-08-01", 40, "", "gifts"), e("2026-07-01", 100), e("2026-10-01", 300), e("2026-11-01", 100, "", "food", { back: true }), e("2026-11-02", 200, "", "home"), e("2026-11-03", 5, "", "gone-category"));
    const c = periodSum(m, periodOf("3-months", TODAY), "2026-07", book, TODAY).byCategory;
    expect(c.map((x) => [x.name, x.total, x.months, x.compared])).toEqual([
      ["Food", 200, [300, -100, 0], { now: 200, before: 100 }], ["Home", 200, [0, 200, 0], { now: 200, before: 0 }], ["Other", 5, [0, 5, 0], { now: 5, before: 0 }], ["Gifts", 0, [0, 0, 0], { now: 0, before: 40 }],
    ]);
    expect(c[0]?.share).toBe(49);
  });
  it("says it in words", () => {
    expect(periodWords("6-months", 100, 12_500, say)).toBe("₹12400 less than the six months before");
    expect(periodWords("this-year", 5, 4, say)).toBe("₹1 more than by this day last year");
    expect(periodWords("last-year", 5, 5, say)).toBe("The same as the year before");
    expect([changeWords(5, 0, say), changeWords(5, 5, say), changeWords(0, 5, say)]).toEqual(["nothing before", "the same as before", "₹5 less than before"]);
  });
});

describe("shops", () => {
  it("are one whatever the letter case, the spaces, the marks and the branch number", () => {
    for (const w of ["TESCO STORES 3021", "Tesco  Stores 4410", "tesco stores", "Tesco Stores #12", "Tesco-Stores"]) expect(shopKey(w), w).toBe("tesco stores");
    expect(shopKey("Domino’s")).toBe(shopKey("Dominos"));
    expect(shopKey("AMZN Mktp US2K4RT90")).toBe("amzn mktp");
    expect(shopKey("Café")).toBe("cafe");
  });
  it("stay apart where the name differs", () => {
    expect(shopKey("Studio 54")).not.toBe(shopKey("Studio 8"));
    expect(shopKey("Microsoft Office365")).toBe("microsoft office365");
    expect(shopKey("Tesco Fuel")).not.toBe(shopKey("Tesco"));
    expect(shopKey("कल")).not.toBe(shopKey("कील"));
    expect(shopKey("ガス")).not.toBe(shopKey("カス"));
    expect([shopName("3021"), shopKey("!!"), shopName("7 Eleven 2231")]).toEqual(["3021", "", "7 Eleven"]);
  });
  it("have their total, count and average, under the spelling used most", () => {
    const s = shopsOf([e("2026-12-03", 100, "Big Basket"), e("2026-12-02", 200, "BIG BASKET 221"), e("2026-12-01", 60, "big basket", "food", { back: true }), e("2026-11-01", 90, "Big Basket"), e("2026-11-01", 500), e("2026-11-01", 10, "Refund only", "food", { back: true })]);
    expect(s).toEqual([{ key: "big basket", name: "Big Basket", cat: "food", total: 330, count: 3, average: 130 }]);
  });
});

describe("two months", () => {
  it("both count up to today when one is not over, the largest difference first", () => {
    const t = twoMonths(by(e("2026-11-05", 100), e("2026-11-25", 999), e("2026-12-05", 130), e("2026-12-06", 300, "", "home")), "2026-11", "2026-12", book, TODAY);
    expect(t).toMatchObject({ until: 20, a: { total: 100 }, b: { total: 430 }, byCategory: [{ name: "Home", a: 0, b: 300 }, { name: "Food", a: 100, b: 130 }] });
    expect(twoWords(t, TODAY, say)).toBe("₹330 more in December than in November, both up to day 20");
  });
});

describe("a year of days", () => {
  it("sets each day in its week and weekday, also in a leap year and with weeks from Sunday", () => {
    const g = yearGrid(2024, 1);
    expect([g.days.length, g.weeks, g.days[0], g.days[365]]).toEqual([366, 53, { date: "2024-01-01", week: 0, row: 0 }, { date: "2024-12-31", week: 52, row: 1 }]);
    expect(yearGrid(2026, 1).days[0]).toMatchObject({ row: 3 });
    expect(yearGrid(2026, 7).days[0]).toMatchObject({ row: 4 });
    expect(yearGrid(2028, 7).weeks).toBe(54);
    expect(yearGrid(2026, 1).days).toHaveLength(365);
  });
  it("goes from day to day, week to week and month to month, and stays inside", () => {
    const go = (key: string, day: string) => dayStep(key, day, "2026-01-01", TODAY);
    expect([go("ArrowDown", "2026-02-28"), go("ArrowLeft", "2026-03-05"), go("PageUp", "2026-03-31"), go("PageDown", "2026-01-31")]).toEqual(["2026-03-01", "2026-02-26", "2026-02-28", "2026-02-28"]);
    expect([go("ArrowRight", "2026-12-18"), go("ArrowUp", "2026-01-01"), go("Home", "2026-05-05"), go("End", "2026-05-05"), go("a", "2026-05-05")]).toEqual(["2026-12-18", "2026-01-01", "2026-01-01", TODAY, null]);
    // Read from the right, the week before is on the right.
    expect([dayStep("ArrowRight", "2026-05-12", "2026-01-01", TODAY, true), dayStep("ArrowLeft", "2026-05-12", "2026-01-01", TODAY, true)]).toEqual(["2026-05-05", "2026-05-19"]);
  });
  it("shades in fifths of the days with spending, and in fewer where the amounts are alike", () => {
    const b = shadeBounds([10, 20, 30, 40, 50, 60, 70, 80, 90, 100, 0, -5], (v) => v);
    expect(b).toEqual([30, 50, 70, 90]);
    expect([0, -5, 10, 30, 89, 500].map((v) => shadeOf(v, b))).toEqual([0, 0, 1, 2, 4, 5]);
    expect(shadeBounds([50, 50, 50], (v) => v)).toEqual([]);
    expect(shadeBounds([], (v) => v)).toEqual([]);
    expect(daysWith([e("2026-12-02", 5), e("2026-12-01", 9), e("2026-12-02", 2, "", "food", { back: true })])).toEqual([{ date: "2026-12-01", total: 9, count: 1 }, { date: "2026-12-02", total: 3, count: 2 }]);
  });
});

describe("what stands out", () => {
  /** A year of plain months: groceries each week, lunches, a rent and a subscription. */
  const plain = (from = "2026-01", to = "2026-12"): Entry[] => {
    const out: Entry[] = [];
    for (let m = from, i = 0; m <= to; m = addMonths(m, 1), i++) {
      out.push(e(`${m}-01`, 10_000, "Rent", "home"), e(`${m}-05`, 500, "Netflix", "fun"));
      for (const [k, d] of ["03", "10", "17", "24"].entries()) if (isDay(`${m}-${d}`)) out.push(e(`${m}-${d}`, 800 + ((i + k) % 5) * 40, "Big Basket", "food"), e(`${m}-${d}`, 100 + ((i * 3 + k) % 7) * 10, ["Lunch", "Chai", "Dosa"][k % 3] ?? "", "food"));
    }
    return out.filter((x) => x.date <= TODAY);
  };
  const find = (extra: Entry[], base = plain(), id: Parameters<typeof periodOf>[0] = "6-months") => { const m = by(...base, ...extra), p = periodOf(id, TODAY); for (const k of [...p.before, ...p.months]) if (!m.has(k)) m.set(k, []); return unusual(m, p.months, [...m].filter(([, l]) => l.length).map(([k]) => k).sort()[0] ?? "", book, TODAY); };
  const words = (f: ReturnType<typeof find>) => f.map((x) => { const w = findingWords(x, TODAY, book.cash, say); return `${w.title}. ${w.why}`; });

  it("says nothing of plain months, nor with too little to go by", () => {
    expect(find([])).toEqual([]);
    expect(find([e("2026-12-10", 90_000, "Croma", "shopping")], plain("2026-11"))).toEqual([]);
    expect(unusual(new Map(), [], "2026-12", book, TODAY)).toEqual([]);
  });
  it("finds an entry far above what its shop usually is, and not one a little above", () => {
    expect(words(find([e("2026-12-12", 4200, "BIG BASKET 221")]))).toEqual(["BIG BASKET, ₹4200. On 12 December. It is usually about ₹880 there."]);
    expect(find([e("2026-12-12", 1500, "Big Basket")])).toEqual([]);
    expect(find([e("2026-12-12", 4200, "Big Basket", "food", { back: true })])).toEqual([]);
  });
  it("finds a large first entry from a shop", () => {
    const f = find([e("2026-11-12", 24_000, "Croma", "shopping")]);
    expect(f[0]).toMatchObject({ kind: "new", from: "2026-11-12", to: "2026-11-12", shop: "Croma" });
    expect(find([e("2026-11-12", 300, "Kiosk", "shopping")])).toEqual([]);
  });
  it("finds one charge that was made twice, unless that shop is like that or it was paid back", () => {
    const twice = [e("2026-12-08", 640, "Swiggy"), e("2026-12-09", 640, "SWIGGY")];
    expect(words(find(twice))).toEqual(["SWIGGY, ₹640 twice. The same amount on 8 December and on 9 December. It may have been charged more than once."]);
    expect(words(find([e("2026-12-08", 640, "Swiggy"), e("2026-12-08", 640, "Swiggy")]))[0]).toContain("The same amount twice on 8 December.");
    expect(find([...twice, e("2026-10-08", 640, "Swiggy"), e("2026-10-08", 640, "Swiggy")])).toEqual([]);
    expect(find([...twice, e("2026-12-11", 640, "Swiggy", "food", { back: true })])).toEqual([]);
    expect(find([e("2026-12-08", 640, "Swiggy"), e("2026-12-10", 640, "Swiggy")])).toEqual([]);
    expect(find([e("2026-12-08", 20, "Bus"), e("2026-12-08", 20, "Bus")])).toEqual([]);
  });
  it("finds a monthly price that rose, once", () => {
    const base = plain().map((x) => (x.what === "Netflix" && x.date >= "2026-11" ? { ...x, amount: 650 } : x));
    const f = find([], base);
    expect(words(f)).toEqual(["Netflix went up to ₹650. On 5 November. It was ₹500 each of the 10 months before."]);
    expect(f[0]).toMatchObject({ from: "2026-01-05", to: "2026-11-05" });
    expect(find([], plain().map((x) => (x.what === "Netflix" && x.date.startsWith("2026-11") ? { ...x, amount: 650 } : x)))).toEqual([]);
  });
  it("finds a category far above its usual month, but not twice for one large entry", () => {
    const many = Array.from({ length: 14 }, (_, i) => e(`2026-11-${String(i + 5).padStart(2, "0")}`, 700 + i, `Dinner ${String.fromCharCode(97 + i)}`));
    const f = find(many);
    expect(f.map((x) => [x.kind, x.name, x.from, x.to])).toEqual([["month", "Food", "2026-11-01", "2026-11-30"]]);
    expect(words(f)[0]).toMatch(/^Food, ₹\d+ in November\. The months before were usually about ₹\d+\.$/);
    expect(find([e("2026-11-12", 9000, "Big Basket")]).map((x) => x.kind)).toEqual(["far"]);
  });
  it("shows the five largest, the latest first", () => {
    const f = Array.from({ length: 7 }, (_, i) => ({ date: `2026-12-0${i + 1}`, extra: 10 - i }));
    expect(topFindings(f).map((x) => x.date)).toEqual(["2026-12-05", "2026-12-04", "2026-12-03", "2026-12-02", "2026-12-01"]);
  });
});
