// @vitest-environment happy-dom
import { render } from "preact";
import { act } from "preact/test-utils";
import { expect, it, vi } from "vitest";
import { HOUR_PX, WeekGrid } from "../src/WeekGrid";
import { addDays, atMinute, dayKey, type Occurrence } from "../src/model";
import type { OverlayItem } from "../src/overlays";

function must<T>(value: T | null | undefined, what: string): T {
  if (value === null || value === undefined) throw new Error(`Missing ${what}`);
  return value;
}

it.each(["pointerup", "pointercancel"] as const)("ignores a second pointer's %s during an event move", async release => {
  const day = +new Date(2026, 11, 9);
  const start = atMinute(day, 9 * 60);
  const original = { id: "fixture", eventId: "fixture", day: dayKey(day), readOnly: false, private: false, repeating: false,
    value: { title: "Design review", kind: "meeting", start, end: atMinute(day, 10 * 60), host: { id: "me", name: "Me" }, attendees: [] },
  } satisfies Occurrence;
  const onChange = vi.fn(), onCreate = vi.fn(), onOpen = vi.fn();
  const root = document.body.appendChild(document.createElement("div"));
  const fire = (target: EventTarget, name: string, pointerId: number, clientY: number) => {
    target.dispatchEvent(new PointerEvent(name, { pointerId, pointerType: "touch", button: 0, clientX: 20, clientY, bubbles: true }));
  };

  try {
    await act(() => render(<WeekGrid days={[day]} entries={[original]} overlays={[]} now={day}
      hour12={false} readOnly={false} onOpen={onOpen} onOpenItem={() => {}} onCreate={onCreate} onChange={onChange} />, root));
    const cols = root.querySelector(".cols");
    const column = root.querySelector(".col");
    const event = root.querySelector(".ev-body");
    if (!cols || !column || !event) throw new Error("Missing schedule grid fixture");
    cols.getBoundingClientRect = () => new DOMRect(0, 0, 400, 24 * HOUR_PX);
    const grab = 9 * HOUR_PX;
    await act(() => fire(event, "pointerdown", 11, grab));
    await act(() => {
      fire(column, "pointerdown", 12, 16 * HOUR_PX);
      fire(window, "pointermove", 12, 17 * HOUR_PX);
      fire(window, release, 12, 17 * HOUR_PX);
    });
    expect(onChange).not.toHaveBeenCalled();
    expect(onCreate).not.toHaveBeenCalled();
    expect(onOpen).not.toHaveBeenCalled();
    await act(() => fire(window, "pointermove", 11, grab + HOUR_PX / 2));
    await act(() => fire(window, "pointerup", 11, grab + HOUR_PX / 2));
    expect(onChange).toHaveBeenCalledExactlyOnceWith(original.id, expect.objectContaining({
      start: atMinute(day, 9 * 60 + 30), end: atMinute(day, 10 * 60 + 30),
    }));
    expect(onCreate).not.toHaveBeenCalled();
  } finally {
    await act(() => render(null, root));
    root.remove();
  }
});

it.each(["moved remotely", "made read-only"] as const)("does not commit a drag after the event was %s", async change => {
  const day = +new Date(2026, 11, 9);
  const original = { id: "fixture", eventId: "fixture", day: dayKey(day), readOnly: false, private: false, repeating: false,
    value: { title: "Design review", kind: "meeting", start: atMinute(day, 9 * 60), end: atMinute(day, 10 * 60), host: { id: "me", name: "Me" }, attendees: [] },
  } satisfies Occurrence;
  const onChange = vi.fn();
  const root = document.body.appendChild(document.createElement("div"));
  const show = (entry: Occurrence) => act(() => render(<WeekGrid days={[day]} entries={[entry]} overlays={[]} now={day}
    hour12={false} readOnly={false} onOpen={() => {}} onOpenItem={() => {}} onCreate={() => {}} onChange={onChange} />, root));
  const fire = (target: EventTarget, name: string, clientY: number) => {
    target.dispatchEvent(new PointerEvent(name, { pointerId: 11, button: 0, clientX: 20, clientY, bubbles: true }));
  };
  try {
    await show(original);
    const columns = root.querySelector(".cols");
    const event = root.querySelector(".ev-body");
    if (!columns || !event) throw new Error("Expected a visible event in the week grid");
    columns.getBoundingClientRect = () => new DOMRect(0, 0, 400, 24 * HOUR_PX);
    const grab = 9 * HOUR_PX;
    await act(() => fire(event, "pointerdown", grab));
    await act(() => fire(window, "pointermove", grab + HOUR_PX / 2));
    expect(root.querySelector(".dragging")).not.toBeNull();
    // An hour long and by itself, it has room for its hours in it.
    expect(root.querySelector(".drag-time")).toBeNull();

    await show(change === "made read-only" ? { ...original, readOnly: true } : {
      ...original, value: { ...original.value, start: atMinute(day, 11 * 60), end: atMinute(day, 12 * 60) },
    });
    await act(() => fire(window, "pointerup", grab + HOUR_PX / 2));
    expect(onChange).not.toHaveBeenCalled();
    expect(root.querySelector(".dragging")).toBeNull();
  } finally {
    await act(() => render(null, root));
    root.remove();
  }
});

