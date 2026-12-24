// @vitest-environment happy-dom
// Return in a field that acts on it is answered there. Left to go on, WebKit sends the rest of the press to whatever has the keyboard
// next, so a Return that closed a dialog also pressed the button behind it.
import { afterEach, expect, it, vi } from "vitest";
import { render } from "preact";
import type { VNode } from "preact";
import { act } from "preact/test-utils";
import { Field } from "./index";

let host: HTMLElement | undefined;
afterEach(() => { const h = host; host = undefined; if (h) { act(() => render(null, h)); h.remove(); } });
function input(node: VNode): HTMLInputElement {
  const h = document.createElement("div");
  host = h;
  document.body.appendChild(h);
  act(() => render(node, h));
  return h.querySelector("input") as HTMLInputElement;
}
/** Presses a key, and says whether the press goes on to the browser. */
const goesOn = (el: HTMLElement, key: string, init: KeyboardEventInit = {}): boolean => el.dispatchEvent(new KeyboardEvent("keydown", { key, bubbles: true, cancelable: true, ...init }));

it("answers Return once, and lets nothing of the press go on", () => {
  const enter = vi.fn();
  const el = input(<Field label="Name" value="Plan" onEnter={enter} />);
  expect(goesOn(el, "Enter")).toBe(false);
  expect(goesOn(el, "Enter", { repeat: true })).toBe(false);
  expect(enter).toHaveBeenCalledTimes(1);
});

it("leaves other keys, a word still being composed, and a field with nothing to do on Return to the browser", () => {
  const enter = vi.fn();
  const el = input(<Field label="Name" value="Plan" onEnter={enter} />);
  expect(goesOn(el, "a")).toBe(true);
  expect(goesOn(el, "Enter", { isComposing: true })).toBe(true);
  expect(enter).not.toHaveBeenCalled();
  act(() => render(<Field label="Name" value="Plan" />, host as HTMLElement));
  expect(goesOn(host?.querySelector("input") as HTMLElement, "Enter")).toBe(true);
});
