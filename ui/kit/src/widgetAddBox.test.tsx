// @vitest-environment happy-dom
// A widget's one-line box (widgetAddBox.tsx): the day in the words, a pasted list, words dropped on the widget, and the keyboard.
import { render } from "preact";
import { act } from "preact/test-utils";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { WgAction, WgActions, WgAdd, WgData } from "./widgets";
import { WidgetBody, WidgetCard } from "./widgets";
import { dayLabel, droppedText, fewOf, linesOf, notAdded, takesDrop } from "./widgetTyped";

const ADD: WgAdd = { id: "t.add.v1", label: "Add a task", field: "title", day: "due", input: { due: "today", list: "mine" }, done: "Task added" };
let root: HTMLDivElement;
beforeEach(() => { vi.useFakeTimers({ toFake: ["Date"], now: new Date(2026, 11, 24, 10) }); root = document.createElement("div"); document.body.append(root); });
afterEach(async () => { render(null, root); root.remove(); vi.useRealTimers(); await new Promise((r) => setTimeout(r, 1)); });

const list = (add: WgAdd, items: WgData["items"] = []): WgData => ({ kind: "list", items, add });
const show = (a: WgActions, add = ADD) => act(() => render(<div data-widget="t/w"><WidgetBody data={list(add)} act={a} /></div>, root));
const input = () => root.querySelector<HTMLInputElement>(".wv-add input") as HTMLInputElement;
const button = (text: string) => [...root.querySelectorAll<HTMLButtonElement>(".wv-addbox button")].find((b) => b.textContent === text) as HTMLButtonElement;
const type = (v: string) => act(() => { input().value = v; input().dispatchEvent(new Event("input", { bubbles: true })); });
const enter = () => act(async () => { root.querySelector("form")?.dispatchEvent(new Event("submit", { bubbles: true, cancelable: true })); await new Promise((r) => setTimeout(r)); });
const press = (b: HTMLElement) => act(async () => { b.click(); await new Promise((r) => setTimeout(r)); });
const transfer = (data: Record<string, string>, effectAllowed = "copyMove") => ({ types: Object.keys(data), effectAllowed, dropEffect: "none", getData: (t: string) => data[t] ?? "" });
const fire = (name: string, prop: "clipboardData" | "dataTransfer", value: unknown, at: Element) => {
  const e = new Event(name, { bubbles: true, cancelable: true });
  Object.defineProperty(e, prop, { value });
  return act(async () => { at.dispatchEvent(e); await new Promise((r) => setTimeout(r)); }).then(() => e);
};
const paste = (text: string) => fire("paste", "clipboardData", transfer({ "text/plain": text }), input());
const note = () => root.querySelector(".wv-add-note")?.textContent;

describe("a time in the words", () => {
  const REMIND: WgAdd = { id: "t.remind.v1", label: "Add a reminder", field: "text", when: "when", done: "Reminder set" };
  const TIMER: WgAdd = { id: "t.timer.v1", label: "Add a timer", field: "name", minutes: "minutes", done: "Timer started" };
  const chip = () => root.querySelector(".wv-day")?.textContent?.replace(/\s/g, " ");
  it("says what will happen before Enter, and sends the time and the repeat in their own field", async () => {
    const run = vi.fn(async (_: WgAction) => true);
    await show({ run }, REMIND);
    await type("Water plants every Thursday");
    expect(chip()).toBe("Every Thursday at 9:00 AM");
    await enter();
    expect(run.mock.calls[0]?.[0]).toMatchObject({ input: { text: "Water plants", when: { daily: "09:00", days: [4] } }, done: expect.stringMatching(/^Reminder set: every Thursday at 9:00.AM$/) });
  });
  it("words with no time get the next full hour, which stands there as a guess; a time taken off does too", async () => {
    const run = vi.fn(async (_: WgAction) => true);
    await show({ run }, REMIND);
    await type("Call mum");
    expect([chip(), root.querySelector("button.wv-day")]).toEqual(["Today, 11:00 AM", null]);
    await type("Call mum at 6");
    expect(chip()).toBe("Today, 6:00 PM");
    await press(root.querySelector(".wv-day") as HTMLElement);
    expect(chip()).toBe("Today, 11:00 AM");
    await enter();
    expect(run.mock.calls[0]?.[0].input).toMatchObject({ text: "Call mum at 6", when: { at: expect.stringContaining("T11:00") } });
  });
  it("a timer is sent as its name and its minutes, and one with no length as it was typed", async () => {
    const run = vi.fn(async (_: WgAction) => true);
    await show({ run }, TIMER);
    await type("Pasta 9 min");
    expect(chip()).toBe("9 min, until 10:09 AM");
    await enter();
    await type("stopwatch");
    expect(chip()).toBeUndefined();
    await enter();
    expect(run.mock.calls.map((c) => c[0].input)).toEqual([{ name: "Pasta", minutes: 9 }, { name: "stopwatch" }]);
  });
});

