// @vitest-environment happy-dom
// Dragging past the end of a line on a page (view/endOfText.ts): the unseen block stands beside the last word selected while the
// button is down, and is gone when it is let go of. That the browser then keeps the selection there is seen in tools/e2e/reader.e2e.mjs.
import { afterEach, beforeEach, expect, it } from "vitest";
import { keepDragToLine } from "../src/view/endOfText";

const stage = document.createElement("main");
let off = () => {};
beforeEach(() => {
  stage.innerHTML = '<div class="textLayer"><span>First line</span><br><span>Second line</span><br><span>Third line</span></div><p>Not a page</p>';
  document.body.append(stage);
  off = keepDragToLine(stage);
});
afterEach(() => { off(); getSelection()?.removeAllRanges(); stage.remove(); });

const line = (n: number) => stage.querySelectorAll("span")[n] as HTMLElement;
const end = () => stage.querySelector<HTMLElement>(".endOfContent");
const fire = (el: EventTarget, type: string, button = 0) => el.dispatchEvent(new PointerEvent(type, { bubbles: true, button }));
const select = (from: [number, number], to: [number, number]) => {
  const r = document.createRange();
  r.setStart(line(from[0]).firstChild as Text, from[1]); r.setEnd(line(to[0]).firstChild as Text, to[1]);
  const s = getSelection(); s?.removeAllRanges(); s?.addRange(r);
  document.dispatchEvent(new Event("selectionchange"));
};

it("stands after the last word selected while the button is down, and goes with it", () => {
  expect(end()).toBeNull();
  fire(line(0), "pointerdown");
  expect(end()?.previousElementSibling).toBe(line(2));
  select([0, 0], [0, 10]);
  expect(end()?.previousElementSibling).toBe(line(0));
  select([0, 0], [1, 4]);
  expect(end()?.previousElementSibling).toBe(line(1));
  fire(document.body, "pointerup");
  expect(end()).toBeNull();
  select([0, 0], [2, 4]);
  expect(end()).toBeNull();
});
it("stands before the first word when the drag goes up", () => {
  fire(line(2), "pointerdown");
  select([1, 3], [2, 5]);
  select([0, 3], [2, 5]);
  expect(end()?.nextElementSibling).toBe(line(0));
});
it("does nothing for a press outside the words, for another button, and once it is off", () => {
  fire(stage.querySelector("p") as Element, "pointerdown");
  expect(end()).toBeNull();
  fire(line(0), "pointerdown", 2);
  expect(end()).toBeNull();
  fire(line(0), "pointerdown");
  off();
  expect(end()).toBeNull();
});
