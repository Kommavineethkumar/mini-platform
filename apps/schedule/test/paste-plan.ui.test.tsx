// @vitest-environment happy-dom
// A plan pasted into Schedule: on the schedule itself, and in "Paste a plan…" of the More menu.
import { render } from "preact";
import { act } from "preact/test-utils";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { button, buttons, click, field, lab, need, press, root, setUp, tearDown } from "./labsHarness";

vi.mock("@mini/sdk", async (load) => (await import("./labsHarness")).sdkMock(await load<object>()));
vi.mock("@mini/kit", async (load) => (await import("./labsHarness")).kitMock(await load<object>()));
import { App } from "../src/App";
import type { ScheduleEvent } from "../src/model";
import { readPasted } from "../src/pasted";

const on = (d: number, h = 0, m = 0) => new Date(2026, 11, d, h, m).getTime();
const COURSE = "Drawing course\n\nMon 11 Jan 18:00-20:00 Line and shape\nMon 18 Jan 18:00-20:00 Light\nJan 22 to 24: Weekend in Porto\n";
const start = async () => {
  await act(async () => render(<App />, root));
  await vi.waitFor(() => expect(button("Week")).toBeTruthy());
  await act(async () => { await new Promise((r) => setTimeout(r, 0)); });
};
const paste = (text: string, at: Element = document.body) => act(async () => {
  const e = Object.assign(new Event("paste", { bubbles: true, cancelable: true }), { clipboardData: { getData: () => text } });
  at.dispatchEvent(e);
  await new Promise((r) => setTimeout(r, 0));
});
const dialog = () => document.querySelector<HTMLElement>(".mini-dialog");
const made = () => lab.shared.rows.map((r) => r.value as ScheduleEvent).sort((a, b) => a.start - b.start);

beforeEach(() => { setUp(on(24, 9, 5)); lab.toast = vi.fn(); });
afterEach(tearDown);

it("pasted on the schedule, it is the same list to look at, and one press adds it", async () => {
  await start();
  await paste(COURSE);
  expect(dialog()?.textContent).toContain("Events from “Drawing course”");
  expect(dialog()?.textContent).toContain("read from what you pasted");
  expect(document.querySelectorAll(".sv-row")).toHaveLength(3);
  expect(made()).toEqual([]);
  await press("Add 3 events");
  expect(made()).toMatchObject([{ title: "Line and shape", start: on(42, 18), end: on(42, 20) }, { title: "Light" }, { title: "Weekend in Porto", start: on(53), end: on(56) }]);
  expect(made().every((e) => e.from === undefined)).toBe(true);
  expect(lab.toast).toHaveBeenCalledWith("Added 3 events", "Undo");
});

it("one event opens the form, words without a day say so, and a paste into a field stays there", async () => {
  await start();
  await paste("Nothing to see");
  expect(dialog()).toBeNull();
  await paste("Dentist Jan 18 10:00");
  expect([field("Title").value, field("Date").value, field("Starts").value]).toEqual(["Dentist", "2027-01-18", "10:00"]);
  // With a form up, a second paste is the form's.
  await paste(COURSE);
  expect(document.querySelector(".sv-row")).toBeNull();
  await press("Cancel");
  await paste(COURSE, need(root.querySelector("input"), "search"));
  expect(dialog()).toBeNull();
});

it("“Paste a plan…” counts what it finds before the press", async () => {
  await start();
  await click(button("More"), "More");
  await click(buttons().find((b) => b.textContent?.startsWith("Paste a plan")), "Paste a plan");
  const box = need(dialog()?.querySelector("textarea"), "box");
  const write = (v: string) => act(async () => { box.value = v; box.dispatchEvent(new Event("input", { bubbles: true })); });
  await write("Bring a pencil");
  expect(dialog()?.textContent).toContain("No day still ahead was found.");
  expect(button("Look at the event")?.hasAttribute("disabled")).toBe(true);
  await write(COURSE);
  expect(dialog()?.textContent).toContain("3 events found.");
  await press("Look at 3 events");
  expect(document.querySelectorAll(".sv-row")).toHaveLength(3);
});

it("a mail's dates, with what is over left out, and a name only from a line that says one", () => {
  const o = { now: on(24, 9, 5), weekStart: 1 as const, stored: [] };
  const mail = readPasted("Hi Rico,\r\n\r\nthe dates for January:\r\n- Kick-off: Tue 5 Jan, 10:00\r\n- Workshop: 12 to 14 January\r\n- 1 Dec 2026: Contract signed\r\n\r\nBest,\r\nAna", o);
  expect(mail.sent.title).toBe("");
  expect(mail.many.rows.map((r) => [r.title, r.date, r.last, r.start])).toEqual([["Kick-off", "2027-01-05", "", "10:00"], ["Workshop", "2027-01-12", "2027-01-14", ""]]);
  expect(mail.many.past).toBe(1);
  expect(readPasted("", o).count).toBe(0);
});

it("asks before a plan that was pasted or put right is lost to a stray press, and not when nothing was", async () => {
  const pressEscape = () => act(async () => { need(document.activeElement, "focus").dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true, cancelable: true })); });
  const write = (el: HTMLInputElement | HTMLTextAreaElement, v: string) => act(async () => { el.focus(); el.value = v; el.dispatchEvent(new Event("input", { bubbles: true })); });
  await start();
  const openBox = async () => { await click(button("More"), "More"); await click(buttons().find((b) => b.textContent?.startsWith("Paste a plan")), "Paste a plan"); return need(dialog()?.querySelector("textarea"), "box"); };
  await openBox();
  await pressEscape();
  expect(dialog()).toBeNull();
  await write(await openBox(), COURSE);
  await pressEscape();
  expect(document.body.textContent).toContain("Leave without saving?");
  await press("Keep editing");
  expect(dialog()?.querySelector("textarea")?.value).toBe(COURSE);
  await press("Look at 3 events");
  await pressEscape();
  expect(dialog()).toBeNull();
  // The list itself: a title put right is worth a question. Cancel is meant.
  await paste(COURSE);
  await write(need(document.querySelector<HTMLInputElement>(".sv-title"), "title"), "Drawing: line and shape");
  await pressEscape();
  expect(document.body.textContent).toContain("Leave without saving?");
  await press("Keep editing");
  expect(document.querySelector<HTMLInputElement>(".sv-title")?.value).toBe("Drawing: line and shape");
  await press("Cancel");
  expect(dialog()).toBeNull();
  expect(made()).toEqual([]);
});
