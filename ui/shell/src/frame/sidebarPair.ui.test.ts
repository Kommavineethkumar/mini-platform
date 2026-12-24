// @vitest-environment happy-dom
// Pair (lab `labs.pair`, state/pair.ts, frame/sidebar/dnd.ts): an app icon dragged onto another app's icon inside the
// sidebar opens the two side by side; a tap on the focused pair member gives it the whole window; a tab dropped on the
// middle of another tab, or on the Agent's icon, splits too. With the lab off the sidebar drag does what it did.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { h, render } from "preact";
import { act } from "preact/test-utils";
import { parseToolbarState } from "@mini/types/toolbar";
import { toolbarStates } from "../state/toolbar";
import { Panes } from "./Panes";
import { landPane } from "./paneSettle";
import { Sidebar } from "./Sidebar";
import { ArcList } from "./sidebar/Arc";
import { columns, type ShellLayout, type ViewItem } from "../state/layout";
import { apps, closeView, dragging, focusedId, layout, openView, sidebarCollapsed, winW } from "../state/store";
import { openApp } from "../state/launcher";
import { labPair, resetLabsForTest } from "../state/labs";
import { pair, pairTarget, pairViews, resetPairForTest, tapPairTab } from "../state/pair";
import { labTalkpoint } from "../state/labSignals";
import { talkTarget } from "../state/talkPointLive";
import { AppSurfaceMenu } from "./AppSurfaceMenu";
import { EntryMenu } from "./sidebar/rows";
import { setTabDrag, tabDrag } from "../state/tabDrag";
import { folded, now, sidebarEntries } from "../state/sidebar";
import type { SbEntry } from "../state/sidebarModel";
import type { ShellApp } from "../api/client";
import { endDrag, externalPaneDrag, externalPaneHover, sbAnnounce, startDrag } from "./sidebar/dnd";
import { sidebarCommand } from "./sidebar/commands";
import { canRestorePairSplit, restorePairCommand } from "./paneCommands";
import { noteFocus } from "./focusReturn";

vi.mock("./sidebar/commands", () => ({ sidebarCommand: vi.fn(async () => null) }));

const BROWSER = "dev.mini.browser", AGENT = "dev.mini.agent";
const app = (id: string, name = id.toUpperCase(), slots = ["pane", "dock"]) => ({ id, enabled: true, scope: { kind: "user" }, manifest: { name, capabilities: [], entry: { ui: "ui/index.html" }, views: [{ id: "main", title: name, slots }] } }) as never;
const item = (appId: string, id = `${appId}1`): ViewItem => ({ id, appId, viewId: "main", slot: "pane" }) as ViewItem;
/** The Agent as it ships: a full chat view and the compact `panel` view (pane or side panel). */
const agentApp = () => ({ id: AGENT, enabled: true, scope: { kind: "user" }, manifest: { name: "Agent", capabilities: [], entry: { ui: "ui/index.html" }, views: [{ id: "main", title: "Agent", slots: ["full-page", "pane"], default: "full-page" }, { id: "panel", title: "Agent", slots: ["pane", "sidebar-panel"], default: "pane" }] } }) as never;
let root: HTMLElement;
let under: Element | null = null;

function mount(l: ShellLayout, focus = l.items[0]?.id ?? null) {
  layout.value = l; focusedId.value = focus;
  root = document.createElement("div"); document.body.appendChild(root);
  act(() => render(h("div", { class: "shell" }, h(Sidebar as never, {}), h("main", { class: "main" }, h(Panes, {}))), root));
  // happy-dom lays nothing out: give the sidebar a right edge so a drag can stay inside it.
  const sb = root.querySelector(".sidebar:not(.sheet)") as HTMLElement;
  sb.getBoundingClientRect = () => ({ left: 0, right: 260, top: 0, bottom: 800, width: 260, height: 800, x: 0, y: 0, toJSON: () => ({}) }) as DOMRect;
}
beforeEach(() => {
  vi.stubGlobal("fetch", vi.fn(() => new Promise(() => {})));
  under = null;
  (document as unknown as { elementsFromPoint: () => Element[] }).elementsFromPoint = () => (under ? [under] : []);
  winW.value = 1600; sidebarCollapsed.value = false;
  apps.value = [app("a"), app("b"), app("c"), app(BROWSER, "Browser"), agentApp()];
  resetLabsForTest(); resetPairForTest();
});
afterEach(() => {
  if (root) {
    // Finish any outstanding motion before happy-dom tears down the document.
    for (const pane of root.querySelectorAll<HTMLElement>("section.pane[data-pane]")) landPane(pane);
    act(() => render(null, root)); root.remove();
  }
  endDrag(); setTabDrag(null);
  for (const i of [...layout.value.items]) closeView(i.id);
  apps.value = []; layout.value = { mode: 1, items: [] }; focusedId.value = null; dragging.value = null;
  externalPaneDrag.value = null; externalPaneHover.value = null;
  sidebarEntries.value = []; toolbarStates.value = {};
  resetLabsForTest(); resetPairForTest(); labTalkpoint.value = false;
  vi.restoreAllMocks(); vi.unstubAllGlobals(); vi.clearAllMocks();
});

const btn = (id: string) => root.querySelector(`.sidebar .app-btn[data-app-id="${id}"]`) as HTMLElement;
const ptr = (el: EventTarget, type: string, x: number, y = 200, pointerId = 1) => act(() => { el.dispatchEvent(new PointerEvent(type, { bubbles: true, clientX: x, clientY: y, pointerId, button: 0 })); });
/** The app at `i` in `apps`, as the sidebar button that opens it passes it. */
const appAt = (i: number) => apps.value[i] as ShellApp;
const cols = () => columns(layout.value).map((c) => c.appId);
const visible = () => columns(layout.value).slice(0, layout.value.mode).map((c) => c.appId);
/** Press `from`'s icon and hold it, still inside the sidebar, over `over`'s icon. */
function holdOver(from: string, over: string) {
  expect(btn(from), `app button ${from}`).not.toBeNull();
  ptr(btn(from), "pointerdown", 40, 200);
  ptr(window, "pointermove", 44, 240);
  under = btn(over); ptr(window, "pointermove", 46, 260);
}
const release = () => ptr(window, "pointerup", 46, 260);
/** A click right after the drag, as a browser sends one: it must not also open the app. */
const clickAfter = (id: string) => act(() => { btn(id).dispatchEvent(new MouseEvent("click", { bubbles: true, cancelable: true })); });

