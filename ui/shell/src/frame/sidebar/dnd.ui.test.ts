// @vitest-environment happy-dom
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { h, render } from "preact";
import { act } from "preact/test-utils";
import { apps, dragging } from "../../state/store";
import { folded, now, sidebarEntries } from "../../state/sidebar";
import type { SbEntry } from "../../state/sidebarModel";
import { ArcList } from "./Arc";
import { sidebarCommand } from "./commands";
import { groupWords, liftArgs, liftDrop, liftList, liftRow, liftTo, planGroupMove, planMove, sbAnnounce, sbDrag, sbKeyLift, stepMove, dropPos } from "./dnd";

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
  it("changes the place only when the list keeps groups, and says when a move did change the group", () => {
    const g = tab("G", 1, { group: { id: "g1", title: "Work" } });
    expect(planMove(c, g, "before", undefined, true)).toEqual({ order: 1 });
    expect(planMove(g, a, "before", undefined, true)).toEqual({ order: 0 });
    expect(planMove(a, g, "before", undefined, true)).toBeNull();
    expect(stepMove([a, g, c], g, 1)).toMatchObject({ args: { order: 2 } });
    expect(stepMove([a, g, c], g, 1)?.args).not.toHaveProperty("groupId");
    expect(groupWords(a, g, { order: 1, groupId: "g1" })).toBe(", into Work");
    expect(groupWords(g, a, { order: 0, groupId: null })).toBe(", out of Work");
    expect(groupWords(g, a, { order: 0 })).toBe("");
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

const must = <T,>(x: T | null | undefined): T => { if (x == null) throw new Error("missing in the test"); return x; };

describe("keyboard lift (TAB-31)", () => {
  const a = tab("A", 0), b = tab("B", 1), c = tab("C", 2);
  const byKey = new Map([a, b, c].map((x) => [`${x.appId}\u001f${x.id}`, x]));
  it("lifts a row among the rows it could be dragged among", () => {
    const n = { ...b, appId: "notes" }, hidden = tab("H", 9, { redacted: true });
    expect(liftList([a, n, b, hidden, c], b).map((x) => x.id)).toEqual(["A", "B", "C"]);
    expect(liftRow([a, b, c], b)).toMatchObject({ title: "B", from: 1, at: 1, list: [expect.stringContaining("A"), expect.stringContaining("B"), expect.stringContaining("C")] });
    expect(liftRow([a], a)).toBeNull();
    expect(liftRow([a, { ...b, redacted: true }], { ...b, redacted: true })).toBeNull();
  });
  it("moves the placeholder within the list and shows it as the drop hairline", () => {
    const l = must(liftRow([a, b, c], b));
    expect(liftDrop(l)).toBeNull();
    const up = liftTo(l, 0);
    expect(liftDrop(up)).toEqual({ key: "browser\u001fA", pos: "before" });
    expect(liftTo(up, -1)).toBe(up);
    const down = liftTo(l, 2);
    expect(liftDrop(down)).toEqual({ key: "browser\u001fC", pos: "after" });
    expect(liftTo(down, 5)).toBe(down);
  });
  it("drops to the same move a pointer drop there would send, and nothing where it started", () => {
    const l = must(liftRow([a, b, c], a));
    expect(liftArgs(l, byKey)).toBeNull();
    expect(liftArgs(liftTo(l, 2), byKey)).toMatchObject({ target: c, pos: "after", args: { order: 2 } });
    expect(liftArgs(liftTo(must(liftRow([a, b, c], c)), 0), byKey)).toMatchObject({ target: a, pos: "before", args: { order: 0 } });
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
afterEach(() => { act(() => render(null, root)); root.remove(); sbDrag.value = null; sbKeyLift.value = null; dragging.value = null; vi.clearAllMocks(); });

describe("sidebar rows", () => {
  it("reorder with Alt+↓ / Alt+↑ and announce it politely", async () => {
    const btn = row("A").querySelector<HTMLButtonElement>(".sb-r")!;
    expect(btn.getAttribute("aria-keyshortcuts")).toBe("Alt+ArrowUp Alt+ArrowDown Space");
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

  it("leave a group when dropped among the loose tabs under the headings, and say so", async () => {
    drag("dragstart", row("D"));
    drag("dragover", row("A"));
    drag("drop", row("A"));
    expect(sidebarCommand).toHaveBeenCalledWith(expect.objectContaining({ id: "D" }), "move", { order: 1, groupId: null });
    await Promise.resolve();
    expect(sbAnnounce.value).toBe("Moved D below A, out of Work.");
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

  const key = (el: Element, k: string, o: KeyboardEventInit = {}) => {
    const ev = new KeyboardEvent("keydown", { key: k, bubbles: true, cancelable: true, ...o });
    act(() => { el.dispatchEvent(ev); });
    return ev;
  };
  const rowBtn = (id: string) => must(row(id).querySelector<HTMLButtonElement>(".sb-r"));
  const said = async () => { await Promise.resolve(); return sbAnnounce.value; };

  it("lifts with Space, carries a placeholder with the arrows and sends one move on Space", async () => {
    const btn = rowBtn("A");
    btn.focus();
    expect(btn.getAttribute("aria-keyshortcuts")).toContain("Space");
    expect(key(btn, " ").defaultPrevented).toBe(true);
    expect(row("A").classList.contains("kb-lifted")).toBe(true);
    expect(await said()).toBe("Picked up A, position 1 of 3. Use the up and down arrows to move it, Space or Enter to drop it, Escape to cancel.");
    const up = new KeyboardEvent("keyup", { key: " ", bubbles: true, cancelable: true });
    act(() => { btn.dispatchEvent(up); });
    expect(up.defaultPrevented).toBe(true);
    key(btn, "ArrowDown");
    expect(row("B").dataset.drop).toBe("after");
    expect(await said()).toBe("A, moved to position 2 of 3.");
    key(btn, "ArrowDown");
    expect(row("B").dataset.drop).toBeUndefined();
    expect(row("C").dataset.drop).toBe("after");
    expect(await said()).toBe("A, moved to position 3 of 3.");
    key(btn, "ArrowDown");
    expect(await said()).toBe("A is already last.");
    expect(sidebarCommand).not.toHaveBeenCalled();
    key(btn, " ");
    expect(sidebarCommand).toHaveBeenCalledTimes(1);
    expect(sidebarCommand).toHaveBeenCalledWith(expect.objectContaining({ id: "A" }), "move", { order: 2 });
    expect(await said()).toBe("Dropped A at position 3 of 3, below C.");
    expect(row("A").classList.contains("kb-lifted")).toBe(false);
    expect(row("C").dataset.drop).toBeUndefined();
    expect(document.activeElement).toBe(btn);
  });

  it("drops with Enter without opening the row; Home and End jump; Alt+arrows only move the placeholder while lifted", async () => {
    const btn = rowBtn("C");
    btn.focus();
    key(btn, " ");
    key(btn, "ArrowUp", { altKey: true });
    expect(row("B").dataset.drop).toBe("before");
    expect(sidebarCommand).not.toHaveBeenCalled();
    key(btn, "Home");
    expect(row("A").dataset.drop).toBe("before");
    key(btn, "End");
    expect(await said()).toBe("C, back at position 3 of 3.");
    key(btn, "Home");
    expect(key(btn, "Enter").defaultPrevented).toBe(true);
    expect(sidebarCommand).toHaveBeenCalledTimes(1);
    expect(sidebarCommand).toHaveBeenCalledWith(expect.objectContaining({ id: "C" }), "move", { order: 0 });
  });

  it("Escape puts the row back and sends nothing, and the Escape goes no further", async () => {
    const btn = rowBtn("B");
    btn.focus();
    const seen = vi.fn();
    window.addEventListener("keydown", seen);
    key(btn, " ");
    key(btn, "ArrowUp");
    expect(row("A").dataset.drop).toBe("before");
    const esc = key(btn, "Escape");
    window.removeEventListener("keydown", seen);
    expect(esc.defaultPrevented).toBe(true);
    expect(seen).toHaveBeenCalledTimes(2);
    expect(sbKeyLift.value).toBeNull();
    expect(row("A").dataset.drop).toBeUndefined();
    expect(row("B").classList.contains("kb-lifted")).toBe(false);
    expect(await said()).toBe("Move cancelled. B is back at position 2 of 3.");
    expect(sidebarCommand).not.toHaveBeenCalled();
    expect(document.activeElement).toBe(btn);
    // Not lifted, Escape is not the row's.
    expect(key(btn, "Escape").defaultPrevented).toBe(false);
  });

  it("dropping where it started sends nothing; leaving the row or starting a drag cancels", async () => {
    const btn = rowBtn("A");
    btn.focus();
    key(btn, " ");
    key(btn, "ArrowDown");
    key(btn, "ArrowUp");
    key(btn, " ");
    expect(await said()).toBe("Dropped A. It stays at position 1 of 3.");
    key(btn, " ");
    act(() => { btn.blur(); });
    expect(sbKeyLift.value).toBeNull();
    expect(await said()).toBe("Move cancelled. A is back at position 1 of 3.");
    btn.focus();
    key(btn, " ");
    drag("dragstart", row("A"));
    expect(sbKeyLift.value).toBeNull();
    drag("dragend", row("A"));
    expect(sidebarCommand).not.toHaveBeenCalled();
  });

  it("a row alone in its list says it cannot move", async () => {
    const btn = rowBtn("D");
    key(btn, " ");
    expect(sbKeyLift.value).toBeNull();
    expect(await said()).toBe("D has nothing beside it to move past.");
  });

  it("gives focus back to the moved row when the app's reorder drops it", () => {
    const btn = rowBtn("B");
    btn.focus();
    key(btn, "ArrowUp", { altKey: true });
    act(() => { btn.blur(); });
    expect(document.activeElement).toBe(document.body);
    act(() => { sidebarEntries.value = [tab("B", 0), tab("A", 1), tab("C", 2), tab("D", 3, { group: { id: "g1", title: "Work" } })]; });
    expect(document.activeElement).toBe(row("B").querySelector(".sb-r"));
  });
});
