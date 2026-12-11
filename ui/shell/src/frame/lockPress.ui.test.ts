// @vitest-environment happy-dom
// Flow VOI-16: a press on a widget on the lock screen says "Locked: unlock Mini to open anything here." once per burst of presses,
// on the lock screen itself; nothing on a widget opens.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { h, render } from "preact";
import { act } from "preact/test-utils";
import { LockWidgets } from "./LockWidgets";
import { LOCKED_NOTE_MS, LOCKED_PRESS_TEXT, PRESS_BURST_MS, clearLockWidgets, clearLockedPress, lockedPressNote, pressLockedWidget, publishLockWidget, startsBurst } from "../state/lockWidgets";

describe("a press on a locked widget (pure)", () => {
  afterEach(() => clearLockedPress());
  it("starts a burst only after a quiet gap", () => {
    expect(startsBurst(null, 10)).toBe(true);
    expect(startsBurst(1000, 1000 + PRESS_BURST_MS - 1)).toBe(false);
    expect(startsBurst(1000, 1000 + PRESS_BURST_MS)).toBe(true);
  });
  it("raises the note once per burst, however many presses it holds", () => {
    expect(pressLockedWidget(1000)).toBe(true);
    expect(lockedPressNote.value).toBe(1000);
    // Each press inside the burst extends it and raises nothing.
    expect(pressLockedWidget(1000 + PRESS_BURST_MS - 100)).toBe(false);
    expect(pressLockedWidget(1000 + 2 * PRESS_BURST_MS - 200)).toBe(false);
    expect(lockedPressNote.value).toBe(1000);
    expect(pressLockedWidget(1000 + 4 * PRESS_BURST_MS)).toBe(true);
  });
});

describe("the lock screen's note", () => {
  let root: HTMLElement;
  beforeEach(() => {
    vi.useFakeTimers();
    clearLockWidgets();
    publishLockWidget({ key: "a/w", appId: "a", title: "Weather", data: { value: 21, unit: "C" }, privacy: "public" }, "redact");
    root = document.createElement("div");
    document.body.appendChild(root);
    act(() => render(h(LockWidgets, {}), root));
  });
  afterEach(() => { act(() => render(null, root)); root.remove(); clearLockWidgets(); clearLockedPress(); vi.useRealTimers(); });
  const press = (el: Element) => act(() => { el.dispatchEvent(new PointerEvent("pointerdown", { bubbles: true })); });
  const note = () => root.querySelector('[data-testid="lock-press-note"]') as Element;

  it("shows the words on a press, once for the burst, and lets them go", () => {
    const card = root.querySelector(".lw") as Element;
    expect(card.querySelector("button, a, [tabindex]")).toBeNull();
    expect(note().textContent).toBe("");
    press(card);
    expect(note().textContent).toBe(LOCKED_PRESS_TEXT);
    expect(note().getAttribute("role")).toBe("status");
    const first = lockedPressNote.value;
    act(() => { vi.advanceTimersByTime(200); });
    press(card);
    expect(lockedPressNote.value).toBe(first);
    act(() => { vi.advanceTimersByTime(LOCKED_NOTE_MS); });
    expect(note().textContent).toBe("");
    // After the burst a new press says it again.
    act(() => { vi.advanceTimersByTime(PRESS_BURST_MS); });
    press(card);
    expect(note().textContent).toBe(LOCKED_PRESS_TEXT);
  });

  it("says nothing for a press beside the widgets", () => {
    press(root.querySelector(".lw-row") as Element);
    expect(note().textContent).toBe("");
  });
});
