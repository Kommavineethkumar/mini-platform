// @vitest-environment happy-dom
// The list follows the app that comes forward (useFrontReveal.ts). happy-dom lays nothing out, so rows get the boxes they would have.
import { afterEach, beforeEach, expect, it } from "vitest";
import { h, render } from "preact";
import { useRef } from "preact/hooks";
import { act } from "preact/test-utils";
import { focusedId, layout } from "../../state/store";
import { scrollToShow, useFrontReveal } from "./useFrontReveal";

const VIEW = 300, ROW = 30;
let root: HTMLElement;
/** Browser with 40 tabs, then Notes with 3 notes: rows of one height, in one scrolling box. */
const List = () => {
  const ref = useRef<HTMLElement>(null);
  useFrontReveal(ref);
  const front = layout.value.items.find((i) => i.id === focusedId.value)?.appId;
  const app = (id: string, n: number) => [
    h("div", { class: "sb-item sb-openapp", "data-open-app": id, "data-front": front === id ? "" : undefined }),
    h("div", { class: "sb-appitems" }, Array.from({ length: n }, (_, i) => h("div", { class: `sb-item${i === n - 1 ? " sel" : ""}`, "data-entry": `${id}\u001f${i}` }))),
  ];
  return h("nav", { ref }, app("browser", 40), app("notes", 3));
};
const box = (top: number, bottom: number) => ({ top, bottom, left: 0, right: 200, width: 200, height: bottom - top, x: 0, y: top, toJSON: () => ({}) });
const nav = () => root.querySelector("nav") as HTMLElement;
function lay(): void {
  const rows = [...root.querySelectorAll<HTMLElement>(".sb-item")];
  const at = (el: Element) => rows.indexOf(el as HTMLElement) * ROW - nav().scrollTop;
  for (const r of rows) r.getBoundingClientRect = () => box(at(r), at(r) + ROW);
  for (const g of root.querySelectorAll<HTMLElement>(".sb-appitems")) g.getBoundingClientRect = () => { const own = [...g.children]; return box(at(own[0] as Element), at(own.at(-1) as Element) + ROW); };
  nav().getBoundingClientRect = () => box(0, VIEW);
}
const frames = () => act(async () => { await new Promise((ok) => setTimeout(ok, 80)); });
const front = async (id: string) => { act(() => { focusedId.value = id; }); lay(); await frames(); };

beforeEach(async () => {
  root = document.createElement("div"); document.body.append(root);
  layout.value = { mode: 2, items: [{ id: "b", appId: "browser", viewId: "main", slot: "pane" }, { id: "n", appId: "notes", viewId: "main", slot: "pane" }] };
  focusedId.value = "b";
  act(() => render(h(List, null), root)); lay();
  await frames();
});
afterEach(() => { act(() => render(null, root)); root.remove(); layout.value = { mode: 1, items: [] }; focusedId.value = null; });

it("shows the app that comes forward with its items, and moves nothing when it already does", async () => {
  expect(nav().scrollTop).toBe(0);
  await front("n");
  // Notes' row is the 42nd; its three notes end the list, flush with the bottom of the view.
  expect(nav().scrollTop).toBe(45 * ROW - VIEW);
  act(() => { focusedId.value = null; }); await frames();
  await front("n");
  expect(nav().scrollTop).toBe(45 * ROW - VIEW);
});

it("shows the row in use of an app with more rows than fit", async () => {
  await front("n");
  await front("b");
  // The Browser's tab in use is its last, row 41 of the list.
  expect(nav().scrollTop).toBe(41 * ROW - VIEW);
});

it("shows the row in use of an app whose rows scroll in a box of their own", async () => {
  await front("n");
  // The Browser's rows take 5 rows of room now: rows 2 to 6 of the list, scrolling inside.
  act(() => { focusedId.value = "b"; }); lay();
  nav().scrollTop = 0;
  const box5 = root.querySelector(".sb-appitems") as HTMLElement, last = box5.lastElementChild as HTMLElement;
  Object.defineProperties(box5, { scrollHeight: { value: 40 * ROW }, clientHeight: { value: 5 * ROW } });
  box5.getBoundingClientRect = () => box(ROW, 6 * ROW);
  last.getBoundingClientRect = () => box(40 * ROW - box5.scrollTop, 41 * ROW - box5.scrollTop);
  await frames();
  expect(box5.scrollTop).toBe(35 * ROW);
  expect(nav().scrollTop).toBe(0);
});

it("leaves the list alone while a search is typed", async () => {
  const f = document.createElement("div"); f.className = "sb-filter"; f.innerHTML = "<input>"; root.append(f);
  (f.firstChild as HTMLElement).focus();
  await front("n");
  expect(nav().scrollTop).toBe(0);
});

it("scrolls no further than it must", () => {
  const view = { top: 100, bottom: 400 };
  expect(scrollToShow({ top: 120, bottom: 200 }, view)).toBe(0);
  expect(scrollToShow({ top: 60, bottom: 90 }, view)).toBe(-40);
  expect(scrollToShow({ top: 390, bottom: 450 }, view)).toBe(50);
  expect(scrollToShow({ top: 300, bottom: 900 }, view)).toBe(200);
});
