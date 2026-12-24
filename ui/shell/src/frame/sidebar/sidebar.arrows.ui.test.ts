// @vitest-environment happy-dom
// The sidebar from the keyboard: the arrows walk the rows of a list layout (rows.tsx onListKey) and fold its sections, the
// pin and app strips are one Tab stop each with the arrows inside (kit grid.ts), pin tiles say their badge, and the sheet
// over a dimmed page is a modal dialog that keeps Tab inside and gives focus back on Escape.
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { h, render } from "preact";
import { act } from "preact/test-utils";
import { apps, focusedId, layout, sidebarSheet, winW } from "../../state/store";
import { DEFAULT_LAYOUT, folded, now, setLens, sidebarEntries, sidebarLayout } from "../../state/sidebar";
import type { SbEntry } from "../../state/sidebarModel";
import { Sidebar } from "../Sidebar";
import { must } from "../../testSupport";

vi.mock("./commands", () => ({ sidebarCommand: vi.fn() }));

const at = (hour: number) => new Date(2026, 10, 10, hour).getTime();
const tab = (id: string, extra: Partial<SbEntry> = {}): SbEntry => ({ appId: "browser", id, kind: "tab", title: id, lastActiveAt: at(14), ...extra });

let root: HTMLElement;
let rects: ReturnType<typeof vi.spyOn>;
beforeEach(() => {
  // happy-dom lays nothing out; the kit's trap only counts controls that have a box.
  vi.stubGlobal("fetch", vi.fn(() => new Promise(() => {})));
  rects = vi.spyOn(HTMLElement.prototype, "getClientRects").mockReturnValue([{}] as unknown as DOMRectList);
  root = document.createElement("div"); document.body.appendChild(root);
  apps.value = [{ id: "browser", enabled: true, scope: { kind: "local" }, manifest: { name: "Browser", capabilities: [] } }] as never;
  layout.value = { mode: 1, items: [{ id: "browser-view", appId: "browser", viewId: "main", slot: "pane" }] }; focusedId.value = "browser-view";
  winW.value = 1200; sidebarSheet.value = false; folded.value = new Set(); now.value = at(15);
  sidebarLayout.value = "browser";
  sidebarEntries.value = [tab("Docs", { state: { active: true } }), tab("Spec"), tab("Mail")];
});
afterEach(() => {
  act(() => render(null, root)); root.remove(); document.body.innerHTML = "";
  sidebarEntries.value = []; sidebarLayout.value = DEFAULT_LAYOUT; sidebarSheet.value = false;
  rects.mockRestore(); vi.resetAllMocks(); vi.unstubAllGlobals();
});

const press = (el: Element, key: string, o: KeyboardEventInit = {}) => act(() => { el.dispatchEvent(new KeyboardEvent("keydown", { key, bubbles: true, cancelable: true, ...o })); });
const focused = () => document.activeElement as HTMLElement | null;
const nav = () => must(root.querySelector<HTMLElement>("nav.sb-scroll"), "nav");
const stops = () => [...nav().querySelectorAll<HTMLElement>(".sb-r, .sb-sechead")];
const head = (title: string) => must(stops().find((el) => el.matches(".sb-sechead") && el.textContent?.includes(title)), `section ${title}`);
const row = (title: string) => stops().find((el) => el.matches(".sb-r") && el.querySelector(".t")?.textContent === title);

it("Up, Down, Home and End walk the visible rows of the Arc list", () => {
  act(() => render(h(Sidebar, { sheet: false }), root));
  const list = stops();
  expect(list.length).toBeGreaterThan(3);
  act(() => must(list[0], "first stop").focus());
  press(must(focused(), "focused element"), "ArrowDown");
  expect(focused()).toBe(list[1]);
  press(must(focused(), "focused element"), "End");
  expect(focused()).toBe(list[list.length - 1]);
  press(must(focused(), "focused element"), "ArrowDown"); // no wrap at the end
  expect(focused()).toBe(list[list.length - 1]);
  press(must(focused(), "focused element"), "Home");
  expect(focused()).toBe(list[0]);
  press(must(focused(), "focused element"), "ArrowUp");
  expect(focused()).toBe(list[0]);
});

