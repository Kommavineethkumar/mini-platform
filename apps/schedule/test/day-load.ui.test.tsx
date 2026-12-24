// @vitest-environment happy-dom
// "How full each day is" (Labs) in the Week view of the whole app.
import { render } from "preact";
import { act } from "preact/test-utils";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { asha, button, lab, me, press, root, row, setLabs, setUp, tearDown } from "./labsHarness";

vi.mock("@mini/sdk", async (load) => (await import("./labsHarness")).sdkMock(await load<object>()));
vi.mock("@mini/kit", async (load) => (await import("./labsHarness")).kitMock(await load<object>()));
import { App } from "../src/App";

// Monday 5 February 2024, before the working day.
const on = (d: number, h: number, m = 0) => new Date(2024, 1, d, h, m).getTime();
const heads = () => [...root.querySelectorAll<HTMLElement>(".day-head")].filter((h) => h.querySelector(".day-load"));
const words = () => [...root.querySelectorAll(".load-words")].map((w) => w.textContent);
const said = () => root.querySelector(".load-said")?.textContent;
const start = async () => {
  await act(async () => render(<App />, root));
  await vi.waitFor(() => expect(button("Week")).toBeTruthy());
};

beforeEach(() => {
  setUp(on(5, 7));
  lab.settings = { labsDayLoad: true };
  lab.shared.rows = [
    row("a", { title: "Workshop", start: on(6, 9), end: on(6, 14) }),
    row("b", { title: "Overlap", host: asha, attendees: [me], start: on(6, 12), end: on(6, 15) }),
    row("c", { title: "Not mine", host: asha, start: on(8, 8), end: on(8, 18) }),
  ];
  lab.mine.rows = [row("d", { title: "Dentist", start: on(7, 9), end: on(7, 10) })];
});
afterEach(tearDown);

it("shows a bar and a few words in each weekday's head, said in full to a screen reader", async () => {
  await start();
  expect(words()).toEqual(["Nothing booked", "6 hr booked", "Mostly free", "Nothing booked", "Nothing booked"]);
  const tuesday = heads()[1];
  expect(tuesday?.querySelector(".sr-only")?.textContent).toBe(", 6 hr of 10 hr booked in working hours");
  expect(tuesday?.querySelector(".load-bar")?.getAttribute("aria-hidden")).toBe("true");
  expect(tuesday?.querySelector<HTMLElement>(".load-fill")?.style.transform).toBe("scaleX(0.6)");
  expect(said()).toBe("Tuesday is the fullest day; today is open.");
  expect(lab.shared.update).not.toHaveBeenCalled();
});

it("shows no trace with the lab off, goes at once when it is switched off, and is in Week only", async () => {
  lab.settings = {};
  await start();
  const trace = () => root.querySelector(".day-load, .load-said, .with-loads");
  expect(trace()).toBeNull();
  await setLabs({ labsDayLoad: true });
  expect(trace()).toBeTruthy();
  for (const view of ["Day", "Month", "Agenda"]) { await press(view); expect(trace()).toBeNull(); }
  await press("Week");
  expect(trace()).toBeTruthy();
  await setLabs({});
  expect(trace()).toBeNull();
});

it("is not changed by a search, and follows an event that is added", async () => {
  await start();
  await act(async () => { const s = root.querySelector<HTMLInputElement>('input[aria-label="Search events"]'); if (s) { s.value = "dentist"; s.dispatchEvent(new Event("input", { bubbles: true })); } });
  expect(words()[1]).toBe("6 hr booked");
  await act(async () => { await lab.shared.update("e", row("e", { start: on(9, 8), end: on(9, 18) }).value); });
  expect(words()[4]).toBe("Fully booked");
});

it("says nothing about a day before the events have been read", async () => {
  lab.shared.status = "loading";
  await start();
  expect(words()).toEqual([]);
  await act(async () => { lab.shared.status = "live"; lab.shared.tell(); });
  expect(words()).toHaveLength(5);
});

it("leaves the week's one line to Hold focus time when both are on", async () => {
  lab.settings = { labsDayLoad: true, labsHoldFocus: true };
  await start();
  expect(words()).toHaveLength(5);
  expect(root.querySelector(".hold-line")).toBeTruthy();
  expect(said()).toBeUndefined();
  await setLabs({ labsDayLoad: true });
  expect(said()).toContain("Tuesday is the fullest day");
});
