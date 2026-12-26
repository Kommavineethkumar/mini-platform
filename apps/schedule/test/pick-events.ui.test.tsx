// @vitest-environment happy-dom
// Several events at once on the screen (PickEvents.tsx): picking them, and one Undo for what was done with them.
import { render } from "preact";
import { act } from "preact/test-utils";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { button, click, lab, me, moment, press, root, setUp, tearDown } from "./labsHarness";

vi.mock("@mini/sdk", async (load) => (await import("./labsHarness")).sdkMock(await load<object>()));
vi.mock("@mini/kit", async (load) => (await import("./labsHarness")).kitMock(await load<object>()));
import { App } from "../src/App";
import type { ScheduleEvent } from "../src/model";

const at = (day: number, hour: number) => new Date(2024, 1, day, hour).getTime();
const own = (id: string, day: number, hour: number) => ({ id, seq: 3, value: { title: id, kind: "meeting", start: at(day, hour), end: at(day, hour + 1), host: me, attendees: [] } });
beforeEach(() => { setUp(at(5, 9)); lab.mine.rows = [own("Gym", 6, 10), own("Bank", 7, 11), own("Lunch", 7, 12)]; });
afterEach(tearDown);
const start = async () => { await act(async () => render(<App />, root)); await vi.waitFor(() => expect(card("Gym")).toBeTruthy()); };
const card = (title: string) => [...root.querySelectorAll<HTMLElement>("button[data-occ]")].find((b) => b.textContent?.includes(title))!;
const pick = async (title: string, o: MouseEventInit = {}) => { moment(); await act(async () => { card(title).dispatchEvent(new MouseEvent("click", { bubbles: true, cancelable: true, detail: 1, ...o })); }); };
const key = (el: Element, k: string) => act(async () => { el.dispatchEvent(new KeyboardEvent("keydown", { key: k, bubbles: true, cancelable: true })); });
const starts = () => Object.fromEntries(lab.mine.rows.map((r) => [r.id, (r.value as ScheduleEvent).start]));

it("Ctrl picks one, a press then adds or takes away, Shift takes what is between, and Escape ends it", async () => {
  await start();
  expect(root.querySelector(".pick-bar")).toBeNull();
  await pick("Gym", { ctrlKey: true, shiftKey: false, metaKey: true });
  expect(root.querySelector(".pick-n")?.textContent).toBe("1 selected");
  expect([card("Gym"), card("Bank")].map((c) => c.getAttribute("aria-pressed"))).toEqual(["true", "false"]);
  await pick("Lunch", { shiftKey: true });
  expect(root.querySelector(".pick-n")?.textContent).toBe("3 selected");
  await pick("Bank");
  expect(document.querySelector(".event-form")).toBeNull();
  expect(root.querySelector(".pick-n")?.textContent).toBe("2 selected");
  await key(card("Gym"), "Escape");
  expect(root.querySelector(".pick-bar")).toBeNull();
  expect(card("Gym").hasAttribute("aria-pressed")).toBe(false);
});

it("moves what is picked in one change, with one Undo", async () => {
  await start();
  const was = starts();
  await key(card("Gym"), "x"); await key(card("Bank"), "x");
  await press("Move"); await press("A week later");
  await vi.waitFor(() => expect(starts()).toEqual({ ...was, Gym: at(13, 10), Bank: at(14, 11) }));
  expect(lab.mine.batch).toHaveBeenCalledTimes(1);
  expect(root.querySelector(".pick-bar")).toBeNull();
  await key(document.body, "Tab");
  await act(async () => { document.body.dispatchEvent(new KeyboardEvent("keydown", { key: "z", ctrlKey: true, bubbles: true, cancelable: true })); });
  await vi.waitFor(() => expect(starts()).toEqual(was));
});

it("deletes its own at once, and asks first where others see one", async () => {
  lab.shared.rows = [{ ...own("Standup", 6, 14) }];
  await start();
  await key(card("Gym"), "x"); await key(card("Bank"), "x");
  await press("Delete", root.querySelector(".pick-bar")!);
  await vi.waitFor(() => expect(Object.keys(starts())).toEqual(["Lunch"]));
  await key(card("Lunch"), "x"); await key(card("Standup"), "x");
  await press("Delete", root.querySelector(".pick-bar")!);
  expect(document.querySelector(".pick-form")?.textContent).toContain("They go for everyone.");
  expect(lab.shared.rows).toHaveLength(1);
  await click(button("Delete them"), "Delete them");
  await vi.waitFor(() => expect(lab.shared.rows.length + lab.mine.rows.length).toBe(0));
});

it("changes nothing at all when one of them is refused", async () => {
  await start();
  const was = starts();
  await key(card("Gym"), "x"); await key(card("Bank"), "x");
  lab.mine.batch.mockImplementationOnce(async (ops, o) => { const op = ops[0]!; lab.mine.rows = lab.mine.rows.map((r) => (r.id === op.id ? { ...r, value: op.value, seq: 500 } : r)); o?.onApplied?.(0, 500); throw new Error("The disk is full."); });
  await press("Move"); await press("A day later");
  await vi.waitFor(() => expect(root.querySelector(".notice")?.textContent).toContain("The disk is full. Nothing was changed."));
  expect(starts()).toEqual(was);
});
