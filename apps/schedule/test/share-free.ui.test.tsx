// @vitest-environment happy-dom
// "Share when you are free" (Labs) from the header's More menu, in the whole app.
import { render } from "preact";
import { act } from "preact/test-utils";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { asha, button, click, field, lab, me, need, press, root, row, setLabs, setUp, tearDown } from "./labsHarness";

vi.mock("@mini/sdk", async (load) => (await import("./labsHarness")).sdkMock(await load<object>()));
vi.mock("@mini/kit", async (load) => (await import("./labsHarness")).kitMock(await load<object>()));
import { App } from "../src/App";

// Wednesday 7 February 2024.
const on = (d: number, h: number, m = 0) => new Date(2024, 1, d, h, m).getTime();
const written = vi.fn(async (_text: string) => {});
const panel = () => document.querySelector<HTMLElement>('[role="dialog"]');
const text = () => document.querySelector<HTMLTextAreaElement>(".share-text")?.value ?? null;
const boxes = () => [...document.querySelectorAll<HTMLInputElement>(".share-times input")];
const menuRow = () => [...document.querySelectorAll<HTMLElement>('[role^="menuitem"]')].find((b) => b.textContent?.includes("Copy my free times"));
const start = async () => {
  await act(async () => render(<App />, root));
  await vi.waitFor(() => expect(button("Week")).toBeTruthy());
};
const openPanel = async () => {
  await press("More");
  await click(menuRow(), "Copy my free times");
};
const choose = (label: string, value: string) => act(async () => {
  const s = field(label) as unknown as HTMLSelectElement;
  s.value = value;
  s.dispatchEvent(new Event("change", { bubbles: true }));
});

beforeEach(() => {
  setUp(on(7, 9));
  written.mockReset().mockResolvedValue(undefined);
  Object.defineProperty(navigator, "clipboard", { configurable: true, value: { writeText: written } });
  lab.settings = { labsShareFree: true };
  lab.shared.rows = [
    row("a", { title: "Planning", attendees: [asha], start: on(7, 12), end: on(7, 13) }),
    row("b", { title: "Asha alone", host: asha, start: on(7, 15), end: on(7, 16) }),
  ];
  lab.mine.rows = [row("p", { title: "Dentist", start: on(8, 8), end: on(8, 17) })];
});
afterEach(tearDown);

it("with the lab off the More menu has no such row", async () => {
  lab.settings = {};
  await start();
  await press("More");
  expect(menuRow()).toBeUndefined();
  expect(panel()).toBeNull();
});

it("lists the open times, leaves one out, and copies exactly what is shown", async () => {
  await start();
  await openPanel();
  expect(text()).toContain("- Wed 7 Feb, 9 AM to 12 PM\n- Wed 7 Feb, 1 PM to 6 PM\n- Thu 8 Feb, 5 PM to 6 PM\n- Fri 9 Feb, 8 AM to 6 PM");
  expect(panel()?.textContent).not.toMatch(/Dentist|Planning|Asha/);
  expect(panel()?.textContent).toContain("Only me events");
  await act(async () => need(boxes()[1], "the second time").click());
  expect(text()).not.toContain("1 PM to 6 PM");
  await press("Copy");
  expect(written).toHaveBeenCalledExactlyOnceWith(text());
  expect(panel()?.querySelector(".share-said")?.textContent).toContain("Copied");
  // Another choice makes another text: it is no longer the one that was copied.
  await choose("Look ahead", "3");
  expect(text()).not.toContain("Mon 12 Feb");
  expect(text()).not.toContain("1 PM to 6 PM");
  expect(panel()?.querySelector(".share-said")?.textContent).toBe("");
  await choose("Shortest time", "120");
  expect(text()).not.toContain("Thu 8 Feb");
  expect(lab.shared.update).not.toHaveBeenCalled();
});

it("has nothing to copy when every time is left out, or none is open", async () => {
  lab.shared.rows = [row("x", { start: on(5, 0), end: on(12, 0), attendees: [asha] })];
  await start();
  await openPanel();
  await choose("Look ahead", "3");
  expect(panel()?.textContent).toContain("No open time of 1 hr or more in the next 3 working days");
  expect(button("Copy", panel() ?? document)?.disabled).toBe(true);
  await choose("Look ahead", "5");
  for (const b of boxes()) await act(async () => b.click());
  expect(panel()?.textContent).toContain("Every time is left out");
  expect(button("Copy", panel() ?? document)?.disabled).toBe(true);
});

it("adds the second clock's times by city when that lab is on and set, and only then", async () => {
  lab.kv.set("schedule:secondClock", { zone: "Pacific/Kiritimati", name: "Mum" });
  await start();
  await openPanel();
  expect(text()).not.toContain("Kiritimati");
  await setLabs({ labsShareFree: true, labsSecondClock: true });
  await vi.waitFor(() => expect(text()).toContain(" in Kiritimati)"));
  expect(text()).not.toContain("Mum");
});

it("says so when copying is not allowed, with the text left to copy by hand", async () => {
  written.mockRejectedValue(new Error("denied"));
  Object.defineProperty(document, "execCommand", { configurable: true, value: () => false });
  await start();
  await openPanel();
  await press("Copy");
  expect(panel()?.querySelector(".share-said")?.textContent).toContain("could not copy it");
  expect(document.activeElement).toBe(document.querySelector(".share-text"));
  expect(document.querySelectorAll("textarea")).toHaveLength(1);
});

it("says when Only me events are not counted", async () => {
  lab.privateError = new Error("locked");
  await start();
  await openPanel();
  expect(text()).toContain("Thu 8 Feb, 8 AM to 6 PM");
  expect(panel()?.textContent).toContain("could not be opened, so they are not counted");
});

it("closes with Escape back to More, and at once when switched off", async () => {
  await start();
  await openPanel();
  await act(async () => { need(boxes()[0], "a tick").focus(); need(boxes()[0], "a tick").dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true, cancelable: true })); });
  expect(panel()).toBeNull();
  expect(document.activeElement?.getAttribute("aria-label")).toBe("More");
  await openPanel();
  await setLabs({});
  expect(panel()).toBeNull();
  await setLabs({ labsShareFree: true });
  expect(panel()).toBeNull();
});

it("leaves out what the team keeps free of meetings, and says so", async () => {
  const zone = new Intl.DateTimeFormat().resolvedOptions().timeZone;
  lab.kept.rows = [{ id: "team", by: asha.id, seq: 5, value: { name: "Asha", times: [{ id: "t1", days: [5], from: 480, to: 720, zone }] } }];
  await start();
  await openPanel();
  expect(text()).toContain("Fri 9 Feb, 12 PM to 6 PM");
  expect(text()).not.toContain("Fri 9 Feb, 8 AM");
  expect(panel()?.textContent).toContain("Time kept free of meetings here is left out.");
});

it("leaves out this person's own days away, and says so only when one is among the days shown", async () => {
  const gone = (from: string, to: string) => ({ id: `a1~${me.id}`, by: me.id, seq: 1, value: { from, to, name: me.name } });
  lab.away.rows = [gone("2024-02-09", "2024-02-09")];
  await start();
  await openPanel();
  expect(text()).toContain("Wed 7 Feb");
  expect(text()).not.toContain("Fri 9 Feb");
  expect(panel()?.textContent).toContain("The days you are away are left out.");
  // Weeks from now: nothing was left out of these days, so nothing is said.
  await act(async () => { lab.away.rows = [gone("2024-04-01", "2024-04-02")]; lab.away.tell(); });
  expect(text()).toContain("Fri 9 Feb");
  expect(panel()?.textContent).not.toContain("days you are away");
});
