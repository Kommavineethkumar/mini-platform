// @vitest-environment happy-dom
// A Browser tab dropped on a pane whose app takes pages (state/pageTakers.ts): the middle of the pane says what will happen, the
// edges still open the tab beside it, and only that pane is sent the page. A private tab has no such area. A row dragged from the
// sidebar keeps "Replace" where it was, with the same choice above it, and the tab's menu has it too.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { h, render } from "preact";
import { act } from "preact/test-utils";

const call = vi.hoisted(() => vi.fn(async (..._a: unknown[]): Promise<{ output?: unknown; error?: { code?: string } }> => ({ output: { ok: true } })));
vi.mock("./CorePage", () => ({ CorePage: () => null }));
vi.mock("./layer/FrameLayer", () => ({ FrameSlot: () => null }));
vi.mock("./sidebar/commands", () => ({ sidebarCommand: vi.fn(async () => ({ ok: true })) }));
vi.mock("./bridge", async (real) => ({ ...(await real<typeof import("./bridge")>()), frameById: (id: string) => ({ itemId: id, appId: id === "n" ? "dev.mini.notes" : "dev.mini.canvas", ready: true }), callFrame: call }));

import { Panes } from "./Panes";
import { apps, dragging, focusedId, layout, toasts, winW } from "../state/store";
import { labSeams, resetLabsForTest } from "../state/labs";
import { clearSeams, seamLog } from "../state/seamsSession";
import { setTabDrag, tabDrag } from "../state/tabDrag";
import { carriedBy, pageTakers, rowTakers, takersFor, takesPages } from "../state/pageTakers";
import { sidebarEntries } from "../state/sidebar";
import type { SbEntry } from "../state/sidebarModel";
import { endDrag, externalPaneHover, startDrag } from "./sidebar/dnd";
import { EntryMenu } from "./sidebar/rows";
import { MENU_BUDGET } from "./menuFold";

const B = "dev.mini.browser", N = "dev.mini.notes";
const tab = { appId: B, tabId: "t1", title: "Tides", url: "https://tides.example/a?token=abc#x", sourceInstance: "b" };
const row = (over: Partial<SbEntry> = {}): SbEntry => ({ appId: B, id: "t1", kind: "tab", title: "Tides", url: tab.url, ownerInstance: "b", ...over });
const PAGE = { url: "https://tides.example/a", title: "Tides", tabId: "t1" };
const app = (id: string, name: string) => ({ id, enabled: true, manifest: { name, views: [{ id: "main", title: name, slots: ["pane"] }], entry: {}, actions: [] } });
const root = document.createElement("div");
document.body.append(root);
let under: Element | null = null;

beforeEach(() => {
  call.mockClear();
  (document as unknown as { elementsFromPoint: () => Element[] }).elementsFromPoint = () => (under ? [under] : []);
  apps.value = [app(B, "Browser"), app(N, "Notes")] as never;
  winW.value = 1600; focusedId.value = "b"; toasts.value = [];
  layout.value = { mode: 2, items: [{ id: "b", appId: B, viewId: "main", slot: "pane" }, { id: "n", appId: N, viewId: "main", slot: "pane" }] };
  takesPages("n", "note");
});
afterEach(() => { act(() => render(null, root)); endDrag(); setTabDrag(null); pageTakers.value = new Map(); rowTakers.value = new Map(); sidebarEntries.value = []; dragging.value = null; under = null; clearSeams(); resetLabsForTest(); });

const show = (t = tab) => act(() => { setTabDrag(t); render(h(Panes, {}), root); });
const labels = () => [...root.querySelectorAll<HTMLElement>("[data-tab-drop]")].map((z) => z.dataset.tabDrop);
const area = () => root.querySelector<HTMLElement>('[data-tab-drop="Add to this note"]');
// Preact names the drop listener after the event only where the element has `ondrop`, which happy-dom does not.
const fire = (el: Element, type: string, x = 900) => act(() => { const e = new Event(type === "drop" && el !== root && !("ondrop" in el) ? "Drop" : type, { bubbles: true, cancelable: true }); Object.assign(e, { clientX: x, clientY: 300, dataTransfer: { dropEffect: "" } }); el.dispatchEvent(e); });
const drop = () => { const a = area(); if (!a) throw new Error("no drop area"); fire(a, "drop"); };
const settle = () => act(async () => { await new Promise((r) => setTimeout(r, 0)); });

