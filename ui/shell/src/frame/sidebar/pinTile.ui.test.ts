// @vitest-environment happy-dom
// A pinned tab's tile: its menu (right-click, Menu key, Shift+F10) and moving it: along the strip, out onto a row, a row in.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { Fragment, h, render } from "preact";
import { act } from "preact/test-utils";
import { apps, dragging } from "../../state/store";
import { entries, sidebarEntries } from "../../state/sidebar";
import { keyOf, type SbEntry } from "../../state/sidebarModel";
import { must } from "../../testSupport";
import { PinButton, usePins } from "./Arc";
import { PinFirst } from "./PinFirst";
import { EntryMenu, EntryRow } from "./rows";
import { sidebarCommand } from "./commands";
import { dropOnPinStrip, endDrag, overPinStrip, planDrop, sbAnnounce, sbDrag, sbDragAll } from "./dnd";
vi.mock("./commands", () => ({ sidebarCommand: vi.fn(async () => ({ ok: true })) }));

const B = "dev.mini.browser";
const tab = (id: string, order: number, extra: Partial<SbEntry> = {}): SbEntry => ({ appId: B, id, kind: "tab", title: id, order, actions: [{ id: extra.pinned ? "unpin" : "pin", label: "" }], ...extra });
const onMenu = vi.fn();
const Strip = () => h("div", { class: "sb-pins", onDragOver: overPinStrip, onDrop: dropOnPinStrip }, ...usePins().map((e) => h(PinButton, { key: keyOf(e), e, tab: 0, onMenu })));
const Host = () => h(Fragment, null, h(Strip, {}), ...entries.value.filter((e) => !e.pinned).map((e) => h(EntryRow, { key: keyOf(e), node: { entry: e, children: [] }, onMenu, sibs: "thread:tabs" })));

let root: HTMLElement;
beforeEach(() => {
  apps.value = [B, "dev.mini.notes"].map((id) => ({ id, enabled: true, scope: { kind: "local" }, manifest: { name: id, capabilities: [], views: [{ id: "main" }] } })) as never;
  sidebarEntries.value = [tab("P", 0, { pinned: true }), tab("Q", 1, { pinned: true }), tab("A", 2), tab("T", 3, { group: { id: "g1", title: "Trip" } }), tab("C", 4)];
  root = document.createElement("div"); document.body.appendChild(root);
  act(() => render(h(Host, {}), root));
});
afterEach(() => { act(() => render(null, root)); root.remove(); sbDrag.value = null; sbDragAll.value = []; dragging.value = null; sidebarEntries.value = []; vi.clearAllMocks(); });

const pin = (id: string) => must(root.querySelector<HTMLElement>(`.sb-pin[aria-label="${id}"]`));
const row = (id: string) => must(root.querySelector<HTMLElement>(`.sb-item[data-entry="${B}\u001f${id}"]`));
const strip = () => must(root.querySelector<HTMLElement>(".sb-pins"));
const sent = () => vi.mocked(sidebarCommand).mock.calls.map(([e, c, x]) => [e.id, c, x]);
const settle = () => act(async () => { for (let i = 0; i < 20; i++) await Promise.resolve(); });
const PASCAL: Record<string, string> = { dragstart: "DragStart", dragover: "DragOver", drop: "Drop" };
function drag(type: string, el: Element, at = 0) {
  const ev = new Event(`on${type}` in el ? type : must(PASCAL[type]), { bubbles: true, cancelable: true });
  Object.defineProperty(ev, "clientY", { value: at }); Object.defineProperty(ev, "clientX", { value: at });
  Object.defineProperty(ev, "dataTransfer", { value: { setData: () => {}, getData: () => "", effectAllowed: "", dropEffect: "" } });
  act(() => { el.dispatchEvent(ev); });
  return ev;
}
// happy-dom lays nothing out: every box is empty at 0, so a point at -1 is before its middle and one at 0 after it.
const move = async (from: HTMLElement, to: HTMLElement, at = 0) => { drag("dragstart", from); const ok = drag("dragover", to, at).defaultPrevented; drag("drop", to, at); await settle(); return ok; };
const key = (el: HTMLElement, k: string, o: KeyboardEventInit = {}) => { const ev = new KeyboardEvent("keydown", { key: k, bubbles: true, cancelable: true, ...o }); act(() => { el.dispatchEvent(ev); }); return ev; };

it("shows an app's pinned tabs in the order it gives them, whatever order its entries arrive in", async () => {
  const names = () => [...root.querySelectorAll(".sb-pin")].map((el) => el.getAttribute("aria-label"));
  expect(names()).toEqual(["P", "Q"]);
  sidebarEntries.value = [tab("P", 1, { pinned: true }), { appId: "dev.mini.notes", id: "n", kind: "item", title: "N", pinned: true }, tab("Q", 0, { pinned: true })];
  await settle();
  expect(names()).toEqual(["Q", "N", "P"]);
});

describe("the menu", () => {
  it("opens on a right-click and from the keyboard, for that tab", () => {
    const ev = new MouseEvent("contextmenu", { bubbles: true, cancelable: true, clientX: 7, clientY: 8 });
    act(() => { pin("Q").dispatchEvent(ev); });
    expect(ev.defaultPrevented).toBe(true);
    expect(onMenu).toHaveBeenLastCalledWith({ e: expect.objectContaining({ id: "Q" }), x: 7, y: 8 });
    expect(key(pin("P"), "F10", { shiftKey: true }).defaultPrevented).toBe(true);
    expect(onMenu).toHaveBeenLastCalledWith({ e: expect.objectContaining({ id: "P" }), x: 0, y: 0 });
    key(pin("P"), "ContextMenu");
    expect(onMenu).toHaveBeenCalledTimes(3);
  });
});

