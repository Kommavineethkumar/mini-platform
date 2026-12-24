// @vitest-environment happy-dom
// "Repeat a week" (Labs) from the header's More menu, in the whole app.
import { render } from "preact";
import { act } from "preact/test-utils";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import type { ScheduleEvent } from "../src/model";
import { asha, button, click, field, lab, need, press, root, row, setLabs, setUp, tearDown } from "./labsHarness";

vi.mock("@mini/sdk", async (load) => (await import("./labsHarness")).sdkMock(await load<object>()));
vi.mock("@mini/kit", async (load) => (await import("./labsHarness")).kitMock(await load<object>()));
import { App } from "../src/App";

// Wednesday 7 February 2024.
const on = (d: number, h: number, m = 0) => new Date(2024, 1, d, h, m).getTime();
const panel = () => document.querySelector<HTMLElement>('[role="dialog"]');
const menuRow = () => [...document.querySelectorAll<HTMLElement>('[role^="menuitem"]')].find((b) => b.textContent?.includes("Repeat a week"));
const line = (title: string) => need([...document.querySelectorAll<HTMLElement>(".repeat-week li")].find((l) => l.querySelector(".rw-title")?.textContent === title), title);
const box = (within: ParentNode) => need(within.querySelector<HTMLInputElement>("input"), "a tick");
const keepBox = () => [...document.querySelectorAll<HTMLElement>(".repeat-week label")].find((l) => l.textContent?.includes("Keep the other people"));
const tick = (el: HTMLInputElement) => act(async () => el.click());
const values = (room: { rows: { id: string; value: unknown }[] }) => room.rows.map((r) => r.value as ScheduleEvent);
const addButton = () => need([...(panel()?.querySelectorAll("button") ?? [])].find((b) => b.textContent?.startsWith("Add")), "Add");
const undo = async () => act(async () => { lab.onCommand?.({ name: "toast.action", args: { action: "Undo" } }); await new Promise((r) => setTimeout(r, 0)); });
const start = async () => {
  await act(async () => render(<App />, root));
  await vi.waitFor(() => expect(button("Week")).toBeTruthy());
};
const openPanel = async () => {
  await press("More");
  await click(menuRow(), "Repeat a week");
};

beforeEach(() => {
  setUp(on(7, 9));
  lab.settings = { labsRepeatWeek: true };
  lab.toast = vi.fn();
  lab.shared.rows = [
    row("a", { title: "Planning", attendees: [asha], start: on(6, 12), end: on(6, 13), notes: "Agenda" }),
    row("b", { title: "Asha alone", host: asha, start: on(8, 15), end: on(8, 16) }),
    row("s", { title: "Standup", repeat: "daily", start: on(5, 9), end: on(5, 9, 15) }),
  ];
  lab.mine.rows = [row("p", { title: "Gym", start: on(8, 18), end: on(8, 19) })];
});
afterEach(tearDown);

it("with the lab off there is no row, and nothing is written", async () => {
  lab.settings = {};
  await start();
  await press("More");
  expect(menuRow()).toBeUndefined();
  expect(lab.shared.batch).not.toHaveBeenCalled();
});

it("adds the ticked events to the next week, shared without people and Only me as Only me, with one Undo", async () => {
  await start();
  await openPanel();
  expect(panel()?.textContent).toContain("1 repeating event is in that week already.");
  expect(panel()?.textContent).toContain("1 event you are not on is not listed.");
  expect(panel()?.textContent).not.toContain("Asha alone");
  expect(line("Gym").textContent).toContain("Only me");
  expect(addButton().textContent).toBe("Add 2 events");
  expect(lab.shared.batch).not.toHaveBeenCalled();
  await click(addButton(), "Add");
  expect(panel()).toBeNull();
  expect(values(lab.shared).at(-1)).toEqual({ title: "Planning", kind: "meeting", host: { id: "u1", name: "Rico" }, attendees: [], notes: "Agenda", start: on(13, 12), end: on(13, 13) });
  expect(values(lab.mine).at(-1)).toMatchObject({ title: "Gym", start: on(15, 18), end: on(15, 19) });
  expect(lab.toast).toHaveBeenCalledExactlyOnceWith(expect.stringMatching(/^Added 2 events to /), "Undo");
  // The week they went to is on screen.
  expect(document.querySelector('[data-day="2024-02-13"]')).toBeTruthy();
  await undo();
  expect([lab.shared.rows.length, lab.mine.rows.length]).toEqual([3, 1]);
  expect(lab.toast).toHaveBeenLastCalledWith("Undone for 2 events");
});

