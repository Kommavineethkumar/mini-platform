// @vitest-environment happy-dom
// "This and later": changing or deleting a repeating event from one date on, and taking that back.
import { render } from "preact";
import { act } from "preact/test-utils";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { button, click, field, lab, need, press, root, row, setUp, tearDown, type } from "./labsHarness";

vi.mock("@mini/sdk", async (load) => (await import("./labsHarness")).sdkMock(await load<object>()));
vi.mock("@mini/kit", async (load) => (await import("./labsHarness")).kitMock(await load<object>()));
import { App } from "../src/App";
import type { ScheduleEvent } from "../src/model";

const toast = vi.fn();
const kept = (id: string) => lab.shared.get(id)?.value as ScheduleEvent | undefined;
const other = () => lab.shared.rows.filter((r) => r.id !== "class").map((r) => r.value as ScheduleEvent);
const dialog = () => document.querySelector('[role="dialog"]');
const open = () => click(root.querySelector<HTMLElement>('button[data-event="class"]'), "class");
const undo = () => act(async () => { need(lab.onCommand, "command listener")({ name: "toast.action", args: { action: "Undo" } }); await new Promise((r) => setTimeout(r, 0)); });
const start = async (o: Partial<ScheduleEvent> = {}) => {
  lab.shared.rows = [row("class", { title: "Class", start: new Date(2024, 0, 10, 18).getTime(), end: new Date(2024, 0, 10, 19).getTime(), repeat: "weekly", count: 9, ...o })];
  await act(async () => render(<App />, root));
  await vi.waitFor(() => expect(root.querySelector('button[data-event="class"]')).toBeTruthy());
};

beforeEach(() => { setUp(new Date(2024, 1, 6, 8).getTime()); toast.mockReset(); lab.toast = toast; });
afterEach(tearDown);

it("changes the time from the date that was opened on, and one Undo makes it one series again", async () => {
  await start();
  const was = kept("class");
  await open();
  await click(button("This and later"), "this and later");
  expect(field("Date").value).toBe("2024-02-07");
  // Four of the nine times are over.
  expect(field("Or stop after").value).toBe("5");
  expect(dialog()?.textContent).toContain("The dates before Wed, Feb 7 stay as they are.");
  await type("Starts", "19:00"); await type("Ends", "20:00");
  await press("Save");
  expect(dialog()).toBeNull();
  expect(kept("class")).toEqual({ ...was, count: undefined, until: "2024-02-06" });
  // The person hosts it, so it keeps their clock for everyone, and says so on the host for an older Mini (daysHere.ts).
  expect(other()).toEqual([{ ...was, start: new Date(2024, 1, 7, 19).getTime(), end: new Date(2024, 1, 7, 20).getTime(), count: 5, zone: expect.any(String), host: { ...was?.host, zone: expect.any(String) } }]);
  expect(toast).toHaveBeenLastCalledWith("Changed Wed, Feb 7 and later", "Undo");
  await undo();
  expect(kept("class")).toEqual(was);
  expect(other()).toEqual([]);
});

it("deletes that date and the later ones, and keeps the ones before", async () => {
  await start();
  const was = kept("class");
  await open();
  await press("Delete");
  // The question's answers stand after the form, which has a choice of the same name.
  await click([...document.querySelectorAll<HTMLElement>("button")].filter((b) => b.textContent === "This and later").pop(), "delete this and later");
  expect(kept("class")).toEqual({ ...was, count: undefined, until: "2024-02-06" });
  expect(root.querySelector('button[data-event="class"]')).toBeNull();
  expect(toast).toHaveBeenLastCalledWith("Deleted Wed, Feb 7 and later for everyone", "Undo");
  await undo();
  expect(kept("class")).toEqual(was);
});

it("goes back to every time with the first day and the number of times it had, and writes nothing unchanged", async () => {
  await start();
  await open();
  await click(button("This and later"), "this and later");
  await click(button("Every time"), "every time");
  expect([field("Date").value, field("Or stop after").value]).toEqual(["2024-01-10", "9"]);
  await click(button("This and later"), "this and later");
  await press("Save");
  expect(dialog()).toBeNull();
  expect(lab.shared.update).not.toHaveBeenCalled();
});

it("is not offered on the first date, where it is every time", async () => {
  await start({ start: new Date(2024, 1, 7, 18).getTime(), end: new Date(2024, 1, 7, 19).getTime() });
  await open();
  expect(button("Every time")).toBeTruthy();
  expect(button("This and later")).toBeUndefined();
  await press("Delete");
  expect(button("This one")).toBeTruthy();
  expect(button("This and later")).toBeUndefined();
});

it("keeps the form and the whole series when the later dates cannot be saved", async () => {
  await start();
  const was = kept("class");
  await open();
  await click(button("This and later"), "this and later");
  await type("Title", "Evening class");
  const write = need(lab.shared.update.getMockImplementation(), "update");
  lab.shared.update.mockImplementation(async (id, value) => { if (id !== "class") throw new Error("The portal did not answer."); return write(id, value); });
  await press("Save");
  expect(dialog()?.textContent).toContain("The portal did not answer.");
  expect(field("Title").value).toBe("Evening class");
  expect(kept("class")).toEqual(was);
  expect(toast).not.toHaveBeenCalled();
});
