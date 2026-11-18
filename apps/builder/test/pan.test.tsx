// @vitest-environment happy-dom
import { expect, it, vi } from "vitest";
import { render } from "preact";
import { act } from "preact/test-utils";
import { VisualStudio } from "../src/ui/VisualStudio";
import { draftOf } from "../src/core/blueprints";
import { Store } from "../src/core/persist";

it.each(["pointerup", "pointercancel", "lostpointercapture", "unmount"])("stops canvas panning after %s", async (end) => {
  const root = document.createElement("div");
  const pointer = (type: string, x: number) => Object.assign(new Event(type, { bubbles: true }), { pointerId: 1, clientX: x, clientY: x });
  try {
    await act(async () => { render(<VisualStudio draft={draftOf("focus")} set={() => {}} store={new Store(null)} onPreview={() => {}} />, root); });
    const pan = Array.from(root.querySelectorAll("button")).find((button) => button.textContent?.trim() === "Pan");
    expect(pan).toBeDefined();
    await act(async () => { pan?.click(); });
    const canvas = root.querySelector<HTMLDivElement>(".canvas-viewport");
    if (!canvas) throw new Error("Canvas is missing");
    canvas.setPointerCapture = vi.fn();
    canvas.dispatchEvent(pointer("pointerdown", 100));
    canvas.dispatchEvent(pointer("pointermove", 80));
    expect(canvas.scrollLeft).toBe(20);
    if (end === "unmount") act(() => render(null, root));
    else canvas.dispatchEvent(pointer(end, 80));
    canvas.dispatchEvent(pointer("pointermove", 40));
    expect(canvas.scrollLeft).toBe(20);
  } finally { act(() => render(null, root)); }
});