describe("icon onto icon", () => {
  it("with the lab off, a drag inside the sidebar shows nothing and changes nothing", () => {
    mount({ mode: 1, items: [item("a")] } as ShellLayout);
    const before = layout.value;
    holdOver("a", "b");
    expect(pairTarget.value).toBeNull();
    expect(btn("b").hasAttribute("data-pair-target")).toBe(false);
    expect(externalPaneDrag.value).toBeNull();
    release();
    clickAfter("a");
    expect(layout.value).toBe(before);
    expect(pair.value).toBeNull();
  });

  it("lights the icon under the drag, says so, and opens the two side by side on release", async () => {
    labPair.value = true;
    mount({ mode: 1, items: [item("c")] } as ShellLayout);
    holdOver("a", "b");
    expect(pairTarget.value).toBe("b");
    expect(btn("b").hasAttribute("data-pair-target")).toBe(true);
    await Promise.resolve();
    expect(sbAnnounce.value).toBe("Split with B");
    // Back over the dragged icon itself: no target.
    under = btn("a"); ptr(window, "pointermove", 46, 250);
    expect(pairTarget.value).toBeNull();
    under = btn("b"); ptr(window, "pointermove", 46, 260);
    release();
    clickAfter("a");
    expect(layout.value.mode).toBe(2);
    expect(visible()).toEqual(["a", "b"]);
    // The pane that was open stays open, out of sight.
    expect(cols()).toContain("c");
    expect(pairTarget.value).toBeNull();
    expect(btn("b").hasAttribute("data-pair-target")).toBe(false);
    expect(pair.value).not.toBeNull();
    await Promise.resolve();
    expect(sbAnnounce.value).toBe("A and B side by side.");
  });

  it("reuses panes that are already open instead of opening the apps again", () => {
    labPair.value = true;
    mount({ mode: 2, items: [item("b"), item("a")] } as ShellLayout);
    holdOver("a", "b");
    release();
    expect(layout.value.mode).toBe(2);
    expect(columns(layout.value).map((c) => c.id)).toEqual(["a1", "b1"]);
    expect(layout.value.items).toHaveLength(2);
  });

  it("Escape cancels: no target, no change", () => {
    labPair.value = true;
    mount({ mode: 1, items: [item("c")] } as ShellLayout);
    const before = layout.value;
    holdOver("a", "b");
    act(() => { window.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true, cancelable: true })); });
    expect(pairTarget.value).toBeNull();
    release();
    expect(layout.value).toBe(before);
    expect(pair.value).toBeNull();
  });

  it("pointercancel cancels too", () => {
    labPair.value = true;
    mount({ mode: 1, items: [item("c")] } as ShellLayout);
    const before = layout.value;
    holdOver("a", "b");
    ptr(window, "pointercancel", 46, 260);
    expect(pairTarget.value).toBeNull();
    release();
    expect(layout.value).toBe(before);
  });

  it("keeps the gesture until the pointer that started it releases", () => {
    labPair.value = true;
    mount({ mode: 1, items: [item("c")] } as ShellLayout);
    holdOver("a", "b");
    under = btn("c");
    ptr(btn("b"), "pointerdown", 40, 180, 2);
    ptr(window, "pointermove", 45, 250, 2);
    ptr(window, "pointercancel", 45, 250, 2);
    ptr(window, "pointerup", 45, 250, 2);
    const wasStillDragging = pairTarget.value;
    const wasStillSolo = layout.value.mode;
    under = btn("b");
    release();
    expect(wasStillDragging).toBe("b");
    expect(wasStillSolo).toBe(1);
    expect(visible()).toEqual(["a", "b"]);
  });

  it("does not open the last highlighted pair if the pointer releases off it", () => {
    labPair.value = true;
    mount({ mode: 1, items: [item("c")] } as ShellLayout);
    holdOver("a", "b");
    const before = layout.value;
    under = null;
    release();
    clickAfter("a");
    expect(layout.value).toBe(before);
    expect(pairTarget.value).toBeNull();
    expect(pair.value).toBeNull();
  });

  it("clears the drag when the window loses focus and accepts the next one", () => {
    labPair.value = true;
    mount({ mode: 1, items: [item("c")] } as ShellLayout);
    holdOver("a", "b");
    act(() => { window.dispatchEvent(new Event("blur")); });
    const targetAfterBlur = pairTarget.value;
    release();
    const modeAfterRelease = layout.value.mode;
    holdOver("a", "b");
    release();
    expect(targetAfterBlur).toBeNull();
    expect(modeAfterRelease).toBe(1);
    expect(visible()).toEqual(["a", "b"]);
  });

  it("refuses an app that cannot be a column", () => {
    labPair.value = true;
    apps.value = [...apps.value, app("w", "W", ["dock"])];
    mount({ mode: 1, items: [item("c")] } as ShellLayout);
    holdOver("a", "w");
    expect(pairTarget.value).toBeNull();
  });
});