describe("a day in the words", () => {
  it("shows the day under the words and sends it in the field for it, with the words without it", async () => {
    const run = vi.fn(async () => true);
    await show({ run });
    await type("Pay rent tomorrow");
    expect(root.querySelector(".wv-day")?.textContent).toBe("Tomorrow, Fri 25 Dec");
    await enter();
    expect(run).toHaveBeenCalledExactlyOnceWith({ id: "t.add.v1", label: "Add a task", input: { due: "2026-12-25", list: "mine", title: "Pay rent" }, done: "Task added, Fri 25 Dec" });
    expect([input().value, document.activeElement === input(), root.querySelector(".wv-day")]).toEqual(["", true, null]);
  });

  it("leaves the words as typed once the day is taken off, until they name another", async () => {
    const run = vi.fn(async (_: WgAction) => true);
    await show({ run });
    await type("Watch the match fri");
    await press(root.querySelector(".wv-day") as HTMLElement);
    expect([root.querySelector(".wv-day"), input().value, document.activeElement]).toEqual([null, "Watch the match fri", input()]);
    await enter();
    expect(run.mock.calls[0]?.[0].input).toEqual({ due: "today", list: "mine", title: "Watch the match fri" });
    await type("Watch the match fri");
    expect(root.querySelector(".wv-day")).not.toBeNull();
  });

  it("reads none for a box that names no field for it", async () => {
    const run = vi.fn(async (_: WgAction) => true);
    await show({ run }, { ...ADD, day: undefined });
    await type("Pay rent tomorrow");
    expect(root.querySelector(".wv-day")).toBeNull();
    await enter();
    expect(run.mock.calls[0]?.[0].input).toMatchObject({ title: "Pay rent tomorrow", due: "today" });
  });

  it("says a day that is far off with its year", () => {
    expect(["2026-12-24", "2026-12-25", "2026-12-28", "2027-12-03"].map((d) => dayLabel(d))).toEqual(["Today, Thu 24 Dec", "Tomorrow, Fri 25 Dec", "Mon 28 Dec", "Fri 3 Dec 2027"]);
  });
});

