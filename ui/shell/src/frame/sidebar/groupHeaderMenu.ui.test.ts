// @vitest-environment happy-dom
// The menu on a tab-group header: right-click or the Menu key on the Browser layout's folder row and on a stack's pile row opens Rename
// group…, Collapse/Expand, Copy links, Ungroup and Close group; each press goes through the member tab that offers it. happy-dom, not a
// real browser: it shows the handlers and the sent actions, not how the menu looks.
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { h, render } from "preact";
import { act } from "preact/test-utils";
import { apps, focusedId, layout } from "../../state/store";
import { chosenPile, folded, now, sidebarEntries } from "../../state/sidebar";
import { renameTabAsk } from "../../state/renameTab";
import type { SbEntry } from "../../state/sidebarModel";
import { ArcList } from "./Arc";
import { StacksList } from "./Stacks";
import { EntryMenu } from "./rows";
import { runRowAction } from "./placeUndo";

vi.mock("./commands", () => ({ sidebarCommand: vi.fn() }));
vi.mock("./placeUndo", () => ({ runRowAction: vi.fn() }));

const B = "dev.mini.browser";
const GROUP_ACTIONS = [
  { id: "renameGroup", label: "Rename group…" },
  { id: "copyLinks:group", label: "Copy links for this group" },
  { id: "ungroup", label: "Ungroup" },
  { id: "closeGroup", label: "Close group", destructive: true },
];
const tab = (id: string, extra: Partial<SbEntry> = {}): SbEntry => ({ appId: B, id, kind: "tab", title: `Tab ${id}`, url: `https://${id}.example/`, group: { id: "g1", title: "Trip" }, actions: GROUP_ACTIONS, ...extra });
let root: HTMLElement;
const must = <T>(v: T | null | undefined, what: string): T => { if (v == null) throw new Error(`missing ${what}`); return v; };
const menuItems = () => [...document.querySelectorAll<HTMLElement>('[role="menu"] [role="menuitem"]')].map((b) => b.textContent?.trim());
const pressItem = (label: string) => act(() => { must([...document.querySelectorAll<HTMLElement>('[role="menuitem"]')].find((b) => b.textContent?.trim() === label), label).click(); });
const rightClick = (el: Element) => act(() => { el.dispatchEvent(new MouseEvent("contextmenu", { bubbles: true, cancelable: true, clientX: 9, clientY: 9 })); });
const key = (el: Element, init: KeyboardEventInit) => { const ev = new KeyboardEvent("keydown", { bubbles: true, cancelable: true, ...init }); act(() => { el.dispatchEvent(ev); }); return ev; };

beforeEach(() => {
  root = document.createElement("div"); document.body.appendChild(root);
  apps.value = [{ id: B, enabled: true, scope: { kind: "local" }, manifest: { name: "Browser", capabilities: [], views: [{ id: "main" }] } } as never];
  layout.value = { mode: 1, items: [{ id: "browser-view", appId: B, viewId: "main", slot: "pane" }] }; focusedId.value = "browser-view";
  sidebarEntries.value = [tab("a"), tab("b"), tab("loose", { group: undefined, actions: [] })];
  chosenPile.value = null; folded.value = new Set(); renameTabAsk.value = null;
  now.value = new Date(2026, 10, 10, 15, 0).getTime();
});
afterEach(() => { act(() => render(null, root)); root.remove(); vi.clearAllMocks(); });

const folder = () => must(root.querySelector(".sb-folder"), "folder row");

it("opens the menu on a right-click of a Browser folder row, without folding it", () => {
  act(() => render(h(ArcList, { onMenu: () => {} }), root));
  const ev = new MouseEvent("contextmenu", { bubbles: true, cancelable: true });
  act(() => { folder().dispatchEvent(ev); });
  expect(ev.defaultPrevented).toBe(true);
  expect(menuItems()).toEqual(["Rename group…", "Collapse", "Copy links", "Ungroup", "Close group"]);
  expect(folded.value.has("folder:g1")).toBe(false);
});

