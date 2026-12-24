// @vitest-environment happy-dom
// The bar of selected cards from the keyboard: a toolbar, so the arrows, Home and End go from button to button.
import { render } from "preact";
import { act } from "preact/test-utils";
import { expect, it, vi } from "vitest";
import { PickedBar } from "../src/PickedBar";

it("goes from button to button with the arrows, and leaves chords alone", async () => {
  const root = document.body.appendChild(document.createElement("div")), run = vi.fn();
  await act(() => render(<PickedBar count={2} lanes={[]} readonly={false} onMove={run} onLabel={run} voted={false} left={null} onVote={run} onCopy={async () => true} onDelete={run} onClear={run} />, root));
  const all = [...root.querySelectorAll<HTMLElement>("button")], at = () => all.indexOf(document.activeElement as HTMLElement);
  const press = (key: string, more: KeyboardEventInit = {}) => { const e = new KeyboardEvent("keydown", { key, bubbles: true, cancelable: true, ...more }); act(() => { document.activeElement?.dispatchEvent(e); }); return e; };
  act(() => all[0]?.focus());
  press("ArrowRight"); expect(at()).toBe(1);
  press("End"); expect(at()).toBe(all.length - 1);
  press("ArrowRight"); expect(at()).toBe(all.length - 1);
  press("ArrowLeft"); expect(at()).toBe(all.length - 2);
  press("Home"); expect(at()).toBe(0);
  expect(press("ArrowRight", { altKey: true }).defaultPrevented).toBe(false);
  expect(at()).toBe(0);
  expect(run).not.toHaveBeenCalled();
  await act(() => render(null, root)); root.remove();
});
