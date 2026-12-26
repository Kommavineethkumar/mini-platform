// @vitest-environment happy-dom
// The answers that are more than one figure for each of something: what leads, what stands beside it, and that every word can be pressed.
import { render } from "preact";
import { act } from "preact/test-utils";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { answer } from "../src/ask";
import type { Question, Sheet } from "../src/types";
import { AnswerView, answerTable, answerTitle, headline, Sentence } from "../src/view";
import { sheetOf } from "./viewSheet";

let root: HTMLDivElement;
beforeEach(() => { root = document.createElement("div"); document.body.append(root); });
afterEach(() => { act(() => render(null, root)); root.remove(); document.querySelectorAll(".mini-menu, .mini-menu-backdrop").forEach((e) => { e.remove(); }); });
const press = (el: Element | null | undefined) => act(() => { (el as HTMLElement)?.click(); });
const button = (words: string, from: ParentNode = document) => [...from.querySelectorAll<HTMLElement>("button")].find((b) => b.textContent === words || b.getAttribute("aria-label") === words);
const wait = () => act(async () => { await new Promise((r) => setTimeout(r, 30)); });

const money = { look: { prefix: "$", suffix: "", decimals: 2, percent: false } };
const spent = (): Sheet => sheetOf([["What", "text"], ["Person", "text"], ["Date", "date"], ["Amount", "number", money], ["Paid", "yesno"]], [
  ["Hotel", "Lin", "2026-01-10", "$100.00", "Yes"], ["Lunch", "Sam", "2026-01-12", "$20.00", "No"], ["Train", "Lin", "2026-03-02", "$50.00", "Yes"],
  ["Lunch", "Ada", "2026-03-06", "$20.00", "Yes"], ["Dinner", "Sam", "2026-04-04", "$10.00", "No"],
]);
const sum = { of: "sum", column: 3 } as const, rows = { of: "rows" } as const, NOW = new Date(2026, 3, 20, 12).getTime(), d = (iso: string): number => Date.parse(`${iso}T00:00:00Z`);
const show = (q: Question, more: { sheet?: Sheet; chosen?: number | "all" | null } = {}) => {
  const onChoose = vi.fn(), onRow = vi.fn(), sheet = more.sheet ?? spent();
  act(() => render(<AnswerView sheet={sheet} answer={answer(sheet, q)} chosen={more.chosen ?? null} onChoose={onChoose} onRow={onRow} now={NOW} />, root));
  return { onChoose, onRow };
};
const text = (css: string): string[] => [...root.querySelectorAll(css)].map((e) => e.textContent ?? "");
const lead = (): string[] => [".tb-title", ".tb-big", ".tb-from"].map((c) => root.querySelector(`.tb-figure ${c}`)?.textContent ?? "");
const bars = (): string[] => [...root.querySelectorAll(".tb-bar")].map((b) => b.getAttribute("aria-label") ?? "");
const compare: Question = { measure: sum, only: [], compare: { column: 2, of: [{ from: d("2026-03-01"), to: d("2026-04-01") - 1 }, { from: d("2026-04-01"), to: d("2026-05-01") - 1 }] } };

describe("shares", () => {
  const share: Question = { measure: sum, by: { column: 1 }, only: [], share: true };
  it("stand beside the figures", () => {
    show(share);
    expect(bars()).toEqual(["Lin: 75%, $150.00, 2 rows", "Sam: 15%, $30.00, 2 rows", "Ada: 10%, $20.00, 1 row"]);
    expect(lead().slice(0, 2)).toEqual(["Amount added up", "$200.00"]);
  });
  it("lead with the one that was asked about, and a press shows its rows", () => {
    const { onChoose } = show({ ...share, mark: ["Sam"] });
    expect(lead()).toEqual(["Sam, as a share of Amount", "15%", "$30.00 of $200.00"]);
    expect(text(".tb-bar.marked .tb-bar-l")).toEqual(["Sam"]);
    press(root.querySelector(".tb-figure"));
    expect(onChoose).toHaveBeenLastCalledWith(1);
    show({ ...share, mark: ["Sam", "Ada"] });
    expect(lead()).toEqual(["Sam and Ada, as a share of Amount", "25%", "$50.00 of $200.00"]);
    show({ measure: rows, by: { column: 4 }, only: [], share: true, mark: ["No"] });
    expect(lead()).toEqual(["Paid is no, as a share of the rows", "40%", "2 of 5 rows"]);
  });
  it("never keep the one asked about behind Show all", () => {
    const sheet = sheetOf([["Name", "text"]], Array.from({ length: 30 }, (_, i) => [`name ${i + 10}`]));
    show({ measure: rows, by: { column: 0 }, only: [], order: "own", share: true, mark: ["name 35"] }, { sheet });
    expect(bars()).toHaveLength(13);
    expect(bars().at(-1)).toBe("name 35: 3%, 1, 1 row");
  });
  it("say why there are none", () => {
    show({ ...share, mark: ["Lin"] }, { sheet: sheetOf([["What", "text"], ["Person", "text"], ["Date", "date"], ["Amount", "number", money]], [["a", "Lin", "", "$5.00"], ["b", "Sam", "", "-$3.00"]]) });
    expect(root.querySelector(".tb-left")?.textContent).toContain("below zero and others above it");
    expect(lead().slice(0, 2)).toEqual(["Amount added up", "$2.00"]);
  });
});

