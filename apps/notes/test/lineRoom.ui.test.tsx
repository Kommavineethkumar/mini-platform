// @vitest-environment happy-dom
// The line being typed is told to Mini, so notices and kept widgets stand beside it, and is let go when the caret leaves the note.
import { render } from "preact";
import { act } from "preact/test-utils";
import { afterEach, beforeEach, expect, it, vi } from "vitest";

const told = vi.hoisted(() => vi.fn());
vi.mock("@mini/sdk", () => ({ mini: { ui: { keepClear: told } } }));
vi.mock("../src/placeView", () => ({ caretBox: () => ({ left: 40, top: 300, bottom: 320 }) }));
import { LineRoom } from "../src/ui/LineRoom";

let root: HTMLDivElement, ta: HTMLTextAreaElement;
/** The pause after the last key, then the frame the kit measures in. */
const later = async () => { for (const ms of [220, 60]) await act(async () => { await new Promise((r) => setTimeout(r, ms)); }); };
beforeEach(() => {
  root = document.createElement("div"); ta = document.createElement("textarea");
  document.body.append(ta, root);
  vi.spyOn(document, "hasFocus").mockReturnValue(true);
  vi.spyOn(HTMLElement.prototype, "getBoundingClientRect").mockImplementation(function (this: HTMLElement) {
    const n = (v: string) => Number.parseFloat(v) || 0, s = this.style;
    const b = this === ta ? { x: 20, y: 100, w: 600, h: 400 } : { x: n(s.left), y: n(s.top), w: n(s.width), h: n(s.height) };
    return { left: b.x, top: b.y, width: b.w, height: b.h, right: b.x + b.w, bottom: b.y + b.h } as DOMRect;
  });
});
afterEach(() => { act(() => { render(null, root); }); root.remove(); ta.remove(); told.mockReset(); vi.restoreAllMocks(); });

it("keeps the line with the caret clear while the note is typed in, and nothing before or after", async () => {
  act(() => { render(<LineRoom taRef={{ current: ta }} blocked={false} />, root); });
  await later();
  expect(told).not.toHaveBeenCalled();
  act(() => { ta.focus(); });
  await later();
  // The line and the one above it.
  expect(told).toHaveBeenLastCalledWith([{ x: 20, y: 280, w: 600, h: 40 }]);
  act(() => { ta.blur(); });
  await later();
  expect(told).toHaveBeenLastCalledWith(null);
});

it("says nothing for a note that cannot be typed in", async () => {
  act(() => { render(<LineRoom taRef={{ current: ta }} blocked />, root); ta.focus(); });
  await later();
  expect(told).not.toHaveBeenCalled();
});
