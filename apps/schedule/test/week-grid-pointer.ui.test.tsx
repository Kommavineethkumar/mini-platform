// @vitest-environment happy-dom
import { render } from "preact";
import { act } from "preact/test-utils";
import { expect, it, vi } from "vitest";
import { HOUR_PX, WeekGrid } from "../src/WeekGrid";
import { atMinute, dayKey, type Occurrence } from "../src/model";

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