it("opens the same menu with the Menu key and with Shift+F10, and ignores other keys", () => {
  act(() => render(h(ArcList, { onMenu: () => {} }), root));
  const header = must(folder().querySelector("button.sb-r"), "header button");
  expect(key(header, { key: "Enter" }).defaultPrevented).toBe(false);
  expect(menuItems()).toEqual([]);
  expect(key(header, { key: "ContextMenu" }).defaultPrevented).toBe(true);
  expect(menuItems()).toContain("Ungroup");
});

it("opens with Shift+F10", () => {
  act(() => render(h(ArcList, { onMenu: () => {} }), root));
  key(must(folder().querySelector("button.sb-r"), "header button"), { key: "F10", shiftKey: true });
  expect(menuItems()).toContain("Close group");
});

it("folds and unfolds through the shell's own fold, saying Expand once folded", () => {
  act(() => render(h(ArcList, { onMenu: () => {} }), root));
  rightClick(folder());
  pressItem("Collapse");
  expect(folded.value.has("folder:g1")).toBe(true);
  expect(menuItems()).toEqual([]);
  rightClick(folder());
  expect(menuItems()).toContain("Expand");
  pressItem("Expand");
  expect(folded.value.has("folder:g1")).toBe(false);
});

it("sends Copy links, Ungroup and Close group through the first member that offers them, and opens the rename dialog for Rename group…", () => {
  act(() => render(h(ArcList, { onMenu: () => {} }), root));
  for (const [label, action] of [["Copy links", "copyLinks:group"], ["Ungroup", "ungroup"], ["Close group", "closeGroup"]] as const) {
    rightClick(folder());
    pressItem(label);
    expect(runRowAction).toHaveBeenLastCalledWith(expect.objectContaining({ id: "a" }), action);
  }
  rightClick(folder());
  pressItem("Rename group…");
  expect(renameTabAsk.value).toMatchObject({ group: true, current: "Trip" });
  expect(runRowAction).toHaveBeenCalledTimes(3);
});

it("leaves out the rows the Browser does not offer, down to the shell's own Collapse", () => {
  const ungroupOnly = GROUP_ACTIONS.filter((a) => a.id === "ungroup");
  sidebarEntries.value = [tab("a", { actions: ungroupOnly }), tab("b", { actions: ungroupOnly })];
  act(() => render(h(ArcList, { onMenu: () => {} }), root));
  rightClick(folder());
  expect(menuItems()).toEqual(["Collapse", "Ungroup"]);
  act(() => { document.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true })); });
  expect(menuItems()).toEqual([]);
  sidebarEntries.value = [tab("a", { actions: [] }), tab("b", { actions: [] })];
  rightClick(folder());
  expect(menuItems()).toEqual(["Collapse"]);
});

it("opens the menu on a stack's pile row, without Collapse", () => {
  sidebarEntries.value = [tab("a", { state: { active: true } }), tab("b"), tab("c", { group: { id: "g2", title: "Other" } }), tab("d", { group: { id: "g2", title: "Other" } })];
  act(() => render(h(StacksList, { onMenu: () => {} }), root));
  const rowOf = (title: string) => must([...root.querySelectorAll<HTMLElement>(".sb-pilerow")].find((r) => r.querySelector(".nm")?.textContent === title), title);
  rightClick(rowOf("Other"));
  expect(menuItems()).toEqual(["Rename group…", "Copy links", "Ungroup", "Close group"]);
  pressItem("Ungroup");
  expect(runRowAction).toHaveBeenLastCalledWith(expect.objectContaining({ id: "c" }), "ungroup");
});

it("keeps Ungroup out of a tab's own menu", () => {
  const e = tab("a");
  act(() => render(h(EntryMenu, { m: { e, x: 5, y: 5 }, onClose: () => {}, onSnooze: () => {} }), root));
  const labels = [...document.querySelectorAll('[role="menuitem"]')].map((b) => b.textContent?.trim());
  expect(labels).toContain("Close group");
  expect(labels).not.toContain("Ungroup");
});