it("Left folds a section and Right opens it again; folded rows leave the walk", () => {
  act(() => render(h(Sidebar, { sheet: false }), root));
  const tabs = head("Open apps");
  act(() => tabs.focus());
  press(tabs, "ArrowLeft");
  expect(head("Open apps").getAttribute("aria-expanded")).toBe("false");
  expect(row("Spec")).toBeUndefined();
  press(head("Open apps"), "ArrowLeft"); // already folded: nothing to do
  expect(head("Open apps").getAttribute("aria-expanded")).toBe("false");
  press(head("Open apps"), "ArrowRight");
  expect(head("Open apps").getAttribute("aria-expanded")).toBe("true");
  expect(row("Spec")).toBeDefined();
});

it("Left folds an open app's rows and Right opens them again", () => {
  act(() => render(h(Sidebar, { sheet: false }), root));
  const app = must(row("Browser"), "Browser row");
  act(() => app.focus());
  press(app, "ArrowLeft");
  expect(row("Spec")).toBeUndefined();
  press(must(row("Browser"), "Browser row"), "ArrowRight");
  expect(row("Spec")).toBeDefined();
});

it("leaves modified arrows and keys someone else took alone", () => {
  act(() => render(h(Sidebar, { sheet: false }), root));
  const spec = must(row("Spec"), "Spec row");
  act(() => spec.focus());
  for (const mod of ["altKey", "ctrlKey", "metaKey"] as const) {
    press(spec, "ArrowDown", { [mod]: true });
    expect(focused()).toBe(spec);
  }
  act(() => {
    const ev = new KeyboardEvent("keydown", { key: "ArrowDown", bubbles: true, cancelable: true });
    ev.preventDefault();
    spec.dispatchEvent(ev);
  });
  expect(focused()).toBe(spec);
});

it("the Classic layout's Day and Groups views: the arrows go through group cards, their rows and the folds", () => {
  sidebarLayout.value = "thread";
  const work = { id: "g1", title: "Work" };
  sidebarEntries.value = [tab("Docs", { group: work } as never), tab("Spec", { group: work } as never), tab("Mail"), tab("News", { state: { active: true } })];
  for (const lens of ["day", "stacks"] as const) {
    setLens("browser", lens);
    act(() => render(h(Sidebar, { sheet: false }), root));
    const list = [...nav().querySelectorAll<HTMLElement>("button:is(.th-now, .th-card, .th-ghead, .t, .sb-r, .th-pill)")];
    expect(list.some((el) => el.matches(".th-card, .th-ghead"))).toBe(true);
    act(() => must(list[0], "first stop").focus());
    for (const next of list.slice(1)) { press(must(focused(), "focused element"), "ArrowDown"); expect(focused()).toBe(next); }
    press(must(focused(), "focused element"), "Home");
    expect(focused()).toBe(list[0]);
    const group = must(nav().querySelector<HTMLElement>(".th-card, .th-ghead"), "group");
    act(() => group.focus());
    const was = group.getAttribute("aria-expanded");
    press(group, was === "true" ? "ArrowLeft" : "ArrowRight");
    expect(must(nav().querySelector<HTMLElement>(".th-card, .th-ghead"), "group").getAttribute("aria-expanded")).not.toBe(was);
    act(() => render(null, root));
  }
  setLens("browser", null);
});

it("the arrows go on from the open apps into the list below them and back, and from a row's own Close", () => {
  sidebarLayout.value = "thread";
  apps.value = [...apps.value, { id: "notes", enabled: true, scope: { kind: "local" }, manifest: { name: "Notes", capabilities: [] } }] as never;
  layout.value = { mode: 2, items: [{ id: "browser-view", appId: "browser", viewId: "main", slot: "pane" }, { id: "notes-view", appId: "notes", viewId: "main", slot: "pane" }] };
  setLens("browser", "tabs");
  act(() => render(h(Sidebar, { sheet: false }), root));
  const above = [...must(root.querySelector<HTMLElement>(".sb-openapps"), "open apps").querySelectorAll<HTMLElement>(".sb-sechead, .sb-r")];
  const first = must(nav().querySelector<HTMLElement>(".sb-r"), "first tab");
  act(() => must(above.at(-1), "last open app").focus());
  press(must(focused(), "focused element"), "ArrowDown");
  expect(focused()).toBe(first);
  press(first, "ArrowUp");
  expect(focused()).toBe(above.at(-1));
  const close = must(nav().querySelector<HTMLElement>(".sb-x"), "Close");
  act(() => close.focus());
  press(close, "ArrowDown");
  expect(focused()).toBe(nav().querySelectorAll<HTMLElement>(".sb-r")[1]);
  setLens("browser", null);
});