describe("the few rows at the top", () => {
  const pick: Question = { measure: rows, only: [], pick: { column: 3, down: true, top: 3 } };
  it("are the answer themselves, in their order, and each goes to its row", () => {
    const { onRow } = show(pick);
    expect(root.querySelector(".tb-big")).toBeNull();
    expect(text(".tb-told-t")).toEqual(["Hotel", "Train", "Lunch"]);
    expect(text(".tb-told-v")).toEqual(["$100.00", "$50.00", "$20.00"]);
    expect(text(".tb-told-m")[0]).toBe("2026-01-10 · Lin");
    expect(text(".tb-left")).toEqual(["1 more row has $20.00 too, and is not among these."]);
    press(root.querySelectorAll(".tb-told")[1]);
    expect(onRow).toHaveBeenLastCalledWith(2);
  });
  it("say when there are fewer than were asked for", () => {
    show({ ...pick, only: [{ column: 1, is: "any", values: ["Lin"] }], pick: { column: 3, down: false, top: 5 } });
    expect(text(".tb-told-t")).toEqual(["Train", "Hotel"]);
    expect(text(".tb-left")).toEqual(["Only 2 rows have a figure in Amount and fit the conditions, so there are no more to show."]);
  });
  it("stand under a figure that is worked out from them", () => {
    show({ ...pick, measure: sum, pick: { column: 3, down: true, top: 2 } });
    expect(lead()).toEqual(["Amount added up", "$150.00", "from 2 of 5 rows"]);
    expect(text(".tb-told-t")).toEqual(["Hotel", "Train"]);
  });
  it("are taken along as rows", () => {
    const sheet = spent(), a = answer(sheet, { ...pick, pick: { column: 3, down: true, top: 1 } });
    expect(answerTable(sheet, a, false)).toEqual([["What", "Person", "Date", "Amount", "Paid"], ["Hotel", "Lin", "2026-01-10", "$100.00", "Yes"]]);
    expect(answerTitle(sheet, answer(sheet, pick))).toBe("the 3 rows with the highest Amount");
  });
});

describe("a limit on the groups", () => {
  it("leads with how many of them there are, not with a total that covers the others too", () => {
    show({ measure: sum, by: { column: 1 }, only: [], groupsWhere: { from: 25 } });
    expect(lead()).toEqual(["People with results of $25 or more", "2 of 3", "from 4 of 5 rows"]);
    expect(root.querySelector("button.tb-figure")).toBeNull();
    const sheet = spent();
    expect(answerTable(sheet, answer(sheet, { measure: sum, by: { column: 1 }, only: [], groupsWhere: { from: 25 } }))).toEqual([["Person", "Amount added up"], ["Lin", "$150.00"], ["Sam", "$30.00"]]);
  });
});

describe("two periods", () => {
  it("lead with how far they lie apart, and stand side by side", () => {
    const { onChoose } = show(compare);
    expect(lead()).toEqual(["Amount added up", "$60.00 less", "Apr 2026 against Mar 2026, 86% less"]);
    expect([...root.querySelectorAll(".tb-side")].map((b) => b.getAttribute("aria-label"))).toEqual(["Mar 2026: $70.00, 2 rows", "Apr 2026: $10.00, 1 row"]);
    expect(text(".tb-left")).toEqual(["Apr 2026 is not over yet."]);
    press(root.querySelectorAll(".tb-side")[1]);
    expect(onChoose).toHaveBeenLastCalledWith(1);
    const sheet = spent();
    expect(headline(sheet, answer(sheet, compare), Date.UTC(2026, 6, 1)).lines).toEqual([]);
  });
  it("are not called the same when neither has a row", () => {
    show({ ...compare, compare: { column: 2, of: [{ from: d("2027-03-01"), to: d("2027-04-01") - 1 }, { from: d("2027-04-01"), to: d("2027-05-01") - 1 }] } });
    expect(lead().slice(1)).toEqual(["$0.00", "There are no rows in Mar 2027 or Apr 2027"]);
  });
  it("are both taken along, with the change as a figure", () => {
    const sheet = spent(), a = answer(sheet, compare);
    for (const together of [true, false]) expect(answerTable(sheet, a, together)).toEqual([["Date", "Amount added up"], ["Mar 2026", "$70.00"], ["Apr 2026", "$10.00"], ["Change", "-$60.00"]]);
    expect(answerTitle(sheet, a)).toBe("Amount added up, Mar 2026 and Apr 2026");
  });
});

