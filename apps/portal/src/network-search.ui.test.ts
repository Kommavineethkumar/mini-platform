// @vitest-environment happy-dom
import { h, render } from "preact";
import { act } from "preact/test-utils";
import { expect, it, vi } from "vitest";
import { NetworkToolbar } from "./sections/Network";

it("preserves the search when Escape belongs to the input method, but ordinary Escape clears it", async () => {
  const root = document.body.appendChild(document.createElement("div"));
  const onQuery = vi.fn();
  try {
    await act(() => render(h(NetworkToolbar, { data: { generatedAt: 1, canManage: false, viewerUserId: null, people: [], bots: [], links: [] }, filter: "all",
      query: "チーム", onFilter: vi.fn(), onQuery }), root));
    const field = root.querySelector("input");
    if (!field) throw new Error("Missing network search input");
    const composing = new KeyboardEvent("keydown", { key: "Escape", isComposing: true, bubbles: true, cancelable: true });
    await act(() => { field.dispatchEvent(composing); });
    expect(composing.defaultPrevented).toBe(false);
    expect(onQuery).not.toHaveBeenCalled();
    const ordinary = new KeyboardEvent("keydown", { key: "Escape", bubbles: true, cancelable: true });
    await act(() => { field.dispatchEvent(ordinary); });
    expect(ordinary.defaultPrevented).toBe(true);
    expect(onQuery).toHaveBeenCalledExactlyOnceWith("");
  } finally {
    await act(() => render(null, root));
    root.remove();
  }
});
