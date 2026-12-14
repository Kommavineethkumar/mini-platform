// @vitest-environment happy-dom
// Round two hundred and seventy-seven: a `quiet` toast is shown but not said. The stack is a polite live region and every card
// is a status, so a page that says a result in its own status line and raises a toast for it too (the Trust ledger's Restored,
// Renewed, Kept for 30 days) was heard twice. A quiet card is no status of its own and opts out of the stack's region, while
// its words, its buttons and its close stay on screen and in reach. Every other toast is drawn exactly as before.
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
const show = (items: StackToast[]) => act(() => { render(<ToastStack items={items} onDismiss={() => {}} />, root); });

describe("a quiet toast", () => {
  it("is shown with its words and buttons but is no live region, while a plain toast beside it still is", () => {
    const run = vi.fn();
    show([{ id: 1, text: "Copied" }, { id: 2, text: "Restored", quiet: true, actions: [{ label: "Open", run }] }]);
    const loud = card("Copied");
    const quiet = card("Restored");
    expect(loud.getAttribute("role")).toBe("status");
    expect(loud.hasAttribute("aria-live")).toBe(false);
    expect(quiet.hasAttribute("role")).toBe(false);
    expect(quiet.getAttribute("aria-live")).toBe("off");
    // Still on screen and in reach: its words, its action and its close.
    expect(quiet.querySelector(".tt")?.textContent).toBe("Restored");
    const open = must([...quiet.querySelectorAll("button")].find((b) => b.textContent === "Open"), "Open");
    act(() => { open.click(); });
    expect(run).toHaveBeenCalledTimes(1);
    expect(quiet.querySelector('button[aria-label="Dismiss"]')).not.toBeNull();
    // The stack's own region is unchanged.
    expect(root.querySelector("section.mini-toasts")?.getAttribute("aria-live")).toBe("polite");
  });

  it("without the flag, or with it false, a toast is a status as before", () => {
    show([{ id: 1, text: "Saved" }, { id: 2, text: "Kept", quiet: false }]);
    for (const t of ["Saved", "Kept"]) {
      expect(card(t).getAttribute("role")).toBe("status");
      expect(card(t).hasAttribute("aria-live")).toBe(false);
    }
  });
});
