// @vitest-environment happy-dom
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { h, render } from "preact";
import { act } from "preact/test-utils";
import { apps, dragging } from "../../state/store";
import { folded, now, sidebarEntries } from "../../state/sidebar";
import type { SbEntry } from "../../state/sidebarModel";
import { ArcList } from "./Arc";
import { sidebarCommand } from "./commands";
import { planGroupMove, planMove, sbAnnounce, sbDrag, stepMove, dropPos } from "./dnd";

vi.mock("./commands", () => ({ sidebarCommand: vi.fn(async () => null) }));

const tab = (id: string, order: number, extra: Partial<SbEntry> = {}): SbEntry => ({ appId: "browser", id, kind: "tab", title: id, order, lastActiveAt: now.value, ...extra });

describe("planMove", () => {
  const a = tab("A", 0), b = tab("B", 1), c = tab("C", 2);
  it("gives the position after the move", () => {
    expect(planMove(a, c, "after")).toEqual({ order: 2 });
    expect(planMove(a, c, "before")).toEqual({ order: 1 });
    expect(planMove(c, a, "before")).toEqual({ order: 0 });
    expect(planMove(c, a, "after")).toEqual({ order: 1 });
  });
  it("refuses no-ops, itself, other apps and other kinds", () => {
    expect(planMove(a, b, "before")).toBeNull();
    expect(planMove(a, a, "after")).toBeNull();
    expect(planMove(a, { ...b, appId: "notes" }, "after")).toBeNull();
    expect(planMove(a, { ...b, kind: "chat" }, "after")).toBeNull();
    expect(planMove(a, { ...b, redacted: true }, "after")).toBeNull();
  });
  it("moves into or out of the target's group", () => {
    expect(planMove(a, tab("G", 1, { group: { id: "g1", title: "Work" } }), "before")).toEqual({ order: 0, groupId: "g1" });
    expect(planMove(tab("G", 1, { group: { id: "g1", title: "Work" } }), a, "before")).toEqual({ order: 0, groupId: null });
  });
  it("falls back to visible positions without order", () => {
    const x = { ...a, order: undefined }, y = { ...c, order: undefined };
    expect(planMove(x, y, "after", { src: 0, target: 2 })).toEqual({ order: 2 });
    expect(planMove(x, y, "after")).toBeNull();
  });
  it("groups onto folders, but not private tabs or rows already there", () => {
    expect(planGroupMove(a, "browser", "g1")).toEqual({ groupId: "g1" });
    expect(planGroupMove(a, "notes", "g1")).toBeNull();
    expect(planGroupMove({ ...a, private: true }, "browser", "g1")).toBeNull();
    expect(planGroupMove({ ...a, group: { id: "g1", title: "W" } }, "browser", "g1")).toBeNull();
  });
  it("steps through a list for the keyboard and picks before/after from the pointer", () => {
    expect(stepMove([a, b, c], b, -1)).toMatchObject({ target: a, pos: "before", args: { order: 0 } });
    expect(stepMove([a, b, c], b, 1)).toMatchObject({ target: c, pos: "after", args: { order: 2 } });
    expect(stepMove([a, b, c], a, -1)).toBeNull();
    expect(dropPos(10, { top: 0, height: 32 })).toBe("before");
    expect(dropPos(20, { top: 0, height: 32 })).toBe("after");
  });
});

let root: HTMLElement;
const row = (id: string) => root.querySelector<HTMLElement>(`.sb-item[data-entry="browser\u001f${id}"]`)!;
const PASCAL: Record<string, string> = { dragstart: "DragStart", dragover: "DragOver", dragleave: "DragLeave", dragend: "DragEnd", drop: "Drop" };
/** happy-dom has no `ondragstart` properties, so Preact listens for "DragStart" there (browsers get "dragstart"). */
function drag(type: string, el: Element, clientY = 0) {
  const ev = new Event(`on${type}` in el ? type : PASCAL[type]!, { bubbles: true, cancelable: true }) as DragEvent;
  const data = new Map<string, string>();
  Object.defineProperty(ev, "clientY", { value: clientY });
  Object.defineProperty(ev, "dataTransfer", { value: { setData: (k: string, v: string) => data.set(k, v), getData: (k: string) => data.get(k) ?? "", effectAllowed: "", dropEffect: "" } });
  act(() => { el.dispatchEvent(ev); });
  return ev;
}