describe("tap to go full screen", () => {
  function paired() {
    labPair.value = true;
    mount({ mode: 1, items: [item("c")] } as ShellLayout);
    holdOver("a", "b");
    release();
    expect(visible()).toEqual(["a", "b"]);
    return pair.value as NonNullable<typeof pair.value>; // the two new views' ids
  }

  it("the focused pair member's icon gives it the whole window, and the pair is kept", () => {
    const p = paired();
    focusedId.value = p.right;
    act(() => openApp(appAt(1)));
    expect(layout.value.mode).toBe(1);
    expect(visible()).toEqual(["b"]);
    expect(columns(layout.value)[1]?.id).toBe(p.left);
    expect(pair.value).toEqual(p);
    // The other member's icon brings that one to the front.
    act(() => openApp(appAt(0)));
    expect(layout.value.mode).toBe(1);
    expect(visible()).toEqual(["a"]);
    // Restore Pair split puts both back, in their places.
    act(() => restorePairCommand());
    expect(layout.value.mode).toBe(2);
    expect(visible()).toEqual(["a", "b"]);
  });

  it("the other member's icon only focuses it", () => {
    const p = paired();
    focusedId.value = p.left;
    act(() => openApp(appAt(1)));
    expect(layout.value.mode).toBe(2);
    expect(visible()).toEqual(["a", "b"]);
    expect(focusedId.value).toBe(p.right);
  });

  it("dragging again brings the split back", () => {
    const p = paired();
    focusedId.value = p.left;
    act(() => openApp(appAt(0)));
    expect(layout.value.mode).toBe(1);
    holdOver("a", "b");
    release();
    expect(layout.value.mode).toBe(2);
    expect(visible()).toEqual(["a", "b"]);
    expect(layout.value.items.filter((i) => i.appId === "a")).toHaveLength(1);
  });

  it("forgets the pair when one of them closes, and taps go back to plain focus", () => {
    const p = paired();
    closeView(p.right);
    expect(pair.value).toBeNull();
    focusedId.value = p.left;
    const before = layout.value;
    act(() => openApp(appAt(0)));
    expect(layout.value).toBe(before);
  });

  it("forgets the pair when the layout changes some other way", () => {
    paired();
    act(() => openApp(appAt(2))); // focus the hidden C: no change of shape
    layout.value = { ...layout.value, mode: 3 };
    expect(pair.value).toBeNull();
  });

  it("with the lab off, a tap is today's focus even on a remembered pair", () => {
    const p = paired();
    labPair.value = false;
    focusedId.value = p.left;
    act(() => openApp(appAt(0)));
    expect(layout.value.mode).toBe(2);
  });
});

describe("a tab onto the Agent", () => {
  const tab = { appId: BROWSER, tabId: "t1", url: "https://example.test/a", title: "Example", sourceInstance: "br1" };
  function dragOn(el: Element, type: "dragover" | "drop") {
    const ev = new Event(`on${type}` in el ? type : type === "drop" ? "Drop" : "DragOver", { bubbles: true, cancelable: true }) as DragEvent;
    Object.defineProperty(ev, "dataTransfer", { value: { dropEffect: "", effectAllowed: "move", setData() {}, getData: () => "" } });
    act(() => { el.dispatchEvent(ev); });
    return ev;
  }

  it("opens the Agent beside the tab's Browser pane, with the page attached and nothing sent", () => {
    labPair.value = true;
    mount({ mode: 1, items: [item(BROWSER, "br1")] } as ShellLayout);
    setTabDrag(tab);
    expect(dragOn(btn(AGENT), "dragover").defaultPrevented).toBe(true);
    expect(btn(AGENT).hasAttribute("data-pair-target")).toBe(true);
    dragOn(btn(AGENT), "drop");
    expect(layout.value.mode).toBe(2);
    expect(visible()).toEqual([BROWSER, AGENT]);
    const agent = columns(layout.value)[1];
    expect(agent?.params).toEqual({ page: { url: "https://example.test/a", title: "Example" }, source: "pair" });
    expect(agent?.params).not.toHaveProperty("send");
    expect(agent?.params).not.toHaveProperty("prompt");
    expect(columns(layout.value)[0]?.id).toBe("br1");
    expect(tabDrag.value).toBeNull();
    expect(pairTarget.value).toBeNull();
  });

  it("a sidebar tab row's drag shows that tab in its pane and reuses an open Agent", () => {
    labPair.value = true;
    mount({ mode: 2, items: [item(BROWSER, "br1"), item(AGENT, "ag1")] } as ShellLayout);
    const ev = { dataTransfer: { setData() {} } } as unknown as DragEvent;
    const row: SbEntry = { id: "t1", appId: BROWSER, kind: "tab", title: "Example", url: tab.url, ownerInstance: "br1" };
    act(() => startDrag(row, ev)); // as a row's dragstart does
    dragOn(btn(AGENT), "drop");
    expect(layout.value.items.filter((i) => i.appId === AGENT)).toHaveLength(1);
    expect(visible()).toEqual([BROWSER, AGENT]);
    expect(layout.value.items.find((i) => i.id === "ag1")?.params).toEqual({ page: { url: tab.url, title: "Example" }, source: "pair" });
    expect(sidebarCommand).toHaveBeenCalledWith(expect.objectContaining({ id: "t1" }), "activate");
  });

  it("with the lab off the Agent's icon takes no tab", () => {
    mount({ mode: 1, items: [item(BROWSER, "br1")] } as ShellLayout);
    setTabDrag(tab);
    expect(dragOn(btn(AGENT), "dragover").defaultPrevented).toBe(false);
    dragOn(btn(AGENT), "drop");
    expect(layout.value.mode).toBe(1);
    expect(layout.value.items).toHaveLength(1);
  });

  it("only the Agent's icon takes a tab", () => {
    labPair.value = true;
    mount({ mode: 1, items: [item(BROWSER, "br1")] } as ShellLayout);
    setTabDrag(tab);
    expect(dragOn(btn("a"), "dragover").defaultPrevented).toBe(false);
  });
});

