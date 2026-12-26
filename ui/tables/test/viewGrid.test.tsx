// @vitest-environment happy-dom
import { render } from "preact";
import { act } from "preact/test-utils";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import type { RowSort } from "../src/types";
import { Grid, type GridHandle, type GridProps } from "../src/view/Grid";
import { huge, spending } from "./viewSheet";

let root: HTMLDivElement;
const size = { w: 900, h: 400 };
beforeEach(() => {
  root = document.createElement("div"); document.body.append(root);
  size.w = 900; size.h = 400;
  vi.spyOn(HTMLElement.prototype, "clientWidth", "get").mockImplementation(() => size.w);
  vi.spyOn(HTMLElement.prototype, "clientHeight", "get").mockImplementation(() => size.h);
});
afterEach(() => { act(() => render(null, root)); root.remove(); vi.restoreAllMocks(); });

const all = (n: number) => Array.from({ length: n }, (_, i) => i);
const show = (props: Partial<GridProps> = {}) => {
  const sheet = props.sheet ?? spending();
  act(() => render(<Grid sheet={sheet} rows={all(sheet.rows)} sort={null} onSort={() => {}} name="Spending" {...props} />, root));
};
const grid = () => root.querySelector('[role="grid"]') as HTMLElement;
const active = () => root.querySelector(".tb-row .tb-cell.on")?.textContent;
const key = (k: string, more: KeyboardEventInit = {}, on: Element = grid()) => { const e = new KeyboardEvent("keydown", { key: k, bubbles: true, cancelable: true, ...more }); act(() => { on.dispatchEvent(e); }); return e; };
const field = () => root.querySelector("textarea") as HTMLTextAreaElement;
const type = (text: string) => act(() => { field().value = text; field().dispatchEvent(new Event("input", { bubbles: true })); });
const start = () => act(() => grid().focus());
const heading = (name: string) => [...root.querySelectorAll<HTMLElement>('[role="columnheader"]')].find((h) => h.textContent === name) as HTMLElement;
const copy = () => { const got: Record<string, string> = {}, e = new Event("copy", { bubbles: true, cancelable: true }); Object.assign(e, { clipboardData: { setData: (k: string, v: string) => { got[k] = v; } } }); act(() => { grid().dispatchEvent(e); }); return got; };

it("draws only the cells in sight of a very large table, and says how large it is", () => {
  show({ sheet: huge(200_000, 200) });
  expect(root.querySelectorAll(".tb-row").length).toBeLessThan(45);
  expect(root.querySelectorAll(".tb-cell").length).toBeLessThan(800);
  expect([grid().getAttribute("aria-rowcount"), grid().getAttribute("aria-colcount")]).toEqual(["200001", "201"]);
  grid().scrollTop = 28 * 150_000;
  act(() => { grid().dispatchEvent(new Event("scroll")); });
  expect(root.textContent).toContain("row 150001");
  expect(root.textContent).not.toContain("row 12 ");
  expect(root.querySelector('[data-v="150000"]')?.getAttribute("aria-rowindex")).toBe("150002");
});

it("still draws only a screenful when nothing holds its height, as before its styles have come", () => {
  size.h = 28 * 200_000; size.w = 24_000;
  show({ sheet: huge(200_000, 200) });
  expect(root.querySelectorAll(".tb-row").length).toBeLessThan(80);
  expect(root.querySelectorAll(".tb-cell").length).toBeLessThan(2_000);
});

it("keeps the first column in sight when a wide enough pane scrolls sideways, and not in a narrow one", () => {
  show({ sheet: huge(50, 60) });
  grid().scrollLeft = 2_000;
  act(() => { grid().dispatchEvent(new Event("scroll")); });
  expect(root.querySelector(".tb-row .pin")?.textContent).toBe("row 1");
  act(() => render(null, root));
  size.w = 320;
  show({ sheet: huge(50, 60) });
  expect(root.querySelector(".pin")).toBeNull();
});

it("sorts by a heading up, down and back to the file's order", () => {
  const onSort = vi.fn();
  const press = (sort: RowSort | null) => { show({ sort, onSort }); act(() => heading("Amount").querySelector<HTMLElement>(".tb-sort")?.click()); return onSort.mock.lastCall?.[0]; };
  expect(press(null)).toEqual({ column: 3, down: false });
  expect(press({ column: 3, down: false })).toEqual({ column: 3, down: true });
  expect(heading("Amount").getAttribute("aria-sort")).toBe("ascending");
  expect(press({ column: 3, down: true })).toBeNull();
  expect(heading("Amount").getAttribute("aria-sort")).toBe("descending");
  expect(heading("Item").getAttribute("aria-sort")).toBe("none");
});