it("a heading that is only words is no stop", () => {
  sidebarLayout.value = "stacks";
  act(() => render(h(Sidebar, { sheet: false }), root));
  const list = [...nav().querySelectorAll<HTMLElement>("button:is(.sb-r, .sb-sechead, .sb-pilerow), .sb-loose > button.t")];
  act(() => must(list[0], "first stop").focus());
  press(must(focused(), "focused element"), "End");
  expect(focused()).toBe(list.at(-1));
  press(must(focused(), "focused element"), "Home");
  expect(focused()).toBe(list[0]);
});

it("a layout with keys of its own keeps them", () => {
  sidebarLayout.value = "rooms";
  act(() => render(h(Sidebar, { sheet: false }), root));
  const first = must(nav().querySelector<HTMLElement>("button"), "first control");
  act(() => first.focus());
  const ev = new KeyboardEvent("keydown", { key: "End", bubbles: true, cancelable: true });
  act(() => { first.dispatchEvent(ev); });
  expect(ev.defaultPrevented).toBe(false);
});

it("pinned tabs are one Tab stop, the arrows move between them, and a tile says its badge", () => {
  sidebarEntries.value = [tab("Docs", { state: { active: true } }), tab("Inbox mail", { pinned: true, state: { badge: 3 } }), tab("Calendar", { pinned: true })];
  act(() => render(h(Sidebar, { sheet: false }), root));
  const strip = must(root.querySelector<HTMLElement>('[role="toolbar"][aria-label="Favourites and apps"]'), "pin strip");
  const tiles = [...strip.querySelectorAll<HTMLElement>(".sb-pin")];
  expect(tiles).toHaveLength(2);
  expect(tiles[0]?.getAttribute("aria-label")).toContain("badge 3");
  expect(tiles[0]?.querySelector(".sb-badge, [class*='badge']")?.getAttribute("aria-hidden") ?? "true").toBe("true");
  const stopsIn = () => [...strip.querySelectorAll<HTMLElement>("button")].filter((b) => b.tabIndex === 0);
  expect(stopsIn()).toEqual([tiles[0]]);
  act(() => must(tiles[0], "first pin").focus());
  press(must(tiles[0], "first pin"), "ArrowRight");
  expect(focused()).toBe(tiles[1]);
  expect(stopsIn()).toEqual([tiles[1]]);
  press(must(tiles[1], "second pin"), "ArrowLeft", { altKey: true }); // Alt+arrow belongs to the pin (reordering)
  expect(focused()).toBe(tiles[1]);
});

it("the sheet over a dimmed page is a modal dialog: Tab wraps inside it and Escape gives focus back", () => {
  const opener = document.createElement("button"); opener.textContent = "Open"; document.body.appendChild(opener);
  opener.focus();
  sidebarSheet.value = true;
  const Host = () => (sidebarSheet.value ? h(Sidebar, { sheet: true }) : null);
  act(() => render(h(Host, {}), root));
  const aside = must(root.querySelector<HTMLElement>("aside"), "aside");
  expect(aside.getAttribute("role")).toBe("dialog");
  expect(aside.getAttribute("aria-modal")).toBe("true");
  const inside = [...aside.querySelectorAll<HTMLElement>("button, [href], input, [tabindex]")].filter((x) => x.tabIndex >= 0 && !(x as HTMLButtonElement).disabled);
  const last = must(inside[inside.length - 1], "last focusable");
  act(() => last.focus());
  press(last, "Tab");
  expect(aside.contains(focused())).toBe(true);
  expect(focused()).not.toBe(last);
  press(must(focused(), "focused element"), "Escape");
  expect(sidebarSheet.value).toBe(false);
  expect(focused()).toBe(opener);
});

it("a peek and the Overlay host's sheet stay non-modal", () => {
  act(() => render(h(Sidebar, { sheet: true, peek: true }), root));
  expect(root.querySelector("aside")?.hasAttribute("role")).toBe(false);
  act(() => render(null, root));
  const host = document.createElement("div"); host.className = "sb-overlay-host"; root.appendChild(host);
  act(() => render(h(Sidebar, { sheet: true }), host));
  expect(host.querySelector("aside")?.hasAttribute("aria-modal")).toBe(false);
  act(() => render(null, host));
});

it("the arrows ask for the focus ring: the last thing this document saw may be a click", () => {
  act(() => render(h(Sidebar, { sheet: false }), root));
  const spec = must(row("Spec"), "Spec row");
  act(() => spec.focus());
  const focus = vi.spyOn(HTMLElement.prototype, "focus");
  press(spec, "ArrowDown");
  expect(focus.mock.lastCall).toEqual([{ focusVisible: true }]);
  focus.mockRestore();
});