describe("from the Browser's tab strip", () => {
  it("shows one area over the pane that takes pages, between the edges that still open it beside", () => {
    show();
    expect(labels()).toEqual(["Open on the left", "Open on the right", "Open on the left", "Add to this note", "Open on the right"]);
    expect(area()?.textContent).toBe("Add to this note");
  });
  it("sends that one view the cleaned page on the drop, and the layout stays as it is", async () => {
    show();
    const before = layout.value;
    drop();
    await settle();
    expect(call).toHaveBeenCalledTimes(1);
    expect(call.mock.calls[0]?.slice(1, 3)).toEqual(["pages.take", { pages: [PAGE] }]);
    expect(call.mock.calls[0]?.[0]).toMatchObject({ itemId: "n" });
    expect(layout.value).toBe(before);
    expect(tabDrag.value).toBeNull();
    expect(toasts.value).toEqual([]);
  });
  it("shows no area for a private tab, a tab with no web address, or a view that takes nothing now", () => {
    show({ ...tab, url: "", title: "" });
    expect(area()).toBeNull();
    show({ ...tab, url: "mini://newtab" });
    expect(area()).toBeNull();
    act(() => takesPages("n", null));
    show();
    expect(area()).toBeNull();
    expect(labels()).toHaveLength(4);
  });
  it("shows the app's own words when it cannot take the page, and plain words when it says nothing", async () => {
    call.mockResolvedValueOnce({ output: { ok: false, reason: "This note is view only, so the page was not added." } });
    show(); drop(); await settle();
    expect(toasts.value.at(-1)?.text).toBe("This note is view only, so the page was not added.");
    call.mockResolvedValueOnce({ error: { code: "timeout" } });
    show(); drop(); await settle();
    expect(toasts.value.at(-1)?.text).toBe("Notes could not take that page. Try again.");
  });
  it("is a crossing on the seam with Living seams on, by kind only", async () => {
    labSeams.value = true;
    show(); drop(); await settle();
    expect(seamLog.value).toHaveLength(1);
    expect(seamLog.value[0]).toMatchObject({ kind: "drop", content: "link", from: { app: B, item: "b" }, to: { app: N, item: "n" } });
    expect(JSON.stringify(seamLog.value)).not.toContain("tides.example");
  });
});

describe("from the sidebar", () => {
  const lift = (e: SbEntry) => act(() => { render(h(Panes, {}), root); startDrag(e, { dataTransfer: { setData: () => {}, effectAllowed: "" }, preventDefault: () => {} } as unknown as DragEvent); });
  const over = (key: string | null) => { under = key ? root.querySelector(`[data-drop="${key}"]`) : null; fire(root, "dragover"); };

  it("offers it above Replace, which keeps its place and what it does", async () => {
    lift(row());
    over(null);
    expect(root.querySelector('[data-drop="take:1"]')?.textContent).toBe("Add to this note");
    expect(root.querySelector('[data-drop="swap:1"]')?.textContent).toBe("Replace Notes");
    expect(root.querySelector('[data-drop="take:0"]')).toBeNull();
    over("take:1");
    expect(externalPaneHover.value).toBe("take:1");
    expect(root.querySelector(".sb-drag-ghost .hint")?.textContent).toBe("Add to this note");
    const before = layout.value;
    fire(root, "drop"); await settle();
    expect(call.mock.calls[0]?.slice(1, 3)).toEqual(["pages.take", { pages: [PAGE] }]);
    expect(layout.value).toBe(before);
    call.mockClear();
    lift(row()); over(null); over("swap:1"); fire(root, "drop"); await settle();
    expect(call).not.toHaveBeenCalled();
    expect(layout.value.items.some((i) => i.id === "n")).toBe(false);
  });
  it("never offers it for a private row, though the row knows its address", () => {
    lift(row({ private: true }));
    over(null);
    expect(root.querySelector('[data-drop="swap:1"]')).not.toBeNull();
    expect(root.querySelector('[data-drop^="take:"]')).toBeNull();
  });
});

