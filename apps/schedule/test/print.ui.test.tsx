// @vitest-environment happy-dom
// "Print or save a picture": what is offered, what the page leaves out, and what is said when this window cannot do it.
import { render } from "preact";
import { act } from "preact/test-utils";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import type { ScheduleEvent, Stored } from "../src/model";
import { NO_LABELS } from "../src/labels";
import { PrintDialog } from "../src/PrintDialog";

const at = (d: number, h: number) => new Date(2026, 11, d, h).getTime();
const ev = (id: string, title: string, d: number, own = false, more: Partial<ScheduleEvent> = {}): Stored => ({ id, private: own, readOnly: false, value: { title, kind: "meeting", start: at(d, 10), end: at(d, 11), host: { id: "me", name: "Ravi" }, attendees: [], ...more } });
const stored = [ev("a", "Planning", 23), ev("b", "Dentist", 24, true), ev("c", "Retro", 30)];

let root: HTMLDivElement;
beforeEach(() => { root = document.createElement("div"); document.body.append(root); });
afterEach(() => { act(() => render(null, root)); root.remove(); vi.restoreAllMocks(); });
const show = (more: Partial<Parameters<typeof PrintDialog>[0]> = {}) => act(() => render(
  <PrintDialog labels={NO_LABELS} view="week" at={at(23, 9)} stored={stored} shared away={[]} place="Acme" now={at(23, 9)} hour12 weekStart={1} onClose={() => {}} {...more} />, root));
const page = () => decodeURIComponent(root.querySelector<HTMLImageElement>(".print-stage img")?.getAttribute("src") ?? "");
const button = (name: string | RegExp) => { const b = [...root.querySelectorAll<HTMLElement>("button, [role=radio]")].find((x) => { const t = x.getAttribute("aria-label") ?? x.textContent ?? ""; return typeof name === "string" ? t === name : name.test(t); }); if (!b) throw new Error(`no ${String(name)}`); return b; };
const press = async (name: string | RegExp) => { await act(async () => { button(name).click(); await Promise.resolve(); }); };

it("starts at what is on screen, and leaves Only me events out of a shared schedule until they are ticked", async () => {
  show();
  expect(page()).toContain("Planning");
  expect(page()).not.toContain("Dentist");
  expect(page()).toContain("Without Only me events");
  await act(async () => { root.querySelector<HTMLInputElement>("input[type=checkbox]")?.click(); });
  expect(page()).toContain("Dentist");
  expect(page()).not.toContain("Without Only me events");
});

it("has nothing to tick where nobody else sees the schedule", () => {
  show({ shared: false });
  expect(page()).toContain("Dentist");
  expect(root.querySelector("input[type=checkbox]")).toBeNull();
});

it("goes to the week after, to the month and to the year, which has no list", async () => {
  show();
  await press("Next week");
  expect(page()).toContain("Retro");
  expect(page()).not.toContain("Planning");
  await press("Month");
  expect(page()).toContain("December 2026");
  await press("List");
  expect(page()).toContain("Wednesday, December 30");
  await press("Year");
  expect(page()).toContain("6 or more");
  expect([...root.querySelectorAll("[role=radio]")].map((r) => r.textContent)).not.toContain("List");
});

it("opens the agenda as a list, with what the search leaves", () => {
  show({ view: "agenda", keep: (o) => o.value.title === "Planning", filtered: "Only events that match “plan”", stored: [...stored, ev("d", "Lunch", 23)] });
  expect(page()).toContain("Planning");
  expect(page()).not.toContain("Lunch");
  expect(page()).toContain("Only events that match “plan”");
});

it("gives the print window the pages alone, and tidies up after it", async () => {
  const seen: string[] = [];
  window.print = () => { window.dispatchEvent(new Event("beforeprint")); seen.push(document.title, document.querySelector(".schedule-print")?.shadowRoot?.innerHTML ?? ""); window.dispatchEvent(new Event("afterprint")); };
  show();
  await press("Print…");
  expect(seen[0]).toBe("schedule-2026-12-21-week");
  expect(seen[1]).toContain("Planning");
  expect(document.querySelector(".schedule-print")).toBeNull();
});

it("says so when this window has no way to print, and offers the picture", async () => {
  vi.useFakeTimers();
  window.print = () => {};
  show();
  await press("Print…");
  await act(async () => { await vi.advanceTimersByTimeAsync(2000); });
  expect(root.textContent).toContain("This window cannot print. Save a picture, then print that.");
  expect(document.querySelector(".schedule-print")).toBeNull();
  vi.useRealTimers();
});

it("shows the person's labels in colour with a key, and on a shared schedule only once they are ticked", async () => {
  const labels = { labels: [{ id: "l", name: "Deep work", color: "teal" as const }], on: new Map([["a", "l"]]) };
  const tick = () => [...root.querySelectorAll("label")].find((l) => l.textContent?.includes("Show my labels"))?.querySelector("input");
  show({ labels });
  expect(page()).not.toContain("Deep work");
  await act(async () => { tick()?.click(); });
  expect(page()).toContain("Deep work");
  expect(page()).toContain("#16888a");
  await press("Black and white");
  expect(page()).not.toContain("#16888a");
  await press("List");
  expect(page()).toContain("Deep work");
  // Nothing in it has a label: nothing to tick.
  show({ labels: { ...labels, on: new Map() } });
  expect(tick()).toBeUndefined();
});