it("a pinned tab's menu offers Unpin in sight, not behind More…", () => {
  const many = Array.from({ length: 12 }, (_, i) => ({ id: `x${i}`, label: `Row ${i}` }));
  const e = tab("P", 0, { pinned: true, actions: [...many, { id: "unpin", label: "Unpin tab" }] });
  act(() => render(h(EntryMenu, { m: { e, x: 0, y: 0 }, onClose: () => {}, onSnooze: () => {} }), root));
  const words = [...document.querySelectorAll('[role="menuitem"]')].map((m) => m.textContent?.trim());
  expect(words).toContain("Unpin tab");
  expect(words).toContain("More…");
});

describe("dragging", () => {
  it("changes a pinned tab's place along the strip, with a hairline beside the tile", async () => {
    drag("dragstart", pin("P"));
    expect(pin("P").classList.contains("lifting")).toBe(true);
    expect(drag("dragover", pin("Q")).defaultPrevented).toBe(true);
    expect(pin("Q").dataset.drop).toBe("after");
    expect(drag("dragover", pin("Q"), -1).defaultPrevented).toBe(false); // it is before Q already
    drag("drop", pin("Q"));
    await settle();
    expect(sent()).toEqual([["P", "move", { order: 1 }]]);
    expect(sbAnnounce.value).toBe("Moved P after Q.");
  });

  it("unpins a tab dropped on a row, right there, and leaves it out of the row's group in a flat list", async () => {
    expect(await move(pin("P"), row("T"))).toBe(true);
    expect(sent()).toEqual([["P", "action", { action: "unpin" }], ["P", "move", { order: 3 }]]);
    expect(sbAnnounce.value).toBe("Moved P below T, out of the pinned tabs.");
  });

  it("pins a row dropped beside a tile there, or last when dropped elsewhere on the strip", async () => {
    await move(row("C"), pin("Q"), -1);
    expect(sent()).toEqual([["C", "action", { action: "pin" }], ["C", "move", { order: 1 }]]);
    expect(sbAnnounce.value).toBe("Pinned C before Q.");
    vi.mocked(sidebarCommand).mockClear();
    await move(row("T"), strip());
    expect(sent()).toEqual([["T", "action", { action: "pin" }]]);
    expect(sbAnnounce.value).toBe("Pinned T.");
  });

  it("never pins what its app does not pin, and a pinned tab dropped on the strip stays", async () => {
    sidebarEntries.value = [...sidebarEntries.value, tab("R", 5, { actions: [] })];
    await settle();
    expect(await move(row("R"), pin("P"))).toBe(false);
    expect(await move(row("R"), strip())).toBe(false);
    expect(await move(pin("P"), strip())).toBe(false);
    expect(sent()).toEqual([]);
  });

  it("moves a tile with Alt and an arrow, and says when it cannot go further", async () => {
    expect(key(pin("P"), "ArrowRight", { altKey: true }).defaultPrevented).toBe(true);
    await settle();
    expect(sent()).toEqual([["P", "move", { order: 1 }]]);
    key(pin("P"), "ArrowLeft", { altKey: true });
    await settle();
    expect(sbAnnounce.value).toBe("P is already first.");
    expect(key(pin("P"), "ArrowRight").defaultPrevented).toBe(false); // the strip's own arrows
  });

  it("plans pins and unpins by the place each step leaves the others in", () => {
    const l = sidebarEntries.value, by = (id: string) => must(l.find((e) => e.id === id));
    expect(planDrop([by("A"), by("C")], by("P"), "after", l)).toEqual([
      { src: by("A"), pin: "pin", args: { order: 1 } }, { src: by("C"), pin: "pin", args: { order: 2 } }]);
    expect(planDrop([by("C")], by("Q"), "after", l)).toEqual([{ src: by("C"), pin: "pin" }]);
    expect(planDrop([by("Q")], by("A"), "before", l)).toEqual([{ src: by("Q"), pin: "unpin" }]);
    expect(planDrop([by("P")], by("T"), "before", l)).toEqual([{ src: by("P"), pin: "unpin", args: { order: 2, groupId: "g1" } }]);
  });
});

describe("with nothing pinned", () => {
  const spot = () => root.querySelector<HTMLElement>(".sb-pinfirst");
  beforeEach(async () => {
    sidebarEntries.value = [tab("A", 0), tab("B", 1), tab("R", 2, { actions: [] })];
    act(() => render(h(Fragment, null, h(PinFirst, {}), h(Host, {})), root));
    await settle();
  });

  it("a place to pin shows only while a tab that can be pinned is dragged, and pins what is dropped there", async () => {
    expect(spot()).toBeNull();
    drag("dragstart", row("A"));
    expect(spot()?.textContent).toBe("Drop here to pin");
    expect(drag("dragover", must(spot())).defaultPrevented).toBe(true);
    expect(spot()?.dataset.drop).toBe("into");
    drag("drop", must(spot()));
    await settle();
    expect(sent()).toEqual([["A", "action", { action: "pin" }]]);
    expect(sbAnnounce.value).toBe("Pinned A.");
    expect(spot()).toBeNull();
  });

  it("no place shows for a tab its app does not pin, or once the drag ends", () => {
    drag("dragstart", row("R"));
    expect(spot()).toBeNull();
    act(() => endDrag());
    drag("dragstart", row("B"));
    expect(spot()).not.toBeNull();
    act(() => endDrag());
    expect(spot()).toBeNull();
  });
});
