// @vitest-environment happy-dom
// A strip of days in a widget: what is drawn, where, and what is heard.
import { render } from "preact";
import { act } from "preact/test-utils";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { barTop, dayCells, daySays, type WgDays } from "./widgetDays";
import { WidgetBody, WidgetCard, type WgData } from "./widgets";

let root: HTMLDivElement;
beforeEach(() => { root = document.createElement("div"); document.body.appendChild(root); });
afterEach(() => { render(null, root); root.remove(); });

const marks: WgDays = { text: "4 of the last 7 days, today still open", from: "2026-12-18", marks: ["done", "missed", "done", "off", "partly", "done", "today"] };
const bars: WgDays = { text: "3 h in 7 days", from: "2026-11-28", bars: [30, 0, 60, 15, 0, 45, 30] };
const count = (q: string) => root.querySelectorAll(q).length;
const letters = () => [...root.querySelectorAll(".wv-day-l")].map((l) => l.textContent).join("");

it("draws each state in a shape of its own and marks today, last unless it is said", () => {
  render(<WidgetBody data={{ kind: "metric", value: 3, days: marks }} />, root);
  expect([...root.querySelectorAll(".wv-dot")].map((d) => d.getAttribute("data-is"))).toEqual(marks.marks);
  expect(dayCells(bars).map((c) => c.today).indexOf(true)).toBe(6);
  expect(dayCells({ ...bars, today: 0 }).map((c) => c.today).indexOf(true)).toBe(0);
});

it("names the weekdays from the first day, over the end of a month, and not on a month of bars", () => {
  render(<WidgetBody data={{ kind: "metric", value: 3, days: bars }} />, root);
  expect(letters()).toBe("SSMTWTF");
  render(<WidgetBody data={{ kind: "metric", value: 3, days: { ...bars, bars: Array(31).fill(2), today: 23 } }} />, root);
  expect([letters(), count(".wv-day1"), count("[data-today] > .wv-day-now")]).toEqual(["", 31, 1]);
});

it("is heard once, as its sentence", () => {
  render(<WidgetBody data={{ kind: "metric", value: 3, days: bars }} />, root);
  expect([root.querySelector(".wv-days-t")?.textContent, count("[role=img]"), root.querySelector(".wv-days")?.getAttribute("aria-hidden")]).toEqual([bars.text, 0, "true"]);
  render(<WidgetBody size="s" data={{ kind: "metric", value: 3, days: bars }} />, root);
  expect([count(".wv-days-t"), root.querySelector("[role=img]")?.getAttribute("aria-label")]).toEqual([0, bars.text]);
});

it("stands on a row's second line, and then the one for all of them is only on the small card", () => {
  const d: WgData = { kind: "list", days: bars, items: [{ title: "Read", subtitle: "3 in a row", days: marks }, { title: "Walk" }] };
  for (const size of ["m", "l"] as const) {
    render(<WidgetCard size={size} title="Habits" data={d} />, root);
    expect([count(".wg-solid .wv-with-days .wv-dot"), count(".wv-bar")], size).toEqual([7, 0]);
  }
  render(<WidgetBody data={d} />, root);
  expect([count(".wv-with-days"), count(".wv-bar")]).toEqual([1, 0]);
  render(<WidgetCard size="s" title="Habits" data={d} />, root);
  expect([count(".wv-dot"), count(".wv-bar")]).toEqual([0, 7]);
});

it("takes the place of the date beside a list, and stands beside a figure or a sentence", () => {
  render(<WidgetCard size="m" title="Cards" data={{ kind: "list", days: bars, items: [{ title: "Spanish" }] }} />, root);
  expect([count(".wg-glass .wv-days"), count(".wv-date")]).toEqual([1, 0]);
  render(<WidgetCard size="m" title="Focus" data={{ kind: "empty", empty: { text: "No focus block is running." }, days: bars }} />, root);
  expect(count(".wv-beside > .wv-days-line")).toBe(1);
});

it("draws nothing where there is nothing to see, or the data is no strip", () => {
  const bad = [undefined, null, {}, { ...bars, bars: [0, 0, 0] }, { ...bars, bars: [1] }, { ...marks, marks: "done" }, { ...bars, text: 3 }];
  for (const days of bad) {
    render(<WidgetBody data={{ kind: "metric", value: 3, days: days as WgDays }} />, root);
    expect(count(".wv-days"), JSON.stringify(days)).toBe(0);
  }
});