it("moves with the keys, up into the headings, where Enter sorts and the menu key opens the column's menu", () => {
  const onSort = vi.fn(), onColumn = vi.fn();
  show({ onSort, onColumn });
  start();
  expect(active()).toBe("Bread");
  key("ArrowDown"); key("ArrowRight");
  expect(active()).toBe("Travel");
  expect(grid().getAttribute("aria-activedescendant")).toBe(root.querySelector(".tb-row .tb-cell.on")?.id);
  key("End", { ctrlKey: true });
  expect(root.querySelector(".tb-row .tb-cell.on")?.closest(".tb-row")?.getAttribute("data-v")).toBe("5");
  key("Home", { ctrlKey: true }); key("ArrowRight"); key("ArrowUp");
  expect(heading("Category").classList.contains("on")).toBe(true);
  key("Enter");
  expect(onSort).toHaveBeenCalledWith({ column: 1, down: false });
  key("ArrowDown", { altKey: true });
  expect(onColumn.mock.lastCall?.[0]).toBe(1);
  expect((onColumn.mock.lastCall?.[1] as HTMLElement | undefined)?.textContent).toBe("Category");
});

it("changes a cell by typing over it or by Enter, and leaves it alone on Escape", () => {
  const onEdit = vi.fn();
  show({ onEdit });
  start();
  key("S");
  expect(document.activeElement).toBe(field());
  type("Scones"); key("Enter", {}, field());
  expect(onEdit).toHaveBeenCalledWith(0, 0, "Scones");
  expect(active()).toBe("Train");
  key("Enter");
  expect(field().value).toBe("Train");
  type("Bus"); key("Escape", {}, field());
  expect(onEdit).toHaveBeenCalledTimes(1);
  expect(document.activeElement).toBe(grid());
  key("Enter"); key("Enter", {}, field());
  expect(onEdit).toHaveBeenCalledTimes(1); // nothing was changed
});

it("goes on to the next row's first cell after a run of Tabs, and lets Tab leave after Escape", () => {
  show({ onEdit: () => {} });
  start();
  key("a"); type("a"); key("Tab", {}, field());
  expect(active()).toBe("Food");
  key("b"); type("b"); key("Enter", {}, field());
  expect(active()).toBe("Train");
  expect(key("Tab").defaultPrevented).toBe(true);
  key("Escape");
  expect(key("Tab").defaultPrevented).toBe(false);
});

it("changes the row of the file that is shown, not the place it is shown at", () => {
  const onEdit = vi.fn();
  show({ onEdit, rows: [4, 2, 0] });
  start();
  key("ArrowDown"); key("x"); type("Stew"); key("Enter", {}, field());
  expect(onEdit).toHaveBeenCalledWith(2, 0, "Stew");
});

it("says why a cell with a formula cannot be typed in", () => {
  const onEdit = vi.fn();
  show({ onEdit });
  start();
  key("End");
  expect(root.querySelector(".tb-row .on")?.getAttribute("aria-readonly")).toBe("true");
  expect(key("5").defaultPrevented).toBe(true);
  expect(root.querySelector('[role="status"]')?.textContent).toBe("This cell is worked out by a formula in the file.");
  key("Delete");
  expect(onEdit).not.toHaveBeenCalled();
});

it("only reads when no change is wanted: typing does nothing and Tab leaves", () => {
  show();
  start();
  key("x");
  expect(field()).toBeNull();
  expect(grid().getAttribute("aria-readonly")).toBe("true");
  expect(key("Tab").defaultPrevented).toBe(false);
  expect(root.querySelector(".tb-add")).toBeNull();
});

it("copies the chosen cells as text and as a table, with the headings when everything is chosen", () => {
  show();
  start();
  key("ArrowDown", { shiftKey: true }); key("ArrowRight", { shiftKey: true });
  expect(root.querySelectorAll(".tb-row .sel")).toHaveLength(4);
  expect(copy()).toEqual({ "text/plain": "Bread\tFood\nTrain\tTravel", "text/html": "<table><tr><td>Bread</td><td>Food</td></tr><tr><td>Train</td><td>Travel</td></tr></table>" });
  key("a", { ctrlKey: true });
  expect(copy()["text/plain"]?.split("\n")[0]).toBe("Item\tCategory\tDate\tAmount\tTax");
});

