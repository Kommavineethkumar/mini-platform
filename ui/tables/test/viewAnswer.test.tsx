// @vitest-environment happy-dom
import { render } from "preact";
import { act } from "preact/test-utils";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import type { Filter, Question, Sheet } from "../src/types";
import { answer, starters } from "../src/ask";
import { AnswerView, answerTable, AskBox, ColumnMenu, Conditions, Sentence } from "../src/view";
import { sheetOf, spending } from "./viewSheet";

let root: HTMLDivElement;
beforeEach(() => { root = document.createElement("div"); document.body.append(root); });
afterEach(() => { act(() => render(null, root)); root.remove(); document.querySelectorAll(".mini-menu, .mini-menu-backdrop").forEach((e) => { e.remove(); }); });
const press = (el: Element | null | undefined) => act(() => { (el as HTMLElement)?.click(); });
const button = (words: string, from: ParentNode = document) => [...from.querySelectorAll<HTMLElement>("button")].find((b) => b.textContent === words || b.getAttribute("aria-label") === words);
const wait = () => act(async () => { await new Promise((r) => setTimeout(r, 30)); });
const byCategory: Question = { measure: { of: "sum", column: 3 }, by: { column: 1 }, only: [], order: "most" };

// ------------------------------------------------------------------ the answer
const showAnswer = (q: Question, more: { chosen?: number | "all" | null; sheet?: Sheet; onCopy?: (f: { text: string; html: string }) => unknown } = {}) => {
  const onChoose = vi.fn(), sheet = more.sheet ?? spending();
  act(() => render(<AnswerView sheet={sheet} answer={answer(sheet, q)} chosen={more.chosen ?? null} onChoose={onChoose} onCopy={more.onCopy ?? (() => {})} />, root));
  return onChoose;
};
const bars = () => [...root.querySelectorAll<HTMLElement>(".tb-bar")];

it("leads with the figure, says what it is, and says plainly what it leaves out", () => {
  showAnswer(byCategory);
  expect(root.querySelector(".tb-figure")?.getAttribute("aria-label")).toBe("Amount added up: $28.50, from 6 rows. Show these rows");
  expect(root.querySelector(".tb-left")?.textContent).toBe("1 row has no Amount and 1 has something there that is not a number, so they are not counted in this.");
  showAnswer({ measure: { of: "rows" }, only: [{ column: 1, is: "any", values: ["Food"] }] });
  expect(root.querySelector(".tb-figure")?.textContent).toBe("Rows2of 6 rows");
  expect(root.querySelector(".tb-left")).toBeNull();
});

it("draws an answer with a line for each of very many different values", () => {
  const n = 180_000, sheet = sheetOf([["Customer", "text"], ["Amount", "number"]], Array.from({ length: n }, (_, i) => [`c${i}`, String(i + 1)]));
  showAnswer({ measure: { of: "sum", column: 1 }, by: { column: 0 }, only: [], order: "most" }, { sheet });
  expect(bars()[0]?.textContent).toBe("c179999180,000");
});

it("leads with the one that was asked for, and with both where two come to the same", () => {
  const onChoose = showAnswer({ ...byCategory, first: true });
  expect(root.querySelector(".tb-figure")?.textContent).toBe("Category with the most AmountTravel$18.00 of $28.50");
  expect(root.querySelector(".tb-figure")?.getAttribute("aria-label")).toBe("Category with the most Amount: Travel, $18.00 of $28.50. Show these rows");
  press(root.querySelector(".tb-figure"));
  expect(onChoose).toHaveBeenLastCalledWith(0);
  expect(bars()).toHaveLength(3);
  showAnswer({ measure: { of: "rows" }, by: { column: 1 }, only: [], order: "least", first: true });
  expect(root.querySelector(".tb-figure")?.textContent).toBe("Category with the fewest rowsFood, Home and Travel2 of 6 rows each");
  showAnswer({ measure: { of: "average", column: 3 }, by: { column: 1 }, only: [], order: "most", first: true });
  expect(root.querySelector(".tb-figure")?.textContent).toBe("Category with the highest average AmountTravel$9.00");
  // In an order somebody chose, the whole still leads.
  showAnswer(byCategory);
  expect(root.querySelector(".tb-big")?.textContent).toBe("$28.50");
});