describe("another row of the sidebar", () => {
  const C = "dev.mini.canvas", TASK_APP = "dev.mini.teamboard";
  const note = (over: Partial<SbEntry> = {}): SbEntry => ({ appId: N, id: "n_1", kind: "item", title: "Plan", subtitle: "Edited today", ownerInstance: "n", ...over });
  const task = note({ appId: TASK_APP, id: "tsk_1", kind: "task", title: "Fix login", ownerInstance: undefined });
  const lift = (e: SbEntry) => act(() => { render(h(Panes, {}), root); startDrag(e, { dataTransfer: { setData: () => {}, effectAllowed: "" }, preventDefault: () => {} } as unknown as DragEvent); });
  const over = (key: string | null) => { under = key ? root.querySelector(`[data-drop="${key}"]`) : null; fire(root, "dragover"); };
  const take = () => root.querySelector('[data-drop^="take:"]');
  beforeEach(() => {
    apps.value = [app(B, "Browser"), app(N, "Notes"), app(C, "Canvas"), app(TASK_APP, "Board")] as never;
    layout.value = { mode: 2, items: [{ id: "n", appId: N, viewId: "main", slot: "pane" }, { id: "c", appId: C, viewId: "main", slot: "pane" }] };
    focusedId.value = "c";
    pageTakers.value = new Map(); takesPages("c", "board", "any");
  });

  it("goes into the board that takes it, by its app, id, kind and title and nothing else", async () => {
    lift(note()); over(null);
    expect(take()?.textContent).toBe("Add to this board");
    expect(take()?.getAttribute("data-drop")).toBe("take:1");
    expect(root.querySelector('[data-drop="swap:1"]')?.textContent).toBe("Replace Canvas");
    over("take:1");
    expect(call).not.toHaveBeenCalled();
    const before = layout.value;
    fire(root, "drop"); await settle();
    expect(call.mock.calls[0]?.slice(1, 3)).toEqual(["pages.take", { pages: [], rows: [{ app: N, id: "n_1", kind: "item", title: "Plan" }] }]);
    expect(call.mock.calls[0]?.[0]).toMatchObject({ itemId: "c" });
    expect(layout.value).toBe(before);
  });
  it("has no area over a view that takes pages alone, or not the rows of that app, or that shows the row itself", () => {
    takesPages("c", "board"); lift(note()); over(null);
    expect(take()).toBeNull();
    act(() => takesPages("c", "board", [TASK_APP])); over(null);
    expect(take()).toBeNull();
    lift(task); over(null);
    expect(take()).not.toBeNull();
    act(() => takesPages("c", "board", "any"));
    lift(note({ appId: C, id: "canvas.copy.a", title: "Mine", ownerInstance: "c" })); over(null);
    expect(take()).toBeNull();
    lift(note({ appId: C, id: "canvas.copy.b", title: "Another", ownerInstance: undefined })); over(null);
    expect(take()).not.toBeNull();
  });
  it("is never a private or hidden one, a run, or one that only repeats a link", () => {
    for (const o of [{ private: true }, { redacted: true }, { kind: "run" as const }, { id: "found:c:1" }, { id: "closed:4" }]) {
      expect(carriedBy(null, [note(o)]).rows, JSON.stringify(o)).toEqual([]);
      lift(note(o)); over(null);
      expect(take(), JSON.stringify(o)).toBeNull();
    }
  });
  it("is in the row's menu while the board is on screen, and says why when the app could not take it", async () => {
    expect(takersFor(note()).map((r) => r.words)).toEqual(["Add to the open board"]);
    expect(takersFor(note({ private: true }))).toEqual([]);
    act(() => { sidebarEntries.value = [note()] as never; });
    act(() => render(h(EntryMenu, { m: { e: note(), x: 1, y: 1 }, onClose: () => {}, onSnooze: () => {} }), root));
    call.mockResolvedValueOnce({ output: { ok: false, reason: "This board is view only, so it was not added." } });
    act(() => { [...document.querySelectorAll<HTMLElement>('[role="menuitem"]')].find((r) => r.textContent?.includes("Add to the open board"))?.click(); });
    await settle();
    expect(call.mock.calls[0]?.[2]).toEqual({ pages: [], rows: [{ app: N, id: "n_1", kind: "item", title: "Plan" }] });
    expect(toasts.value.at(-1)?.text).toBe("This board is view only, so it was not added.");
    act(() => takesPages("c", null));
    expect([takersFor(note()), rowTakers.value.size]).toEqual([[], 0]);
  });
});

describe("from the tab's menu", () => {
  const menu = () => [...document.querySelectorAll<HTMLElement>('[role="menu"] [role="menuitem"]')];
  const item = (w: string) => menu().find((r) => r.textContent?.includes(w));
  const open = (e: SbEntry) => act(() => render(h(EntryMenu, { m: { e, x: 1, y: 1 }, onClose: () => {}, onSnooze: () => {} }), root));

  it("offers the view on screen, one row of each kind and two at most, the one in front first", () => {
    expect(takersFor(row()).map((r) => r.words)).toEqual(["Add to the open note"]);
    layout.value = { mode: 3, items: [...layout.value.items, { id: "n2", appId: N, viewId: "main", slot: "pane" }] };
    takesPages("n2", "note"); focusedId.value = "n2";
    expect(takersFor(row()).map((r) => r.item.id)).toEqual(["n2"]);
    layout.value = { mode: 2, items: [{ id: "b", appId: B, viewId: "main", slot: "pane" }] };
    expect(takersFor(row())).toEqual([]);
  });
  it("offers nothing for a private, hidden or empty tab, or a row that is no tab", () => {
    for (const over of [{ private: true }, { redacted: true }, { url: "mini://newtab" }, { url: undefined }, { kind: "chat" }, { appId: N }]) expect(takersFor(row(over as Partial<SbEntry>)), JSON.stringify(over)).toEqual([]);
  });
  it("waits behind More… when the menu is full already", () => {
    const acts = ["a", "b", "c", "d", "e", "f"].map((x) => ({ id: `gone:${x}`, label: `Remove ${x}`, destructive: true }));
    open(row({ actions: [...acts, { id: "mute", label: "Mute Tab" }] }));
    expect(item("Add to the open note")).toBeUndefined();
    act(() => { item("More…")?.click(); });
    expect(item("Add to the open note")).toBeDefined();
  });
  it("keeps the menu within its budget", () => {
    open(row({ actions: [{ id: "pin", label: "Pin tab" }, { id: "mute", label: "Mute Tab" }, { id: "duplicate", label: "Duplicate" }, { id: "copyLink", label: "Copy link" }, { id: "sleep", label: "Put to sleep" }, { id: "splitTab", label: "Open in Split Pane" }] }));
    expect(item("Add to the open note")).toBeDefined();
    expect(menu().length).toBeLessThanOrEqual(MENU_BUDGET);
  });
});