it("adds up the chosen cells of one column at the foot, and shows all of a long cell there", () => {
  show();
  start();
  key("ArrowRight"); key("ArrowRight"); key("ArrowRight");
  key("ArrowDown", { shiftKey: true }); key("ArrowDown", { shiftKey: true });
  expect(root.querySelector(".tb-foot")?.textContent).toBe("3 cellsAdded up $40.50Average $13.50");
  key("Home");
  key(" ");
  expect(root.querySelector(".tb-foot-all")?.textContent).toBe("Soup");
});

it("offers what belongs to the row the person is on, such as its file, and nothing for several cells", () => {
  const onOpen = vi.fn(), rowLink = vi.fn((row: number) => (row === 0 ? { label: "Open march.pdf", onOpen } : undefined));
  const button = () => [...root.querySelectorAll<HTMLButtonElement>(".tb-foot button")].find((b) => b.textContent === "Open march.pdf");
  show({ rowLink });
  expect(button()).toBeUndefined();
  start();
  act(() => button()?.click());
  expect(onOpen).toHaveBeenCalledOnce();
  key("ArrowRight", { shiftKey: true });
  expect(button()).toBeUndefined();
  key("ArrowDown");
  expect(button()).toBeUndefined();
});

it("puts many pasted cells in at once, and leaves cells with a formula out", () => {
  const onEdits = vi.fn();
  show({ onEdit: () => {}, onEdits, onAddRow: () => {} });
  start();
  key("ArrowRight"); key("ArrowRight"); key("ArrowRight");
  const e = new Event("paste", { bubbles: true, cancelable: true });
  Object.assign(e, { clipboardData: { getData: () => "1\t2\n3\t4" } });
  act(() => { grid().dispatchEvent(e); });
  expect(onEdits).toHaveBeenCalledWith([{ row: 0, col: 3, text: "1" }, { row: 1, col: 3, text: "3" }]);
});

it("adds a row at the end and goes to it", () => {
  const sheet = spending(), longer = { ...sheet, rows: sheet.rows + 1 };
  const onAddRow = vi.fn(() => act(() => render(<Grid sheet={longer} rows={all(longer.rows)} sort={null} onSort={() => {}} name="Spending" onEdit={() => {}} onAddRow={onAddRow} />, root)));
  show({ sheet, onEdit: () => {}, onAddRow });
  act(() => root.querySelector<HTMLElement>(".tb-add button")?.click());
  expect(onAddRow).toHaveBeenCalledTimes(1);
  expect(root.querySelector(".tb-cell.on")?.closest(".tb-row")?.getAttribute("data-v")).toBe("6");
  expect(document.activeElement).toBe(grid());
});

it("marks the rows behind an answer by more than a colour, and the words that were found", () => {
  show({ lit: new Set([1]), words: "tra" });
  expect(root.querySelector(".lit .tb-lit")).toBeTruthy();
  expect(root.querySelector(".lit")?.querySelector('[role="rowheader"]')?.textContent).toBe("2, in the answer");
  expect([...root.querySelectorAll("mark")].map((m) => m.textContent)).toEqual(["Tra", "Tra", "Tra"]);
});

it("reads markup in a cell as text", () => {
  const sheet = { ...spending(), text: () => "<b onclick=x>hi</b>" };
  show({ sheet });
  expect(root.querySelector(".tb-row b")).toBeNull();
  expect(root.querySelector(".tb-row .tb-cell")?.textContent).toBe("<b onclick=x>hi</b>");
});

it("goes to a row it is told to show", () => {
  const gridRef = { current: null as GridHandle | null };
  show({ sheet: huge(5_000, 3), gridRef });
  act(() => gridRef.current?.reveal(4_000, 1));
  expect(root.querySelector(".tb-row .on")?.textContent).toBe("4000");
  expect(root.querySelector(".found")?.getAttribute("data-v")).toBe("4000");
  expect(document.activeElement).not.toBe(grid());
});