it("shows the rows behind a figure when it is pressed, and lets go of them when it is pressed again", () => {
  const onChoose = showAnswer(byCategory);
  expect(bars().map((b) => b.getAttribute("aria-label"))).toEqual(["Travel: $18.00, 2 rows", "Food: $10.50, 2 rows", "Home: –, 2 rows"]);
  press(bars()[1]);
  expect(onChoose).toHaveBeenLastCalledWith(1);
  const again = showAnswer(byCategory, { chosen: 1 });
  expect(bars()[1]?.getAttribute("aria-pressed")).toBe("true");
  press(bars()[1]);
  expect(again).toHaveBeenLastCalledWith(null);
  press(root.querySelector(".tb-figure"));
  expect(again).toHaveBeenLastCalledWith("all");
});

it("is one stop for the keyboard, and the arrows go from bar to bar", () => {
  showAnswer(byCategory);
  expect(bars().map((b) => b.tabIndex)).toEqual([0, -1, -1]);
  bars()[0]?.focus();
  act(() => { bars()[0]?.dispatchEvent(new KeyboardEvent("keydown", { key: "ArrowDown", bubbles: true })); });
  expect(document.activeElement).toBe(bars()[1]);
});

it("draws values below nought on the other side of a line", () => {
  showAnswer({ measure: { of: "lowest", column: 3 }, by: { column: 1 }, only: [], order: "own" });
  expect(bars().map((b) => !!b.querySelector(".down"))).toEqual([false, false, true]);
  expect(root.querySelectorAll(".tb-zero").length).toBe(3);
});

it("shows the first twelve of many groups, and all of them when asked, with a chosen one never hidden", () => {
  const sheet = sheetOf([["Name", "text"]], Array.from({ length: 40 }, (_, i) => [`name ${i + 10}`])), q: Question = { measure: { of: "rows" }, by: { column: 0 }, only: [], order: "own" };
  showAnswer(q, { sheet });
  expect(bars()).toHaveLength(12);
  press(button("Show all 40", root));
  expect(bars()).toHaveLength(40);
  act(() => render(null, root));
  showAnswer(q, { sheet, chosen: 20 });
  expect(bars()).toHaveLength(21);
});

it("draws groups over time as columns that can be pressed, or as a list", () => {
  const q: Question = { measure: { of: "sum", column: 3 }, by: { column: 2, every: "month" }, only: [] }, onChoose = showAnswer(q);
  const slots = [...root.querySelectorAll<HTMLElement>(".tb-slot")];
  expect(slots.map((s) => s.getAttribute("aria-label"))).toEqual(["Jan 2026: $34.00, 2 rows", "Feb 2026: $6.50, 1 row", "Mar 2026: −$12.00, 3 rows"]);
  expect(root.querySelector(".tb-along")?.textContent).toBe("Jan2026FebMar");
  expect(root.querySelector(".tb-tell")?.textContent).toBe("Highest: Jan 2026 $34.00 2 rows");
  press(slots[2]);
  expect(onChoose).toHaveBeenLastCalledWith(2);
  press(button("Show as a list", root));
  expect(bars()).toHaveLength(3);
  showAnswer({ ...q, order: "most" });
  expect(root.querySelector(".tb-plot")).toBeNull();
});

it("draws many steps of time as a line with one button that goes along it", () => {
  const day = (i: number) => new Date(Date.UTC(2026, 0, 1 + i)).toISOString().slice(0, 10);
  const sheet = sheetOf([["Day", "date"], ["Steps", "number"]], Array.from({ length: 60 }, (_, i) => [day(i), String(i)])), onChoose = showAnswer({ measure: { of: "sum", column: 1 }, by: { column: 0, every: "day" }, only: [] }, { sheet });
  const spot = root.querySelector<HTMLElement>(".tb-spot");
  expect(root.querySelectorAll(".tb-plot button")).toHaveLength(1);
  act(() => { spot?.focus(); spot?.dispatchEvent(new KeyboardEvent("keydown", { key: "End", bubbles: true })); });
  expect(spot?.getAttribute("aria-label")).toContain("1 Mar 2026: 59, 1 row");
  press(spot);
  expect(onChoose).toHaveBeenLastCalledWith(59);
});