it("keeps the other people only when that is ticked, and says what it means", async () => {
  await start();
  await openPanel();
  const keep = need(keepBox(), "the choice about people");
  expect(keep.textContent).toContain("Only you will be on the copies.");
  await tick(box(keep));
  expect(keepBox()?.textContent).toContain("asked if they are coming");
  await click(addButton(), "Add");
  expect(values(lab.shared).at(-1)?.attendees).toEqual([asha]);
});

it("asks about the people again for another week, and the week offered first stays in the list", async () => {
  // Far enough back to be outside the weeks round the one shown.
  lab.mine.rows = [];
  const old = (d: number, h: number) => new Date(2023, 9, d, h).getTime();
  lab.shared.rows = [row("a", { title: "Planning", attendees: [asha], start: old(5, 12), end: old(5, 13) })];
  await start();
  await openPanel();
  await tick(box(need(keepBox(), "the choice about people")));
  const from = () => field("Copy from") as unknown as HTMLSelectElement;
  const first = from().value;
  const pick = (v: string) => act(async () => { from().value = v; from().dispatchEvent(new Event("change", { bubbles: true })); });
  await pick(need(from().options[3], "another week").value);
  expect(keepBox()).toBeUndefined();
  await pick(first);
  expect(box(need(keepBox(), "the choice about people")).checked).toBe(false);
  await click(addButton(), "Add");
  expect(values(lab.shared).at(-1)?.attendees).toEqual([]);
});

it("leaves what is there already unticked, so a second time adds nothing twice", async () => {
  await start();
  await openPanel();
  await click(addButton(), "Add");
  // It is on the next week now: back to the first one.
  await press("Previous week");
  await openPanel();
  expect(box(line("Planning")).checked).toBe(false);
  expect(line("Planning").textContent).toContain("Already there at that time.");
  expect(addButton().disabled).toBe(true);
});

it("warns about an overlap", async () => {
  lab.mine.rows = [...lab.mine.rows, row("x", { title: "Dentist", start: on(13, 12, 30), end: on(13, 14) })];
  await start();
  await openPanel();
  expect(line("Planning").textContent).toContain("Overlaps with “Dentist”.");
  expect(box(line("Planning")).checked).toBe(true);
});

it("goes back to the last week with single events, and other weeks can be chosen", async () => {
  await start();
  await press("Next week");
  await press("Next week");
  await openPanel();
  const from = field("Copy from") as unknown as HTMLSelectElement;
  expect(from.selectedOptions[0]?.textContent).toContain("(this week)");
  const into = field("Copy into") as unknown as HTMLSelectElement;
  const third = need(into.options[2], "a third week").value;
  await act(async () => { into.value = third; into.dispatchEvent(new Event("change", { bubbles: true })); });
  await click(addButton(), "Add");
  expect(values(lab.shared).at(-1)?.start).toBe(on(27, 12));
});

it("says what was added when it stops in the middle, and the next press adds only the rest", async () => {
  lab.shared.rows = [...lab.shared.rows, row("c", { title: "Review", start: on(9, 9), end: on(9, 10) })];
  const real = lab.shared.batch.getMockImplementation();
  lab.shared.batch.mockImplementationOnce(async (ops, o) => { await real?.(ops.slice(0, 1), o); throw new Error("The connection was lost."); });
  await start();
  await openPanel();
  await click(addButton(), "Add");
  expect(panel()?.querySelector(".rw-said")?.textContent).toBe("Added 2 of 3 events. 1 could not be added: The connection was lost. It is still ticked, so you can try again.");
  expect(addButton().textContent).toBe("Add 1 event");
  await click(addButton(), "Add");
  expect(panel()).toBeNull();
  expect(values(lab.shared).map((v) => `${v.title} ${new Date(v.start).getDate()}`).sort()).toEqual(["Asha alone 8", "Planning 13", "Planning 6", "Review 16", "Review 9", "Standup 5"]);
});

