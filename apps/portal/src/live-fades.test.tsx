// @vitest-environment happy-dom
// What a teammate or the portal changes by itself fades in where it stands, and nothing travels (moves.tsx `useFades`, `Unread`).
import { render, type VNode } from "preact";
import { useRef } from "preact/hooks";
import { act } from "preact/test-utils";
import { afterEach, beforeEach, expect, it } from "vitest";
import { Unread, useFades } from "./moves";
import { ToNewest } from "./sections/PlaceInLog";

let played: { el: HTMLElement; from: Keyframe | undefined }[] = [];
let root: HTMLElement;
const proto = HTMLElement.prototype as unknown as { animate?: unknown };
const show = (node: VNode) => act(() => { render(node, root); });
const said = () => played.map((p) => [p.el.textContent, p.from]);
beforeEach(() => {
  played = [];
  proto.animate = function (this: HTMLElement, frames: Keyframe[]) { played.push({ el: this, from: frames[0] }); return { onfinish: null, oncancel: null, cancel() {} }; };
  root = document.body.appendChild(document.createElement("div"));
});
afterEach(() => { act(() => { render(null, root); }); root.remove(); delete proto.animate; });

it("the first unread message fades its badge in, another pops the number, and reading them says nothing", () => {
  show(<Unread n={0} />);
  expect([root.textContent, played.length]).toEqual(["", 0]);
  show(<Unread n={1} />);
  show(<Unread n={2} />);
  expect(played.map((p) => p.from)).toEqual([{ opacity: 0 }, { transform: "scale(1.22)" }]);
  show(<Unread n={1} />);
  show(<Unread n={0} />);
  expect([root.textContent, played.length]).toEqual(["", 2]);
});

it("a line that changes by itself fades in, not when the page is first drawn and not when it goes", () => {
  const Line = ({ says }: { says: string }) => { const ref = useRef<HTMLParagraphElement>(null); useFades(ref, says); return says ? <p ref={ref}>{says}</p> : null; };
  show(<Line says="Ben is away" />);
  expect(played).toEqual([]);
  show(<Line says="Ben is back on Monday" />);
  show(<Line says="" />);
  expect(said()).toEqual([["Ben is back on Monday", { opacity: 0 }]]);
});

it("the way to the newest message keeps its place in the page, so that coming and going moves nothing", () => {
  const at = (shown: boolean, came: number) => show(<ToNewest shown={shown} came={came} onPress={() => {}} />);
  at(false, 0);
  const place = root.querySelector(".msg-jump");
  expect(root.querySelector("button")).toBeNull();
  at(true, 0);
  expect(played).toEqual([]);
  at(true, 1);
  // The whole button, never a part inside it: over a page that scrolls, WebKitGTK leaves such a part unpainted.
  expect(played.map((p) => p.el.className)).toEqual(["msg-jump-in"]);
  at(false, 0);
  expect(root.querySelector(".msg-jump")).toBe(place);
  expect(root.querySelector(".msg-jump:not([data-exit]) > :not([data-exit])")).toBeNull();
});
