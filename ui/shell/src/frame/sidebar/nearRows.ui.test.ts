// @vitest-environment happy-dom
// A list of hundreds draws whole only the rows in or near sight (nearRows.ts). The others keep their name, place and keys, and a row is
// drawn whole before it can be seen: as the list appears, as it is scrolled, and in the same frame when the list jumps.
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { h, render } from "preact";
import { act } from "preact/test-utils";
import { keyOf, type SbEntry } from "../../state/sidebarModel";
import { sidebarEntries } from "../../state/sidebar";
import { apps } from "../../state/store";
import { must } from "../../testSupport";
import { AHEAD_PX, LONG_LIST, NEAR_PX } from "./nearRows";
import { EntryRow } from "./rows";

vi.mock("./commands", () => ({ sidebarCommand: vi.fn() }));

const ROW = 36, VIEW = 360;
let seen: (() => void) | null = null;
let watched = new Set<Element>();
class FakeObserver {
  constructor(cb: (s: unknown[]) => void) { seen = () => cb([...watched].map((target) => { const r = target.getBoundingClientRect(); return { target, isIntersecting: r.bottom > -NEAR_PX && r.top < VIEW + NEAR_PX }; })); }
  observe(e: Element) { watched.add(e); }
  unobserve(e: Element) { watched.delete(e); }
  disconnect() { watched.clear(); }
}

let root: HTMLElement;
const tabs = (n: number, sel?: number): SbEntry[] => Array.from({ length: n }, (_, i) => ({ appId: "browser", id: `t${i}`, kind: "tab", title: `Tab ${i}`, lastActiveAt: 1, ...(i === sel ? { selected: true } : {}) }) as SbEntry);
const box = () => must(root.querySelector<HTMLElement>(".sb-scroll"), "list");
const draw = async (list: SbEntry[]) => {
  sidebarEntries.value = list;
  await act(async () => { render(h("nav", { class: "sb-scroll" }, list.map((e) => h(EntryRow, { key: keyOf(e), node: { entry: e, children: [] }, onMenu: () => {}, snooze: true }))), root); });
};
const row = (i: number) => must(root.querySelectorAll<HTMLElement>(".sb-item")[i], `row ${i}`);
const whole = () => [...root.querySelectorAll<HTMLElement>(".sb-item")].flatMap((r, i) => (r.dataset.far === undefined ? [i] : []));

beforeEach(() => {
  watched = new Set(); seen = null;
  apps.value = [{ id: "browser", enabled: true, scope: { kind: "local" }, manifest: { name: "Browser", capabilities: [] } }] as never;
  vi.stubGlobal("IntersectionObserver", FakeObserver);
  vi.stubGlobal("fetch", vi.fn(() => new Promise(() => {})));
  root = document.createElement("div"); document.body.appendChild(root);
  vi.spyOn(HTMLElement.prototype, "getBoundingClientRect").mockImplementation(function (this: HTMLElement) {
    if (this.matches(".sb-scroll")) return new DOMRect(0, 0, 240, VIEW);
    const item = this.closest(".sb-item"), at = item ? [...root.querySelectorAll(".sb-item")].indexOf(item) : -1;
    return at < 0 ? new DOMRect(0, 0, 0, 0) : new DOMRect(0, at * ROW - box().scrollTop, 240, ROW);
  });
});
afterEach(() => { act(() => render(null, root)); root.remove(); sidebarEntries.value = []; apps.value = []; vi.restoreAllMocks(); vi.unstubAllGlobals(); });

it("a list of the usual length draws every row whole", async () => {
  await draw(tabs(LONG_LIST));
  expect(whole()).toHaveLength(LONG_LIST);
});

it("a long list appears with the rows in sight whole, and the row in use wherever it is", async () => {
  await draw(tabs(300, 250));
  expect(whole()).toEqual([0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 250]);
  expect(row(0).querySelector(".sb-hov")).not.toBeNull();
});

it("a row out of sight keeps its name, its place and its button", async () => {
  await draw(tabs(300));
  const far = row(200);
  expect(far.dataset.entry).toBe(keyOf({ appId: "browser", id: "t200" }));
  expect(far.querySelector(".t")?.textContent).toBe("Tab 200");
  expect(far.querySelector(".sb-r")?.getAttribute("aria-label")).toContain("Tab 200");
  expect(far.querySelector<HTMLElement>(".sb-fw")?.style.width).toBe("16px");
  expect(far.querySelector(".sb-hov")).toBeNull();
});

it("rows are drawn whole ahead of the scroll, and stay so", async () => {
  await draw(tabs(300));
  await act(async () => { seen?.(); });
  const ahead = Math.ceil((VIEW + NEAR_PX + AHEAD_PX) / ROW);
  expect(whole()).toEqual(Array.from({ length: ahead }, (_, i) => i));
  expect(watched.size).toBe(300 - ahead);
});

it("a jump draws the rows it lands on without waiting for the observer", async () => {
  await draw(tabs(300));
  await act(async () => { box().scrollTop = 200 * ROW; box().dispatchEvent(new Event("scroll")); });
  for (let i = 200; i < 210; i++) expect(whole()).toContain(i);
  expect(whole()).not.toContain(100);
});