describe("tab onto tab", () => {
  const PASCAL: Record<string, string> = { dragstart: "DragStart", dragover: "DragOver", drop: "Drop" };
  const tabRow = (id: string, order: number, owner = "br1"): SbEntry => ({ appId: BROWSER, id, kind: "tab", title: id, url: `https://${id}.test/`, order, ownerInstance: owner, lastActiveAt: now.value });
  const rowEl = (id: string) => root.querySelector(`.sb-item[data-entry="${BROWSER}\u001f${id}"]`) as HTMLElement;
  function drag(type: string, el: HTMLElement, clientY = 0) {
    el.getBoundingClientRect = () => ({ top: 0, height: 30, bottom: 30, left: 0, right: 200, width: 200, x: 0, y: 0, toJSON: () => ({}) }) as DOMRect;
    const ev = new Event(`on${type}` in el ? type : (PASCAL[type] ?? type), { bubbles: true, cancelable: true }) as DragEvent;
    Object.defineProperty(ev, "clientY", { value: clientY });
    Object.defineProperty(ev, "dataTransfer", { value: { setData() {}, getData: () => "", effectAllowed: "", dropEffect: "" } });
    act(() => { el.dispatchEvent(ev); });
    return ev;
  }
  function mountRows(l: ShellLayout, rows: SbEntry[]) {
    layout.value = l; focusedId.value = l.items[0]?.id ?? null;
    folded.value = new Set(); now.value = Date.now();
    sidebarEntries.value = rows;
    root = document.createElement("div"); document.body.appendChild(root);
    act(() => render(h(ArcList, { onMenu: vi.fn() }), root));
  }

  it("the middle of another tab's row splits the two tabs into two Browser panes, adopting the dragged tab", () => {
    labPair.value = true;
    mountRows({ mode: 1, items: [item(BROWSER, "br1")] } as ShellLayout, [tabRow("A", 0), tabRow("B", 1)]);
    drag("dragstart", rowEl("A"));
    expect(drag("dragover", rowEl("B"), 15).defaultPrevented).toBe(true);
    expect(rowEl("B").dataset.drop).toBe("into");
    drag("drop", rowEl("B"), 15);
    expect(layout.value.mode).toBe(2);
    const [left, right] = columns(layout.value);
    expect(left?.appId).toBe(BROWSER);
    expect(left?.params).toEqual({ tabId: "A", adoptFrom: "br1", moveTab: true });
    expect(right?.id).toBe("br1");
    expect(sidebarCommand).toHaveBeenCalledWith(expect.objectContaining({ id: "B" }), "activate");
    expect(sidebarCommand).not.toHaveBeenCalledWith(expect.anything(), "move", expect.anything());
  });

  it.each(["closed", "moved", "redacted"])("does not split with a dragged tab that became %s", (change) => {
    labPair.value = true;
    const a = tabRow("A", 0), b = tabRow("B", 1);
    mountRows({ mode: 1, items: [item(BROWSER, "br1")] } as ShellLayout, [a, b]);
    drag("dragstart", rowEl("A"));
    act(() => {
      const rows = change === "closed" ? [] : [{ ...a, ...(change === "moved" ? { ownerInstance: "br2" } : { redacted: true }) }];
      sidebarEntries.value = [...rows, b];
    });
    if (change === "closed") expect(rowEl("A")).toBeNull();
    drag("drop", rowEl("B"), 15);
    expect(layout.value.mode).toBe(1);
    expect(pair.value).toBeNull();
    expect(sidebarCommand).not.toHaveBeenCalled();
  });

  it("uses a renamed target without changing the Pair attachment", () => {
    labPair.value = true;
    const a = tabRow("A", 0), b = tabRow("B", 1);
    mountRows({ mode: 1, items: [item(BROWSER, "br1")] } as ShellLayout, [a, b]);
    drag("dragstart", rowEl("A"));
    act(() => { sidebarEntries.value = [a, { ...b, title: "B renamed" }]; });
    drag("drop", rowEl("B"), 15);
    expect(layout.value.mode).toBe(2);
    expect(columns(layout.value)[0]?.params).toEqual({ tabId: "A", adoptFrom: "br1", moveTab: true });
    expect(sidebarCommand).toHaveBeenCalledWith(expect.objectContaining({ id: "B", title: "B renamed" }), "activate");
  });

  it("clears hover without splitting when the hovered target changes owner before drop", () => {
    labPair.value = true;
    const a = tabRow("A", 0), b = tabRow("B", 1);
    const setup = { mode: 3, items: [item(BROWSER, "br1"), item("c"), item(BROWSER, "br2")] } as ShellLayout;
    mountRows(setup, [a, b]);
    drag("dragstart", rowEl("A"));
    expect(drag("dragover", rowEl("B"), 15).defaultPrevented).toBe(true);
    expect(rowEl("B").dataset.drop).toBe("into");
    act(() => { sidebarEntries.value = [a, { ...b, ownerInstance: "br2" }]; });
    drag("drop", rowEl("B"), 15);
    expect(rowEl("B").dataset.drop).toBeUndefined();
    expect(dragging.value).toBeNull();
    expect(tabDrag.value).toBeNull();
    expect(sidebarCommand).not.toHaveBeenCalled();
    expect(layout.value).toBe(setup);
    expect(pair.value).toBeNull();
  });

  it("tabs already in two Browser panes keep their panes", () => {
    labPair.value = true;
    mountRows({ mode: 3, items: [item(BROWSER, "br1"), item("c"), item(BROWSER, "br2")] } as ShellLayout, [tabRow("A", 0, "br2"), tabRow("B", 1, "br1")]);
    drag("dragstart", rowEl("A"));
    drag("drop", rowEl("B"), 15);
    expect(layout.value.mode).toBe(2);
    expect(columns(layout.value).slice(0, 2).map((c) => c.id)).toEqual(["br2", "br1"]);
    expect(layout.value.items).toHaveLength(3);
  });

  it("the edges of the row still reorder", () => {
    labPair.value = true;
    mountRows({ mode: 1, items: [item(BROWSER, "br1")] } as ShellLayout, [tabRow("A", 0), tabRow("B", 1), tabRow("C", 2)]);
    drag("dragstart", rowEl("A"));
    drag("dragover", rowEl("C"), 28);
    expect(rowEl("C").dataset.drop).toBe("after");
    drag("drop", rowEl("C"), 28);
    expect(sidebarCommand).toHaveBeenCalledWith(expect.objectContaining({ id: "A" }), "move", { order: 2 });
    expect(layout.value.mode).toBe(1);
  });

  it("with the lab off the middle of a row reorders as before", () => {
    mountRows({ mode: 1, items: [item(BROWSER, "br1")] } as ShellLayout, [tabRow("A", 0), tabRow("B", 1), tabRow("C", 2)]);
    drag("dragstart", rowEl("A"));
    drag("dragover", rowEl("C"), 15);
    expect(rowEl("C").dataset.drop).not.toBe("into");
    drag("drop", rowEl("C"), 15);
    expect(layout.value.mode).toBe(1);
    expect(layout.value.items).toHaveLength(1);
  });
});

