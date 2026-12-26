// @vitest-environment happy-dom
// A place and the time to get there, in the whole app: set in the form, drawn in Week, kept on this device and never on a shared event.
import { render } from "preact";
import { act } from "preact/test-utils";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { click, lab, need, press, root, row, setUp, tearDown } from "./labsHarness";

vi.mock("@mini/sdk", async (load) => (await import("./labsHarness")).sdkMock(await load<object>()));
vi.mock("@mini/kit", async (load) => (await import("./labsHarness")).kitMock(await load<object>()));
import { App } from "../src/App";

const on = (d: number, h: number, m = 0) => new Date(2024, 1, d, h, m).getTime();
const KEY = "schedule.travel.v1";
const card = (id: string) => root.querySelector<HTMLElement>(`button[data-event="${id}"]`);
const dialog = () => need(document.querySelector<HTMLElement>('[role="dialog"]'), "dialog");
const selects = () => [...dialog().querySelectorAll<HTMLSelectElement>(".travel select")];
const pick = (el: HTMLSelectElement, value: string) => act(() => { el.value = value; el.dispatchEvent(new Event("change", { bubbles: true })); });
const type = (name: string, value: string) => act(() => { const el = need(dialog().querySelector<HTMLInputElement>(`[name="${name}"]`), name); el.value = value; el.dispatchEvent(new Event("input", { bubbles: true })); });
const openMore = async () => { if (!dialog().querySelector('[name="schedule-where"]')?.closest("[hidden]") && selects().length) return; const b = [...dialog().querySelectorAll("button")].find((x) => x.textContent?.startsWith("More options")); if (b?.getAttribute("aria-expanded") === "false") await click(b, "more"); };
const start = async () => { await act(async () => render(<App />, root)); await vi.waitFor(() => expect(card("plan")).toBeTruthy()); };

beforeEach(() => {
  setUp(on(5, 9, 30));
  lab.shared.rows = [
    row("plan", { title: "Planning", start: on(6, 10), end: on(6, 11), where: "Town hall, High Road" }),
    row("weekly", { title: "Weekly", start: on(6, 14), end: on(6, 15), repeat: "weekly", where: "Depot" }),
  ];
});
afterEach(tearDown);

it("keeps the way for the person alone, draws it, and leaves the shared event untouched", async () => {
  await start();
  expect(root.querySelector(".ev-way")).toBeNull();
  const before = JSON.stringify(lab.shared.rows);
  await click(card("plan"), "plan"); await openMore();
  expect(dialog().textContent).toContain("Only you see your travel time.");
  await pick(need(selects()[0], "there"), "30");
  expect(need(selects()[1], "back").value).toBe("30");
  await press("Save");
  await vi.waitFor(() => expect(lab.kv.get(KEY)).toEqual([["plan", 30, 30]]));
  expect(JSON.stringify(lab.shared.rows)).toBe(before);
  await vi.waitFor(() => expect(root.querySelectorAll(".ev-way")).toHaveLength(2));
  expect(card("plan")?.getAttribute("aria-label")).toMatch(/at Town hall, High Road, leave by 9:30.*back at 11:30/i);
});

it("a new event takes a place used before with its way, and both are kept where they belong", async () => {
  lab.kv.set(KEY, [["plan", 20, 25]]);
  await start();
  await press("New event"); await openMore();
  await type("schedule-title", "Follow up"); await type("schedule-where", "town");
  await click([...dialog().querySelectorAll<HTMLElement>(".places-before button")][0], "the place");
  expect(selects().map((s) => s.value)).toEqual(["20", "25"]);
  await press("Create event");
  const made = await vi.waitFor(() => need(lab.shared.rows.find((r) => (r.value as { title: string }).title === "Follow up"), "made"));
  expect(made.value).toMatchObject({ where: "Town hall, High Road" });
  expect(JSON.stringify(made.value)).not.toMatch(/there|"back"/);
  await vi.waitFor(() => expect(lab.kv.get(KEY)).toEqual([["plan", 20, 25], [made.id, 20, 25]]));
});

it("only this date of a series gets a way of its own, without taking it out of the series", async () => {
  await start();
  const before = JSON.stringify(lab.shared.rows);
  await click(card("weekly"), "weekly"); await openMore();
  await click([...dialog().querySelectorAll<HTMLElement>("button, [role=radio]")].find((b) => b.textContent?.startsWith("Only ")), "only this date");
  await pick(need(selects()[0], "there"), "15");
  await press("Save");
  await vi.waitFor(() => expect(lab.kv.get(KEY)).toEqual([["weekly@2024-02-06", 15, 15]]));
  expect(JSON.stringify(lab.shared.rows)).toBe(before);
});

it("says when to leave in Up next, and finds an event by its place", async () => {
  tearDown(); setUp(on(6, 9, 15));
  lab.shared.rows = [row("plan", { title: "Planning", start: on(6, 10), end: on(6, 11), where: "Town hall, High Road" }), row("other", { title: "Other", start: on(6, 16), end: on(6, 17) })];
  lab.kv.set(KEY, [["plan", 30, 0]]);
  await start();
  await vi.waitFor(() => expect(root.querySelector(".next")?.textContent).toMatch(/Leave by 9:30.*in 15 min/));
  expect(root.querySelector<HTMLAnchorElement>(".next a.where-map")?.href).toContain("openstreetmap.org/search?query=Town%20hall");
  await act(() => { const box = need(root.querySelector<HTMLInputElement>('input[type="search"], .bar-search input'), "search"); box.value = "high road"; box.dispatchEvent(new Event("input", { bubbles: true })); });
  expect(card("plan")).toBeTruthy(); expect(card("other")).toBeNull();
});