it("copies the answer as a small table and says so once it is done", async () => {
  const onCopy = vi.fn();
  showAnswer(byCategory, { onCopy });
  await act(async () => { button("Copy", root)?.click(); });
  expect(onCopy.mock.calls[0]?.[0].text).toBe("Category\tAmount added up\nTravel\t$18.00\nFood\t$10.50\nHome\t–\nAll together\t$28.50");
  expect(button("Copied", root)).toBeTruthy();
  showAnswer(byCategory, { onCopy: () => Promise.reject(new Error("no")) });
  await act(async () => { button("Copied", root)?.click(); });
  expect(root.querySelector(".tb-answer")).toBeTruthy();
});

// ------------------------------------------------------------------ the sentence
const showSentence = (q: Question, sheet: Sheet = spending()) => { const onChange = vi.fn((n: Question) => act(() => render(<Sentence sheet={sheet} question={n} onChange={onChange} />, root))); act(() => render(<Sentence sheet={sheet} question={q} onChange={onChange} />, root)); return onChange; };
const options = () => [...document.querySelectorAll<HTMLElement>('[role="option"]')];
const pick = (words: string) => press(options().find((o) => o.querySelector(".t")?.firstChild?.textContent === words));
const words = () => root.querySelector(".tb-say")?.textContent;

it("reads as a sentence, and only the words that can change are buttons", () => {
  showSentence({ ...byCategory, only: [{ column: 0, is: "any", values: ["Soup"] }] });
  expect(words()).toBe("Add up Amount for each Category, only where Item is Soup, highest first\u00a0 AnotherShow as…");
  expect([...root.querySelectorAll(".tb-word")].map((b) => b.textContent)).toEqual(["Add up", "Amount", "Category", "Item is Soup", "highest first", "Another", "Show as…"]);
});

it("changes what is worked out, and takes a column that suits it", () => {
  const onChange = showSentence({ measure: { of: "different", column: 1 }, only: [] });
  press(button("Count the different values of", root));
  expect(options().map((o) => o.querySelector(".t")?.firstChild?.textContent)).toEqual(["Add up", "Average", "Middle value", "Lowest", "Highest", "Count the rows", "Count the different"]);
  pick("Add up");
  expect(onChange).toHaveBeenLastCalledWith({ measure: { of: "sum", column: 3 }, only: [] });
  expect(document.querySelector(".mini-menu:not([data-exit])")).toBeNull();
});

it("offers only the columns that make sense", () => {
  showSentence(byCategory);
  press(button("Amount", root));
  expect(options().map((o) => o.querySelector(".t")?.textContent)).toEqual(["Amount", "Tax"]);
});

it("asks for each value of a column, and for one answer again", () => {
  const onChange = showSentence({ measure: { of: "rows" }, only: [] });
  press(button("For each…", root));
  pick("Category");
  expect(onChange).toHaveBeenLastCalledWith({ measure: { of: "rows" }, only: [], by: { column: 1 } });
  press(button("Category", root));
  pick("One answer for all of it");
  expect(onChange).toHaveBeenLastCalledWith({ measure: { of: "rows" }, only: [] });
});

it("sets the order and how many", () => {
  const onChange = showSentence(byCategory);
  press(button("highest first", root)); pick("The first 5");
  expect(onChange.mock.lastCall?.[0]).toMatchObject({ order: "most", top: 5 });
  press(button("highest first", root)); pick("All of them");
  expect(onChange.mock.lastCall?.[0].top).toBeUndefined();
});

it("removes a condition with one press", () => {
  const f: Filter[] = [{ column: 0, is: "any", values: ["Soup"] }, { column: 1, is: "any", values: ["Food"] }], onChange = showSentence({ ...byCategory, only: f });
  press(button("Remove: Item is Soup", root));
  expect(onChange.mock.lastCall?.[0].only).toEqual([f[1]]);
});