describe("tap the tab in front", () => {
  const tabRow = (id: string, owner: string, active = true): SbEntry => ({ appId: BROWSER, id, kind: "tab", title: id, url: `https://${id}.test/`, ownerInstance: owner, state: { active }, lastActiveAt: now.value });
  const rowBtn = (id: string) => root.querySelector(`.sb-item[data-entry="${BROWSER}\u001f${id}"] .sb-r`) as HTMLElement;
  function fixtureToolbar(raw: unknown) {
    const parsed = parseToolbarState(raw);
    if (parsed === null) throw new Error("invalid Pair toolbar fixture");
    return parsed;
  }
  async function pairedTabs() {
    // An earlier icon drag's guard eats the click that follows a drag until its timer runs: let it run.
    await new Promise((r) => setTimeout(r, 0));
    labPair.value = true;
    layout.value = { mode: 2, items: [item(BROWSER, "br1"), item(BROWSER, "br2")] } as ShellLayout;
    pairViews(item(BROWSER, "br1"), item(BROWSER, "br2"), { focus: "br2" });
    folded.value = new Set(); now.value = Date.now();
    sidebarEntries.value = [tabRow("A", "br1"), tabRow("B", "br2"), tabRow("C", "br2", false)];
    root = document.createElement("div"); document.body.appendChild(root);
    act(() => render(h(ArcList, { onMenu: vi.fn() }), root));
  }

  it("the tab the focused pane shows gives that pane the whole window; the other's tab brings it back to the front", async () => {
    await pairedTabs();
    act(() => { rowBtn("B").click(); });
    expect(layout.value.mode).toBe(1);
    expect(columns(layout.value)[0]?.id).toBe("br2");
    expect(sidebarCommand).not.toHaveBeenCalledWith(expect.objectContaining({ id: "B" }), "activate");
    // In one pane, a tab of the pane out of sight brings that pane to the front, and still shows the tab there.
    act(() => { rowBtn("A").click(); });
    expect(layout.value.mode).toBe(1);
    expect(columns(layout.value)[0]?.id).toBe("br1");
    expect(focusedId.value).toBe("br1");
    expect(sidebarCommand).toHaveBeenCalledWith(expect.objectContaining({ id: "A" }), "activate");
    expect(pair.value).toEqual({ left: "br1", right: "br2" });
  });

  it("uses the focused pane's toolbar when the other Browser view published the sidebar last", async () => {
    await pairedTabs();
    // br2 shows C, but the snapshot from the other view still says B is active.
    toolbarStates.value = { br2: fixtureToolbar({ v: 1, tabId: "C" }) };
    act(() => { rowBtn("B").click(); });
    expect(layout.value.mode).toBe(2);
    expect(sidebarCommand).toHaveBeenCalledWith(expect.objectContaining({ id: "B" }), "activate");
    act(() => { rowBtn("C").click(); });
    expect(layout.value.mode).toBe(1);
    expect(columns(layout.value)[0]?.id).toBe("br2");
    expect(sidebarCommand).not.toHaveBeenCalledWith(expect.objectContaining({ id: "C" }), "activate");
  });

  it("does not use a matching toolbar id for another pane, a redacted row or a private row", async () => {
    await pairedTabs();
    toolbarStates.value = { br2: fixtureToolbar({ v: 1, tabId: "C" }) };
    expect(tapPairTab(tabRow("C", "br1", false))).toBeNull();
    expect(tapPairTab({ ...tabRow("C", "br2", false), redacted: true })).toBeNull();
    expect(tapPairTab({ ...tabRow("C", "br2", false), private: true })).toBeNull();
    expect(layout.value.mode).toBe(2);
  });

  it("does not infer a private tab's activity from its toolbar", async () => {
    await pairedTabs();
    toolbarStates.value = { br2: fixtureToolbar({ v: 1, tabId: "C", private: true }) };
    act(() => { rowBtn("C").click(); });
    expect(layout.value.mode).toBe(2);
    expect(sidebarCommand).toHaveBeenCalledWith(expect.objectContaining({ id: "C" }), "activate");
  });

  it("activates a stale active row instead of hiding the other pane when the front tab is private", async () => {
    await pairedTabs();
    toolbarStates.value = { br2: fixtureToolbar({ v: 1, tabId: "private-new", private: true }) };
    act(() => { rowBtn("B").click(); });
    expect(layout.value.mode).toBe(2);
    expect(sidebarCommand).toHaveBeenCalledTimes(1);
    expect(sidebarCommand).toHaveBeenCalledWith(expect.objectContaining({ id: "B", ownerInstance: "br2" }), "activate");
    expect(pair.value).toEqual({ left: "br1", right: "br2" });
  });

  it("restores both owners in their original order after solo and switching to the hidden pane", async () => {
    await pairedTabs();
    toolbarStates.value = { br1: fixtureToolbar({ v: 1, tabId: "A" }), br2: fixtureToolbar({ v: 1, tabId: "C" }) };
    act(() => { rowBtn("C").click(); });
    expect(layout.value.mode).toBe(1);
    expect(focusedId.value).toBe("br2");
    act(() => { rowBtn("A").click(); });
    expect(layout.value.mode).toBe(1);
    expect(focusedId.value).toBe("br1");
    expect(sidebarCommand).toHaveBeenCalledTimes(1);
    expect(sidebarCommand).toHaveBeenCalledWith(expect.objectContaining({ id: "A", ownerInstance: "br1" }), "activate");
    act(() => { restorePairCommand(); });
    expect(layout.value.mode).toBe(2);
    expect(columns(layout.value).map((c) => c.id)).toEqual(["br1", "br2"]);
    expect(focusedId.value).toBe("br1");
    expect(sidebarCommand).toHaveBeenCalledTimes(1);
  });

  it.each(["still owns focus", "focus moved outside", "right pane closed"] as const)("waits for keyboard Pair restore only while current (%s)", async (change) => {
    await pairedTabs();
    toolbarStates.value = { br1: fixtureToolbar({ v: 1, tabId: "A" }), br2: fixtureToolbar({ v: 1, tabId: "C" }) };
    act(() => { rowBtn("C").click(); rowBtn("A").click(); });
    expect(canRestorePairSplit()).toBe(true);
    expect(focusedId.value).toBe("br1");
    const invokeCount = vi.mocked(sidebarCommand).mock.calls.length;
    const pending: FrameRequestCallback[] = [];
    const restore = document.createElement("button");
    restore.textContent = "Restore Pair split";
    restore.addEventListener("keydown", e => { if (e.key === "Enter") restorePairCommand(); });
    const outside = document.createElement("button");
    outside.textContent = "Newer keyboard control";
    root.append(restore, outside);
    const frame = document.createElement("iframe");
    frame.srcdoc = "<!doctype html><title>Empty fixture frame</title>";
    frame.dataset.item = "br1";
    const raf = vi.spyOn(window, "requestAnimationFrame").mockImplementation(fn => pending.push(fn));
    const step = () => act(() => { for (const fn of pending.splice(0)) fn(Date.now()); });
    try {
      restore.focus();
      act(() => { restore.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", bubbles: true })); });
      expect(columns(layout.value).map(i => i.id)).toEqual(["br1", "br2"]);
      expect(focusedId.value).toBe("br1");
      expect(pair.value).toEqual({ left: "br1", right: "br2" });
      expect(pending.length).toBeGreaterThan(0);
      step(); // The first paint cannot find the frame yet.
      expect(document.activeElement).toBe(restore);
      if (change === "focus moved outside") outside.focus();
      if (change === "right pane closed") {
        act(() => closeView("br2"));
        expect(pair.value).toBeNull();
      }
      root.append(frame);
      step();
      expect(document.activeElement).toBe(change === "still owns focus" ? frame : change === "right pane closed" ? restore : outside);
      expect(sidebarEntries.value.filter(e => e.id === "A" || e.id === "C").map(e => e.ownerInstance)).toEqual(["br1", "br2"]);
      expect(sidebarCommand).toHaveBeenCalledTimes(invokeCount);
    } finally {
      raf.mockRestore();
      frame.remove(); restore.remove(); outside.remove();
    }
  });

  it("allows the closing command palette to hand focus back before the restored frame arrives", async () => {
    await pairedTabs();
    toolbarStates.value = { br2: fixtureToolbar({ v: 1, tabId: "C" }) };
    act(() => rowBtn("C").click());
    expect(canRestorePairSplit()).toBe(true);
    const launcher = document.createElement("button");
    const palette = document.createElement("div");
    palette.className = "palette"; palette.setAttribute("aria-modal", "true");
    const field = document.createElement("input");
    palette.append(field);
    const frame = document.createElement("iframe");
    frame.srcdoc = "<!doctype html><title>Empty fixture frame</title>";
    frame.dataset.item = "br2";
    root.append(launcher, palette);
    const pending: FrameRequestCallback[] = [];
    const raf = vi.spyOn(window, "requestAnimationFrame").mockImplementation(fn => pending.push(fn));
    try {
      launcher.focus(); noteFocus(launcher);
      field.focus();
      act(() => restorePairCommand());
      act(() => { for (const fn of pending.splice(0)) fn(Date.now()); });
      expect(document.activeElement).toBe(field);
      palette.remove(); launcher.focus();
      root.append(frame);
      act(() => { for (const fn of pending.splice(0)) fn(Date.now()); });
      expect(document.activeElement).toBe(frame);
      expect(columns(layout.value).map(i => i.id)).toEqual(["br1", "br2"]);
      expect(sidebarCommand).not.toHaveBeenCalled();
    } finally { raf.mockRestore(); launcher.remove(); palette.remove(); frame.remove(); }
  });

  it("another tab of the focused pane, or the other pane's tab in the split, is today's activate", async () => {
    await pairedTabs();
    act(() => { rowBtn("C").click(); });
    act(() => { rowBtn("A").click(); });
    expect(layout.value.mode).toBe(2);
    expect(sidebarCommand).toHaveBeenCalledWith(expect.objectContaining({ id: "C" }), "activate");
    expect(sidebarCommand).toHaveBeenCalledWith(expect.objectContaining({ id: "A" }), "activate");
  });

  it("with the lab off, the tab in front is only activated", async () => {
    await pairedTabs();
    labPair.value = false;
    toolbarStates.value = { br2: fixtureToolbar({ v: 1, tabId: "B" }) };
    act(() => { rowBtn("B").click(); });
    expect(layout.value.mode).toBe(2);
    expect(sidebarCommand).toHaveBeenCalledWith(expect.objectContaining({ id: "B" }), "activate");
  });
});

describe("Pair from the keyboard: the menus", () => {
  const menuItem = (text: string) => [...document.querySelectorAll<HTMLElement>("[role=menuitem], button")].find((b) => b.textContent?.trim() === text);
  function menu(a: ShellApp) {
    root = document.createElement("div"); document.body.appendChild(root);
    const onClose = vi.fn();
    act(() => render(h(AppSurfaceMenu, { a, x: 10, y: 10, onClose }), root));
    return onClose;
  }

  it("an app's menu offers the apps open now, side by side, and opens the pair", () => {
    labPair.value = true;
    layout.value = { mode: 1, items: [item("b"), item("c")] } as ShellLayout; focusedId.value = "b1";
    menu(appAt(0));
    expect(document.body.textContent).toContain("Side by side with");
    expect(menuItem("B")).toBeTruthy();
    expect(menuItem("C")).toBeTruthy();
    expect(menuItem("A")).toBeUndefined();
    act(() => { menuItem("C")?.click(); });
    expect(visible()).toEqual(["a", "c"]);
    expect(pair.value).not.toBeNull();
  });

  it("a pair member's menu fills the window, then restores the split", () => {
    labPair.value = true;
    layout.value = { mode: 2, items: [item("a"), item("b")] } as ShellLayout; focusedId.value = "a1";
    pairViews(item("a"), item("b"), { focus: "a1" });
    menu(appAt(1));
    act(() => { menuItem("Fill the window")?.click(); });
    expect(visible()).toEqual(["b"]);
    act(() => render(null, root)); root.remove();
    menu(appAt(1));
    expect(menuItem("Fill the window")).toBeUndefined();
    act(() => { menuItem("Restore Pair split")?.click(); });
    expect(visible()).toEqual(["a", "b"]);
  });

  it("with the lab off the menu is as it was", () => {
    layout.value = { mode: 1, items: [item("b")] } as ShellLayout;
    menu(appAt(0));
    expect(document.body.textContent).not.toContain("Side by side with");
  });

  const pairMenuTab = (id: string, ownerInstance: string, active: boolean): SbEntry => ({ appId: BROWSER, id, kind: "tab", title: id, ownerInstance, state: { active } });
  function pairMenuToolbar(raw: unknown) {
    const parsed = parseToolbarState(raw);
    if (!parsed) throw new Error("Invalid Pair menu fixture toolbar");
    return parsed;
  }
  function tabMenu(rows: SbEntry[], toolbar: unknown) {
    labPair.value = true;
    layout.value = { mode: 2, items: [item(BROWSER, "br1"), item(BROWSER, "br2")] } as ShellLayout;
    focusedId.value = "br2";
    const a = { ...pairMenuTab("A", "br1", true), url: "https://a.test/" };
    sidebarEntries.value = [a, ...rows];
    toolbarStates.value = { br2: pairMenuToolbar(toolbar) };
    root = document.createElement("div"); document.body.appendChild(root);
    const onClose = vi.fn();
    act(() => render(h(EntryMenu, { m: { e: a, x: 0, y: 0 }, onClose, onSnooze: vi.fn() }), root));
    return onClose;
  }

  it("the tab menu splits with the focused Browser pane's shown tab, not a stale sidebar active bit", () => {
    const onClose = tabMenu([pairMenuTab("B", "br2", true), pairMenuTab("C", "br2", false)], { v: 1, tabId: "C" });
    expect(document.body.textContent).toContain("Split with C");
    expect(menuItem("Split with B")).toBeUndefined();
    // The same source tab can publish a new title while its menu is open.
    act(() => { sidebarEntries.value = sidebarEntries.value.map((e) => e.id === "A" ? { ...e, title: "A updated" } : e); });
    act(() => { menuItem("Split with C")?.click(); });
    expect(onClose).toHaveBeenCalledTimes(1);
    expect(columns(layout.value).map((c) => c.id)).toEqual(["br1", "br2"]);
    expect(layout.value.items).toHaveLength(2);
    expect(sidebarCommand).toHaveBeenCalledTimes(2);
    expect(sidebarCommand).toHaveBeenCalledWith(expect.objectContaining({ id: "C", ownerInstance: "br2" }), "activate");
    expect(sidebarCommand).toHaveBeenCalledWith(expect.objectContaining({ id: "A", ownerInstance: "br1", title: "A updated" }), "activate");
  });

  it.each([
    ["has no tab", { v: 1, tabId: null }],
    ["names a tab that only belongs to another pane", { v: 1, tabId: "C" }],
    ["withholds its tab identity", { v: 1, private: true }],
  ])("the tab menu offers no split when the focused toolbar %s", (_label, toolbar) => {
    tabMenu([pairMenuTab("B", "br2", true), pairMenuTab("C", "br1", true)], toolbar);
    expect(menuItem("Open")).toBeTruthy();
    expect(document.body.textContent).not.toContain("Split with");
    expect(sidebarCommand).not.toHaveBeenCalled();
  });

  it.each(["private", "redacted"] as const)("the tab menu excludes a %s target even with a matching active bit", (marker) => {
    tabMenu([{ ...pairMenuTab("B", "br2", true), [marker]: true }], { v: 1 });
    expect(menuItem("Open")).toBeTruthy();
    expect(document.body.textContent).not.toContain("Split with");
    expect(sidebarCommand).not.toHaveBeenCalled();
  });

  it("a stale menu action does not retarget, and the open menu updates to the actual new tab", () => {
    const onClose = tabMenu([pairMenuTab("B", "br2", true), pairMenuTab("C", "br2", false)], { v: 1, tabId: "B" });
    const stale = menuItem("Split with B");
    expect(stale).toBeTruthy();
    act(() => {
      toolbarStates.value = { br2: pairMenuToolbar({ v: 1, tabId: "C" }) };
      stale?.click();
    });
    expect(onClose).not.toHaveBeenCalled();
    expect(sidebarCommand).not.toHaveBeenCalled();
    expect(menuItem("Split with B")).toBeUndefined();
    expect(menuItem("Split with C")).toBeTruthy();
  });

  it.each(["closed", "moved", "private", "redacted", "navigated", "lab off"])("Ask the Agent does not attach a stale page after %s", (change) => {
    const onClose = tabMenu([], { v: 1 });
    const ask = menuItem("Ask the Agent beside it");
    expect(ask).toBeTruthy();
    const before = layout.value;
    act(() => {
      if (change === "lab off") labPair.value = false;
      else if (change === "closed") sidebarEntries.value = [];
      else sidebarEntries.value = sidebarEntries.value.map((e) =>
        change === "moved" ? { ...e, ownerInstance: "br2" }
          : change === "navigated" ? { ...e, url: "https://different.test/" }
          : { ...e, [change]: true });
      ask?.click();
    });
    expect(onClose).not.toHaveBeenCalled();
    expect(layout.value).toBe(before);
    expect(sidebarCommand).not.toHaveBeenCalled();
    expect(menuItem("Ask the Agent beside it")).toBeUndefined();
  });

  it("Ask the Agent attaches the refreshed title for the same page", () => {
    const onClose = tabMenu([], { v: 1 });
    act(() => {
      sidebarEntries.value = sidebarEntries.value.map((e) => ({ ...e, title: "A updated" }));
      menuItem("Ask the Agent beside it")?.click();
    });
    expect(onClose).toHaveBeenCalledTimes(1);
    expect(columns(layout.value)[1]?.params).toEqual({ page: { url: "https://a.test/", title: "A updated" }, source: "pair" });
    expect(sidebarCommand).toHaveBeenCalledWith(expect.objectContaining({ id: "A", title: "A updated" }), "activate");
  });

  it("a tab's menu splits it with the tab in front and hands it to the Agent; never a private tab", () => {
    labPair.value = true;
    layout.value = { mode: 1, items: [item(BROWSER, "br1")] } as ShellLayout; focusedId.value = "br1";
    const front: SbEntry = { appId: BROWSER, id: "F", kind: "tab", title: "Front", url: "https://f.test/", ownerInstance: "br1", state: { active: true } };
    const other: SbEntry = { appId: BROWSER, id: "O", kind: "tab", title: "Other", url: "https://o.test/", ownerInstance: "br1" };
    sidebarEntries.value = [front, other];
    root = document.createElement("div"); document.body.appendChild(root);
    act(() => render(h(EntryMenu, { m: { e: other, x: 0, y: 0 }, onClose: vi.fn(), onSnooze: vi.fn() }), root));
    expect(menuItem("Split with Front")).toBeTruthy();
    act(() => { menuItem("Ask the Agent beside it")?.click(); });
    expect(visible()).toEqual([BROWSER, AGENT]);
    expect(columns(layout.value)[1]?.params).toEqual({ page: { url: "https://o.test/", title: "Other" }, source: "pair" });
    act(() => render(null, root));
    act(() => render(h(EntryMenu, { m: { e: { ...other, private: true }, x: 0, y: 0 }, onClose: vi.fn(), onSnooze: vi.fn() }), root));
    expect(menuItem("Ask the Agent beside it")).toBeUndefined();
    expect(menuItem("Split with Front")).toBeUndefined();
    act(() => render(h(EntryMenu, { m: { e: front, x: 0, y: 0 }, onClose: vi.fn(), onSnooze: vi.fn() }), root));
    expect(menuItem("Split with Front")).toBeUndefined(); // it is the tab in front
  });
});

describe("the Agent beside a page takes Talk and point's words", () => {
  const tab = { appId: BROWSER, tabId: "t1", url: "https://example.test/a", title: "Example", sourceInstance: "br1" };
  function dropTabOnAgent() {
    setTabDrag(tab);
    const ev = new Event("ondrop" in btn(AGENT) ? "drop" : "Drop", { bubbles: true, cancelable: true }) as DragEvent;
    Object.defineProperty(ev, "dataTransfer", { value: { dropEffect: "", effectAllowed: "move", setData() {}, getData: () => "" } });
    act(() => { btn(AGENT).dispatchEvent(ev); });
  }

  it("a tab dropped on the Agent opens its compact panel view, which is where marked words then go", () => {
    labPair.value = true; labTalkpoint.value = true;
    mount({ mode: 1, items: [item(BROWSER, "br1")] } as ShellLayout);
    dropTabOnAgent();
    const agent = columns(layout.value)[1];
    expect(agent?.viewId).toBe("panel");
    expect(talkTarget.value).toEqual({ instance: agent?.id, view: "panel" });
    // Voice's open names that view: it is handed the words there, and no second Agent opens in the side panel.
    const before = layout.value.items.length;
    let got: string | null = null;
    act(() => { got = openView({ appId: AGENT, viewId: "panel", slot: "sidebar-panel", instance: agent?.id, params: { prompt: "what is this [1]", send: true, source: "voice" } }); });
    expect(got).toBe(agent?.id);
    expect(layout.value.items).toHaveLength(before);
    expect(layout.value.items.find((i) => i.id === agent?.id)?.params).toMatchObject({ prompt: "what is this [1]" });
    expect(layout.value.items.some((i) => i.slot === "sidebar-panel")).toBe(false);
  });

  it("if that pane is gone by the time the words go, they open in the side panel as before", () => {
    mount({ mode: 1, items: [item(BROWSER, "br1")] } as ShellLayout);
    let got: string | null = null;
    act(() => { got = openView({ appId: AGENT, viewId: "panel", slot: "sidebar-panel", instance: "gone", params: { prompt: "hi", send: true, source: "voice" } }); });
    expect(layout.value.items.find((i) => i.id === got)?.slot).toBe("sidebar-panel");
    expect(columns(layout.value).map((c) => c.id)).toEqual(["br1"]);
  });

  it("a private tab is not handed to the Agent", () => {
    labPair.value = true;
    mount({ mode: 1, items: [item(BROWSER, "br1")] } as ShellLayout);
    sidebarEntries.value = [{ appId: BROWSER, id: "t1", kind: "tab", title: "Example", url: tab.url, ownerInstance: "br1", private: true }];
    dropTabOnAgent();
    expect(layout.value.mode).toBe(1);
    expect(layout.value.items.some((i) => i.appId === AGENT)).toBe(false);
  });
});

describe("edges of icon onto icon", () => {
  it("an icon held over its own icon lights nothing and pairs nothing", () => {
    labPair.value = true;
    mount({ mode: 1, items: [item("a")] } as ShellLayout);
    const before = layout.value;
    holdOver("a", "a");
    expect(pairTarget.value).toBeNull();
    expect(btn("a").hasAttribute("data-pair-target")).toBe(false);
    release();
    expect(layout.value).toBe(before);
    expect(pair.value).toBeNull();
  });

  it("an app that is switched off is no target", () => {
    labPair.value = true;
    apps.value = [app("a"), Object.assign(app("b"), { enabled: false }), app("c"), app(BROWSER, "Browser"), agentApp()];
    mount({ mode: 1, items: [item("a")] } as ShellLayout);
    holdOver("a", "b");
    expect(pairTarget.value).toBeNull();
    release();
    expect(pair.value).toBeNull();
  });

  it("an app that is not open yet is opened by the drop and paired", () => {
    labPair.value = true;
    mount({ mode: 1, items: [item("c")] } as ShellLayout);
    holdOver("a", "b");
    release();
    expect(pair.value).not.toBeNull();
    expect(layout.value.items.map((i) => i.appId)).toEqual(expect.arrayContaining(["a", "b"]));
  });

  it("the palette's Restore Pair split is unavailable with the lab off, even for a remembered pair", () => {
    labPair.value = true;
    mount({ mode: 1, items: [item("c")] } as ShellLayout);
    holdOver("a", "b");
    release();
    expect(pair.value).not.toBeNull();
    labPair.value = false;
    const before = layout.value;
    expect(canRestorePairSplit()).toBe(false);
    restorePairCommand();
    expect(layout.value).toBe(before);
  });
});
