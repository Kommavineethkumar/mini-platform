// @vitest-environment happy-dom
// A toast that is not `dismissible` (the shell's approval requests under Tide, command.html#tide): no close button,
// Esc and a sideways drag do nothing, and only its own actions or its owner end it. Every other toast keeps all three.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { render } from "preact";
import { act } from "preact/test-utils";
import { ToastStack, type StackToast } from "./toasts";

let root: HTMLElement;
const realRO = globalThis.ResizeObserver;
beforeEach(() => {
  vi.useFakeTimers();
  globalThis.ResizeObserver = class { observe() {} unobserve() {} disconnect() {} } as unknown as typeof ResizeObserver;
  root = document.createElement("div");
  document.body.appendChild(root);
});
afterEach(() => {
  act(() => { render(null, root); });
  root.remove();
  globalThis.ResizeObserver = realRO;
  vi.useRealTimers();
});

function must<T>(v: T | null | undefined, what = "value"): T { if (v == null) throw new Error(`missing ${what}`); return v; }
const card = (text: string) => must([...root.querySelectorAll<HTMLElement>(".mini-toast")].find((el) => el.textContent?.includes(text)), text);
const pointer = (el: HTMLElement, type: string, x: number) => {
  const e = new Event(type, { bubbles: true }) as Event & { clientX: number; pointerId: number; button: number };
  Object.assign(e, { clientX: x, pointerId: 1, button: 0 });
  el.dispatchEvent(e);
};

describe("a toast that is not dismissible", () => {
  it("has no close button, ignores Esc and a drag, and still runs its own actions", () => {
    const onDismiss = vi.fn();
    const snooze = vi.fn();
    const items: StackToast[] = [
      { id: 1, text: "Copied" },
      { id: "req:1", text: "Run the build?", kind: "needs", dismissible: false, actions: [{ label: "Snooze", kind: "ghost", run: snooze }] },
    ];
    act(() => { render(<ToastStack items={items} onDismiss={onDismiss} />, root); });
    expect(card("Copied").querySelector(".tx")).not.toBeNull();
    const req = card("Run the build?");
    expect(req.querySelector(".tx")).toBeNull();
    act(() => { req.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true })); });
    act(() => { pointer(req, "pointerdown", 10); pointer(req, "pointermove", 200); pointer(req, "pointerup", 200); });
    act(() => { vi.advanceTimersByTime(500); });
    expect(onDismiss).not.toHaveBeenCalled();
    expect(req.style.transform).toBe("");
    act(() => { must(req.querySelector<HTMLButtonElement>(".ta button"), "snooze button").click(); });
    expect(snooze).toHaveBeenCalledTimes(1);
  });

  it("a plain toast still goes on Esc", () => {
    const onDismiss = vi.fn();
    act(() => { render(<ToastStack items={[{ id: 1, text: "Copied" }]} onDismiss={onDismiss} />, root); });
    act(() => { card("Copied").dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true })); });
    act(() => { vi.advanceTimersByTime(500); });
    expect(onDismiss).toHaveBeenCalledWith(1, "closed");
  });
});
