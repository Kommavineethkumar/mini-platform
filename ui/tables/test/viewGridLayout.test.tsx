// @vitest-environment happy-dom
// The layout of the grid: columns moved, hidden and kept in sight, figures under them, groups, colours and an order by several columns.
import { render } from "preact";
import { act } from "preact/test-utils";
import { useState } from "preact/hooks";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { order } from "../src/ask";
import type { RowSort } from "../src/types";
import { Grid, type GridHandle, type GridProps } from "../src/view/Grid";
import { broughtBack, grouped, type GridLayout, listed, movedTo, overAt, sortAlso } from "../src/view/gridLayout";
import { holds, painter, readRule, type Rule, ruleWords } from "../src/view/gridRules";
import { huge, spending } from "./viewSheet";

let root: HTMLDivElement;
beforeEach(() => {
  root = document.createElement("div"); document.body.append(root);
  vi.spyOn(HTMLElement.prototype, "clientWidth", "get").mockImplementation(() => 900);
  vi.spyOn(HTMLElement.prototype, "clientHeight", "get").mockImplementation(() => 400);
});
afterEach(() => { act(() => render(null, root)); root.remove(); vi.restoreAllMocks(); });

const all = (n: number) => Array.from({ length: n }, (_, i) => i);
let layout: GridLayout = {}, sort: RowSort | null = null;
const said: string[] = [];
function Kept({ start, ...props }: Partial<GridProps> & { start: GridLayout }) {
  const [l, setL] = useState(start), [s, setS] = useState<RowSort | null>(null), sheet = props.sheet ?? spending();
  layout = l; sort = s;
  return <Grid sheet={sheet} rows={props.rows ?? all(sheet.rows)} sort={s} onSort={setS} name="Spending" which="" {...props} layout={l} onLayout={(change, words) => { if (words) said.push(words); setL((was) => ({ ...was, ...change })); }} />;
}
const show = (start: GridLayout = {}, props: Partial<GridProps> = {}) => { const sheet = props.sheet ?? spending(); act(() => render(<Kept start={start} {...props} sheet={sheet} />, root)); return sheet; };
const grid = () => root.querySelector('[role="grid"]') as HTMLElement;
const heads = () => [...root.querySelectorAll('.tb-head [role="columnheader"] .tb-tx')].map((h) => h.textContent);
const key = (k: string, more: KeyboardEventInit = {}) => act(() => { grid().dispatchEvent(new KeyboardEvent("keydown", { key: k, bubbles: true, cancelable: true, ...more })); });
const press = (el: Element | null | undefined, more: MouseEventInit = {}) => act(() => { el?.dispatchEvent(new MouseEvent("click", { bubbles: true, cancelable: true, ...more })); });
const row = (v: number) => [...(root.querySelector(`.tb-body [data-v="${v}"]`)?.querySelectorAll(".tb-cell") ?? [])].map((c) => c.textContent);
const copied = () => { const got: Record<string, string> = {}, e = new Event("copy", { bubbles: true, cancelable: true }); Object.assign(e, { clipboardData: { setData: (k: string, v: string) => { got[k] = v; } } }); act(() => { grid().dispatchEvent(e); }); return got["text/plain"]; };
const names = spending().columns.map((c) => c.name), amount = names.indexOf("Amount");

it("shows the columns in the person's order and tells the app the sheet's own columns", () => {
  const onEdit = vi.fn(), onEdits = vi.fn(), onColumn = vi.fn(), ref: { current: GridHandle | null } = { current: null }, shown = [amount, 0];
  const sheet = show({ shown }, { onEdit, onEdits, onColumn, gridRef: ref });
  expect(heads()).toEqual(["Amount", names[0]]);
  expect(row(0)).toEqual([sheet.text(0, amount), sheet.text(0, 0)]);
  expect(root.textContent).toContain(`${names.length - 2} columns hidden`);
  act(() => grid().focus());
  key("Delete");
  expect(onEdit).toHaveBeenLastCalledWith(0, amount, "");
  key("ArrowRight", { shiftKey: true });
  expect(copied()).toBe(`${sheet.text(0, amount)}\t${sheet.text(0, 0)}`);
  key("Delete");
  expect(onEdits.mock.calls.at(-1)?.[0].map((c: { col: number }) => c.col)).toEqual([amount, 0]);
  act(() => ref.current?.reveal(2, amount));
  expect(root.querySelector(".tb-row .tb-cell.on")?.textContent).toBe(sheet.text(2, amount));
  press(root.querySelector(`[data-menu="0"]`));
  expect(onColumn.mock.calls[0]?.[0]).toBe(amount);
  press(root.querySelector(`[data-head="0"]`));
  expect(sort).toEqual({ column: amount, down: false });
});

