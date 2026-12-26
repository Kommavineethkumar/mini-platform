// @vitest-environment happy-dom
// Several events from one text sent to Schedule: a list opens as rows to look at, a text that mentions days offers them.
import { render } from "preact";
import { act } from "preact/test-utils";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { button, buttons, field, handOver, lab, need, press, root, setUp, tearDown } from "./labsHarness";

vi.mock("@mini/sdk", async (load) => (await import("./labsHarness")).sdkMock(await load<object>()));
vi.mock("@mini/kit", async (load) => (await import("./labsHarness")).kitMock(await load<object>()));
import { App } from "../src/App";
import type { ScheduleEvent } from "../src/model";

const on = (d: number, h = 0, m = 0) => new Date(2026, 11, d, h, m).getTime();
const back = { view: "main", params: { noteId: "n_1" } };
const send = (text: string, title = "Lisbon", intent = "share.text") => handOver({ intent, from: "dev.mini.notes", data: { title, text, back } });
const PLAN = "Mon 28 Dec\n10:40 Flight\n15:00 Check in\nTue 29 Dec\n9:30 Walk through Alfama";
const start = async () => {
  await act(async () => render(<App />, root));
  await vi.waitFor(() => expect(button("Week")).toBeTruthy());
  await act(async () => { await new Promise((r) => setTimeout(r, 0)); });
};
const dialog = () => document.querySelector<HTMLElement>(".mini-dialog");
const rows = () => [...document.querySelectorAll<HTMLElement>(".sv-row")];
const made = () => lab.shared.rows.map((r) => r.value as ScheduleEvent).sort((a, b) => a.start - b.start);
const set = async (label: string, value: string) => { const i = need(document.querySelector<HTMLInputElement>(`[aria-label="${label}"]`), label); await act(async () => { i.value = value; i.dispatchEvent(new Event("input", { bubbles: true })); }); };

beforeEach(() => { setUp(on(24, 9, 5)); lab.apps = [{ id: "dev.mini.notes", name: "Notes", enabled: true }]; lab.toast = vi.fn(); });
afterEach(tearDown);

it("shows the lines, makes only what stays ticked, and remembers here where they came from", async () => {
  await start();
  await send(PLAN);
  expect(dialog()?.textContent).toContain("Events from “Lisbon”");
  expect(rows()).toHaveLength(3);
  expect(rows()[0]?.querySelector(".sv-line")?.textContent).toBe("Mon 28 Dec, 10:40 Flight");
  expect(made()).toEqual([]);
  await act(async () => { rows()[1]?.querySelector<HTMLElement>("input[type=checkbox], [role=checkbox]")?.click(); });
  await set("Title of event 1", "Flight to Lisbon");
  await press("Add 2 events");
  expect(dialog()).toBeNull();
  expect(made()).toMatchObject([{ title: "Flight to Lisbon", start: on(28, 10, 40), end: on(28, 11, 40) }, { title: "Walk through Alfama", start: on(29, 9, 30) }]);
  expect(JSON.stringify(made())).not.toMatch(/n_1|dev\.mini\.notes/);
  expect(lab.kv.get("schedule.origins.v1")).toHaveLength(2);
  expect(lab.toast).toHaveBeenCalledWith("Added 2 events", "Undo");
});

it("does not add a row without a name or a day, and says what it needs", async () => {
  await start();
  await send(PLAN);
  await set("Title of event 2", "");
  await press("Add 3 events");
  expect(made()).toEqual([]);
  expect(rows()[1]?.textContent).toContain("Give it a title.");
  // The keyboard is on the field to put right, which says what is wrong with it.
  const at = document.activeElement;
  expect(at?.getAttribute("aria-label")).toBe("Title of event 2");
  expect(document.getElementById(at?.getAttribute("aria-describedby") ?? "")?.textContent).toBe("Give it a title.");
});

it("all of it can be one event instead, and the list is one press away again", async () => {
  await start();
  await send(PLAN);
  await press("Make one event");
  expect(field("Title").value).toBe("Lisbon");
  expect(field("Notes").value).toBe(PLAN);
  await press("Add them as 3 events");
  expect(rows()).toHaveLength(3);
});

it("a text that mentions two days opens as one event, with the offer in a line", async () => {
  await start();
  await send("Priya calls Tue 29 Dec at 10:00 about the hall.\nNobody has the key.\nAsk Tom for it.\nThe deposit is due Fri 8 Jan.\nThe piano stays.");
  expect(field("Date").value).toBe("2026-12-29");
  expect(dialog()?.textContent).toContain("These words name 2 days.");
  await press("Add them as 2 events");
  expect(rows()).toHaveLength(2);
  expect(buttons().some((b) => b.textContent === "Add 2 events")).toBe(true);
});