it("fits a column to what it holds when its edge is pressed twice", () => {
  show();
  const width = () => Number.parseFloat(heading("Item").style.width), before = width();
  const grip = heading("Item").querySelector(".tb-grip") as HTMLElement;
  act(() => { grip.dispatchEvent(new PointerEvent("pointerdown", { bubbles: true, button: 0, clientX: 100 })); grid().dispatchEvent(new PointerEvent("pointermove", { bubbles: true, buttons: 1, clientX: 180 })); grid().dispatchEvent(new PointerEvent("pointerup", { bubbles: true })); });
  expect(width()).toBe(before + 80);
  act(() => { heading("Item").querySelector(".tb-grip")?.dispatchEvent(new MouseEvent("dblclick", { bubbles: true })); });
  expect(width()).toBe(before);
});

it("begins where it was left, says where it goes, and goes where it is told when another place is given", () => {
  const onPlace = vi.fn(), sheet = huge(5_000, 40), rows = all(5_000);
  show({ sheet, rows, place: { top: 2_800, left: 300 }, onPlace });
  expect([grid().scrollTop, grid().scrollLeft]).toEqual([2_800, 300]);
  expect(root.textContent).toContain("row 101");
  grid().scrollTop = 5_600;
  act(() => { grid().dispatchEvent(new Event("scroll")); });
  expect(onPlace).toHaveBeenLastCalledWith({ top: 5_600, left: 300 });
  const place = { top: 1_400, left: 0 };
  show({ sheet, rows: rows.slice(1), place, onPlace });
  expect(grid().scrollTop).toBe(1_400);
  // The same place again is no order to go back there: other rows are read from the top.
  show({ sheet, rows: rows.slice(9), place, onPlace });
  expect(grid().scrollTop).toBe(0);
});

it("begins with the widths the person gave, and says the new ones", () => {
  const onWidths = vi.fn();
  show({ widths: [undefined, 222], onWidths });
  expect(heading("Category").style.width).toBe("222px");
  start(); key("ArrowRight"); key("ArrowRight", { altKey: true });
  expect(onWidths.mock.lastCall?.[0][1]).toBe(238);
});

it("tells the keys that change a column's width, and says the new width", () => {
  show({ widths: [undefined, 222] });
  expect(document.getElementById(grid().getAttribute("aria-describedby") ?? "")?.textContent).toMatch(/(Alt|Option) with the left or right arrow changes the width of a column\./);
  start(); key("ArrowRight"); key("ArrowRight", { altKey: true });
  const said = () => root.querySelector('.sr-only[role="status"]')?.textContent;
  expect(said()).toBe("Category, 238 pixels wide");
  key("ArrowDown");
  expect(said()).toBe("");
});

it("reaches Add a column with the arrows, from the last heading and back", () => {
  show({ onEdit: vi.fn(), onAddColumn: vi.fn() });
  start(); key("ArrowUp"); key("End");
  const plus = () => root.querySelector('[aria-label="Add a column"]') as HTMLElement;
  key("ArrowRight");
  expect(document.activeElement).toBe(plus());
  key("ArrowLeft", {}, plus());
  expect([document.activeElement === grid(), grid().getAttribute("aria-activedescendant")?.endsWith(`--1-${spending().columns.length - 1}`)]).toEqual([true, true]);
});

it("says that a formula has no result in the file, rather than showing an empty cell", () => {
  const sheet = spending(), blank = { ...sheet, formula: (r: number, c: number) => (r === 4 && c === 4 ? "D6/10" : null), formulas: true };
  show({ sheet: blank });
  start(); for (let i = 0; i < 4; i++) { key("ArrowDown"); key("ArrowRight"); }
  expect(root.querySelector(".tb-foot")?.textContent).toBe("TaxBlank: the file holds no result for this formulaWorked out by D6/10");
});

it("opens a cell with its text and the caret at its end, and typing over a cell replaces it", () => {
  const onEdit = vi.fn();
  show({ onEdit });
  start(); key("Enter");
  expect([field().value, field().selectionStart, field().selectionEnd]).toEqual(["Bread", 5, 5]);
  key("Escape", {}, field());
  key("t"); expect(field().value).toBe("");
  type("tea"); key("Enter", {}, field());
  expect(onEdit).toHaveBeenLastCalledWith(0, 0, "tea");
});

it("steps the colour back when every row on screen is behind the figure", () => {
  show({ lit: new Set([0, 1]) });
  expect(root.querySelector(".tb-grid")?.classList.contains("all-lit")).toBe(false);
  show({ rows: [0, 1], lit: new Set([0, 1]) });
  expect(root.querySelector(".tb-grid")?.classList.contains("all-lit")).toBe(true);
});

