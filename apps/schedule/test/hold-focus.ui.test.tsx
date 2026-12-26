// @vitest-environment happy-dom
// "Hold focus time" (Labs) above the Week and Day grids of the whole app.
import { render } from "preact";
import { act } from "preact/test-utils";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { asha, button, buttons, click, lab, me, need, press, root, row, setLabs, setUp, tearDown } from "./labsHarness";

vi.mock("@mini/sdk", async (load) => (await import("./labsHarness")).sdkMock(await load<object>()));
vi.mock("@mini/kit", async (load) => (await import("./labsHarness")).kitMock(await load<object>()));
import { App } from "../src/App";

// Wednesday 7 February 2024.
const on = (d: number, h: number, m = 0) => new Date(2024, 1, d, h, m).getTime();
const line = () => root.querySelector<HTMLElement>(".hold-line");
const starting = (text: string, within: ParentNode = document) => buttons(within).find((b) => b.textContent?.trim().startsWith(text));
const start = async () => {
  await act(async () => render(<App />, root));
  await vi.waitFor(() => expect(button("Week")).toBeTruthy());
};
const pressHold = () => click(starting("Hold ", need(line(), "the line")), "Hold");

beforeEach(() => {
  setUp(on(7, 9, 5));
  lab.settings = { labsHoldFocus: true };
  lab.shared.rows = [
    row("a", { title: "Planning", start: on(7, 12), end: on(7, 13) }),
    row("b", { title: "Away day", host: asha, attendees: [me], start: on(8, 8), end: on(8, 18) }),
    row("c", { title: "Offsite", start: on(9, 8), end: on(9, 18) }),
  ];
});
afterEach(tearDown);

it("shows no trace with the lab off, and goes at once when it is switched off", async () => {
  lab.settings = {};
  await start();
  expect(line()).toBeNull();
  await setLabs({ labsHoldFocus: true });
  expect(line()?.textContent).toContain("2 open stretches of 90 minutes or more left this week");
  await setLabs({});
  expect(line()).toBeNull();
  expect(lab.mine.update).not.toHaveBeenCalled();
});

it("holds the best stretch as an Only me event on this device, then takes it back", async () => {
  await start();
  expect(line()?.textContent).toContain("around the events you are on");
  await pressHold();
  expect(lab.shared.update).not.toHaveBeenCalled();
  expect(lab.mine.update).toHaveBeenCalledExactlyOnceWith(expect.any(String), expect.objectContaining({
    title: "Focus time", start: on(7, 13), end: on(7, 15), attendees: [], host: me,
  }));
  expect(line()?.textContent).toContain("only on this device");
  expect(root.querySelector('.ev-body[aria-label^="Focus time"]')?.getAttribute("aria-label")).toContain("only you can see it");
  expect(document.activeElement).toBe(button("Undo"));
  await press("Undo");
  expect(lab.mine.remove).toHaveBeenCalledExactlyOnceWith(expect.any(String), { ifSeq: 101 });
  expect(lab.mine.rows).toHaveLength(0);
  expect(line()?.textContent).toContain("Took “Focus time” back off");
  expect(document.activeElement?.textContent).toMatch(/^Hold /);
});

it("does not take back a block that changed since, or one that is already gone", async () => {
  await start();
  await pressHold();
  const block = need(lab.mine.rows[0], "the block");
  lab.mine.rows = [{ ...block, seq: 500 }];
  await press("Undo");
  expect(lab.mine.remove).not.toHaveBeenCalled();
  expect(line()?.textContent).toContain("so it was left as it is");
  await pressHold();
  lab.mine.rows = [block];
  await press("Undo");
  expect(lab.mine.remove).not.toHaveBeenCalled();
  expect(line()?.textContent).toContain("already gone");
});

it("writes one block however often it is pressed, and says when it could not", async () => {
  await start();
  const hold = need(starting("Hold ", need(line(), "the line")), "Hold");
  await act(async () => { hold.click(); hold.click(); await new Promise((r) => setTimeout(r, 0)); });
  expect(lab.mine.update).toHaveBeenCalledTimes(1);
  await press("Done");
  expect(line()?.textContent).toContain("2 open stretches");
  lab.mine.update.mockRejectedValueOnce(new Error("The disk is full."));
  await pressHold();
  expect(line()?.textContent).toContain("The time could not be held: The disk is full.");
  expect(starting("Hold ")).toBeTruthy();
});

it("offers the other stretches in a menu", async () => {
  await start();
  await press("Other times");
  await vi.waitFor(() => expect(document.querySelector('[role="menu"]')).toBeTruthy());
  const items = [...document.querySelectorAll<HTMLButtonElement>('[role="menuitem"]')];
  expect(items).toHaveLength(1);
  await click(items[0], "the first of them");
  expect(lab.mine.rows[0]?.value).toMatchObject({ start: on(7, 9, 15), end: on(7, 11, 15) });
});

it("is above Day too and offers the day in view; not in Month or Agenda, and not for a week gone by", async () => {
  await start();
  await press("Day");
  expect(starting("Hold ", need(line(), "the line"))?.textContent).toContain("Wed");
  await press("Month");
  expect(line()).toBeNull();
  await press("Agenda");
  expect(line()).toBeNull();
  await press("Week");
  await press("Previous week");
  expect(line()).toBeNull();
  await press("Next week");
  await press("Next week");
  expect(line()?.textContent).toContain("5 open stretches of 90 minutes or more in the week shown");
});

it("is hidden where a block could not stay on this device", async () => {
  lab.mine.readOnly = true;
  await start();
  expect(line()).toBeNull();
});

it("is hidden when the Only me room could not be opened, rather than write to the team", async () => {
  lab.privateError = new Error("no room");
  await start();
  await vi.waitFor(() => expect(root.textContent).toContain("could not be opened"));
  expect(line()).toBeNull();
});

it("says so when nothing is left this week", async () => {
  lab.shared.rows = [row("full", { start: on(5, 8), end: on(5, 18), repeat: "daily" })];
  await start();
  expect(line()?.textContent).toContain("No open stretch of 90 minutes or more left this week.");
  expect(buttons(need(line(), "the line"))).toHaveLength(0);
});

it("says nothing about a block whose answer comes after the lab was switched off", async () => {
  await start();
  let answer: (v: { id: string; value: unknown; seq: number }) => void = () => {};
  lab.mine.update.mockReturnValueOnce(new Promise((done) => { answer = done; }));
  await pressHold();
  expect(starting("Holding…")?.disabled).toBe(true);
  await setLabs({});
  await act(async () => { answer({ id: "x", value: {}, seq: 1 }); });
  expect(line()).toBeNull();
  await setLabs({ labsHoldFocus: true });
  expect(line()?.textContent).not.toContain("Held");
});

it("goes to time the team keeps free of meetings first, and says so", async () => {
  const zone = new Intl.DateTimeFormat().resolvedOptions().timeZone;
  lab.shared.rows = [row("a", { title: "Planning", start: on(7, 12), end: on(7, 13) })];
  lab.kept.rows = [{ id: "team", by: asha.id, seq: 5, value: { name: "Asha", times: [{ id: "t1", days: [4], from: 840, to: 1020, zone }] } }];
  await start();
  await vi.waitFor(() => expect(starting("Hold Thu", need(line(), "the line"))?.title).toContain("In time kept free of meetings here."));
  await pressHold();
  expect(lab.mine.update).toHaveBeenCalledExactlyOnceWith(expect.any(String), expect.objectContaining({ start: on(8, 14), end: on(8, 16) }));
});
