// @vitest-environment happy-dom
// Flow TAB-05, "Make a stack…": Cmd-click picks tabs, the row menu offers the stack, the dialog asks for a name (prefilled) and
// the tabs, the Browser is asked to group exactly those, and Undo takes the stack apart.
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { Fragment, h, render } from "preact";
import { useState } from "preact/hooks";
import { act } from "preact/test-utils";
import { EntryMenu, EntryRow, type MenuAt } from "./rows";
import { MakeStackMount } from "./MakeStack";
import { apps, toasts } from "../../state/store";
import { entries, sidebarEntries } from "../../state/sidebar";
import { MAKE_STACK_MAX, clearPicked, makeStackAsk, pickedRows } from "../../state/makeStack";
import { keyOf, type SbEntry } from "../../state/sidebarModel";
import { sidebarCommand } from "./commands";
vi.mock("./commands", () => ({ sidebarCommand: vi.fn() }));

/** The sidebar's part of the flow: its rows, the row menu and the dialog. */
function Host() {
  const [menu, setMenu] = useState<MenuAt | null>(null);
  return h(Fragment, null,
    ...entries.value.map((e) => h(EntryRow, { key: keyOf(e), node: { entry: e, children: [] }, onMenu: setMenu })),
    menu ? h(EntryMenu, { m: menu, onClose: () => setMenu(null), onSnooze: () => {} }) : null,
    h(MakeStackMount, {}));
}

const B = "dev.mini.browser";
const tab = (id: string, extra: Partial<SbEntry> = {}): SbEntry => ({ appId: B, id, kind: "tab", title: `Tab ${id}`, url: `https://${id}.example/`, ...extra });
const cmd = vi.mocked(sidebarCommand);
let root: HTMLElement;
beforeEach(() => {
  apps.value = [{ id: B, enabled: true, scope: { kind: "local" }, manifest: { name: "Browser", capabilities: [], views: [{ id: "main" }] } } as never];
  sidebarEntries.value = [tab("a", { state: { active: true } }), tab("b"), tab("c"), tab("pin", { pinned: true })];
  toasts.value = [];
  root = document.createElement("div"); document.body.appendChild(root);
  act(() => render(h(Host, {}), root));
});
afterEach(() => { act(() => render(null, root)); root.remove(); clearPicked(); makeStackAsk.value = null; sidebarEntries.value = []; apps.value = []; vi.clearAllMocks(); });

function must<T>(v: T | null | undefined, what: string): T { if (v == null) throw new Error(`missing ${what}`); return v; }
const row = (title: string) => must([...root.querySelectorAll<HTMLButtonElement>("button.sb-r")].find((b) => b.querySelector(".t")?.textContent === title), title);
const itemOf = (title: string) => must(row(title).closest(".sb-item"), `${title} item`);
const menuItem = (text: string) => [...document.querySelectorAll<HTMLElement>('[role="menuitem"]')].find((m) => m.textContent?.includes(text));
const rightClick = (title: string) => act(() => { itemOf(title).dispatchEvent(new MouseEvent("contextmenu", { bubbles: true, clientX: 10, clientY: 10 })); });
const dialog = () => document.querySelector<HTMLElement>('[role="dialog"]');
const flush = async () => { await act(async () => { await Promise.resolve(); await Promise.resolve(); }); };