describe("a pasted list", () => {
  it("asks once, then hands every line over in order", async () => {
    const run = vi.fn(async () => true), runMany = vi.fn(async (l: WgAction[]) => l.map(() => null));
    await show({ run, runMany });
    await paste("- Milk\n\n2. Eggs tomorrow\r\n[ ] Bread\n");
    expect(runMany).not.toHaveBeenCalled();
    expect(root.querySelector(".wv-add-q")?.textContent).toBe("Add 3 to the list?");
    expect(root.querySelector(".wv-add-few")?.textContent).toBe("Milk, Eggs (Fri 25 Dec) and Bread");
    expect(document.activeElement).toBe(button("Add 3"));
    await press(button("Add 3"));
    expect(runMany.mock.calls[0]?.[0].map((a) => a.input)).toEqual([{ due: "today", list: "mine", title: "Milk" }, { due: "2026-12-25", list: "mine", title: "Eggs" }, { due: "today", list: "mine", title: "Bread" }]);
    expect(run).not.toHaveBeenCalled();
    expect([input().value, document.activeElement === input(), note()]).toEqual(["", true, ""]);
  });

  it("adds twenty at a time and keeps asking about the rest", async () => {
    const runMany = vi.fn(async (l: WgAction[]) => l.map(() => null));
    await show({ run: () => true, runMany });
    await paste(Array.from({ length: 23 }, (_, i) => `Item ${i + 1}`).join("\n"));
    expect(root.querySelector(".wv-add-q")?.textContent).toBe("Add the first 20 of 23 to the list?");
    await press(button("Add 20"));
    expect(runMany.mock.calls[0]?.[0]).toHaveLength(20);
    expect(root.querySelector(".wv-add-q")?.textContent).toBe("Add 3 to the list?");
  });

  it("says what was not added and why, and gives those words back", async () => {
    const runMany = vi.fn(async (l: WgAction[]) => l.map((a) => ((a.input as { title: string }).title.startsWith("Bad") ? "The board is read only." : null)));
    await show({ run: () => true, runMany });
    await paste("Good\nBad one\nBad two");
    await press(button("Add 3"));
    expect([root.querySelector(".wv-add-q")?.textContent, note()]).toEqual(["Add 2 to the list?", "1 added. These 2 were not. The board is read only."]);
    await press(button("Keep as one"));
    expect([input().value, document.activeElement]).toEqual(["Bad one Bad two", input()]);
    await type("");
    await paste("Good\nBad one");
    await press(button("Add 2"));
    expect([input().value, note()]).toEqual(["Bad one", "1 added. This one was not. The board is read only."]);
  });

  it("is one line for a box that asks, or where several cannot be run", async () => {
    await show({ run: () => true, runMany: async () => [] }, { ...ADD, label: "Ask the agent" });
    expect((await paste("One\nTwo")).defaultPrevented).toBe(false);
    await show({ run: () => true });
    expect((await paste("One\nTwo")).defaultPrevented).toBe(false);
  });

  it("reads its lines without bullets, and names the first of them", () => {
    expect(linesOf("• A\n* [x] B\n3) C\n---\n1/2 cup of oats\n\u202eD\u202c")).toEqual(["A", "B", "C", "1/2 cup of oats", "D"]);
    expect([fewOf(["A"]), fewOf(["A", "B"]), fewOf(["A", "B", "C", "D", "E"])]).toEqual(["A", "A and B", "A, B, C and 2 more"]);
    expect(notAdded(0, ["No.", "No."])).toBe("Nothing was added. No.");
  });
});

