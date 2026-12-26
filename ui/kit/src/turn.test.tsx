// @vitest-environment happy-dom
// The round arrow on a button that asks again goes round once when it is pressed; no other icon does, and none with less motion.
import { render } from "preact";
import { act } from "preact/test-utils";
import { afterEach, expect, it, vi } from "vitest";
import { applyMotion, Button, IconButton } from "./index";

const played: [string, string | undefined][] = [];
const proto = Element.prototype as unknown as { animate?: unknown };
let root: HTMLElement;
const press = (label: string) => act(() => [...root.querySelectorAll("button")].find((b) => (b.getAttribute("aria-label") ?? b.textContent) === label)?.click());
afterEach(() => { act(() => render(null, root)); root.remove(); delete proto.animate; played.length = 0; applyMotion("system"); });

it("turns the arrow and still does what it is for", () => {
  proto.animate = function (this: Element, frames: Keyframe[]) { played.push([this.tagName.toLowerCase(), frames[1]?.transform as string | undefined]); return { onfinish: null, oncancel: null, cancel: () => undefined }; };
  root = document.body.appendChild(document.createElement("div"));
  const go = vi.fn();
  act(() => render(<><Button icon="refresh" onClick={go}>Try again</Button><IconButton icon="refresh" label="Reload" onClick={go} /><Button icon="plus" onClick={go}>Add</Button></>, root));
  applyMotion("full");
  press("Try again"); press("Reload"); press("Add");
  expect(go).toHaveBeenCalledTimes(3);
  expect(played).toEqual([["svg", "rotate(360deg)"], ["svg", "rotate(360deg)"]]);
  applyMotion("reduced"); press("Try again");
  expect([go.mock.calls.length, played.length]).toEqual([4, 2]);
});