const nameField = () => root.querySelector(".tb-name") as HTMLInputElement;
it("takes a name in a heading, begun by typing, and Tab goes to the next one", () => {
  const onRename = vi.fn();
  show({ onRename });
  start(); key("ArrowUp");
  key("Q");
  expect([nameField().value, document.activeElement === nameField()]).toEqual(["Q", true]);
  nameField().value = "Quantity";
  key("Tab", {}, nameField());
  expect(onRename.mock.calls).toEqual([[0, "Quantity"]]);
  expect(nameField().closest("[data-c]")?.getAttribute("data-c")).toBe("1");
  nameField().value = "x";
  key("Escape", {}, nameField());
  expect([nameField(), onRename.mock.calls.length, document.activeElement === grid()]).toEqual([null, 1, true]);
});

it("names a column that has no name yet on a press, where there is nothing to sort by", () => {
  const base = spending(), onSort = vi.fn(), onRename = vi.fn(), sheet = { ...base, rows: 2, text: () => "", key: () => null, columns: base.columns.slice(0, 2).map((c, i) => ({ ...c, name: `Column ${i + 1}`, unnamed: true })) };
  show({ sheet, onSort, onRename });
  act(() => root.querySelector<HTMLElement>('[data-head="0"]')?.click());
  nameField().value = "One"; key("Enter", {}, nameField());
  nameField().value = "Two"; key("Enter", {}, nameField());
  expect([onRename.mock.calls, onSort.mock.calls.length]).toEqual([[[0, "One"], [1, "Two"]], 0]);
  // The names are there: the first cell of the first column is next.
  expect(root.querySelector(".tb-row .tb-cell.on")?.getAttribute("data-c")).toBe("0");
});

it("opens a menu for the rows that are selected, or for the one that was pressed", () => {
  const onRows = vi.fn();
  show({ onRows });
  start(); key("ArrowDown"); key("ArrowDown", { shiftKey: true });
  key("F10", { shiftKey: true });
  expect(onRows.mock.lastCall?.slice(0, 2)).toEqual([[1, 2], 2]);
  const at = (v: number) => root.querySelector(`[data-v="${v}"] [data-c="0"]`) as HTMLElement;
  act(() => { at(4).dispatchEvent(new MouseEvent("contextmenu", { bubbles: true, cancelable: true, clientX: 5, clientY: 6 })); });
  expect(onRows.mock.lastCall).toEqual([[4], 4, { x: 5, y: 6 }, { columns: 5 }]);
  act(() => { root.querySelector<HTMLElement>("[data-rows]")?.click(); });
  expect(onRows.mock.lastCall?.[0]).toEqual([4]);
});

it("offers one more column after the last, and hands over what is pasted past it only then", () => {
  const onAddColumn = vi.fn(), onEdits = vi.fn(), onEdit = vi.fn();
  const paste = (text: string) => { const e = new Event("paste", { bubbles: true, cancelable: true }); Object.assign(e, { clipboardData: { getData: () => text } }); act(() => { grid().dispatchEvent(e); }); };
  show({ onEdit, onEdits });
  const last = spending().columns.length - 1;
  start(); key("ArrowDown"); key("ArrowDown"); key("End");
  expect(root.querySelector('[aria-label="Add a column"]')).toBeNull();
  paste("a\tb");
  expect([onEdit.mock.lastCall, onEdits.mock.calls.length]).toEqual([[2, last, "a"], 0]);
  show({ onEdit, onEdits, onAddColumn });
  paste("a\tb");
  expect(onEdits.mock.lastCall?.[0]).toEqual([{ row: 2, col: last, text: "a" }, { row: 2, col: last + 1, text: "b" }]);
  act(() => root.querySelector<HTMLElement>('[aria-label="Add a column"]')?.click());
  expect(onAddColumn).toHaveBeenCalledTimes(1);
});

const put = (text: string) => { const e = new Event("paste", { bubbles: true, cancelable: true }); Object.assign(e, { clipboardData: { getData: () => text } }); act(() => { grid().dispatchEvent(e); }); };
const foot = () => root.querySelector(".tb-foot")?.textContent ?? "";
const pointer = (type: string, on: Element, at: PointerEventInit = {}) => act(() => { on.dispatchEvent(new PointerEvent(type, { bubbles: true, button: 0, buttons: 1, ...at })); });