describe("dropping words on the widget", () => {
  it("shows that they can go there, fills the box and sends nothing", async () => {
    const run = vi.fn(async () => true);
    await show({ run });
    const widget = root.querySelector("[data-widget]") as HTMLElement, row = root.querySelector(".wv-main") as HTMLElement;
    const t = transfer({ "text/plain": "Call\nPriya tomorrow" });
    expect((await fire("dragover", "dataTransfer", t, row)).defaultPrevented).toBe(true);
    expect([widget.hasAttribute("data-wdrop"), t.dropEffect, input().placeholder]).toEqual([true, "copy", "Drop it here"]);
    await fire("drop", "dataTransfer", transfer({ "text/plain": "Call Priya tomorrow" }), row);
    expect([widget.hasAttribute("data-wdrop"), input().value, document.activeElement]).toEqual([false, "Call Priya tomorrow", input()]);
    expect(root.querySelector(".wv-day")).not.toBeNull();
    expect(run).not.toHaveBeenCalled();
  });

  it("asks about several lines as it does for a pasted list, after what was typed", async () => {
    const runMany = vi.fn(async (l: WgAction[]) => l.map(() => null));
    await show({ run: () => true, runMany });
    await type("Milk");
    await fire("drop", "dataTransfer", transfer({ "text/plain": "Eggs\nBread" }), input());
    expect(root.querySelector(".wv-add-few")?.textContent).toBe("Milk, Eggs and Bread");
    expect(runMany).not.toHaveBeenCalled();
  });

  it("takes text and links, not files, Mini's own drags or something that is being moved", () => {
    const takes = (types: string[], effectAllowed: DataTransfer["effectAllowed"] = "all") => takesDrop({ types, effectAllowed });
    expect([takes(["text/plain"]), takes(["text/uri-list", "text/html"], "copyLink"), takes(["text/plain"], "uninitialized")]).toEqual([true, true, true]);
    expect([takes(["Files", "text/plain"]), takes(["application/x-mini-widget", "text/plain"]), takes(["application/x-mini-browser-tab", "text/uri-list"]), takes(["text/plain"], "move"), takes(["image/png"]), takesDrop(null)]).toEqual([false, false, false, false, false, false]);
  });

  it("writes a link as its own words with the address after them", () => {
    const link = { "text/uri-list": "# a comment\r\nhttps://example.com/a", "text/plain": "https://example.com/a", "text/html": "<a href='https://example.com/a'>The <b>plan</b></a>" };
    expect(droppedText(transfer(link))).toBe("The plan https://example.com/a");
    expect(droppedText(transfer({ ...link, "text/html": "" }))).toBe("https://example.com/a");
  });
});

it("keeps the keyboard and the words when the first row makes the card another one", async () => {
  const run = vi.fn(async () => true);
  const card = (d: WgData) => act(() => render(<WidgetCard size="m" title="Tasks" data={d} act={{ run }} />, root));
  await card({ kind: "empty", empty: { text: "Nothing open." }, add: ADD });
  input().focus();
  await type("Call Ana");
  await enter();
  await type("Next");
  const was = input();
  await card(list(ADD, [{ id: "a", title: "Call Ana" }]));
  expect(input()).not.toBe(was);
  expect([input().value, document.activeElement]).toEqual(["Next", input()]);
});

describe("a card drawn another way while the first row is on its way", () => {
  const card = (act_: WgActions, d: WgData) => act(() => render(<WidgetCard size="m" title="Tasks" data={d} act={act_} />, root));
  const later = async (typed?: WgActions["typed"]) => {
    let end = (_: boolean) => {};
    const a: WgActions = { run: vi.fn(() => new Promise<boolean>((ok) => { end = ok; })), ...(typed ? { typed } : {}) };
    await card(a, { kind: "empty", empty: { text: "Nothing open." }, add: ADD });
    input().focus();
    await type("Call Ana");
    await enter();
    await card(a, list(ADD, [{ id: "a", title: "Call Ana" }]));
    return { a, finish: (ok: boolean) => act(async () => { end(ok); await new Promise((r) => setTimeout(r)); }) };
  };
  it("does not keep the words that were sent, so a second Enter adds nothing", async () => {
    const { a, finish } = await later();
    expect([input().value, document.activeElement]).toEqual(["", input()]);
    await finish(true);
    await enter();
    expect(input().value).toBe("");
    expect(a.run).toHaveBeenCalledTimes(1);
  });
  it("brings the words back when they did not go, or keeps them beside what was typed since", async () => {
    const first = await later();
    await first.finish(false);
    expect(input().value).toBe("Call Ana");
    render(null, root);
    const second = await later();
    await type("Buy milk");
    await second.finish(false);
    expect(input().value).toBe("Buy milk");
    await press(button("Bring back"));
    expect(input().value).toBe("Call Ana");
  });
  it("does not keep them in the place words wait in either", async () => {
    let kept = "";
    const { finish } = await later({ read: () => kept, write: (t: string) => { kept = t; } });
    await finish(true);
    expect([input().value, kept]).toEqual(["", ""]);
  });
});