it("asks how a cell is drawn, and what opens for it, by the sheet's own column", () => {
  const cell = vi.fn((r: number, c: number) => <b>{`${r}/${c}`}</b>), onOpenCell = vi.fn(() => true);
  show({ shown: [amount, 0] }, { cell, onOpenCell, onEdit: () => {} });
  expect(row(0)).toEqual([`0/${amount}`, "0/0"]);
  act(() => grid().focus());
  key("Enter");
  expect(onOpenCell.mock.calls[0]?.slice(0, 2)).toEqual([0, amount]);
});

it("moves a column with the keys, and the person goes with it", () => {
  show();
  act(() => grid().focus());
  key("ArrowRight", { altKey: true, shiftKey: true });
  expect(heads().slice(0, 2)).toEqual([names[1], names[0]]);
  expect(root.querySelector(".tb-row .tb-cell.on")?.getAttribute("data-c")).toBe("1");
  expect(root.querySelector('[role="status"]')?.textContent).toBe(`${names[0]} is now column 2 of ${names.length}`);
  key("ArrowLeft", { altKey: true, shiftKey: true });
  expect(heads()).toEqual(names);
});

it("carries a heading with the pointer, and the click that ends it sorts nothing", () => {
  show();
  const head = root.querySelector('[data-head="0"]') as HTMLElement, at = (type: string, x: number, on: Element) => act(() => { on.dispatchEvent(new PointerEvent(type, { bubbles: true, cancelable: true, clientX: x, clientY: 5, buttons: type === "pointerup" ? 0 : 1, pointerId: 1 })); });
  at("pointerdown", 60, head); at("pointermove", 860, grid());
  expect(root.querySelector(".tb-drop-at")).not.toBeNull();
  at("pointerup", 860, grid()); press(head);
  expect(heads().indexOf(names[0] ?? "")).toBeGreaterThan(0);
  expect(sort).toBeNull();
});

it("keeps up to three columns in sight, each beside the other", () => {
  show({ freeze: 2 }, { sheet: huge(50, 60) });
  const pins = [...root.querySelectorAll<HTMLElement>('[data-v="0"] .pin')];
  expect(pins.length).toBe(2);
  expect(pins[1]?.style.left).toMatch(/calc\(var\(--tb-gut\) \+ \d+px\)/);
  grid().scrollLeft = 2_000;
  act(() => { grid().dispatchEvent(new Event("scroll")); });
  expect(root.querySelectorAll('[data-v="0"] .pin').length).toBe(2);
});

it("puts a figure under a column that follows the rows on screen, and offers no sum where adding says nothing", () => {
  const sheet = spending(), rows = [0, 1], sum = (sheet.key(0, amount) ?? 0) + (sheet.key(1, amount) ?? 0);
  show({ totals: names.map((_, c) => (c === amount ? "sum" : undefined)) }, { rows });
  expect(Number(root.querySelector(`[data-foot="${amount}"] .tb-total-v`)?.textContent?.replace(/[^\d.]/g, ""))).toBeCloseTo(sum, 6);
  press(root.querySelector('[data-foot="0"]'));
  const items = [...document.querySelectorAll('[role="menuitem"]')].map((m) => m.textContent ?? "");
  expect(items.some((t) => t.startsWith("Different"))).toBe(true);
  expect(items.some((t) => t.startsWith("Sum"))).toBe(false);
});

it("groups the rows, says how many and what they come to, and closes and opens them", () => {
  const by = names.indexOf("Category"), sheet = spending(), onEdit = vi.fn();
  show({ groups: [by], totals: names.map((_, c) => (c === amount ? "sum" : undefined)) }, { onEdit });
  const groups = () => [...root.querySelectorAll<HTMLElement>(".tb-body .tb-group")];
  const first = groups().length, count = new Set(all(sheet.rows).map((r) => sheet.text(r, by).trim().toLowerCase())).size;
  expect(first).toBe(count);
  expect(groups()[0]?.textContent).toMatch(/\d+ rows?/);
  expect(root.querySelector(".tb-foot")?.textContent).toContain(`${sheet.rows} rows`);
  act(() => grid().focus());
  key("Enter");
  expect(layout.shut?.length).toBe(1);
  expect(groups()[0]?.getAttribute("aria-expanded")).toBe("false");
  expect(root.querySelector('.tb-body [data-v="1"]')?.classList.contains("tb-group")).toBe(true);
  key("a"); key("Delete");
  expect(onEdit).not.toHaveBeenCalled();
  press(groups()[0]);
  expect(layout.shut).toEqual([]);
});

