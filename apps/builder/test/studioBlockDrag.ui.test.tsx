// @vitest-environment happy-dom
// Dragging in the visual studio: a block to another place, on the page and in the list of layers, and a new block in from its list.
import { render } from "preact";
import { act } from "preact/test-utils";
import { afterEach, beforeEach, expect, it } from "vitest";
import { draftOf } from "../src/core/blueprints";
import { Store } from "../src/core/persist";
import type { Draft } from "../src/core/types";
import { visualOf } from "../src/core/visual";
import { VisualStudio } from "../src/ui/VisualStudio";

let root: HTMLDivElement;
let draft: Draft;
const draw = () => render(<VisualStudio draft={draft} set={(d) => { draft = d; draw(); }} store={new Store(null)} onPreview={() => {}} />, root);
const at = (places: string, i: number) => { const el = root.querySelectorAll(places)[i]; if (!el) throw new Error(`no ${places} ${i}`); return el; };
const kinds = () => visualOf(draft).blocks.map((b) => b.kind);
/** happy-dom has no `on…` for some of these, and Preact then listens for the name as written. */
const send = (el: Element, name: "DragStart" | "Drop", held: DataTransfer) => act(() => {
  const plain = name.toLowerCase();
  el.dispatchEvent(Object.assign(new Event(`on${plain}` in el ? plain : name, { bubbles: true, cancelable: true }), { dataTransfer: held }));
});

beforeEach(async () => { root = document.body.appendChild(document.createElement("div")); draft = draftOf("focus"); await act(async () => { draw(); }); });
afterEach(() => { act(() => render(null, root)); root.remove(); });

it.each([".canvas-block", ".layer-tree button"])("moves a block dragged in %s, and gives the drag something to carry", async (places) => {
  const held = new DataTransfer();
  await send(at(places, 2), "DragStart", held);
  expect(kinds()).toEqual(["Hero", "Card", "Button"]);
  // The web view on Linux ends a drag that carries nothing.
  expect([...held.types]).toEqual(["text/mini-block-id"]);
  await send(at(places, 1), "Drop", held);
  expect(kinds()).toEqual(["Hero", "Button", "Card"]);
});

it.each([".canvas-block", ".layer-tree button"])("adds a new block where it is let go on a block in %s", async (places) => {
  const held = new DataTransfer(), tile = [...root.querySelectorAll(".block-grid button")].find((b) => b.textContent === "Chart");
  if (!tile) throw new Error("no Chart");
  await send(tile, "DragStart", held);
  await send(at(places, 1), "Drop", held);
  expect(kinds()).toEqual(["Hero", "Chart", "Card", "Button"]);
  expect(at(".canvas-block", 1).classList.contains("selected")).toBe(true);
  expect(root.textContent).toContain("Chart added, 2 of 4");
});

it("adds a new block at the end when it is let go beside the blocks", async () => {
  const held = new DataTransfer();
  held.setData("text/mini-block", "Chart");
  await send(at(".canvas-viewport", 0), "Drop", held);
  expect(kinds()).toEqual(["Hero", "Card", "Button", "Chart"]);
});

it("leaves the page alone when something else is let go on a block", async () => {
  const held = new DataTransfer();
  held.setData("text/plain", "Chart");
  await send(at(".canvas-block", 1), "Drop", held);
  expect(kinds()).toEqual(["Hero", "Card", "Button"]);
});
