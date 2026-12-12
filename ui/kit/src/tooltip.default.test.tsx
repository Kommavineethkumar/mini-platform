// @vitest-environment happy-dom
// With no set-up call the kit keeps today's behaviour: the OS title, no kit tooltip. Its own file so nothing sets a mode first.
import { afterEach, describe, expect, it, vi } from "vitest";
import { render } from "preact";
import { act } from "preact/test-utils";
import { IconButton, TOOLTIP_REST_MS, shortcutTitle } from "./index";

describe("default mode", () => {
  afterEach(() => { vi.useRealTimers(); });
  it("title present, no kit tooltip", () => {
    vi.useFakeTimers();
    const root = document.createElement("div");
    document.body.appendChild(root);
    act(() => { render(<IconButton icon="plus" label="Add" shortcut="Mod+K" />, root); });
    const b = root.querySelector("button") as HTMLButtonElement;
    expect(b.getAttribute("title")).toBe(shortcutTitle("Add", "Mod+K"));
    act(() => { b.dispatchEvent(new PointerEvent("pointerenter", { pointerType: "mouse" })); });
    act(() => { vi.advanceTimersByTime(TOOLTIP_REST_MS * 2); });
    expect(document.querySelector('[role="tooltip"]')).toBeNull();
    expect(b.hasAttribute("aria-describedby")).toBe(false);
    act(() => { render(null, root); });
    root.remove();
  });
});