it("brings a row to light that is in a closed group", () => {
  const by = names.indexOf("Category"), sheet = spending(), ref: { current: GridHandle | null } = { current: null };
  show({ groups: [by], shut: grouped(sheet, all(sheet.rows), [by]).map((g) => g.key) }, { gridRef: ref });
  expect(root.querySelectorAll(".tb-body .tb-row:not(.tb-group)").length).toBe(0);
  act(() => ref.current?.reveal(1, amount));
  expect(root.querySelector(".tb-row .tb-cell.on")?.textContent).toBe(sheet.text(1, amount));
});

it("colours by rule, the first that fits, always with a sign beside the colour", () => {
  const rules: Rule[] = [{ id: "a", col: amount, by: "value", hue: 2, sign: "up", when: { is: "over", n: 0 } }, { id: "b", col: amount, by: "bars", hue: 1 }];
  show({ rules });
  const cell = root.querySelector(`[data-v="0"] [data-c="${amount}"]`) as HTMLElement;
  expect(cell.className).toMatch(/tinted/); expect(cell.className).toMatch(/bar/);
  expect(cell.querySelector('.tb-sign[data-sign="up"]')).not.toBeNull();
  expect(cell.textContent).toBe(spending().text(0, amount));
});

it("sorts by another column too with Shift, and says which comes first", () => {
  show();
  press(root.querySelector('[data-head="1"]')); press(root.querySelector(`[data-head="${amount}"]`), { shiftKey: true });
  expect(sort).toEqual({ column: 1, down: false, also: [{ column: amount, down: false }] });
  expect([...root.querySelectorAll(".tb-turn")].map((t) => t.lastChild?.textContent)).toEqual(["1", "2"]);
  const sheet = spending(), rows = order(sheet, all(sheet.rows), sort);
  for (let i = 1; i < rows.length; i++) if (sheet.key(rows[i] ?? 0, 1) === sheet.key(rows[i - 1] ?? 0, 1) && sheet.text(rows[i] ?? 0, 1) === sheet.text(rows[i - 1] ?? 0, 1)) expect(sheet.key(rows[i] ?? 0, amount) ?? Number.POSITIVE_INFINITY).toBeGreaterThanOrEqual(sheet.key(rows[i - 1] ?? 0, amount) ?? 0);
  expect(order(sheet, all(sheet.rows), { column: amount, down: true, also: [] })).toEqual(order(sheet, all(sheet.rows), { column: amount, down: true }));
});

it("does its sums without the page", () => {
  expect(movedTo([0, 1, 2, 3], 0, 3)).toEqual([1, 2, 0, 3]);
  expect(movedTo([0, 1, 2, 3], 3, 1)).toEqual([0, 3, 1, 2]);
  expect(broughtBack(5, { shown: [4, 0] }, [1, 3])).toEqual([4, 0, 1, 3]);
  expect(sortAlso(sortAlso({ column: 1, down: false }, 2), 2)).toEqual({ column: 1, down: false, also: [{ column: 2, down: true }] });
  expect(sortAlso({ column: 1, down: false, also: [{ column: 2, down: true }] }, 2)).toEqual({ column: 1, down: false });
  const sheet = spending(), groups = grouped(sheet, all(sheet.rows), [names.indexOf("Category"), 0]), { list, headings } = listed(groups, new Set(), 1), places = list.flatMap((r, v) => (r < 0 ? [v] : []));
  expect(list.filter((r) => r >= 0).sort((a, b) => a - b)).toEqual(all(sheet.rows));
  expect(overAt(headings, places, 2)).toEqual([0, 1]);
  expect(holds(sheet, 0, amount, { is: "over", n: 1e9 })).toBe(false);
  expect(readRule({ id: "x", by: "value", when: { is: "over", n: "3" } }, 1)).toBeNull();
  expect(readRule({ id: "x", by: "value", hue: 3, when: { is: "empty" } }, 1)).toEqual({ id: "x", by: "value", col: 1, hue: 3, when: { is: "empty" }, sign: "bold" });
  expect(ruleWords(sheet, { id: "x", col: 0, hue: 0, by: "value", when: { is: "has", text: "a" }, sign: "bold" })).toBe("Has “a”");
  const p = painter([{ id: "s", col: 0, hue: 1, by: "scale" }], new Map([[0, { low: 0, high: 10 }]])), of = (n: number) => p?.({ columns: [], rows: 1, text: () => String(n), key: () => n }, 0, 0);
  expect([of(0)?.fifth, of(5)?.fifth, of(10)?.fifth]).toEqual([1, 3, 5]);
  const bars = painter([{ id: "s", col: 0, hue: 1, by: "bars" }], new Map([[0, { low: -10, high: 30 }]])), bar = (n: number) => bars?.({ columns: [], rows: 1, text: () => String(n), key: () => n }, 0, 0)?.bar;
  expect(bar(-10)).toMatchObject({ from: 0, size: 0.25, below: true }); expect(bar(30)).toMatchObject({ from: 0.25, size: 0.75, below: false });
});

