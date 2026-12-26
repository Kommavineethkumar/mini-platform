// @vitest-environment happy-dom
import { render } from "preact";
import { act } from "preact/test-utils";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { MonthGrid } from "../src/MonthGrid";
import { addDays, expandEvents } from "../src/model";
import { boardOverlays } from "../src/overlays";

const monday = new Date(2024, 1, 5).getTime();
const weeks = [Array.from({ length: 7 }, (_, i) => addDays(monday, i))];
const calendarEntries = expandEvents([{
  id: "event-fixture", private: false, readOnly: true,
  value: { title: "Planning", kind: "meeting", start: new Date(2024, 1, 5, 10).getTime(), end: new Date(2024, 1, 5, 11).getTime(), host: { id: "person", name: "Person" }, attendees: [] },
}], { start: monday, end: addDays(monday, 7) });

let root: HTMLElement;
beforeEach(() => { root = document.body.appendChild(document.createElement("div")); });
afterEach(() => { act(() => render(null, root)); root.remove(); });

function mount(event: boolean, tasks: number) {
  const overlays = boardOverlays({
    board: { doneColumn: "complete" },
    tasks: Array.from({ length: tasks }, (_, i) => ({ id: String(i + 1), title: `Board task ${i + 1}`, due: "2024-02-05", columnId: "todo" })),
  }) ?? [];
  const onOpen = vi.fn(), onOpenItem = vi.fn(), onOpenDay = vi.fn();
  act(() => render(<MonthGrid weeks={weeks} month={monday} entries={event ? calendarEntries : []} overlays={overlays} now={monday} hour12
    onOpen={onOpen} onOpenItem={onOpenItem} onOpenDay={onOpenDay} />, root));
  const day = root.querySelector('[data-day="2024-02-05"]');
  if (!day) throw new Error("Missing fixture day");
  return { day, onOpen, onOpenItem, onOpenDay };
}

it("names Board-only dates without calling them Schedule events", () => {
  const { day, onOpenItem, onOpenDay, onOpen } = mount(false, 1);
  expect(day.querySelector(".month-open")?.getAttribute("aria-label")).toContain("1 item from another app");
  const item = day.querySelector<HTMLButtonElement>(".month-ev");
  if (!item) throw new Error("Missing Board task");
  expect(item.textContent).toContain("Board task 1");
  act(() => item.click());
  expect(onOpenItem).toHaveBeenCalledWith(expect.objectContaining({ open: { app: "dev.mini.teamboard", view: "main", params: { task: "1" } } }), expect.anything());
  expect(onOpen).not.toHaveBeenCalled();
  expect(onOpenDay).not.toHaveBeenCalled();
});

it("announces Schedule events and Board dates separately without changing overflow", () => {
  const { day, onOpen, onOpenItem, onOpenDay } = mount(true, 3);
  expect(day.querySelector(".month-open")?.getAttribute("aria-label")).toContain("1 event and 3 items from other apps");
  expect([...day.querySelectorAll(".month-ev .t")].map(row => row.textContent)).toEqual(["Planning", "Board task 1", "Board task 2"]);
  const more = day.querySelector<HTMLButtonElement>(".month-more");
  if (!more) throw new Error("Missing overflow button");
  expect(more.textContent).toBe("1 more");
  expect(more.title).toContain("See all 4 items");
  act(() => more.click());
  expect(onOpenDay).toHaveBeenCalledWith(monday);
  expect(onOpen).not.toHaveBeenCalled();
  expect(onOpenItem).not.toHaveBeenCalled();
});

it("keeps event-only and empty day names", () => {
  expect(mount(true, 0).day.querySelector(".month-open")?.getAttribute("aria-label")).toContain(", 1 event");
  expect(mount(false, 0).day.querySelector(".month-open")?.getAttribute("aria-label")).toContain(", nothing planned");
});
