// @vitest-environment happy-dom
import { render } from "preact";
import { act } from "preact/test-utils";
import { afterEach, beforeEach, expect, it } from "vitest";
import { MenuItem, MenuSep } from "./components";
import { FoldedRows, Rare } from "./foldedRows";

let root: HTMLElement;
beforeEach(() => { root = document.body.appendChild(document.createElement("div")); });
afterEach(() => { act(() => render(null, root)); root.remove(); });
const rows = () => [...root.querySelectorAll<HTMLElement>('[role="menuitem"]')].map((r) => r.textContent);
const draw = (max: number, extra = true) => act(() => render(
  <FoldedRows max={max}>
    <MenuItem>Find</MenuItem>
    <Rare n={1}><MenuItem>Export</MenuItem></Rare>
    {extra && <><MenuItem>Run</MenuItem>{false}</>}
    <Rare n={5}>{false}</Rare>
    <MenuSep />
    <Rare n={3}><MenuItem>Keys</MenuItem></Rare>
  </FoldedRows>, root));

it("folds nothing while every row fits, and never leaves a row out", () => {
  draw(4);
  expect(rows()).toEqual(["Find", "Export", "Run", "Keys"]);
});

it("puts the rarest rows behind More…, only as many as it takes, and opens them in its place", async () => {
  draw(3);
  expect(rows()).toEqual(["Find", "Run", "More…"]);
  // Nothing is left under the line, so the line goes too.
  expect(root.querySelectorAll('[role="separator"], hr, .mi-sep')).toHaveLength(0);
  act(() => root.querySelectorAll<HTMLElement>('[role="menuitem"]')[2]?.click());
  expect(rows()).toEqual(["Find", "Run", "Export", "Keys"]);
  await new Promise((r) => requestAnimationFrame(r));
  expect(document.activeElement?.textContent).toBe("Export");
});

it("decides again when fewer rows apply", () => {
  draw(3, false);
  expect(rows()).toEqual(["Find", "Export", "Keys"]);
});
