// @vitest-environment happy-dom
// Several picked tabs (Cmd- or Ctrl-click): the row menu and a drag act on all of them, and closing them has one Undo.
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { Fragment, h, render } from "preact";
import { useState } from "preact/hooks";
import { act } from "preact/test-utils";
import { apps, dragging, toasts } from "../../state/store";
import { entries, hideOptimistically, sidebarEntries } from "../../state/sidebar";
import { clearPicked, makeStackAsk, pickedRows } from "../../state/makeStack";
import { keyOf, type SbEntry } from "../../state/sidebarModel";
import { must } from "../../testSupport";
import { sidebarCommand } from "./commands";
import { planDrop, sbDrag } from "./dnd";
import { EntryMenu, EntryRow, SnoozeMenu, type MenuAt } from "./rows";
vi.mock("./commands", () => ({ sidebarCommand: vi.fn() }));
vi.mock("../../state/sidebar", async (orig) => ({ ...(await orig<typeof import("../../state/sidebar")>()), hideOptimistically: vi.fn() }));

function Host() {
  const [menu, setMenu] = useState<MenuAt | null>(null);
  const close = () => setMenu(null);
  return h(Fragment, null,
    ...entries.value.map((e) => h(EntryRow, { key: keyOf(e), node: { entry: e, children: [] }, onMenu: setMenu, sibs: "thread:tabs" })),
    menu && !menu.snooze ? h(EntryMenu, { m: menu, snooze: true, onClose: close, onSnooze: setMenu }) : null,
    menu?.snooze ? h(SnoozeMenu, { e: menu.e, many: menu.many, x: 0, y: 0, onClose: close }) : null);
}

const B = "dev.mini.browser";
const ACTS = [{ id: "pin", label: "Pin tab" }, { id: "rename", label: "Rename tab…" }, { id: "group:new", label: "Add to new group" }, { id: "group:g1", label: "Move to Trip" }];
const tab = (id: string, order: number, extra: Partial<SbEntry> = {}): SbEntry => ({ appId: B, id, kind: "tab", title: `Tab ${id}`, url: `https://${id}.example/`, order, actions: ACTS, ...extra });
const cmd = vi.mocked(sidebarCommand);
const sent = () => cmd.mock.calls.map(([e, c, x]) => [e.id, c, ...(x ? [x] : [])]);
const flush = () => act(async () => { for (let i = 0; i < 40; i++) await Promise.resolve(); });
let root: HTMLElement;
beforeEach(() => {
  cmd.mockImplementation(async (_e, c) => (c === "close" ? { ok: true, undo: "undoClose" } : { ok: true }));
  apps.value = [{ id: B, enabled: true, scope: { kind: "local" }, manifest: { name: "Browser", capabilities: [], views: [{ id: "main" }] } } as never];
  sidebarEntries.value = [tab("a", 0, { state: { active: true } }), tab("b", 1), tab("c", 2), tab("d", 3), tab("t", 4, { group: { id: "g1", title: "Trip" } })];
  toasts.value = [];
  root = document.createElement("div"); document.body.appendChild(root);
  act(() => render(h(Host, {}), root));
});
afterEach(() => { act(() => render(null, root)); root.remove(); clearPicked(); makeStackAsk.value = null; sbDrag.value = null; dragging.value = null; sidebarEntries.value = []; apps.value = []; vi.resetAllMocks(); });

const item = (id: string) => must(root.querySelector<HTMLElement>(`.sb-item[data-entry="${B}\u001f${id}"]`));
const pick = (...ids: string[]) => { for (const id of ids) act(() => { must(item(id).querySelector(".sb-r")).dispatchEvent(new MouseEvent("click", { bubbles: true, ctrlKey: true })); }); };
const rightClick = (id: string) => act(() => { item(id).dispatchEvent(new MouseEvent("contextmenu", { bubbles: true, clientX: 9, clientY: 9 })); });
const menu = () => [...document.querySelectorAll<HTMLElement>('[role="menuitem"]')];
const words = () => menu().map((m) => m.textContent?.replace(/(?:Ctrl|⌘|⇧|Shift).*$/, "").trim());
const press = (text: string) => act(() => { must(menu().find((m) => m.textContent?.startsWith(text)), text).click(); });