it("adds a condition by ticking values, each tick counting at once, and drops it when none is left", async () => {
  const onChange = showSentence(byCategory);
  press(button("Add a condition", root));
  press([...document.querySelectorAll(".tb-line")].find((l) => l.textContent?.includes("Category")));
  await wait();
  const tick = (name: string) => press([...document.querySelectorAll<HTMLElement>(".tb-tick")].find((t) => t.querySelector(".tb-tick-t")?.textContent === name)?.querySelector("input"));
  expect([...document.querySelectorAll(".tb-tick .tb-count")].map((c) => c.textContent)).toEqual([", 2 rows", ", 2 rows", ", 2 rows"]);
  tick("Food");
  expect(onChange.mock.lastCall?.[0].only).toEqual([{ column: 1, is: "any", values: ["Food"] }]);
  tick("Home");
  expect(onChange.mock.lastCall?.[0].only).toEqual([{ column: 1, is: "any", values: ["Food", "Home"] }]);
  press(button("Leave these out instead"));
  expect(onChange.mock.lastCall?.[0].only).toEqual([{ column: 1, is: "none", values: ["Food", "Home"] }]);
  tick("Food"); tick("Home");
  expect(onChange.mock.lastCall?.[0].only).toEqual([]);
});

it("takes a range of dates to the end of its last day, and whole months at one press", async () => {
  const onChange = showSentence({ ...byCategory, only: [{ column: 2, is: "between", from: Date.UTC(2026, 0, 1) }] });
  press([...root.querySelectorAll(".tb-cond .tb-word")][0]);
  await wait();
  press(button("Feb"));
  expect(onChange.mock.lastCall?.[0].only).toEqual([{ column: 2, is: "between", from: Date.UTC(2026, 1, 1), to: Date.UTC(2026, 2, 1) - 1 }]);
  const to = document.querySelectorAll<HTMLInputElement>('input[type="date"]')[1];
  act(() => { if (to) { to.value = "2026-03-12"; to.dispatchEvent(new Event("input", { bubbles: true })); } });
  expect(onChange.mock.lastCall?.[0].only[0]).toMatchObject({ to: Date.UTC(2026, 2, 13) - 1 });
});

// ------------------------------------------------------------------ asking, and a column's menu
it("asks on Enter, keeps quiet while busy, and offers up to three questions", () => {
  const onAsk = vi.fn(), onStart = vi.fn(), sheet = spending();
  const show = (busy: boolean) => act(() => render(<AskBox sheet={sheet} onAsk={onAsk} starters={starters(sheet)} onStart={onStart} busy={busy} note="No column is called “colour”." />, root));
  show(false);
  const input = root.querySelector("input") as HTMLInputElement, enter = () => act(() => { root.querySelector("form")?.dispatchEvent(new Event("submit", { bubbles: true, cancelable: true })); });
  enter();
  expect(onAsk).not.toHaveBeenCalled();
  act(() => { input.value = "  total by category "; input.dispatchEvent(new Event("input", { bubbles: true })); });
  enter();
  expect(onAsk).toHaveBeenCalledWith("total by category");
  show(true); enter();
  expect(onAsk).toHaveBeenCalledTimes(1);
  expect(root.querySelector('[role="status"]')?.textContent).toBe("");
  show(false);
  expect(root.querySelector('[role="status"]')?.textContent).toBe("No column is called “colour”.");
  press(button("Add up Amount for each Category", root));
  expect(onStart).toHaveBeenCalledWith(starters(sheet)[0]);
});