it("cuts what is selected: it is on the clipboard, and its cells are empty, but for the ones a formula works out", () => {
  const onEdits = vi.fn(), onEdit = vi.fn(), got: Record<string, string> = {};
  const cut = () => { const e = new Event("cut", { bubbles: true, cancelable: true }); Object.assign(e, { clipboardData: { setData: (k: string, v: string) => { got[k] = v; } } }); act(() => { grid().dispatchEvent(e); }); return e; };
  show({ onEdit, onEdits });
  start();
  key("End"); key("ArrowLeft", { shiftKey: true }); key("ArrowDown", { shiftKey: true });
  expect(cut().defaultPrevented).toBe(true);
  expect(got["text/plain"]).toBe("$4.00\t$0.40\n$30.00\t$3.00");
  expect(onEdits).toHaveBeenCalledWith([{ row: 0, col: 3, text: "" }, { row: 1, col: 3, text: "" }]);
  act(() => render(null, root));
  show();
  start(); cut();
  expect([got["text/plain"], onEdits.mock.calls.length, onEdit.mock.calls.length]).toEqual(["Bread", 1, 0]); // read only: a copy
});

it("puts one copied value into every selected cell, repeats rows that fit, and leaves what came selected", () => {
  const onEdits = vi.fn();
  show({ onEdit: vi.fn(), onEdits });
  start();
  key("ArrowRight"); key("ArrowDown", { shiftKey: true }); key("ArrowDown", { shiftKey: true });
  put("Fun");
  expect(onEdits.mock.lastCall?.[0]).toEqual([0, 1, 2].map((row) => ({ row, col: 1, text: "Fun" })));
  expect(foot()).toContain("3 cells");
  key("Home", { ctrlKey: true }); key("End", { ctrlKey: true, shiftKey: true }); key("Home", { shiftKey: true }); key("ArrowUp", { shiftKey: true }); key("ArrowUp", { shiftKey: true });
  put("a\nb");
  expect(onEdits.mock.lastCall?.[0].map((c: { text: string }) => c.text)).toEqual(["a", "b", "a", "b"]);
  // Two rows do not fit into three some whole number of times: they go in once.
  key("Home", { ctrlKey: true }); key("ArrowDown", { shiftKey: true }); key("ArrowDown", { shiftKey: true });
  put("c\nd");
  expect(onEdits.mock.lastCall?.[0]).toHaveLength(2);
  expect(foot()).toContain("2 cells");
});

it("copies the top cell down with the keys and from the menu of the rows, or the one above into a single row", () => {
  const onEdits = vi.fn(), onRows = vi.fn();
  show({ onEdit: vi.fn(), onEdits, onRows });
  start();
  key("ArrowRight"); key("ArrowDown", { shiftKey: true }); key("ArrowDown", { shiftKey: true });
  expect(key("d", { ctrlKey: true }).defaultPrevented).toBe(true);
  expect(onEdits.mock.lastCall?.[0]).toEqual([{ row: 1, col: 1, text: "Food" }, { row: 2, col: 1, text: "Food" }]);
  key("F10", { shiftKey: true });
  onEdits.mockClear();
  act(() => onRows.mock.lastCall?.[3].onDown());
  expect(onEdits.mock.lastCall?.[0]).toHaveLength(2);
  key("End", { ctrlKey: true }); key("Home");
  key("F10", { shiftKey: true });
  expect(onRows.mock.lastCall?.[3]).toEqual({ columns: 1 });
});

it("fills one cell from the one above it", () => {
  const onEdit = vi.fn();
  show({ onEdit, onEdits: vi.fn() });
  start();
  key("ArrowDown"); key("d", { metaKey: true });
  expect(onEdit).toHaveBeenCalledWith(1, 0, "Bread");
});

it("chooses rows by dragging down their numbers, and goes on while the pointer is held past the edge", () => {
  vi.useFakeTimers();
  try {
    vi.spyOn(HTMLElement.prototype, "getBoundingClientRect").mockReturnValue({ left: 0, top: 0, right: 900, bottom: 400, width: 900, height: 400, x: 0, y: 0, toJSON: () => ({}) } as DOMRect);
    show({ sheet: huge(500, 5), onEdit: vi.fn(), onEdits: vi.fn() });
    pointer("pointerdown", root.querySelectorAll(".tb-num")[1] as Element, { clientX: 10, clientY: 32 + 28 + 5 });
    pointer("pointermove", grid(), { clientX: 10, clientY: 32 + 3 * 28 + 5 });
    expect(foot()).toContain("3 rows by 5 columns");
    pointer("pointermove", grid(), { clientX: 10, clientY: 420 });
    const chosen = () => Number(/(\d+) rows/.exec(foot())?.[1]), first = chosen();
    act(() => { vi.advanceTimersByTime(600); });
    expect(chosen()).toBeGreaterThan(first + 5);
    const then = chosen();
    pointer("pointerup", grid());
    act(() => { vi.advanceTimersByTime(600); });
    expect(chosen()).toBe(then);
  } finally { vi.useRealTimers(); }
});