it.each(["next day", "week view"] as const)("does not make a draft from an old empty-grid drag after switching to %s", async destination => {
  const day = +new Date(2026, 11, 9), next = addDays(day, 1);
  const dates = destination === "next day" ? [next] : Array.from({ length: 7 }, (_, index) => addDays(day, index));
  const root = document.body.appendChild(document.createElement("div"));
  const onCreate = vi.fn();
  const show = (days: number[]) => act(() => render(<WeekGrid days={days} entries={[]} overlays={[]} now={day}
    hour12={false} readOnly={false} onOpen={() => {}} onOpenItem={() => {}} onCreate={onCreate} onChange={() => {}} />, root));
  const fire = (target: EventTarget, name: string, pointerId: number, y: number, x = 20) => {
    target.dispatchEvent(new PointerEvent(name, { pointerId, button: 0, clientX: x, clientY: y, bubbles: true }));
  };
  try {
    await show([day]);
    const cols = root.querySelector(".cols"), first = root.querySelector(".col");
    if (!cols || !first) throw new Error("Missing Schedule day grid");
    cols.getBoundingClientRect = () => new DOMRect(0, 0, 700, 24 * HOUR_PX);
    await act(() => fire(first, "pointerdown", 11, 9 * HOUR_PX));
    await act(() => fire(window, "pointermove", 11, 10 * HOUR_PX));
    expect(root.querySelector(".ghost")).not.toBeNull();

    await show(dates);
    const ghostAfterSwitch = root.querySelector(".ghost");
    await act(() => fire(window, "pointerup", 11, 10 * HOUR_PX));
    expect(onCreate, "releasing the retired grid must not open a draft").not.toHaveBeenCalled();
    expect(ghostAfterSwitch).toBeNull();

    // A fresh pointer on the current layout uses the newly displayed day and coordinates.
    const fresh = root.querySelector(".col:last-child"), freshDay = must(dates.at(-1), "last shown day");
    if (!fresh) throw new Error("Missing updated Schedule grid");
    await act(() => fire(fresh, "pointerdown", 12, 11 * HOUR_PX, 650));
    await act(() => fire(window, "pointermove", 12, 11.5 * HOUR_PX, 650));
    await act(() => fire(window, "pointerup", 12, 11.5 * HOUR_PX, 650));
    expect(onCreate).toHaveBeenCalledExactlyOnceWith({ start: atMinute(freshDay, 11 * 60), end: atMinute(freshDay, 11 * 60 + 30) });
  } finally {
    await act(() => render(null, root));
    root.remove();
  }
});