beforeEach(() => {
  root = document.createElement("div"); document.body.appendChild(root);
  apps.value = [{ id: "browser", enabled: true, manifest: { name: "Browser", capabilities: [] } } as never];
  folded.value = new Set(); now.value = new Date(2026, 10, 10, 15, 0).getTime();
  sidebarEntries.value = [tab("A", 0), tab("B", 1), tab("C", 2), tab("D", 3, { group: { id: "g1", title: "Work" } })];
  act(() => render(h(ArcList, { onMenu: vi.fn() }), root));
});
afterEach(() => { act(() => render(null, root)); root.remove(); sbDrag.value = null; dragging.value = null; vi.clearAllMocks(); });

describe("sidebar rows", () => {
  it("reorder with Alt+↓ / Alt+↑ and announce it politely", async () => {
    const btn = row("A").querySelector<HTMLButtonElement>(".sb-r")!;
    expect(btn.getAttribute("aria-keyshortcuts")).toBe("Alt+ArrowUp Alt+ArrowDown");
    act(() => { btn.dispatchEvent(new KeyboardEvent("keydown", { key: "ArrowDown", altKey: true, bubbles: true, cancelable: true })); });
    expect(sidebarCommand).toHaveBeenCalledWith(expect.objectContaining({ id: "A" }), "move", { order: 1 });
    await Promise.resolve();
    expect(sbAnnounce.value).toBe("Moved A below B.");
    act(() => { btn.dispatchEvent(new KeyboardEvent("keydown", { key: "ArrowUp", altKey: true, bubbles: true, cancelable: true })); });
    await Promise.resolve();
    expect(sbAnnounce.value).toBe("A is already first.");
    expect(sidebarCommand).toHaveBeenCalledTimes(1);
  });

  it("drag before or after a row with a hairline, holding `dragging` so iframes let go", () => {
    drag("dragstart", row("A"));
    expect(dragging.value).toBe("sidebar:browser\u001fA");
    expect(row("A").classList.contains("lifting")).toBe(true);
    const over = drag("dragover", row("C"));
    expect(over.defaultPrevented).toBe(true);
    expect(row("C").dataset.drop).toBe("after");
    drag("drop", row("C"));
    expect(sidebarCommand).toHaveBeenCalledWith(expect.objectContaining({ id: "A" }), "move", { order: 2 });
    expect(dragging.value).toBeNull();
    expect(row("C").dataset.drop).toBeUndefined();
  });

  it("refuse a drop on another app's row", () => {
    sidebarEntries.value = [...sidebarEntries.value, { appId: "notes", id: "N", kind: "tab", title: "N", lastActiveAt: now.value }];
    apps.value = [...apps.value, { id: "notes", enabled: true, manifest: { name: "Notes", capabilities: [] } } as never];
    drag("dragstart", row("A"));
    const el = root.querySelector<HTMLElement>(`.sb-item[data-entry="notes\u001fN"]`)!;
    expect(drag("dragover", el).defaultPrevented).toBe(false);
    drag("dragend", row("A"));
    expect(dragging.value).toBeNull();
  });

  it("drop onto a folder groups the tab", () => {
    drag("dragstart", row("B"));
    const folder = root.querySelector<HTMLElement>(".sb-folder")!;
    expect(drag("dragover", folder).defaultPrevented).toBe(true);
    expect(folder.dataset.drop).toBe("into");
    drag("drop", folder);
    expect(sidebarCommand).toHaveBeenCalledWith(expect.objectContaining({ id: "B" }), "move", { groupId: "g1" });
  });
});