describe("an average over groups", () => {
  it("leads, says over how many, and counts the month nothing happened in", () => {
    show({ measure: sum, by: { column: 2, every: "month" }, only: [], mean: true });
    expect(lead()).toEqual(["Amount added up, on average for each month", "$50.00", "over 4 months"]);
    expect(root.querySelector(".tb-mean")).toBeTruthy();
    expect(text(".tb-left")).toEqual(["Apr 2026 is not over yet."]);
  });
  it("says which rows are in none of them", () => {
    show({ measure: rows, by: { column: 1 }, only: [], mean: true }, { sheet: sheetOf([["What", "text"], ["Person", "text"]], [["a", "Lin"], ["b", "Lin"], ["c", ""]]) });
    expect(lead().slice(1)).toEqual(["2", "over 1 person"]);
    expect(text(".tb-left")).toEqual(["1 row has no Person to go by, so it is not in this average."]);
  });
});

describe("days of the week and the month with the least", () => {
  it("are a list, never a line that runs on from Sunday to Monday", () => {
    show({ measure: sum, by: { column: 2, every: "weekday" }, only: [] });
    expect(root.querySelector(".tb-plot")).toBeNull();
    expect(bars()).toHaveLength(7);
  });
  it("says that a month without rows counts as nothing", () => {
    show({ measure: sum, by: { column: 2, every: "month" }, only: [], order: "least" });
    expect(bars()[0]).toBe("Feb 2026: $0.00, 0 rows");
    expect(root.querySelector(".tb-left")?.textContent).toBe("1 month has no rows here, and counts as nothing.");
  });
});

// ------------------------------------------------------------------ the words behind them
const sentence = (q: Question, sheet: Sheet = spent()) => { const onChange = vi.fn((n: Question) => act(() => render(<Sentence sheet={sheet} question={n} onChange={onChange} />, root))); act(() => render(<Sentence sheet={sheet} question={q} onChange={onChange} />, root)); return onChange; };
const options = (): string[] => [...document.querySelectorAll('.mini-menu:not([data-exit]) [role="option"] .t')].map((o) => o.firstChild?.textContent ?? "");
const pick = (words: string) => press([...document.querySelectorAll<HTMLElement>('.mini-menu:not([data-exit]) [role="option"]')].find((o) => o.querySelector(".t")?.firstChild?.textContent === words));
const word = (words: string) => { const b = button(words, root); if (!b) throw new Error(`no word ${words} in ${root.textContent}`); press(b); };