it("stacks the Cmd-clicked tabs under the name typed, then Undo takes the stack apart", async () => {
  act(() => { row("Tab a").dispatchEvent(new MouseEvent("click", { bubbles: true, metaKey: true })); });
  act(() => { row("Tab c").dispatchEvent(new MouseEvent("click", { bubbles: true, ctrlKey: true })); });
  expect(cmd).not.toHaveBeenCalled(); // picking opens nothing
  expect(pickedRows.value.size).toBe(2);
  expect(itemOf("Tab a").classList.contains("picked")).toBe(true);
  expect(row("Tab a").getAttribute("aria-label")).toContain("picked");

  rightClick("Tab c");
  const item = menuItem("Make a group of 2 tabs…");
  expect(item).toBeDefined();
  act(() => { must(item, "menu item").click(); });
  const d = must(dialog(), "dialog");
  expect(d).not.toBeNull();
  const name = must(d.querySelector<HTMLInputElement>("input:not([type=checkbox])"), "name");
  expect(name.value).toBe("Group 1");
  const boxes = [...d.querySelectorAll<HTMLInputElement>('input[type="checkbox"]')];
  // The pressed row first, then the other pick, then the rest a stack may take; the pinned tab is not offered.
  expect(boxes.map((b) => b.checked)).toEqual([true, true, false]);
  expect(d.textContent).not.toContain("Tab pin");

  act(() => { name.value = "Reading"; name.dispatchEvent(new Event("input", { bubbles: true })); });
  cmd.mockResolvedValueOnce({ groupId: "g9", ids: ["c", "a"] });
  const make = [...d.querySelectorAll<HTMLButtonElement>("button")].find((b) => b.textContent === "Group 2 tabs");
  act(() => { must(make, "make button").click(); });
  await flush();
  expect(cmd).toHaveBeenCalledWith(expect.objectContaining({ id: "c" }), "action", { action: "stack:make", with: ["a"], name: "Reading" });
  expect(dialog()).toBeNull();
  expect(pickedRows.value.size).toBe(0);
  const t = must(toasts.value.at(-1), "toast");
  expect(t.text).toBe("Made the group “Reading” with 2 tabs.");
  expect(t.action).toBe("Undo");
  cmd.mockResolvedValueOnce({});
  act(() => { must(t.onAction, "undo")(); });
  await flush();
  expect(cmd).toHaveBeenLastCalledWith(expect.objectContaining({ appId: B }), "action", { action: "kin:unstack:g9", expect: ["c", "a"] });
});

it("offers a stack of one from a plain row's menu, and Escape lets the picks go", () => {
  act(() => { row("Tab b").dispatchEvent(new MouseEvent("click", { bubbles: true, metaKey: true })); });
  act(() => { row("Tab b").dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true })); });
  expect(pickedRows.value.size).toBe(0);
  rightClick("Tab b");
  act(() => { must(menuItem("Make a group…"), "menu item").click(); });
  const boxes = [...must(dialog(), "dialog").querySelectorAll<HTMLInputElement>('input[type="checkbox"]')];
  expect(boxes.map((b) => b.checked)).toEqual([true, false, false]);
  expect(must(must(dialog(), "dialog").querySelector<HTMLInputElement>("input:not([type=checkbox])"), "name").value).toBe("b.example");
  // The pinned tab's menu has no stack.
  act(() => { document.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true })); });
  makeStackAsk.value = null;
  rightClick("Tab pin");
  expect(menuItem("Make a group")).toBeUndefined();
});

it("says aloud that the group is full, as the other boxes turn off", () => {
  act(() => { sidebarEntries.value = Array.from({ length: MAKE_STACK_MAX + 1 }, (_, i) => tab(`t${i}`)); });
  rightClick("Tab t0");
  act(() => { must(menuItem("Make a group"), "menu item").click(); });
  const d = must(dialog(), "dialog");
  const boxes = () => [...d.querySelectorAll<HTMLInputElement>('input[type="checkbox"]')];
  const waiting = [...d.querySelectorAll('[role="status"]')]; // there already: one that arrives with its words is often not said
  for (const i of boxes().keys()) { const b = boxes()[i]; if (b && !b.checked && !b.disabled) act(() => { b.click(); }); }
  expect(boxes().filter((b) => b.disabled)).toHaveLength(1);
  expect(waiting.map((x) => x.textContent)).toContain(`A group holds ${MAKE_STACK_MAX} tabs at most.`);
});

it("tabs with one name show their addresses in the dialog, and say them on their rows", () => {
  act(() => { sidebarEntries.value = [tab("a", { title: "Inbox", url: "https://mail.example/work" }), tab("b", { title: "Inbox", url: "https://mail.example/home" }), tab("c")]; });
  const rows = [...root.querySelectorAll<HTMLButtonElement>("button.sb-r")];
  expect(rows.map((b) => b.getAttribute("aria-label")?.includes("mail.example/"))).toEqual([true, true, false]);
  expect(rows[1]?.title).toBe("Inbox\nmail.example/home");
  rightClick("Tab c");
  act(() => { must(menuItem("Make a group"), "menu item").click(); });
  expect([...must(dialog(), "dialog").querySelectorAll(".mk-stack-tabs label")].map((l) => l.textContent)).toEqual(["Tab c", "Inboxmail.example/work", "Inboxmail.example/home"]);
});
