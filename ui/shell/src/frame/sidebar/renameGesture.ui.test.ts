// @vitest-environment happy-dom
// Double-click or F2 on a Browser tab row opens "Rename tab"; a menu opened on a row outside the picked ones lets the picks go.
// The row is the real one; the dialog and menu are mounted as in the sidebar.
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { Fragment, h, render } from "preact";
import { useState } from "preact/hooks";
import { act } from "preact/test-utils";
import { EntryMenu, EntryRow, type MenuAt } from "./rows";
import { RenameTabMount } from "./RenameTab";
import { apps } from "../../state/store";
import { entries, sidebarEntries } from "../../state/sidebar";
import { labPair } from "../../state/labSignals";
import { renameTabAsk } from "../../state/renameTab";
import { pickedRows, togglePicked } from "../../state/makeStack";
import { keyOf, type SbEntry } from "../../state/sidebarModel";
vi.mock("./commands", () => ({ sidebarCommand: vi.fn() }));
vi.mock("./placeUndo", () => ({ runRowAction: vi.fn() }));

function Host() {
  const [menu, setMenu] = useState<MenuAt | null>(null);
  return h(Fragment, null,
    ...entries.value.map((e) => h(EntryRow, { key: keyOf(e), node: { entry: e, children: [] }, onMenu: setMenu })),
    menu ? h(EntryMenu, { m: menu, onClose: () => setMenu(null), onSnooze: () => {} }) : null,
    h(RenameTabMount, {}));
}

const B = "dev.mini.browser";
const tab = (id: string, extra: Partial<SbEntry> = {}): SbEntry => ({ appId: B, id, kind: "tab", title: `Tab ${id}`, url: `https://${id}.example/`, actions: [{ id: "rename", label: "Rename tab…" }], ...extra });
let root: HTMLElement;
function must<T>(v: T | null | undefined, what: string): T { if (v == null) throw new Error(`missing ${what}`); return v; }
const row = (title: string) => must([...root.querySelectorAll<HTMLButtonElement>("button.sb-r")].find((b) => b.querySelector(".t")?.textContent === title), title);
const dialog = () => document.querySelector<HTMLElement>('[role="dialog"]');
const dbl = (title: string, init: MouseEventInit = {}) => act(() => { row(title).dispatchEvent(new MouseEvent("dblclick", { bubbles: true, cancelable: true, ...init })); });
const f2 = (title: string, init: KeyboardEventInit = {}) => act(() => { row(title).dispatchEvent(new KeyboardEvent("keydown", { key: "F2", bubbles: true, cancelable: true, ...init })); });
const rightClick = (title: string) => act(() => { must(row(title).closest(".sb-item"), "item").dispatchEvent(new MouseEvent("contextmenu", { bubbles: true, cancelable: true, clientX: 5, clientY: 5 })); });

beforeEach(() => {
  apps.value = [{ id: B, enabled: true, scope: { kind: "local" }, manifest: { name: "Browser", capabilities: [], views: [{ id: "main" }] } } as never];
  sidebarEntries.value = [tab("a"), tab("b"), tab("p", { private: true }), tab("g", { state: { agent: true } as never }), tab("n", { actions: [] })];
  root = document.createElement("div"); document.body.appendChild(root);
  act(() => render(h(Host, {}), root));
});
afterEach(() => { act(() => render(null, root)); root.remove(); renameTabAsk.value = null; pickedRows.value = new Set(); labPair.value = false; sidebarEntries.value = []; apps.value = []; vi.clearAllMocks(); });

it("a double-click on a tab row opens Rename tab for it", () => {
  dbl("Tab a");
  expect(dialog()).not.toBeNull();
  expect(renameTabAsk.value?.key).toBe(keyOf(tab("a")));
});
it("F2 on a tab row opens Rename tab for it", () => {
  f2("Tab b");
  expect(dialog()).not.toBeNull();
  expect(renameTabAsk.value?.key).toBe(keyOf(tab("b")));
});
it("neither gesture does anything with a modifier held", () => {
  for (const m of [{ metaKey: true }, { ctrlKey: true }, { shiftKey: true }, { altKey: true }]) { dbl("Tab a", m); f2("Tab a", m); }
  expect(dialog()).toBeNull();
});
it("neither gesture renames a private tab, an agent tab or a tab the Browser offers no rename for", () => {
  for (const t of ["Tab p", "Tab g", "Tab n"]) { dbl(t); f2(t); }
  expect(dialog()).toBeNull();
});
it("neither gesture renames while the pair lab is on", () => {
  labPair.value = true;
  dbl("Tab a"); f2("Tab a");
  expect(dialog()).toBeNull();
});
it("a menu on a row outside the picked ones lets the picks go; on a picked row they stay", () => {
  act(() => { togglePicked(tab("a")); togglePicked(tab("b")); });
  rightClick("Tab a");
  expect(pickedRows.value.size).toBe(2);
  rightClick("Tab n");
  expect(pickedRows.value.size).toBe(0);
});
