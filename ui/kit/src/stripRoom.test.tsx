// @vitest-environment happy-dom
// A strip of tabs reaches further while the gap of a closed tab closes, and is as it was after that.
import { render } from "preact";
import { useRef } from "preact/hooks";
import { act } from "preact/test-utils";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { applyMotion, markActed, useStripRoom } from "./index";

let root: HTMLElement;
let wide = 0;
const strip = () => root.firstElementChild as HTMLElement;
function Strip({ n }: { n: number }) {
  const ref = useRef<HTMLDivElement>(null);
  useStripRoom(ref, n, 200);
  return <div ref={ref} />;
}
const show = (n: number) => act(() => render(<Strip n={n} />, root));
const lent = () => [strip().style.paddingInlineEnd, strip().style.marginInlineEnd];

beforeEach(() => {
  vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout", "performance"] });
  wide = 0;
  vi.spyOn(HTMLElement.prototype, "scrollWidth", "get").mockImplementation(() => wide);
  vi.spyOn(HTMLElement.prototype, "clientWidth", "get").mockReturnValue(500);
  root = document.body.appendChild(document.createElement("div"));
  applyMotion("full");
  // Nothing pressed lately: a key typed in a text box clears the mark the test before this one left.
  const box = root.appendChild(document.createElement("input"));
  box.dispatchEvent(new KeyboardEvent("keydown", { key: "x", bubbles: true }));
  box.remove();
});
afterEach(() => { act(() => render(null, root)); root.remove(); applyMotion("system"); vi.restoreAllMocks(); vi.useRealTimers(); });

it("lends the strip room for the tabs that closed, takes it back, and has it look at its edges again", () => {
  show(4);
  const looked = vi.fn();
  strip().addEventListener("scroll", looked);
  markActed(); show(3);
  expect(lent()[1]).toBe("-200px");
  expect(lent()[0]).toContain("200px");
  vi.advanceTimersByTime(300);
  show(2); // one more, before the first gap closed
  expect(lent()[1]).toBe("-200px");
  vi.advanceTimersByTime(300);
  expect(looked).not.toHaveBeenCalled();
  vi.advanceTimersByTime(200);
  expect(lent()).toEqual(["", ""]);
  expect(looked).toHaveBeenCalledTimes(1);
});

it("does nothing for a tab that opened, one that closed by itself, or a strip with more tabs than fit", () => {
  show(4); show(3);
  expect(lent()).toEqual(["", ""]);
  markActed(); show(4);
  expect(lent()).toEqual(["", ""]);
  wide = 900; show(3);
  expect(lent()).toEqual(["", ""]);
});
