// @vitest-environment happy-dom
// A choice above a page of cards: the cards it brings settle, and the choice itself and what stands before it do not.
import { h, render } from "preact";
import { act } from "preact/test-utils";
import { useRef } from "preact/hooks";
import { markActed } from "@mini/kit";
import { afterEach, beforeEach, expect, it } from "vitest";
import { useSettleBelow } from "./hooks";

const proto = HTMLElement.prototype as unknown as { animate?: unknown };
let root: HTMLElement, played: string[];
beforeEach(() => { played = []; proto.animate = function (this: HTMLElement) { played.push(this.id); return { cancel() {}, finish() {} }; }; root = document.body.appendChild(document.createElement("div")); });
afterEach(() => { act(() => { render(null, root); }); root.remove(); delete proto.animate; });

function Page({ only }: { only: string }) {
  const bar = useRef<HTMLDivElement>(null);
  useSettleBelow(bar, only);
  return h("div", {}, h("h2", { id: "head" }), h("div", { ref: bar, id: "bar" }), h("div", { id: "one" }), h("div", { id: "two" }));
}
const show = (only: string) => act(() => { render(h(Page, { only }), root); });

it("moves only what is under the choice, and only for a press", () => {
  show("");
  const field = root.appendChild(document.createElement("input"));
  field.dispatchEvent(new KeyboardEvent("keydown", { key: "x", bubbles: true }));
  show("on");
  expect(played).toEqual([]);
  markActed();
  show("");
  expect(played).toEqual(["one", "two"]);
});