it("does not write one again whose answer was lost though it was added", async () => {
  lab.mine.rows = [];
  const real = lab.shared.batch.getMockImplementation();
  lab.shared.batch.mockImplementationOnce(async (ops) => { await real?.(ops); throw new Error("No answer."); });
  await start();
  await openPanel();
  await click(addButton(), "Add");
  expect(panel()).toBeNull();
  expect(lab.toast).toHaveBeenCalledWith(expect.stringContaining("Added 1 event to "), "Undo");
  expect(values(lab.shared).filter((v) => v.title === "Planning")).toHaveLength(2);
});

it("does not take back one that somebody changed before it was known to be added", async () => {
  const real = lab.shared.batch.getMockImplementation();
  lab.shared.batch.mockImplementationOnce(async (ops) => {
    await real?.(ops);
    const made = need(lab.shared.rows.at(-1), "the copy");
    await lab.shared.update(made.id, { ...(made.value as ScheduleEvent), notes: "Changed by Asha" });
    throw new Error("No answer.");
  });
  await start();
  await openPanel();
  await click(addButton(), "Add");
  expect(panel()).toBeNull();
  expect(lab.toast).toHaveBeenCalledExactlyOnceWith(expect.stringContaining("Added 1 event to "), "Undo");
  await undo();
  expect(lab.mine.rows).toHaveLength(1);
  expect(values(lab.shared).at(-1)?.notes).toBe("Changed by Asha");
});

it("two quick presses add once", async () => {
  await start();
  await openPanel();
  const add = addButton();
  await act(async () => { add.click(); add.click(); await new Promise((r) => setTimeout(r, 0)); });
  expect(lab.shared.batch).toHaveBeenCalledTimes(1);
  expect(values(lab.shared).filter((v) => v.title === "Planning")).toHaveLength(2);
});

it("offline, shared events wait and Only me events can still be added", async () => {
  lab.shared.status = "offline";
  await start();
  await openPanel();
  expect(box(line("Planning")).disabled).toBe(true);
  expect(panel()?.textContent).toContain("You are offline.");
  expect(addButton().textContent).toBe("Add 1 event");
  await click(addButton(), "Add");
  expect(lab.shared.batch).not.toHaveBeenCalled();
  expect(values(lab.mine).at(-1)?.start).toBe(on(15, 18));
});

it("makes Only me copies where the role cannot add, and is not offered where nothing can be added", async () => {
  lab.shared.readOnly = true;
  await start();
  await openPanel();
  expect(panel()?.textContent).toContain("every copy is an Only me event");
  await click(addButton(), "Add");
  expect(lab.shared.batch).not.toHaveBeenCalled();
  expect(values(lab.mine).map((v) => v.title)).toEqual(["Gym", "Planning", "Gym"]);
  lab.mine.readOnly = true;
  await act(async () => lab.mine.tell());
  await press("More");
  expect(menuRow()).toBeUndefined();
});

it("says so when there is nothing to copy", async () => {
  lab.shared.rows = [];
  lab.mine.rows = [];
  await start();
  await openPanel();
  expect(panel()?.textContent).toContain("No single events of yours to copy in this week.");
  expect(addButton().disabled).toBe(true);
});

it("closes with Escape back to More, and at once when switched off", async () => {
  await start();
  await openPanel();
  const tickBox = box(line("Planning"));
  await act(async () => { tickBox.focus(); tickBox.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true, cancelable: true })); });
  expect(panel()).toBeNull();
  expect(document.activeElement?.getAttribute("aria-label")).toBe("More");
  await openPanel();
  await setLabs({});
  expect(panel()).toBeNull();
  await setLabs({ labsRepeatWeek: true });
  expect(panel()).toBeNull();
});
