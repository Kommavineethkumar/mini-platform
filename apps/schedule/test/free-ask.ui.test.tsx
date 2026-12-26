// @vitest-environment happy-dom
// Asking the search box whether you are free, in the whole app.
import { render } from "preact";
import { act } from "preact/test-utils";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { lab, me, need, press, root, row, setUp, tearDown } from "./labsHarness";

vi.mock("@mini/sdk", async (load) => (await import("./labsHarness")).sdkMock(await load<object>()));
vi.mock("@mini/kit", async (load) => (await import("./labsHarness")).kitMock(await load<object>()));
import { App } from "../src/App";

const on = (d: number, h: number, m = 0) => new Date(2024, 1, d, h, m).getTime();
const ada = { id: "u9", name: "Ada" };
const box = () => need(root.querySelector<HTMLInputElement>(".bar-search input"), "search box");
const type = (value: string) => act(async () => { const el = box(); el.value = value; el.dispatchEvent(new Event("input", { bubbles: true })); });
const answer = () => root.querySelector<HTMLElement>(".free-answer");
const card = (id: string) => root.querySelector(`[data-event="${id}"]`);

beforeEach(async () => {
  setUp(on(5, 9, 30));
  lab.shared.rows = [
    row("retro", { title: "Retro", start: on(8, 13), end: on(8, 14), attendees: [me] }),
    row("theirs", { title: "Not mine", start: on(8, 15), end: on(8, 16), host: ada, attendees: [] }),
    row("drinks", { title: "Friday drinks", start: on(9, 17), end: on(9, 18) }),
  ];
  lab.mine.rows = [row("own", { title: "Dentist", start: on(8, 16), end: on(8, 17) })];
  await act(async () => render(<App />, root));
  await vi.waitFor(() => expect(card("retro")).toBeTruthy());
});
afterEach(tearDown);

it("answers with the person's own time, and keeps the week in sight", async () => {
  await type("am I free thursday afternoon?");
  expect(answer()?.textContent).toContain("Thu, Feb 8, afternoon");
  expect([...need(answer(), "answer").querySelectorAll(".mini-chip")].map((c) => c.textContent)).toEqual(["12 – 1 PM", "2 – 4 PM", "5 – 6 PM"]);
  expect(answer()?.textContent).toContain("Planned: Retro, 1 – 2 PM · Dentist, 4 – 5 PM");
  expect(answer()?.textContent).not.toContain("Not mine");
  expect(card("retro")).toBeTruthy();
  expect(root.textContent).not.toContain("No event matches");
});

it("starts an event in an open time", async () => {
  await type("thursday afternoon");
  await act(async () => { [...need(answer(), "answer").querySelectorAll<HTMLButtonElement>("button")].find((b) => b.textContent === "2 – 4 PM")?.click(); });
  const dialog = need(document.querySelector('[role="dialog"]'), "form");
  expect(dialog.querySelector<HTMLInputElement>('input[type="date"]')?.value).toBe("2024-02-08");
  expect([...dialog.querySelectorAll<HTMLInputElement>('input[type="time"]')].map((i) => i.value)).toEqual(["14:00", "15:00"]);
});

it("shows the day, with the box empty and the keyboard in it", async () => {
  await type("thursday afternoon");
  await press("Show the day");
  expect(answer()).toBeNull();
  expect(box().value).toBe("");
  expect(document.activeElement).toBe(box());
  expect([...root.querySelectorAll<HTMLElement>("[data-day]")].map((d) => d.dataset.day)).toEqual(["2024-02-08"]);
});

it("is still a search for an event of that name, and for every other word", async () => {
  await type("friday");
  expect(answer()).toBeTruthy();
  expect(card("drinks")).toBeTruthy();
  expect(card("retro")).toBeNull();
  await type("retro");
  expect(answer()).toBeNull();
  expect(card("retro")).toBeTruthy();
});

it("offers no event where the person cannot add one", async () => {
  await act(async () => { lab.shared.readOnly = true; lab.mine.readOnly = true; lab.shared.tell(); lab.mine.tell(); });
  await type("thursday afternoon");
  expect(answer()?.textContent).toContain("2 – 4 PM");
  expect(answer()?.querySelectorAll(".mini-chip")).toHaveLength(0);
});