it("sorts, keeps some rows and asks from a column's menu, in words that fit the column", async () => {
  const sheet = spending(), anchor = document.createElement("div"), onSort = vi.fn(), onOnly = vi.fn(), onAsk = vi.fn(), onClose = vi.fn();
  const show = (column: number, only: Filter[] = [], sort: { column: number; down: boolean } | null = null) => act(() => render(<ColumnMenu key={column} sheet={sheet} column={column} anchor={anchor} sort={sort} onSort={onSort} only={only} onOnly={onOnly} onAsk={onAsk} onClose={onClose} />, root));
  const items = () => [...document.querySelectorAll('.mini-menu:not([data-exit]) [role="menuitem"]')].map((i) => i.querySelector(".t")?.textContent);
  show(2, [], { column: 2, down: true });
  expect(items().slice(0, 4)).toEqual(["Oldest first", "Newest first", "Back to the order of the file", "Keep only some rows…"]);
  show(3);
  expect(items()).toEqual(["Smallest first", "Largest first", "Keep only some rows…", "Add up Amount for each Category", "Average of Amount"]);
  press([...document.querySelectorAll('[role="menuitem"]')].find((i) => i.textContent === "Average of Amount"));
  expect(onAsk).toHaveBeenCalledWith({ measure: { of: "average", column: 3 }, only: [] });
  expect(onClose).toHaveBeenCalled();
  const other: Filter = { column: 0, is: "filled" };
  show(1, [other, { column: 1, is: "any", values: ["Food"] }]);
  press([...document.querySelectorAll('[role="menuitem"]')].find((i) => i.textContent === "Keep every row again"));
  expect(onOnly).toHaveBeenLastCalledWith([other]);
  press([...document.querySelectorAll('[role="menuitem"]')].find((i) => i.textContent === "Change what is kept…"));
  await wait();
  press([...document.querySelectorAll<HTMLElement>(".tb-tick")].find((t) => t.textContent?.startsWith("Home"))?.querySelector("input"));
  expect(onOnly).toHaveBeenLastCalledWith([other, { column: 1, is: "any", values: ["Food", "Home"] }]);
});

it("says what it is doing only once the work has taken a second, and can be stopped", async () => {
  vi.useFakeTimers();
  try {
    const onStop = vi.fn(), sheet = spending();
    act(() => render(<AskBox sheet={sheet} onAsk={() => {}} starters={[]} onStart={() => {}} busy wait="Your model is working…" onStop={onStop} words="spent" />, root));
    const said = () => root.querySelector('[role="status"]')?.textContent;
    act(() => { vi.advanceTimersByTime(900); });
    expect(said()).toBe("");
    act(() => { vi.advanceTimersByTime(200); });
    expect(said()).toBe("Your model is working…Stop");
    press(button("Stop", root));
    expect(onStop).toHaveBeenCalledTimes(1);
  } finally { vi.useRealTimers(); }
});

it("says the conditions on the rows as a line whose parts can be changed and taken away", async () => {
  const sheet = spending(), onOnly = vi.fn(), only: Filter[] = [{ column: 1, is: "any", values: ["Food"] }, { column: 3, is: "filled" }];
  act(() => render(<Conditions sheet={sheet} only={only} onOnly={onOnly} />, root));
  expect(root.querySelector(".tb-only")?.textContent).toBe("OnlyCategory is FoodAmount is filled in");
  press(button("Remove: Category is Food", root));
  expect(onOnly).toHaveBeenLastCalledWith([only[1]]);
  press(button("Only where Category is Food. Change this condition", root));
  await wait();
  press([...document.querySelectorAll<HTMLElement>(".tb-tick")].find((t) => t.textContent?.startsWith("Home"))?.querySelector("input"));
  expect(onOnly).toHaveBeenLastCalledWith([{ column: 1, is: "any", values: ["Food", "Home"] }, only[1]]);
});

it("says that a range is the wrong way round, in words that were on the page before", async () => {
  const sheet = spending(), onOnly = vi.fn();
  act(() => render(<Conditions sheet={sheet} only={[{ column: 3, is: "between", from: 5, to: 9 }]} onOnly={onOnly} />, root));
  press(root.querySelector(".tb-word"));
  await wait();
  const line = document.querySelector('.tb-panel [role="status"]'), from = document.querySelector(".tb-panel input") as HTMLInputElement;
  expect(line?.textContent).toMatch(/^The column runs from/);
  act(() => { from.value = "50"; from.dispatchEvent(new Event("input", { bubbles: true })); });
  expect([line?.isConnected, line?.textContent]).toEqual([true, "The first one has to be the smaller one."]);
});

it("writes an answer out as a table, with the total only where it is asked for", () => {
  const sheet = spending(), a = answer(sheet, byCategory);
  expect(answerTable(sheet, a)).toEqual([["Category", "Amount added up"], ["Travel", "$18.00"], ["Food", "$10.50"], ["Home", "–"], ["All together", "$28.50"]]);
  expect(answerTable(sheet, a, false)).toHaveLength(4);
  expect(answerTable(sheet, answer(sheet, { measure: { of: "rows" }, only: [] }))).toEqual([["Rows"], ["6"]]);
});
