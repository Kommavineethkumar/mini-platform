// @vitest-environment happy-dom
// The Agenda of the week that is going on opens at today, in the whole app.
import { render } from "preact";
import { act } from "preact/test-utils";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { lab, press, root, row, setUp, tearDown } from "./labsHarness";

vi.mock("@mini/sdk", async (load) => (await import("./labsHarness")).sdkMock(await load<object>()));
vi.mock("@mini/kit", async (load) => (await import("./labsHarness")).kitMock(await load<object>()));
import { App } from "../src/App";

const on = (d: number, h = 0) => new Date(2024, 1, d, h).getTime();
const list = () => root.querySelector<HTMLElement>(".agenda");
/** Every day of the list is 100 high, one under the other: happy-dom lays nothing out. */
const lay = () => vi.spyOn(HTMLElement.prototype, "getBoundingClientRect").mockImplementation(function (this: HTMLElement) {
  const at = this.classList.contains("agenda-day") ? [...(this.parentElement?.querySelectorAll(".agenda-day") ?? [])].indexOf(this) * 100 : 0;
  return new DOMRect(0, at, 400, 100);
});

beforeEach(async () => {
  setUp(on(8, 9));
  lay();
  lab.shared.rows = [6, 7, 9].map((d) => row(`e${d}`, { title: `Event ${d}`, start: on(d, 10), end: on(d, 11) }));
  lab.shared.rows.push(row("later", { title: "Later", start: on(14, 10), end: on(14, 11) }));
  await act(async () => render(<App />, root));
  await vi.waitFor(() => expect(root.querySelector("[data-event]")).toBeTruthy());
});
afterEach(async () => { vi.restoreAllMocks(); await tearDown(); });

it("opens at today, or the next day with something on it, and then stays where the person reads", async () => {
  await press("Agenda");
  expect(list()?.scrollTop).toBe(200);
  await act(async () => { const l = list(); if (l) l.scrollTop = 40; lab.shared.rows = lab.shared.rows.filter((r) => r.id !== "e9"); lab.shared.tell(); });
  expect(list()?.scrollTop).toBe(40);
});

it("opens another week at its first day", async () => {
  await press("Agenda");
  await act(async () => { document.body.dispatchEvent(new KeyboardEvent("keydown", { key: "ArrowRight", bubbles: true, cancelable: true })); });
  expect(list()?.textContent).toContain("Later");
  expect(list()?.querySelectorAll(".agenda-day")).toHaveLength(1);
});