it("scrolls and types in 200,000 rows by 50 columns as fast with all of it on as without", () => {
  // Each change of a cell is another sheet, as in the app. The second column holds ten different words, to group by.
  const made = () => { const h = huge(200_000, 50); return { ...h, columns: h.columns.map((c, i) => (i === 1 ? { ...c, kind: "text" as const, adds: false } : c)), text: (r: number, c: number) => (c === 1 ? `Kind ${r % 10}` : h.text(r, c)), key: (r: number, c: number) => (c === 1 ? null : h.key(r, c)) }; };
  const sheet = made(), rows = all(200_000);
  const time = (l: GridLayout) => {
    const draw = (of = sheet) => act(() => render(<Kept start={l} sheet={of} rows={rows} onEdit={() => {}} />, root));
    draw();
    act(() => grid().focus());
    const each = (n: number, go: (i: number) => void) => { const from = performance.now(); for (let i = 0; i < n; i++) go(i); return (performance.now() - from) / n; };
    const scrollTo = (i: number) => { grid().scrollTop = 28 * (1_000 + i * 97); act(() => { grid().dispatchEvent(new Event("scroll")); }); };
    each(10, scrollTo);
    const out = { scroll: each(30, (i) => scrollTo(i + 10)), keys: each(30, () => key("ArrowDown")), typed: each(15, () => draw(made())) };
    act(() => render(null, root));
    return out;
  };
  time({});
  const before = time({}), after = time({ shown: [3, 1, 2, ...all(50).slice(4)], freeze: 2, groups: [1], totals: sheet.columns.map((_, c) => (c === 1 ? "filled" : "sum")), rules: [{ id: "a", col: 3, by: "value", hue: 1, sign: "dot", when: { is: "over", n: 100 } }, { id: "b", col: 2, by: "bars", hue: 2 }] });
  console.info("per step, ms", { before, after });
  for (const what of ["scroll", "keys", "typed"] as const) expect(after[what]).toBeLessThan(before[what] * 3 + 20);
}, 90_000);

it("fills the selected rows and no other when one value is pasted over a heading between two groups", () => {
  const onEdits = vi.fn(), sheet = show({ groups: [1] }, { onEdits, onEdit: () => {}, onAddRow: () => {} });
  act(() => grid().focus());
  key("a", { ctrlKey: true });
  const e = new Event("paste", { bubbles: true, cancelable: true });
  Object.assign(e, { clipboardData: { getData: () => "x" } });
  act(() => { grid().dispatchEvent(e); });
  expect(new Set(onEdits.mock.calls[0]?.[0].map((c: { row: number }) => c.row))).toEqual(new Set(all(sheet.rows)));
  // The two rows of the first group, its neighbour's heading, and one row of that.
  key("Home", { ctrlKey: true }); key("ArrowDown"); for (let i = 0; i < 3; i++) key("ArrowDown", { shiftKey: true });
  act(() => { grid().dispatchEvent(e); });
  expect(onEdits.mock.calls[1]?.[0].map((c: { row: number }) => c.row)).toEqual([0, 2, 4]);
});
