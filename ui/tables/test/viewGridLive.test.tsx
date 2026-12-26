// @vitest-environment happy-dom
// The table while several people have it open: rows come and go around the one somebody is typing in, and it is still theirs.
import { render } from "preact";
import { act } from "preact/test-utils";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { newTable, withCells } from "../src/file";
import type { FileSheet } from "../src/types";
import { Grid, type GridLive, type GridProps } from "../src/view/Grid";

let root: HTMLDivElement, base: FileSheet;
beforeEach(async () => {
  root = document.body.appendChild(document.createElement("div"));
  vi.spyOn(HTMLElement.prototype, "clientWidth", "get").mockReturnValue(900);
  vi.spyOn(HTMLElement.prototype, "clientHeight", "get").mockReturnValue(400);
  base = await (await newTable({ columns: ["Dish", "Who"], rows: [] }, { dayFirst: true })).sheet(0);
});
afterEach(() => { act(() => render(null, root)); root.remove(); vi.restoreAllMocks(); });

const cells: Record<number, string[]> = { 0: ["Dal", "Asha"], 1: ["Rice", "Ben"], 2: ["Pickle", ""], 7: ["Cake", "Vic"] };
const sheet = () => withCells(base, new Map(Object.entries(cells).flatMap(([row, line]) => line.map((text, col) => [`${row}:${col}`, text] as const))));
const show = (rows: number[], live: Partial<GridLive> = {}, props: Partial<GridProps> = {}) => act(() => render(
  <Grid sheet={sheet()} rows={rows} sort={null} onSort={() => {}} name="Lunch" {...props} live={{ peers: [], view: "", total: rows.length, number: (row) => rows.indexOf(row) + 1, ...live }} />, root));
const grid = () => root.querySelector('[role="grid"]') as HTMLElement;
const key = (k: string, on: Element = grid()) => act(() => { on.dispatchEvent(new KeyboardEvent("keydown", { key: k, bubbles: true, cancelable: true })); });
const field = () => root.querySelector("textarea") as HTMLTextAreaElement;
const type = (text: string) => act(() => { field().value = text; field().dispatchEvent(new Event("input", { bubbles: true })); });
const start = () => act(() => grid().focus());
const active = () => root.querySelector(".tb-row .tb-cell.on")?.textContent;

it("keeps the person on their row when others come above it, and types into that row", () => {
  const onEdit = vi.fn();
  show([0, 1, 2], {}, { onEdit });
  start(); key("ArrowDown"); key("Enter"); type("Rice and peas");
  show([7, 0, 1, 2], {}, { onEdit });
  expect(field().value).toBe("Rice and peas");
  key("Enter", field());
  // The row, its column, the new words, and what the cell said when the typing began.
  expect(onEdit).toHaveBeenCalledExactlyOnceWith(1, 0, "Rice and peas", "Rice");
  expect(active()).toBe("Pickle");
});

it("hands the words over when the row being typed in is taken out", () => {
  const onEdit = vi.fn();
  show([0, 1, 2], {}, { onEdit });
  start(); key("ArrowDown"); key("Enter"); type("Rice and peas");
  show([0, 2], {}, { onEdit });
  expect(onEdit).toHaveBeenCalledExactlyOnceWith(1, 0, "Rice and peas", "Rice");
  expect(active()).toBe("Pickle");
});

it("draws the place of a row beside it, and counts the rows there are", () => {
  show([0, 7], { total: 4 });
  expect([...root.querySelectorAll(".tb-row .tb-num")].map((n) => n.textContent)).toEqual(["1", "2"]);
  expect(root.querySelector(".tb-foot")?.textContent).toBe("2 of 4 rows");
});

it("marks the cells the others are on, for the eye only", () => {
  show([0, 1, 2], { peers: [{ row: 1, col: 1, name: "Ben", hue: 3, typing: true }, { row: 1, col: 1, name: "Vic", hue: 5 }] });
  const cell = root.querySelector(".tb-cell.peer") as HTMLElement, tag = cell.querySelector(".tb-peer");
  expect(cell.dataset.peerHue).toBe("3");
  expect(tag?.textContent).toBe("Ben, Vic…");
  expect(tag?.getAttribute("aria-hidden")).toBe("true");
  show([0, 1, 2]);
  expect(root.querySelector(".peer")).toBeNull();
});

it("says which cell the person is on, once for each, and whether they type", () => {
  const onAt = vi.fn();
  show([0, 1, 2], { onAt }, { onEdit: () => {} });
  expect(onAt).not.toHaveBeenCalled();
  start(); key("ArrowRight"); key("Enter"); key("Escape", field());
  expect(onAt.mock.calls.map(([at]) => at)).toEqual([{ row: 0, col: 0, typing: false }, { row: 0, col: 1, typing: false }, { row: 0, col: 1, typing: true }, { row: 0, col: 1, typing: false }]);
  show([0, 1, 2], { onAt }, { onEdit: () => {} });
  expect(onAt).toHaveBeenCalledTimes(4);
});

it("reads from the top when other rows are asked for", () => {
  show([0, 1, 2]);
  start(); key("ArrowDown"); key("ArrowDown");
  expect(active()).toBe("Pickle");
  show([0, 2], { view: "l" });
  expect(active()).toBe("Dal");
});