it("leaves the person at their place when several rows come or go, and reads other rows from the top", () => {
  const sheet = huge(400, 3), onEdits = vi.fn();
  const now = (rows: number[], which: string) => show({ sheet, rows, which, onEdit: vi.fn(), onEdits });
  now(all(400), "");
  start();
  for (let i = 0; i < 12; i++) key("PageDown");
  const at = Number(root.querySelector(".tb-row .on")?.closest("[data-v]")?.getAttribute("data-v")), top = grid().scrollTop;
  expect(at).toBeGreaterThan(100);
  now(all(395), "");
  expect(Number(root.querySelector(".tb-row .on")?.closest("[data-v]")?.getAttribute("data-v"))).toBe(at);
  expect(grid().scrollTop).toBe(top);
  now(all(395).slice(0, 200), "other");
  act(() => { grid().dispatchEvent(new Event("scroll")); });
  expect([root.querySelector(".tb-row .on")?.closest("[data-v]")?.getAttribute("data-v"), grid().scrollTop]).toEqual(["0", 0]);
});

/** A key that lands in the field, as the browser puts it there. */
const letters = (text: string) => { for (const ch of text) act(() => { const el = field(), from = el.selectionStart; el.setRangeText(ch, from, el.selectionEnd, "end"); el.dispatchEvent(new InputEvent("input", { bubbles: true, inputType: "insertText", data: ch })); }); };
const said = () => { const el = field(); return `${el.value.slice(0, el.selectionStart)}|${el.value.slice(el.selectionStart, el.selectionEnd)}`; };
const places = (words: string[]) => {
  const columns = [{ name: "Item", kind: "text" }, { name: "State", kind: "text" }];
  return { rows: words.length, columns, text: (r: number, c: number) => (c ? words[r] ?? "" : `Item ${r}`), key: () => null } as unknown as GridProps["sheet"];
};

it("goes on with a word the column holds in other rows, and keeps it as the column writes it", () => {
  const edits: unknown[][] = [];
  show({ sheet: places(["Waiting", "Shipped", "Waiting", "shipped", "Shipped", "Once only", ""]), onEdit: (...x) => edits.push(x) });
  start();
  key("End", { ctrlKey: true });
  key("w");
  letters("wa");
  expect(said()).toBe("wa|iting");
  letters("i");
  expect(said()).toBe("wai|ting");
  key("Enter", {}, field());
  expect(edits.pop()).toEqual([6, 1, "Waiting"]);
  // The spelling most rows have; and what was put there goes with one Backspace, and does not come back by it.
  key("s"); letters("s");
  expect(said()).toBe("s|hipped");
  act(() => { field().setRangeText("", 1, field().value.length, "end"); field().dispatchEvent(new InputEvent("input", { bubbles: true, inputType: "deleteContentBackward" })); });
  expect(said()).toBe("s|");
  key("Enter", {}, field());
  expect(edits.pop()).toEqual([6, 1, "s"]);
  // A word that stands there once is somebody's own, and one that is finished is left as it is.
  key("o"); letters("on");
  expect(said()).toBe("on|");
  key("Escape", {}, field());
});

it("moves a column with the keys, and the person goes with it", () => {
  const moves: number[][] = [];
  const sheet = spending(), order = (o: number[]) => ({ ...sheet, rows: sheet.rows, columns: o.map((c) => sheet.columns[c]), text: (r: number, c: number) => sheet.text(r, o[c] ?? 0), key: (r: number, c: number, ...x: []) => sheet.key(r, o[c] ?? 0, ...x) }) as unknown as typeof sheet;
  const first = sheet.columns.map((_, i) => i), names = () => [...root.querySelectorAll(".tb-head .tb-tx")].map((x) => x.textContent), was = sheet.columns.map((c) => c.name);
  const onMoveColumn = (c: number, to: number) => moves.push([c, to]);
  show({ onMoveColumn });
  start();
  key("ArrowRight", { altKey: true, shiftKey: true });
  expect(moves).toEqual([[0, 1]]);
  show({ onMoveColumn, sheet: order([1, 0, ...first.slice(2)]) });
  expect(names().slice(0, 2)).toEqual([was[1], was[0]]);
  expect(active()).toBe(sheet.text(0, 0));
  expect([...root.querySelectorAll('[role="status"]')].map((x) => x.textContent).join()).toContain(`${was[0]}, column 2 of ${was.length}`);
  // Past the first there is no place.
  key("Home"); key("ArrowLeft", { altKey: true, shiftKey: true });
  expect(moves).toHaveLength(1);
});