describe("every word can be pressed", () => {
  it("a share, back to the plain figures", () => {
    const onChange = sentence({ measure: sum, by: { column: 1 }, only: [], share: true, mark: ["Lin"] });
    word("Share of the total"); pick("Add up");
    expect(onChange).toHaveBeenLastCalledWith({ measure: sum, by: { column: 1 }, only: [] });
  });
  it("which one stands out", async () => {
    const onChange = sentence({ measure: sum, by: { column: 1 }, only: [], share: true, mark: ["Lin"] });
    word("Lin"); await wait();
    const tick = (name: string) => press([...document.querySelectorAll<HTMLElement>(".tb-tick")].find((t) => t.querySelector(".tb-tick-t")?.textContent === name)?.querySelector("input"));
    tick("Sam");
    expect(onChange.mock.lastCall?.[0].mark).toEqual(["Lin", "Sam"]);
    tick("Lin"); tick("Sam");
    expect(onChange.mock.lastCall?.[0]).toEqual({ measure: sum, by: { column: 1 }, only: [], share: true });
  });
  it("how many rows, highest or lowest, and by which column", () => {
    const onChange = sentence({ measure: rows, only: [], pick: { column: 3, down: true, top: 5 } });
    word("5");
    expect(options()).toEqual(["Only one row", "3 rows", "5 rows", "10 rows", "20 rows"]);
    pick("10 rows");
    word("highest Amount"); pick("Lowest Amount");
    word("lowest Amount"); pick("Date");
    expect(onChange).toHaveBeenLastCalledWith({ measure: rows, only: [], pick: { column: 2, down: false, top: 10 } });
    word("earliest Date"); pick("Every row");
    expect(onChange).toHaveBeenLastCalledWith({ measure: rows, only: [] });
  });
  it("the limit, with the number as it was said", async () => {
    const onChange = sentence({ measure: sum, by: { column: 1 }, only: [], groupsWhere: { from: 25.01 } });
    word("results over $25"); await wait();
    const from = document.querySelector<HTMLInputElement>('.tb-range input[type="number"]') as HTMLInputElement;
    expect([document.querySelector(".tb-range label")?.textContent, from.value]).toEqual(["Over", "25"]);
    act(() => { from.value = "40"; from.dispatchEvent(new Event("input", { bubbles: true })); });
    expect(onChange.mock.lastCall?.[0].groupsWhere).toEqual({ from: 40.01 });
    press(button("Keep every result"));
    expect(onChange.mock.lastCall?.[0]).toEqual({ measure: sum, by: { column: 1 }, only: [] });
  });
  it("each of two periods, the earlier one always first, or every month", () => {
    const onChange = sentence(compare);
    word("Apr 2026");
    expect(options()).toEqual(["Apr 2026", "Jan 2026", "Every month, not only two", "Do not compare"]);
    pick("Jan 2026");
    expect(onChange.mock.lastCall?.[0].compare?.of.map((p) => new Date(p.from).getUTCMonth())).toEqual([0, 2]);
    word("Mar 2026"); pick("Every month, not only two");
    expect(onChange).toHaveBeenLastCalledWith({ measure: sum, only: [], by: { column: 2, every: "month" } });
  });
  it("an average, back to each month", () => {
    const onChange = sentence({ measure: sum, by: { column: 2, every: "month" }, only: [], mean: true });
    word("On average"); pick("Only what each month comes to");
    expect(onChange.mock.lastCall?.[0].mean).toBeUndefined();
  });
  it("days of the week, another column from there, and the latest first", () => {
    const onChange = sentence({ measure: sum, by: { column: 2, every: "month" }, only: [] });
    word("Order"); pick("Latest first");
    expect(onChange.mock.lastCall?.[0].order).toBe("latest");
    word("month"); pick("Day of the week");
    // What has no latest is not put latest first.
    expect(onChange).toHaveBeenLastCalledWith({ measure: sum, by: { column: 2, every: "weekday" }, only: [] });
    word("day of the week"); pick("For each of something else…"); pick("Person");
    expect(onChange).toHaveBeenLastCalledWith({ measure: sum, by: { column: 1 }, only: [] });
  });
  it("and what no longer fits a changed word goes with it", () => {
    const onChange = sentence({ measure: sum, by: { column: 1 }, only: [], mean: true });
    word("sum of"); pick("Highest");
    expect(onChange).toHaveBeenLastCalledWith({ measure: { of: "highest", column: 3 }, by: { column: 1 }, only: [] });
  });
});

it("offers other ways to look at groups in one quiet place, and only those that apply", () => {
  const onChange = sentence({ measure: sum, by: { column: 2, every: "month" }, only: [] });
  word("Show as…");
  expect(options()).toEqual(["As parts of the whole", "Average for each month", "The last two months side by side"]);
  pick("The last two months side by side");
  expect(onChange).toHaveBeenLastCalledWith(compare);
  expect(button("Show as…", root)).toBeUndefined();
  sentence({ measure: { of: "highest", column: 3 }, by: { column: 1 }, only: [] });
  expect(button("Show as…", root)).toBeUndefined();
});

it("turns a range round, and keeps days of the week instead", async () => {
  const march = { column: 2, is: "between", from: d("2026-03-01"), to: d("2026-04-01") - 1 } as const, onChange = sentence({ measure: sum, only: [march] });
  word("in Mar 2026"); await wait();
  press(button("Not in this range instead"));
  expect(onChange.mock.lastCall?.[0].only).toEqual([{ ...march, is: "outside" }]);
  press(button("Saturday")); press(button("Sunday"));
  expect(onChange.mock.lastCall?.[0].only).toEqual([{ column: 2, is: "weekday", days: [5, 6] }]);
  press(button("Saturday")); press(button("Sunday"));
  expect(onChange.mock.lastCall?.[0].only).toEqual([]);
});