it.each(["move", "resize", "draw", "click", "grip press"] as const)("uses the primary pointer's release coordinates for %s", async action => {
  const day = +new Date(2026, 11, 9), next = addDays(day, 1);
  const original = { id: "review", eventId: "review", day: dayKey(day), readOnly: false, private: false, repeating: false,
    value: { title: "Design review", kind: "meeting", start: atMinute(day, 9 * 60), end: atMinute(day, 10 * 60 + 7), host: { id: "me", name: "Me" }, attendees: [] },
  } satisfies Occurrence;
  const onChange = vi.fn(), onCreate = vi.fn(), onOpen = vi.fn();
  const root = document.body.appendChild(document.createElement("div"));
  const fire = (target: EventTarget, name: string, x: number, minute: number) => {
    target.dispatchEvent(new PointerEvent(name, { pointerId: 11, button: 0, clientX: x, clientY: minute * HOUR_PX / 60, bubbles: true }));
  };
  try {
    await act(() => render(<WeekGrid days={[day, next]} entries={action === "draw" ? [] : [original]} overlays={[]} now={day}
      hour12={false} readOnly={false} onOpen={onOpen} onOpenItem={() => {}} onCreate={onCreate} onChange={onChange} />, root));
    const cols = root.querySelector(".cols");
    const target = root.querySelector(action === "draw" ? ".col" : action === "resize" || action === "grip press" ? ".ev-grip" : ".ev-body");
    if (!cols || !target) throw new Error("Missing Schedule grid control");
    cols.getBoundingClientRect = () => new DOMRect(0, 0, 400, 24 * HOUR_PX);
    const start = action === "resize" || action === "grip press" ? 10 * 60 + 7 : 9 * 60;
    await act(() => fire(target, "pointerdown", 20, start));
    if (action === "move" || action === "resize" || action === "draw") {
      // A last move painted one preview, but the pointer reached a different slot by release.
      await act(() => fire(window, "pointermove", 20, 10 * 60 + 30));
      expect(onChange).not.toHaveBeenCalled();
      expect(onCreate).not.toHaveBeenCalled();
      await act(() => fire(window, "pointerup", action === "move" ? 240 : 20, 11 * 60 + 15));
      if (action === "draw") {
        expect(onCreate).toHaveBeenCalledExactlyOnceWith({ start: atMinute(day, 9 * 60), end: atMinute(day, 11 * 60 + 15) });
        expect(onChange).not.toHaveBeenCalled();
      } else {
        const expected = action === "move"
          ? { start: atMinute(next, 11 * 60 + 15), end: atMinute(next, 12 * 60 + 22) }
          : { start: original.value.start, end: atMinute(day, 11 * 60 + 15) };
        expect(onChange).toHaveBeenCalledExactlyOnceWith(original.id, expect.objectContaining(expected));
        expect(onCreate).not.toHaveBeenCalled();
      }
      expect(onOpen).not.toHaveBeenCalled();
    } else {
      // The grip's off-grid end and a touch's tiny release jitter must not count as intent to resize.
      await act(() => fire(window, "pointerup", 21, start + 1));
      expect(onChange).not.toHaveBeenCalled();
      expect(onCreate).not.toHaveBeenCalled();
      if (action === "click") expect(onOpen).toHaveBeenCalledExactlyOnceWith(original.id);
      else expect(onOpen).not.toHaveBeenCalled();
    }
  } finally {
    await act(() => render(null, root));
    root.remove();
  }
});

it("shows where a short event is going while it is dragged", async () => {
  const day = +new Date(2026, 11, 9), start = atMinute(day, 9 * 60);
  const root = document.body.appendChild(document.createElement("div"));
  const fire = (target: EventTarget, name: string, clientY: number) => { target.dispatchEvent(new PointerEvent(name, { pointerId: 11, button: 0, clientX: 20, clientY, bubbles: true })); };
  const short: Occurrence = { id: "fixture", eventId: "fixture", day: dayKey(day), readOnly: false, private: false, repeating: false,
    value: { title: "Standup", kind: "meeting", start, end: start + 15 * 60_000, host: { id: "me", name: "Me" }, attendees: [] } };
  try {
    await act(() => render(<WeekGrid days={[day]} entries={[short]} overlays={[]} now={day} hour12={false} readOnly={false} onOpen={() => {}} onOpenItem={() => {}} onCreate={() => {}} onChange={() => {}} />, root));
    const columns = root.querySelector(".cols"), event = root.querySelector(".ev-body");
    if (!columns || !event) throw new Error("Expected a visible event in the week grid");
    columns.getBoundingClientRect = () => new DOMRect(0, 0, 400, 24 * HOUR_PX);
    expect(root.querySelector(".drag-time")).toBeNull();
    await act(() => fire(event, "pointerdown", 9 * HOUR_PX));
    await act(() => fire(window, "pointermove", 11 * HOUR_PX));
    expect(root.querySelector(".drag-time")?.textContent).toBe("11:00 – 11:15");
    await act(() => fire(window, "pointerup", 11 * HOUR_PX));
    expect(root.querySelector(".drag-time")).toBeNull();
  } finally {
    await act(() => render(null, root));
    root.remove();
  }
});