it("cuts a bar of a month that stands far above the others, with a gap in it, so the others can be compared", () => {
  const month = (...n: number[]) => [...n, ...Array<number>(30 - n.length).fill(0)];
  expect([[10, 20, 15], [380, 10, 20], [500, 400, 10, 20], [], [7], [90, 10]].map((n) => barTop(month(...n)))).toEqual([20, 24, 24, 0, 7, 90]);
  render(<WidgetBody data={{ kind: "metric", value: 3, days: { ...bars, bars: month(380, 10, 20) } }} />, root);
  expect([...root.querySelectorAll<HTMLElement>(".wv-bar > i")].map((b) => [b.style.height, b.hasAttribute("data-cut")])).toEqual([["100%", true], ["42%", false], ["83%", false]]);
  // A week shows what it is.
  expect(dayCells({ ...bars, bars: [120, 10, 20, 0, 0, 0, 5] }).some((c) => c.cut)).toBe(false);
});

it("says on one line how many rows are held back, and once they show, how many there are beside them", () => {
  const items = Array.from({ length: 6 }, (_, i) => ({ title: `Row ${i + 1}` }));
  const line = (open: boolean) => { render(<WidgetBody data={{ kind: "list", value: 8, items }} rows={4} unfold={{ open, toggle: vi.fn() }} />, root); return [count(".wv-more-li"), ...[...root.querySelectorAll(".wv-more")].map((m) => m.textContent)]; };
  expect(line(false)).toEqual([1, "Show 2 more"]);
  expect(line(true)).toEqual([1, "Show fewer", "+2 more"]);
});

const says = (d: WgDays) => dayCells(d).map((_, i, all) => daySays(d, all, i));
it("says each day and its value, as the app writes it, and by its date where a weekday could be another week's", () => {
  expect(says(marks)).toEqual(["Friday: done", "Saturday: not done", "Sunday: done", "Monday: nothing due", "Tuesday: partly done", "Wednesday: done", "Today: still open"]);
  expect(says(bars).slice(0, 2)).toEqual(["Saturday: 30", "Sunday: 0"]);
  expect(says({ ...bars, values: ["30 min", "nothing", "1 h", "15 min", "0 min", "45 min", ""] })).toEqual(["Saturday: 30 min", "Sunday: nothing", "Monday: 1 h", "Tuesday: 15 min", "Wednesday: 0 min", "Thursday: 45 min", "Today"]);
  // Not one for each bar: whose value is whose cannot be known.
  expect(says({ ...bars, values: ["30 min"] })[0]).toBe("Saturday: 30");
  expect(says({ ...bars, from: "2026-12-01", bars: Array(31).fill(2), today: 23 })[2]).toMatch(/3.*: 2$/);
});

it("is one stop for the keyboard where it is in use, today first, with the arrows from day to day", async () => {
  const key = (el: Element, k: string) => act(() => { el.dispatchEvent(new KeyboardEvent("keydown", { key: k, bubbles: true, cancelable: true })); });
  act(() => render(<WidgetBody data={{ kind: "metric", value: 3, days: bars }} act={{ run: () => true, open: () => {} }} />, root));
  expect(count("[tabindex='0']")).toBe(1);
  const strip = root.querySelector<HTMLElement>(".wv-days") as HTMLElement, said = () => document.querySelector(".mini-portal [role=status]")?.textContent;
  act(() => strip.focus());
  expect(said()).toBe("");
  key(strip, "ArrowRight");
  expect(said()).toBe("Today: 30");
  key(strip, "ArrowLeft");
  key(strip, "ArrowLeft");
  expect(said()).toBe("Wednesday: 0");
  key(strip, "Home");
  expect(said()).toBe("Saturday: 30");
  act(() => strip.blur());
  expect(said()).toBeUndefined();
  // A preview is looked at, not used.
  act(() => render(<WidgetBody data={{ kind: "metric", value: 3, days: bars }} />, root));
  expect(count("[tabindex]")).toBe(0);
});

it("on a row that opens something the row stays the only stop, and Left and Right go through its days", () => {
  act(() => render(<WidgetBody data={{ kind: "list", items: [{ title: "Read", days: marks, open: { app: "x" } }] }} act={{ run: () => true, open: () => {} }} />, root));
  expect(count("[tabindex]")).toBe(0);
  const row = root.querySelector<HTMLElement>("button.wv-row") as HTMLElement;
  act(() => row.focus());
  act(() => { row.dispatchEvent(new KeyboardEvent("keydown", { key: "ArrowLeft", bubbles: true, cancelable: true })); });
  expect(document.querySelector(".mini-portal [role=status]")?.textContent).toBe("Wednesday: done");
});

it("tells a small card how long a figure in words is, so it is drawn whole", () => {
  const chars = (value: string | number) => { render(<WidgetBody size="s" data={{ kind: "metric", value }} />, root); return root.querySelector<HTMLElement>(".wv-value")?.style.getPropertyValue("--wv-chars"); };
  expect([chars("$1,546.38"), chars("$1,240"), chars(12)]).toEqual(["9", "", ""]);
});