it("moves a column by its heading, shows where it would go, and does not take that for a press", () => {
  const moves: number[][] = [], sorts: unknown[] = [];
  show({ onMoveColumn: (c, to) => moves.push([c, to]), onSort: (s) => sorts.push(s) });
  vi.spyOn(HTMLElement.prototype, "getBoundingClientRect").mockReturnValue({ left: 0, top: 0, right: 900, bottom: 400, width: 900, height: 400, x: 0, y: 0, toJSON: () => ({}) });
  const head = root.querySelector('[data-head="0"]') as HTMLElement, send = (type: string, x: number, on: Element = grid()) => act(() => { on.dispatchEvent(new PointerEvent(type, { bubbles: true, cancelable: true, button: 0, buttons: type === "pointerup" ? 0 : 1, clientX: x, clientY: 5, pointerId: 1, pointerType: "mouse" })); });
  const press = () => act(() => { head.dispatchEvent(new MouseEvent("click", { bubbles: true })); });
  send("pointerdown", 80, head); send("pointermove", 83);
  expect(root.querySelector(".tb-drop")).toBeNull();
  send("pointerup", 83); press();
  expect([moves.length, sorts.length]).toEqual([0, 1]);
  send("pointerdown", 80, head); send("pointermove", 860);
  expect(root.querySelector(".tb-drop")).not.toBeNull();
  expect(root.querySelector(".tb-head .held")?.textContent).toBe("Date");
  send("pointerup", 860); press();
  expect(moves).toEqual([[0, spending().columns.length - 1]]);
  expect(sorts).toHaveLength(1);
  expect(root.querySelector(".tb-drop")).toBeNull();
  // Escape puts it back.
  send("pointerdown", 80, head); send("pointermove", 860); key("Escape"); send("pointerup", 860); press();
  expect([moves.length, sorts.length]).toEqual([1, 1]);
});

it("takes whole columns and rows with Space, and a column with its name from the heading", () => {
  const sheet = spending(), name = sheet.columns[1]?.name;
  show();
  start();
  key("ArrowRight"); key("ArrowDown");
  key(" ", { ctrlKey: true });
  expect(copy()["text/plain"]?.split("\n")).toEqual(all(sheet.rows).map((r) => sheet.text(r, 1)));
  key("ArrowDown"); key(" ", { shiftKey: true });
  expect(copy()["text/plain"]?.split("\t")).toHaveLength(sheet.columns.length);
  key("ArrowUp", { ctrlKey: true }); key("Home"); key("ArrowRight"); key("ArrowUp"); key("ArrowUp");
  expect(copy()["text/plain"]?.split("\n").slice(0, 2)).toEqual([name, sheet.text(0, 1)]);
});

it("goes to the first cell that holds what was looked for", () => {
  const ref = { current: null as GridHandle | null };
  show({ sheet: places(["Waiting", "Shipped"]), words: "ship", rows: [1], gridRef: ref });
  act(() => ref.current?.found());
  expect(active()).toBe("Shipped");
});

it("copies what the chosen cells come to when it is pressed", async () => {
  const put = vi.fn(() => Promise.resolve());
  vi.stubGlobal("navigator", Object.assign(Object.create(navigator), { clipboard: { writeText: put } }));
  const sheet = spending(), c = sheet.columns.findIndex((x) => x.kind === "number");
  show();
  start();
  for (let i = 0; i < c; i++) key("ArrowRight");
  key("ArrowDown", { shiftKey: true });
  const button = root.querySelector(".tb-foot-sum") as HTMLElement, shown = button.textContent?.replace("Added up", "").trim();
  await act(async () => { button.click(); await Promise.resolve(); await Promise.resolve(); });
  expect(put).toHaveBeenCalledWith(shown);
  expect(root.querySelector(".tb-foot-sum")?.textContent).toContain("Copied");
  vi.unstubAllGlobals();
});
