// @vitest-environment happy-dom
// What an event says about itself, once: its title first, and nothing the screen beside it says already.
import { render } from "preact";
import { act } from "preact/test-utils";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { button, click, lab, need, root, row, setUp, tearDown } from "./labsHarness";

vi.mock("@mini/sdk", async (load) => (await import("./labsHarness")).sdkMock(await load<object>()));
vi.mock("@mini/kit", async (load) => (await import("./labsHarness")).kitMock(await load<object>()));
import { App } from "../src/App";

const on = (d: number, h: number, m = 0) => new Date(2024, 1, d, h, m).getTime();
const block = (id: string) => need(root.querySelector<HTMLElement>(`button[data-event="${id}"]`), id);

beforeEach(async () => {
  setUp(on(6, 8));
  lab.shared.scope.kind = "personal";
  lab.shared.rows = [
    row("plan", { title: "Write the quarterly plan", start: on(7, 13), end: on(7, 15) }),
    row("team", { title: "Budget", start: on(8, 13), end: on(8, 15), attendees: [{ id: "u2", name: "Asha" }] }),
    row("task", { title: "Send the stall list to the printer", kind: "build", start: on(7, 9), end: on(7, 10), about: { app: "dev.mini.teamboard", task: "tsk_1", title: "Send the stall list to the printer" } }),
    row("todo", { title: "Phone Rosa about the keys", kind: "build", start: on(8, 9), end: on(8, 10), about: { app: "dev.mini.notes", task: "n1", title: "Phone Rosa about the keys" } }),
    row("look", { title: "Design review", kind: "review", start: on(9, 13), end: on(9, 15) }),
  ];
  await act(async () => render(<App />, root));
  await vi.waitFor(() => expect(root.querySelector('button[data-event="plan"]')).toBeTruthy());
});
afterEach(tearDown);

it("names who is on an event only when there is someone else, in a schedule that is only yours", async () => {
  expect(block("plan").querySelector(".ev-meta")?.textContent).toBe("");
  expect(block("team").querySelector(".ev-meta")?.textContent).toContain("+ 1");
  await click(button("Agenda"), "Agenda");
  expect(block("plan").querySelector(".row-who")).toBeNull();
  expect(block("team").querySelector(".row-who")?.textContent).toContain("+ 1");
});

it("gives a title the lines its event has room for", () => {
  const lines = (id: string) => Number(need(block(id).closest<HTMLElement>(".ev"), "block").style.getPropertyValue("--lines"));
  expect(lines("plan")).toBeGreaterThan(1);
  expect(lines("task")).toBe(2); // an hour, the usual length for a task, holds two lines over its time
});

it("says that a block is time for a task or a to-do, not the kind it was stored as", async () => {
  expect(block("task").getAttribute("aria-label")).toContain(", Time for a task, ");
  expect(block("todo").getAttribute("aria-label")).toContain(", Time for a to-do, ");
  await click(button("Agenda"), "Agenda");
  expect(block("todo").textContent).toContain("Time for a to-do, ");
  expect(root.textContent).not.toContain("Build session");
});

it("says the weekday and the length under the times, not the times again", async () => {
  await click(block("plan"), "plan");
  const said = [...document.querySelectorAll('[role="dialog"] .when-said')].map((p) => p.textContent);
  expect(said).toContain("Wednesday, 2 hr");
  expect(said.join(" ")).not.toContain("1 – 3");
});

it("draws the kind in Month only where it is not a meeting, and still says it", async () => {
  await click(button("Month"), "Month");
  expect(block("plan").querySelector("svg")).toBeNull();
  expect(block("plan").textContent).toContain("Meeting, ");
  expect(block("look").querySelector("svg")).toBeTruthy();
});