it("follows the pointer while the hours scroll under it, and gives an event back with Escape", async () => {
  const day = +new Date(2026, 11, 9);
  const original = { id: "fixture", eventId: "fixture", day: dayKey(day), readOnly: false, private: false, repeating: false,
    value: { title: "Design review", kind: "meeting", start: atMinute(day, 9 * 60), end: atMinute(day, 10 * 60), host: { id: "me", name: "Me" }, attendees: [] },
  } satisfies Occurrence;
  const onChange = vi.fn(), root = document.body.appendChild(document.createElement("div"));
  const fire = (target: EventTarget, name: string, clientY: number) => act(() => { target.dispatchEvent(new PointerEvent(name, { pointerId: 11, button: 0, clientX: 20, clientY, bubbles: true })); });
  try {
    await act(() => render(<WeekGrid days={[day]} entries={[original]} overlays={[]} now={day}
      hour12={false} readOnly={false} onOpen={() => {}} onOpenItem={() => {}} onCreate={() => {}} onChange={onChange} />, root));
    const cols = must(root.querySelector<HTMLElement>(".cols"), "columns"), hours = must(root.querySelector<HTMLElement>(".grid-scroll"), "hours");
    const event = () => must(root.querySelector(".ev-body"), "event");
    let scrolled = 0;
    cols.getBoundingClientRect = () => new DOMRect(0, -scrolled, 400, 24 * HOUR_PX);
    const grab = 9 * HOUR_PX;
    await fire(event(), "pointerdown", grab);
    await fire(window, "pointermove", grab + HOUR_PX / 2);
    // The hours went on by two while the hand rested.
    scrolled = 2 * HOUR_PX;
    await act(() => { hours.dispatchEvent(new Event("scroll")); });
    await fire(window, "pointerup", grab + HOUR_PX / 2);
    expect(onChange).toHaveBeenCalledExactlyOnceWith(original.id, expect.objectContaining({ start: atMinute(day, 11 * 60 + 30) }));

    onChange.mockClear();
    scrolled = 0;
    await fire(event(), "pointerdown", grab);
    await fire(window, "pointermove", grab + HOUR_PX);
    expect(root.querySelector(".dragging")).not.toBeNull();
    await act(() => { window.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true })); });
    expect(root.querySelector(".dragging")).toBeNull();
    await fire(window, "pointerup", grab + HOUR_PX);
    expect(onChange).not.toHaveBeenCalled();
  } finally {
    await act(() => render(null, root));
    root.remove();
  }
});

it.each(["let go", "moved by a teammate meanwhile", "given up with Escape", "not one to move"] as const)("drags a date of the team's own app by its hours: %s", async (what) => {
  const day = +new Date(2026, 11, 9), next = addDays(day, 1);
  const call = (at: number): OverlayItem => ({ id: "app:local.crm:a", source: "app", title: "Call Acme", day: dayKey(at), start: atMinute(at, 9 * 60), end: atMinute(at, 10 * 60), from: "Crm", open: { app: "local.crm", view: "main", params: {} }, move: { record: "record:calls:a", day: "starts", timed: true } });
  const onMoveItem = vi.fn(), onOpenItem = vi.fn(), root = document.body.appendChild(document.createElement("div"));
  const show = (it: OverlayItem) => act(() => render(<WeekGrid days={[day, next]} entries={[]} overlays={[it]} now={day} hour12={false} readOnly={false} onOpen={() => {}} onOpenItem={onOpenItem}
    canMoveItem={() => what !== "not one to move"} onMoveItem={onMoveItem} onCreate={() => {}} onChange={() => {}} />, root));
  const fire = (target: EventTarget, name: string, clientX: number, clientY: number) => act(() => { target.dispatchEvent(new PointerEvent(name, { pointerId: 3, button: 0, clientX, clientY, bubbles: true })); });
  try {
    await show(call(day));
    must(root.querySelector(".cols"), "columns").getBoundingClientRect = () => new DOMRect(0, 0, 400, 24 * HOUR_PX);
    await fire(must(root.querySelector(".ov-body"), "the date"), "pointerdown", 100, 9.5 * HOUR_PX);
    await fire(window, "pointermove", 300, 11.5 * HOUR_PX);
    expect(root.querySelector(".ov.dragging") !== null).toBe(what !== "not one to move");
    if (what === "moved by a teammate meanwhile") await show(call(next));
    if (what === "given up with Escape") await act(() => { window.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true, cancelable: true })); });
    await fire(window, "pointerup", 300, 11.5 * HOUR_PX);
    if (what === "let go") expect(onMoveItem).toHaveBeenCalledExactlyOnceWith(call(day), { day: "2026-12-10", time: "11:00" });
    else expect(onMoveItem).not.toHaveBeenCalled();
    expect(onOpenItem).not.toHaveBeenCalled();
    expect(root.querySelector(".dragging")).toBeNull();
  } finally {
    await act(() => render(null, root));
    root.remove();
  }
});