it("offers only what can be done to all of them, each row saying how many", () => {
  pick("a", "b", "d");
  rightClick("b");
  expect(words()).toEqual(["Make a group of 3 tabs…", "Pin 3 tabs", "Copy 3 links", "Snooze 3 tabs…", "Move to Trip", "Close 3 tabs"]);
});

it("sets the picked tabs side by side when the Browser can compare them, and only then", async () => {
  const can = { actions: [...ACTS, { id: "comparePages", label: "Compare pages" }] };
  act(() => { sidebarEntries.value = [tab("a", 0, can), tab("b", 1, can), tab("c", 2, { ...can, actions: ACTS })]; });
  pick("a", "b", "c");
  rightClick("b");
  expect(words()).toContain("Compare 2 pages");
  press("Compare 2 pages");
  await flush();
  expect(sent()).toEqual([["a", "activate"], ["a", "action", { action: "comparePages", ids: ["a", "b"] }]]);
  // A tab's own menu never lists it: one page is nothing to compare.
  rightClick("a");
  expect(words().join()).not.toContain("Compare");
});

it("a menu on a tab that is not picked, or with one tab picked, is about that tab alone", () => {
  pick("a", "b");
  rightClick("c");
  expect(words()).toContain("Close");
  expect(words()).not.toContain("Close 2 tabs");
  expect(pickedRows.value.size).toBe(0);
});

it("keeps the picks when Ctrl-click lands on a tab that cannot be picked, and lets them go on a plain click", () => {
  pick("a", "b");
  pick("t"); // in a group: it opens
  expect(sent()).toEqual([["t", "activate"]]);
  expect([...pickedRows.value].map((k) => k.split("\u001f")[1])).toEqual(["a", "b"]);
  act(() => { must(item("t").querySelector<HTMLElement>(".sb-r")).click(); });
  expect(pickedRows.value.size).toBe(0);
});

it("closes them all, the one in front last, with one Undo that brings them all back", async () => {
  pick("a", "b", "c");
  rightClick("c");
  press("Close 3 tabs");
  await flush();
  expect(sent()).toEqual([["b", "close"], ["c", "close"], ["a", "close"]]);
  expect(vi.mocked(hideOptimistically).mock.calls.map(([e]) => e.id)).toEqual(["b", "c", "a"]);
  expect(pickedRows.value.size).toBe(0);
  expect(toasts.value).toHaveLength(1);
  const t = must(toasts.value[0]);
  expect(t.text).toBe("Closed 3 tabs.");
  expect(t.action).toBe("Undo");
  cmd.mockClear();
  must(t.onAction)();
  await flush();
  expect(sent()).toEqual([["a", "action", { action: "undoClose" }], ["c", "action", { action: "undoClose" }], ["b", "action", { action: "undoClose" }], ["a", "activate"]]);
});

it("counts only the tabs that closed, and offers no Undo when the app kept none", async () => {
  cmd.mockResolvedValueOnce(null).mockResolvedValueOnce({ ok: true, undo: "undoClose" });
  pick("b", "c", "d");
  rightClick("d");
  press("Close 3 tabs");
  await flush();
  expect(toasts.value.map((t) => t.text)).toEqual(["Closed 2 tabs."]);
  toasts.value = [];
  cmd.mockResolvedValue({ ok: true });
  pick("b", "c");
  rightClick("b");
  press("Close 2 tabs");
  await flush();
  expect(toasts.value).toEqual([]);
});

