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
