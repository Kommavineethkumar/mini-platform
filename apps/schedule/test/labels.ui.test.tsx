// @vitest-environment happy-dom
// Labels on the screen: from the menu, the form and the window, on a team's event too, and never written into one.
import { render } from "preact";
import { act } from "preact/test-utils";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { asha, button, buttons, click, lab, need, press, root, row, setUp, tearDown, type } from "./labsHarness";

vi.mock("@mini/sdk", async (load) => (await import("./labsHarness")).sdkMock(await load<object>()));
vi.mock("@mini/kit", async (load) => (await import("./labsHarness")).kitMock(await load<object>()));
import { App } from "../src/App";
import { LABELS_KEY } from "../src/labels";

const on = (d: number, h: number, m = 0) => new Date(2024, 1, d, h, m).getTime();
const cards = (id: string) => [...root.querySelectorAll<HTMLElement>(`button[data-event="${id}"]`)];
const card = (id: string) => need(cards(id)[0], id);
const pick = (text: string) => click([...document.querySelectorAll<HTMLElement>('[role="menuitem"]')].find((r) => r.textContent?.startsWith(text)), text);
const rightClick = (el: HTMLElement) => act(async () => { el.dispatchEvent(new MouseEvent("contextmenu", { bubbles: true, cancelable: true, clientX: 40, clientY: 50 })); });
const key = (el: EventTarget, k: string, o: KeyboardEventInit = {}) => act(async () => { el.dispatchEvent(new KeyboardEvent("keydown", { key: k, bubbles: true, cancelable: true, ...o })); });
const chip = (text: string) => need(buttons(root).find((b) => b.classList.contains("label-chip") && b.textContent?.includes(text)), text);
const kept = () => lab.kv.get(LABELS_KEY) as { labels: { id: string; name: string; color: string }[]; on: Record<string, string> };
const labelled = (id: string) => card(id).closest(".labelled") !== null;
const start = async () => { await act(async () => render(<App />, root)); await vi.waitFor(() => expect(cards("plan").length).toBeGreaterThan(0)); };
const seed = () => lab.kv.set(LABELS_KEY, { v: 1, labels: [{ id: "w", name: "Work", color: "blue" }, { id: "h", name: "Home", color: "pink" }], on: { plan: "w", dentist: "h" } });

beforeEach(() => {
  setUp(on(7, 8)); // a Wednesday
  lab.shared.rows = [row("plan", { title: "Planning", start: on(6, 10), end: on(6, 11, 30), host: asha })];
  lab.mine.rows = [row("dentist", { title: "Dentist", start: on(7, 9), end: on(7, 10) }), row("walk", { title: "Walk", start: on(5, 18), end: on(5, 19), repeat: "weekdays" })];
});
afterEach(tearDown);

it("shows nothing of labels until there is one, and makes the first from the menu of an event", async () => {
  await start();
  expect(root.querySelector(".label-bar")).toBeNull();
  await rightClick(card("plan"));
  await pick("Label");
  await type("Name", "Clients");
  await press("Add and use");
  await vi.waitFor(() => expect(labelled("plan")).toBe(true));
  expect(card("plan").getAttribute("aria-label")).toContain("label Clients");
  // The team's event is as it was: the label is kept beside it, on this device.
  expect(lab.shared.update).not.toHaveBeenCalled();
  expect(Object.keys(kept().on)).toEqual(["plan"]);
  await key(document.body, "z", { ctrlKey: true });
  await vi.waitFor(() => expect(labelled("plan")).toBe(false));
});

it("shows only the labels that are pressed, says so, and shows all again", async () => {
  seed(); await start();
  await vi.waitFor(() => expect(root.querySelectorAll(".label-chip")).toHaveLength(2));
  await click(chip("Work"), "Work");
  expect([cards("plan").length, cards("dentist").length, cards("walk").length]).toEqual([1, 0, 0]);
  expect(root.querySelector(".label-bar [role=status]")?.textContent).toBe("Showing only Work.");
  await click(chip("No label"), "No label");
  expect([cards("dentist").length, cards("walk").length > 0]).toEqual([0, true]);
  await press("Show all");
  expect(cards("dentist")).toHaveLength(1);
});

it("finds events by the name of their label", async () => {
  seed(); await start();
  await vi.waitFor(() => expect(labelled("dentist")).toBe(true));
  await act(async () => { const box = need(root.querySelector<HTMLInputElement>('input[aria-label="Search events"]'), "the search"); box.value = "home"; box.dispatchEvent(new Event("input", { bubbles: true })); });
  expect([cards("dentist").length, cards("plan").length]).toEqual([1, 0]);
});

it("renames, recolours and deletes in its window, each with an Undo", async () => {
  seed(); await start();
  await vi.waitFor(() => expect(button("Edit labels", root)).toBeTruthy());
  await press("Edit labels", root);
  await press("Rename or recolour Work");
  await type("Name", "Office");
  await click(document.querySelector<HTMLElement>('[role="radio"][aria-label="Red"]'), "Red");
  await press("Save");
  await vi.waitFor(() => expect(kept().labels[0]).toMatchObject({ name: "Office", color: "red" }));
  await press("Undo");
  await vi.waitFor(() => expect(kept().labels[0]).toMatchObject({ name: "Work", color: "blue" }));
  await press("Delete Home");
  await vi.waitFor(() => expect(labelled("dentist")).toBe(false));
  expect(document.querySelector(".label-back")?.textContent).toContain("Deleted Home. The event it was on stays, without a label.");
  // After the window is closed the keys take it back.
  await press("Done");
  await key(document.body, "z", { ctrlKey: true });
  await vi.waitFor(() => expect(labelled("dentist")).toBe(true));
});

it("goes along with a copy and with one date of a series that is changed by itself", async () => {
  seed(); kept().on.walk = "h"; await start();
  await vi.waitFor(() => expect(labelled("walk")).toBe(true));
  await rightClick(card("dentist"));
  await pick("Duplicate");
  expect(button("Label: Home")).toBeTruthy();
  await press("Create event");
  await vi.waitFor(() => expect(Object.values(kept().on).filter((l) => l === "h")).toHaveLength(3));
  const before = Object.keys(kept().on).length;
  await click(card("walk"), "the walk");
  await click(buttons().find((b) => b.textContent?.startsWith("Only Mon")), "only this date");
  await type("Title", "Long walk");
  await press("Save");
  await vi.waitFor(() => expect(Object.keys(kept().on)).toHaveLength(before + 1));
  expect(JSON.stringify(lab.mine.rows)).not.toContain("Home");
});

it("says so when the labels cannot be kept, and changes nothing", async () => {
  seed(); await start();
  await vi.waitFor(() => expect(labelled("plan")).toBe(true));
  await rightClick(card("plan"));
  await pick("Label");
  lab.kvFails = true;
  await pick("Home");
  await vi.waitFor(() => expect(root.textContent).toContain("This device could not keep that just now."));
  expect(kept().on.plan).toBe("w");
});

it("shows the week by label, and keeps a weekly goal", async () => {
  lab.settings.labsWeekWent = true;
  seed(); await start();
  await vi.waitFor(() => expect(labelled("dentist")).toBe(true));
  await press("More");
  await pick("Where the week went");
  await press("Set a weekly goal for Home");
  await type("Hours a week for Home", "2");
  await press("Save");
  await vi.waitFor(() => expect(kept().labels[1]).toMatchObject({ name: "Home", goal: 120 }));
  expect(document.querySelector(".label-week")?.textContent).toContain("No time of 2 hr, 1 hr still planned");
  expect(document.querySelector(".label-week")?.textContent).toContain("1 hr to plan");
});