it("pins, moves to a group and snoozes every picked tab", async () => {
  pick("b", "c");
  rightClick("b"); press("Pin 2 tabs"); await flush();
  expect(sent()).toEqual([["b", "action", { action: "pin" }], ["c", "action", { action: "pin" }]]);
  cmd.mockClear();
  pick("b", "c");
  rightClick("c"); press("Move to Trip"); await flush();
  expect(sent()).toEqual([["b", "action", { action: "group:g1" }], ["c", "action", { action: "group:g1" }]]);
  cmd.mockClear();
  pick("b", "c");
  rightClick("c"); press("Snooze 2 tabs…");
  act(() => { must(menu()[0]).click(); });
  await flush();
  expect(sent()).toEqual([["b", "snooze", { until: expect.any(Number), quiet: true }], ["c", "snooze", { until: expect.any(Number), quiet: true }]]);
  expect(must(toasts.value[0]).text).toMatch(/^2 tabs snoozed until /);
});

const PASCAL: Record<string, string> = { dragstart: "DragStart", dragover: "DragOver", drop: "Drop" };
function drag(type: string, el: Element) {
  const ev = new Event(`on${type}` in el ? type : must(PASCAL[type]), { bubbles: true, cancelable: true });
  Object.defineProperty(ev, "clientY", { value: 0 });
  Object.defineProperty(ev, "dataTransfer", { value: { setData: () => {}, getData: () => "", effectAllowed: "", dropEffect: "" } });
  act(() => { el.dispatchEvent(ev); });
  return ev;
}

it("drags them all, side by side and in order, and refuses a drop on one of them", async () => {
  pick("a", "c");
  drag("dragstart", item("c"));
  expect([...root.querySelectorAll(".lifting")]).toEqual([item("a"), item("c")]);
  expect(drag("dragover", item("a")).defaultPrevented).toBe(false);
  expect(drag("dragover", item("d")).defaultPrevented).toBe(true);
  drag("drop", item("d"));
  await flush();
  // b c a d → a goes to 3, then c (now at 1) to 3, just after it.
  expect(sent()).toEqual([["a", "move", { order: 3 }], ["c", "move", { order: 3 }]]);
  expect(pickedRows.value.size).toBe(0);
});

it("keeps their order in the sidebar, whatever order the app's entries arrive in", async () => {
  sidebarEntries.value = [tab("d", 3), tab("c", 2), tab("b", 1), tab("a", 0)];
  await flush();
  pick("c", "a");
  drag("dragstart", item("c"));
  drag("dragover", item("d"));
  drag("drop", item("d"));
  await flush();
  expect(sent()).toEqual([["a", "move", { order: 3 }], ["c", "move", { order: 3 }]]);
});

it("dragging a tab that is not picked lets the picks go and carries it alone", () => {
  pick("a", "c");
  drag("dragstart", item("b"));
  expect(pickedRows.value.size).toBe(0);
  expect([...root.querySelectorAll(".lifting")]).toEqual([item("b")]);
});

it("plans several moves so they end up together, whichever way they go", () => {
  const list = ["a", "b", "c", "d", "e", "f"].map((id, i) => tab(id, i));
  const by = (id: string) => must(list.find((e) => e.id === id));
  const after = (srcs: string[], target: string, pos: "before" | "after") => {
    const order = list.map((e) => e.id);
    for (const { src, args } of planDrop(srcs.map(by), by(target), pos, list)) { order.splice(order.indexOf(src.id), 1); order.splice(must(args?.order), 0, src.id); }
    return order.join("");
  };
  expect(after(["a", "f"], "c", "after")).toBe("bcafde");
  expect(after(["a", "f"], "c", "before")).toBe("bafcde");
  expect(after(["e", "f"], "a", "before")).toBe("efabcd");
  expect(after(["a", "b", "e"], "f", "after")).toBe("cdfabe");
  expect(after(["b", "c"], "a", "after")).toBe("abcdef");
  expect(planDrop([by("b"), by("c")], by("a"), "after", list)).toEqual([]);
});
