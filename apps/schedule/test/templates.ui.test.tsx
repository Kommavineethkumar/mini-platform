// @vitest-environment happy-dom
// Event templates on screen: kept from an event, started from in the form, and looked after in their window.
import { render } from "preact";
import { act } from "preact/test-utils";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { asha, click, field, lab, me, need, press, root, row, setUp, tearDown, type } from "./labsHarness";

vi.mock("@mini/sdk", async (load) => (await import("./labsHarness")).sdkMock(await load<object>()));
vi.mock("@mini/kit", async (load) => (await import("./labsHarness")).kitMock(await load<object>()));
import { App } from "../src/App";
import type { ScheduleEvent } from "../src/model";
import { TEMPLATES_KEY, readTemplates } from "../src/templates";

const on = (d: number, h: number, m = 0) => new Date(2024, 1, d, h, m).getTime();
const card = (id: string) => root.querySelector<HTMLElement>(`button[data-event="${id}"]`);
const start = async () => { await act(async () => render(<App />, root)); await vi.waitFor(() => expect(card("plan")).toBeTruthy()); };
const keptNow = () => readTemplates(lab.kv.get(TEMPLATES_KEY));
const names = () => [...document.querySelectorAll(".tpl-window .tpl-list[aria-label='Your templates'] .tpl-name")].map((n) => n.textContent);
const labelled = (name: string) => need(document.querySelector<HTMLElement>(`[aria-label="${name}"]`), name);
const keep = async (title: string) => { await click(card("plan"), "Planning"); await press("More", need(document.querySelector(".mini-dialog"), "the dialog")); await press("Keep as a template"); await vi.waitFor(() => expect(keptNow().some((t) => t.name === title)).toBe(true)); await press("Cancel"); };
const goToWindow = async () => { await press("New event"); await click([...document.querySelectorAll<HTMLElement>(".tpl-line > button")].at(-1), "the line"); await press("All templates…"); };
const openWindow = async () => { await goToWindow(); await vi.waitFor(() => expect(document.querySelector(".tpl-window .tpl-card")).toBeTruthy()); };

beforeEach(() => {
  setUp(on(7, 8));
  lab.shared.rows = [row("plan", { title: "Planning", kind: "review", start: on(6, 10), end: on(6, 11, 30), host: me, attendees: [asha], notes: "Bring the numbers", labels: ["work"] } as Partial<ScheduleEvent>)];
});
afterEach(tearDown);

it("keeps an event as a template and makes a new one from it, with what this version does not know", async () => {
  await start();
  await keep("Planning");
  await press("New event");
  await type("Title", "pla");
  await click(labelled("Fill in from the template Planning, 1 hr 30 min · Asha"), "the template");
  expect([field("Title").value, field("Starts").value, field("Ends").value]).toEqual(["Planning", "08:30", "10:00"]);
  await press("Create event");
  const made = need(lab.shared.rows.find((r) => r.id !== "plan"), "the new event");
  expect(made.value).toMatchObject({ title: "Planning", kind: "review", start: on(7, 8, 30), end: on(7, 10), attendees: [asha], notes: "Bring the numbers", labels: ["work"] });
});

it("offers starters to someone with none, in one quiet button, and puts what to talk about on the event", async () => {
  await start();
  await press("New event");
  await press("Start from a template");
  await click([...document.querySelectorAll<HTMLElement>('[role="menuitem"]')].find((m) => m.textContent?.includes("Interview")), "Interview");
  expect(document.querySelector(".tpl-from")?.textContent).toContain("From your template Interview");
  await press("Create event");
  await vi.waitFor(() => expect(lab.talk.rows.filter((r) => r.id.startsWith("p~"))).toHaveLength(4));
  expect(keptNow()).toEqual([]);
});

it("renames, moves, deletes and undoes in the window", async () => {
  lab.kv.set(TEMPLATES_KEY, { v: 1, templates: ["One", "Two", "Three"].map((name) => ({ id: name, name, minutes: 30, points: [], fields: { title: name, kind: "meeting", attendees: [] } })) });
  await start();
  await openWindow();
  expect(names()).toEqual(["One", "Two", "Three"]);
  await click(labelled("More for Three"), "More"); await click([...document.querySelectorAll<HTMLElement>('[role="menuitem"]')].find((m) => m.textContent?.startsWith("Move up")), "Move up");
  await vi.waitFor(() => expect(names()).toEqual(["One", "Three", "Two"]));
  await click(labelled("More for One"), "More"); await press("Delete");
  await vi.waitFor(() => expect(names()).toEqual(["Three", "Two"]));
  await press("Undo");
  await vi.waitFor(() => expect(names()).toEqual(["One", "Three", "Two"]));
  await click(labelled("More for Two"), "More"); await press("Rename");
  const box = need(document.querySelector<HTMLInputElement>('[aria-label="New name for Two"]'), "the name");
  await act(async () => { box.value = "Second"; box.dispatchEvent(new Event("input", { bubbles: true })); });
  await press("Rename");
  await vi.waitFor(() => expect(keptNow().map((t) => [t.name, t.fields.title])).toEqual([["One", "One"], ["Three", "Three"], ["Second", "Second"]]));
});

it("says so when they cannot be read, and changes nothing", async () => {
  lab.kv.set(TEMPLATES_KEY, { v: 9 });
  await start();
  await goToWindow();
  await vi.waitFor(() => expect(document.querySelector(".tpl-window")?.textContent).toContain("could not be opened"));
  expect(lab.kv.get(TEMPLATES_KEY)).toEqual({ v: 9 });
});
