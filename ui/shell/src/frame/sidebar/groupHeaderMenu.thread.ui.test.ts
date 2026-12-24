// @vitest-environment happy-dom
// The menu on a Thread card (Day lens): right-click a tab group's card for Rename group…, Copy links, Ungroup and Close group, with no
// Collapse (cards are picked, not folded); a card that is not a Browser group (Chats and runs) keeps the browser's own menu.
// In the Groups view the heading has the same menu, with Collapse or Expand.
// happy-dom, not a real browser.
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { h, render } from "preact";
import { act } from "preact/test-utils";
import { apps, focusedId, layout } from "../../state/store";
import { folded, lensByApp, now, sidebarEntries } from "../../state/sidebar";
import type { SbEntry } from "../../state/sidebarModel";
import { ThreadList, tabTools } from "./Thread";
import { runRowAction } from "./placeUndo";

vi.mock("./commands", () => ({ sidebarCommand: vi.fn() }));
vi.mock("./placeUndo", () => ({ runRowAction: vi.fn() }));

const B = "dev.mini.browser";
const at = (hour: number, minute = 0) => new Date(2026, 10, 10, hour, minute).getTime();
const ACTIONS = [
  { id: "copyLinks:group", label: "Copy links for this group" },
  { id: "ungroup", label: "Ungroup" },
  { id: "closeGroup", label: "Close group", destructive: true },
];
const tab = (id: string, extra: Partial<SbEntry> = {}): SbEntry => ({ appId: B, id, kind: "tab", title: `Tab ${id}`, url: `https://${id}.example/`, lastActiveAt: at(14, 50), group: { id: "g1", title: "Trip" }, actions: ACTIONS, ...extra });
const must = <T>(v: T | null | undefined, what: string): T => { if (v == null) throw new Error(`missing ${what}`); return v; };
const menuItems = () => [...document.querySelectorAll<HTMLElement>('[role="menu"] [role="menuitem"]')].map((b) => b.textContent?.trim());
const cardOf = (root: HTMLElement, title: string) => must([...root.querySelectorAll<HTMLElement>(".th-card")].find((b) => b.textContent?.includes(title)), title);
const rightClick = (el: Element) => { const ev = new MouseEvent("contextmenu", { bubbles: true, cancelable: true, clientX: 9, clientY: 9 }); act(() => { el.dispatchEvent(ev); }); return ev; };

let root: HTMLElement;
beforeEach(() => {
  tabTools.from = 0;
  root = document.createElement("div"); document.body.appendChild(root);
  apps.value = [{ id: B, enabled: true, scope: { kind: "local" }, manifest: { name: "Browser", capabilities: [] } }] as never;
  layout.value = { mode: 1, items: [{ id: "browser-view", appId: B, viewId: "main", slot: "pane" }] }; focusedId.value = "browser-view";
  sidebarEntries.value = [tab("a", { state: { active: true } }), tab("b"), { appId: B, id: "c1", kind: "chat", title: "A chat", lastActiveAt: at(14, 40) }];
  lensByApp.value = { [B]: "day" }; folded.value = new Set();
  now.value = at(15, 0);
});
afterEach(() => { tabTools.from = 8; act(() => render(null, root)); root.remove(); vi.clearAllMocks(); });

it("opens the group menu on a group's card and sends a row through the member tab", () => {
  act(() => render(h(ThreadList, { onMenu: vi.fn() }), root));
  const ev = rightClick(cardOf(root, "Trip"));
  expect(ev.defaultPrevented).toBe(true);
  expect(menuItems()).toEqual(["Copy links", "Ungroup", "Close group"]);
  act(() => { must([...document.querySelectorAll<HTMLElement>('[role="menuitem"]')].find((b) => b.textContent?.trim() === "Ungroup"), "Ungroup").click(); });
  expect(runRowAction).toHaveBeenLastCalledWith(expect.objectContaining({ id: "a" }), "ungroup");
  expect(menuItems()).toEqual([]);
});

it("leaves a card that is not a tab group to the browser's own menu", () => {
  act(() => render(h(ThreadList, { onMenu: vi.fn() }), root));
  const ev = rightClick(cardOf(root, "Chats and runs"));
  expect(ev.defaultPrevented).toBe(false);
  expect(menuItems()).toEqual([]);
});

const headOf = (title: string) => must([...root.querySelectorAll<HTMLElement>(".th-ghead")].find((b) => b.textContent?.includes(title)), title);
const press = (label: string) => act(() => { must([...document.querySelectorAll<HTMLElement>('[role="menuitem"]')].find((b) => b.textContent?.trim() === label), label).click(); });

it("opens the same menu on a group's heading in the Groups view, with Collapse and Expand", () => {
  lensByApp.value = { [B]: "stacks" };
  act(() => render(h(ThreadList, { onMenu: vi.fn() }), root));
  expect(headOf("Trip").getAttribute("aria-expanded")).toBe("true");
  expect(rightClick(headOf("Trip")).defaultPrevented).toBe(true);
  expect(menuItems()).toEqual(["Collapse", "Copy links", "Ungroup", "Close group"]);
  press("Collapse");
  expect(headOf("Trip").getAttribute("aria-expanded")).toBe("false");
  rightClick(headOf("Trip"));
  press("Expand");
  expect(headOf("Trip").getAttribute("aria-expanded")).toBe("true");
});

it("folds a group that starts folded through the same menu, and opens it from the keyboard", () => {
  sidebarEntries.value = [tab("a"), tab("b"), tab("x", { group: undefined, state: { active: true } })];
  lensByApp.value = { [B]: "stacks" };
  act(() => render(h(ThreadList, { onMenu: vi.fn() }), root));
  expect(headOf("Trip").getAttribute("aria-expanded")).toBe("false");
  const key = new KeyboardEvent("keydown", { key: "F10", shiftKey: true, bubbles: true, cancelable: true });
  act(() => { headOf("Trip").dispatchEvent(key); });
  expect(key.defaultPrevented).toBe(true);
  press("Expand");
  expect(headOf("Trip").getAttribute("aria-expanded")).toBe("true");
  rightClick(headOf("Trip"));
  press("Close group");
  expect(runRowAction).toHaveBeenLastCalledWith(expect.objectContaining({ id: "a" }), "closeGroup");
});

it("leaves the heading of chats and runs to the browser's own menu", () => {
  lensByApp.value = { [B]: "stacks" };
  act(() => render(h(ThreadList, { onMenu: vi.fn() }), root));
  expect(rightClick(headOf("Chats and runs")).defaultPrevented).toBe(false);
  expect(menuItems()).toEqual([]);
});
