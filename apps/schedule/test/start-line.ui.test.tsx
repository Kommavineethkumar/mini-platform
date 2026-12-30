// @vitest-environment happy-dom
// The first events: the start line while there are none, and "Block out my week" from there or a hand-off, with one Undo.
import { render } from "preact";
import { act } from "preact/test-utils";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { type FakeRoom, click, lab, need, press, root, row, setUp, tearDown } from "./labsHarness";

vi.mock("@mini/sdk", async (load) => (await import("./labsHarness")).sdkMock(await load<object>()));
vi.mock("@mini/kit", async (load) => (await import("./labsHarness")).kitMock(await load<object>()));
import { App } from "../src/App";
import type { ScheduleEvent } from "../src/model";
import { readsEnglish } from "../src/StartLine";

const on = (d: number, h: number, m = 0) => new Date(2024, 1, d, h, m).getTime();
const toast = vi.fn();
const flush = () => act(async () => { await new Promise((r) => setTimeout(r, 0)); });
const line = () => root.querySelector('[aria-label="Start your schedule"]');
const panel = () => root.querySelector(".week-blocks");
const ghosts = () => root.querySelectorAll(".ev.ghost").length;
const titles = (room: FakeRoom) => room.rows.map((r) => (r.value as ScheduleEvent).title).sort();
/** As the real room does. */
const batches = (room: FakeRoom) => {
  (room as unknown as { batch: unknown }).batch = vi.fn(async (ops: { op: "set" | "del"; id: string; value?: unknown }[]) => {
    for (const o of ops) room.rows = [...room.rows.filter((r) => r.id !== o.id), ...(o.op === "set" ? [{ id: o.id, value: o.value, seq: ++room.seq }] : [])];
    room.tell();
  });
};
const start = async () => { await act(async () => render(<App />, root)); await vi.waitFor(() => expect(root.querySelector(".grid")).toBeTruthy()); await flush(); };

beforeEach(() => {
  setUp(on(5, 7, 30));
  toast.mockReset();
  lab.toast = toast;
  lab.shared.rows = []; lab.mine.rows = [];
  batches(lab.shared); batches(lab.mine);
});
afterEach(tearDown);

it("offers ways to begin only while there are no events", async () => {
  await start();
  expect(line()?.textContent).toContain("Block out my week");
  expect(line()?.textContent).toContain("Import a calendar file");
  await act(async () => { lab.shared.rows = [row("a", { title: "Planning", start: on(6, 10), end: on(6, 11) })]; lab.shared.tell(); });
  expect(line()).toBeNull();
});

it("keeps the line, and what is typed in it, when a teammate adds the first event meanwhile", async () => {
  await start();
  const field = need(root.querySelector<HTMLInputElement>('[aria-label="Type an event"]'), "line");
  const type = (words: string) => act(async () => { field.value = words; field.dispatchEvent(new Event("input", { bubbles: true })); });
  await type("Lunch with Asha Friday 1pm");
  await act(async () => { lab.shared.rows = [row("a", { title: "Planning", start: on(6, 10), end: on(6, 11) })]; lab.shared.tell(); });
  expect(root.querySelector('[aria-label="Type an event"]')).toBe(field);
  expect(field.value).toBe("Lunch with Asha Friday 1pm");
  await press("Fill in the event");
  expect(document.querySelector<HTMLInputElement>('[role="dialog"] input')?.value).toContain("Lunch");
  expect(line()).toBeNull();
});

it("fills in the event form from a typed line, and saves nothing by itself", async () => {
  await start();
  const field = need(root.querySelector<HTMLInputElement>('[aria-label="Type an event"]'), "line");
  await act(async () => { field.value = "Lunch with Asha Friday 1pm"; field.dispatchEvent(new Event("input", { bubbles: true })); });
  expect(line()?.textContent).toContain("Opens as Fri, Feb 9");
  await press("Fill in the event");
  expect(document.querySelector<HTMLInputElement>('[role="dialog"] input')?.value).toContain("Lunch");
  expect(lab.shared.rows).toEqual([]);
  expect([readsEnglish("en-GB"), readsEnglish("de"), readsEnglish(undefined)]).toEqual([true, false, false]);
});

it("says how Mini reminds, when the line asks to be reminded", async () => {
  await start();
  const field = need(root.querySelector<HTMLInputElement>('[aria-label="Type an event"]'), "line");
  await act(async () => { field.value = "Call the plumber Friday 1pm, remind me 10 minutes before"; field.dispatchEvent(new Event("input", { bubbles: true })); });
  expect(line()?.textContent).toContain("Mini reminds you 10 minutes before, when “Remind me” is on in More.");
});

it("says when what was typed will repeat", async () => {
  await start();
  const field = need(root.querySelector<HTMLInputElement>('[aria-label="Type an event"]'), "line");
  await act(async () => { field.value = "Standup every Monday 10am"; field.dispatchEvent(new Event("input", { bubbles: true })); });
  expect(line()?.textContent).toMatch(/Opens as Mon.*Every week/);
});

it("shows the blocks on the week, adds them only for this person, and takes them all back with one Undo", async () => {
  await start();
  await press("Block out my week");
  expect(ghosts()).toBe(11);
  await click(root.querySelectorAll<HTMLElement>(".wb-list input")[1], "Lunch");
  expect(ghosts()).toBe(6);
  expect(lab.mine.rows).toEqual([]);
  await press("Add 2 blocks");
  await flush();
  expect(titles(lab.mine)).toEqual(["Focus time", "Weekly review"]);
  expect(lab.shared.rows).toEqual([]);
  expect([panel(), ghosts()]).toEqual([null, 0]);
  expect(toast).toHaveBeenLastCalledWith("Added Focus time and Weekly review", "Undo");
  await act(async () => { need(lab.onCommand, "command listener")({ name: "toast.action", args: { action: "Undo" } }); });
  await flush();
  expect(lab.mine.rows).toEqual([]);
});

it("leaves a block that was changed since when the rest are taken back", async () => {
  await start();
  await press("Block out my week");
  await press("Add 3 blocks");
  await flush();
  const kept = need(lab.mine.rows[0], "row");
  await act(async () => { kept.seq = 999; });
  await act(async () => { need(lab.onCommand, "command listener")({ name: "toast.action", args: { action: "Undo" } }); });
  await flush();
  expect(lab.mine.rows).toEqual([kept]);
  expect(document.body.textContent).toContain("1 of 3 blocks changed since, so it was left as it is.");
});

it("opens for startWith, over a schedule with events too, and once", async () => {
  lab.shared.rows = [row("a", { title: "Planning", start: on(6, 10), end: on(6, 11) })];
  await start();
  await act(async () => { need(lab.onParams, "params")({ startWith: "week" }); });
  await flush();
  expect(panel()).toBeTruthy();
  await click(root.querySelectorAll<HTMLElement>(".wb-list input")[1], "Lunch");
  await act(async () => { need(lab.onParams, "params")({ startWith: "week" }); });
  await flush();
  expect(ghosts()).toBe(6);
  await press("Cancel");
  expect(panel()).toBeNull();
  expect(lab.mine.rows).toEqual([]);
});
