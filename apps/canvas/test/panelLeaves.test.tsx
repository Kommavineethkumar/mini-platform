// @vitest-environment happy-dom
// A panel beside the board that is closed: the picture it leaves is held where the panel stood, so the board can take the room.
import { render } from "preact";
import { act } from "preact/test-utils";
import { afterEach, expect, it } from "vitest";
import { holdPlace, usePanelLeaves } from "../src/panelLeaves";

const root = document.createElement("div");
afterEach(() => { act(() => render(null, root)); root.remove(); });

const at = (el: HTMLElement, left: number, top: number, width: number, height: number) => {
  el.getBoundingClientRect = () => ({ left, top, width, height, right: left + width, bottom: top + height, x: left, y: top, toJSON() {} });
};

it("holds a panel out of the flow exactly where it was drawn", () => {
  const frame = document.createElement("div"), panel = document.createElement("aside");
  frame.append(panel);
  at(frame, 270, 48, 1100, 800);
  at(panel, 1050, 90, 320, 700);
  Object.defineProperty(panel, "offsetParent", { value: frame });
  holdPlace(panel);
  expect(panel.style.position).toBe("absolute");
  expect([panel.style.left, panel.style.top, panel.style.width, panel.style.height]).toEqual(["780px", "42px", "320px", "700px"]);
});

it("leaves a panel that was not on the page alone", () => {
  const panel = document.createElement("aside");
  Object.defineProperty(panel, "offsetParent", { value: null });
  holdPlace(panel);
  expect(panel.getAttribute("style")).toBeNull();
});

it("fills the ref it was given while the panel is open, and is the same ref on every render", () => {
  document.body.append(root);
  const own: { current: HTMLElement | null } = { current: null }, seen = new Set<unknown>();
  function Panel({ n }: { n: number }) { const leaves = usePanelLeaves(own); seen.add(leaves); return <aside ref={leaves}>{n}</aside>; }
  act(() => render(<Panel n={1} />, root));
  act(() => render(<Panel n={2} />, root));
  expect(own.current?.textContent).toBe("2");
  expect(seen.size).toBe(1);
  act(() => render(null, root));
  expect(root.querySelector("aside")).toBeNull();
});
