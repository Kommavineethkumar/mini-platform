// @vitest-environment happy-dom
// The calm top bar (declutter WP-1): fewer things show at rest, and every one of them stays reachable. Inbox, the pane count,
// Edit layout, View options (now the title ▾), More actions, Controls and the agent are in the DOM and take focus at rest, even
// those that rest quiet until the band is hovered; the Layout picker has Panes and Edit layout rows; the status items are few, and
// the button beside them opens all of them (now.ui.test.ts has the rest); the Controls name says what is on.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { h, render } from "preact";
import { act } from "preact/test-utils";
import { Frame } from "./Frame";
import { apps, focusedId, layout, peerWindows, sidebarCollapsed, sidebarSheet, winW } from "../state/store";
import { presenting } from "../state/audience";
import { statusItems, type ShownStatus } from "../state/status";
import { savedLayouts, type SavedLayout } from "../state/savedLayouts";
import { controlsTip } from "./TopBand";
import { focusLog } from "../state/focusDim";
import { focusDimActive } from "../state/focusDimSignals";
import { closeNow } from "../state/now";
import { must } from "../testSupport";
vi.mock("./sidebar/commands", () => ({ sidebarCommand: vi.fn() }));
vi.mock("./Panes", () => ({ Panes: () => null, isInteracting: () => false, ViewBody: () => null, PaneHeader: () => null, dropHoverSignal: { value: null }, startSoloMove: () => {} }));
vi.mock("./layer/FrameLayer", () => ({ FrameLayer: () => null }));

const APP = "dev.test.notes";
const ACTIONS = [
  { id: "notes.new.v1", title: "New note", sideEffect: "local", handler: "worker" },
  { id: "notes.pin.v1", title: "Pin", sideEffect: "local", handler: "worker" },
  { id: "notes.share.v1", title: "Share", sideEffect: "local", handler: "worker" },
  { id: "notes.export.v1", title: "Export", sideEffect: "local", handler: "worker" },
];
const TOPBAR = [
  { id: "new", title: "New note", icon: "plus", action: "notes.new.v1" },
  { id: "pin", title: "Pin", icon: "pin", action: "notes.pin.v1" },
  { id: "share", title: "Share", icon: "send", action: "notes.share.v1" },
  { id: "export", title: "Export", icon: "download", action: "notes.export.v1" },
];
const app = (id: string, name: string, extra: Record<string, unknown> = {}) =>
  ({ id, enabled: true, scope: { kind: "local" }, manifest: { name, category: "productivity", capabilities: [], entry: { ui: "index.html" }, views: [{ id: "main", title: name, surface: "pane" }], ...extra } });
const status = (appId: string, at: number, text: string): ShownStatus => ({ appId, icon: "clock", text, at } as ShownStatus);

let root: HTMLElement;
beforeEach(() => {
  vi.stubGlobal("fetch", vi.fn(() => new Promise(() => {})));
  localStorage.clear();
  apps.value = [app(APP, "Notes", { actions: ACTIONS, topbar: { actions: TOPBAR } }), app("dev.test.timer", "Timer"), app("dev.test.music", "Music")] as never;
  winW.value = 1400; sidebarCollapsed.value = false; sidebarSheet.value = false;
  layout.value = { mode: 1, items: [{ id: "v1", appId: APP, viewId: "main", slot: "pane" }] } as never;
  focusedId.value = "v1";
  root = document.createElement("div"); document.body.appendChild(root);
});
afterEach(() => {
  act(() => render(null, root)); root.remove(); document.getElementById("mini-overlay-root")?.remove();
  statusItems.value = {}; presenting.value = false; savedLayouts.value = [];
  apps.value = []; layout.value = { mode: 1, items: [] } as never; focusedId.value = null;
  vi.unstubAllGlobals(); vi.clearAllMocks();
});

const mount = () => act(() => render(h(Frame, {}), root));
const band = () => must(root.querySelector<HTMLElement>(".topband"), "top band");
/** In the DOM, not hidden or disabled, and it takes the keyboard. */
const reachable = (el: HTMLElement | null, what: string) => {
  const b = must(el, what);
  expect(b.closest("[hidden], [inert], [aria-hidden='true']"), what).toBeNull();
  expect(b.hasAttribute("disabled"), what).toBe(false);
  act(() => b.focus());
  expect(document.activeElement, what).toBe(b);
};

describe("the top bar at rest", () => {
  it("keeps every control in the DOM and focusable, the quiet ones included", () => {
    mount();
    const b = band();
    reachable(b.querySelector(".tb-inbox"), "Inbox");
    const panes = b.querySelector<HTMLElement>('.tb-layouts .ib[aria-label="2 panes"]');
    reachable(panes, "Panes");
    expect(must(panes, "panes").closest("[data-rest]")?.getAttribute("data-rest")).toBe("hover");
    // Simple first: Edit layout is in the layout menu, so the band leaves it out until it is needed.
    expect(b.querySelector(".tb-edit")).toBeNull();
    reachable(b.querySelector('.tb-view button[aria-label="View options"]'), "View options");
    reachable(b.querySelector('[data-tbact="more"]'), "More actions");
    reachable(b.querySelector('[data-testid="topbar-controls"]'), "Controls");
    reachable(b.querySelector('button[aria-label="Open agent panel"]'), "Agent");
    // Quiet controls fade in when the region is hovered or focused: the regions say so.
    expect(must(b.querySelector(".tb-right"), "right").hasAttribute("data-rest-scope")).toBe(true);
    expect(must(b.querySelector(".tb-center"), "centre").hasAttribute("data-rest-scope")).toBe(true);
  });

  it("has no ⋯ that would hold nothing but its own settings: a right-click and the view's menu still open them", async () => {
    apps.value = [app(APP, "Notes", { actions: ACTIONS, topbar: { actions: TOPBAR.slice(0, 2) } })] as never;
    mount();
    const b = band();
    const acts = must(b.querySelector<HTMLElement>(".tb-acts"), "actions");
    expect(acts.querySelector('[data-tbact="more"]')).toBeNull();
    const rows = () => [...document.querySelectorAll('[role="menu"] [role="menuitem"]')].map((r) => r.textContent);
    const pressRow = (name: string) => act(() => must([...document.querySelectorAll<HTMLElement>('[role="menuitem"]')].find((r) => r.textContent === name), name).click());
    act(() => { must(acts.querySelector<HTMLElement>("button"), "first").dispatchEvent(new MouseEvent("contextmenu", { bubbles: true, cancelable: true })); });
    expect(rows()).toContain("Customise actions…");
    act(() => { document.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true })); });
    act(() => must(b.querySelector<HTMLElement>('.tb-view button[aria-label="View options"]'), "View options").click());
    if (rows().includes("More…")) await pressRow("More…");
    await pressRow("Customise actions…");
    expect(document.querySelector('[role="dialog"]')?.textContent).toContain("Customise actions");
  });

  it("puts View options beside the title as ▾, so the right side keeps one ⋯", () => {
    mount();
    const b = band();
    expect(b.querySelector(".tb-right .tb-view")).toBeNull();
    expect(b.querySelector(".tb-lead .tb-view")).not.toBeNull();
    // Two app actions in a wide window; the others wait behind More actions, with quiet words beside it.
    expect(b.querySelectorAll(".tb-acts button[data-tbact]:not([data-tbact='more'])")).toHaveLength(2);
    expect(b.querySelector(".tb-acts .quiet-n")?.textContent).toBe("2 more");
  });

  it("shows a last action instead of a wider “1 more” that hides only it", () => {
    apps.value = [app(APP, "Notes", { actions: ACTIONS, topbar: { actions: TOPBAR.slice(0, 3) } })] as never;
    mount();
    const names = () => [...band().querySelectorAll(".tb-acts button[data-tbact]")].map((x) => x.getAttribute("aria-label"));
    expect(names()).toEqual(["New note", "Pin", "Share"]);
    expect(band().querySelector(".tb-acts .quiet-n")).toBeNull();
    act(() => { winW.value = 1000; });
    expect(names()).toEqual(["New note", "More actions"]);
  });

  it("opens the view's own menu on a right click on its name, with the ▾ as its button", () => {
    mount();
    const b = band();
    const crumb = must(b.querySelector<HTMLElement>(".tb-title.solo"), "title").appendChild(document.createElement("div"));
    crumb.className = "tb-crumb"; // the header itself is stubbed here
    act(() => { crumb.dispatchEvent(new MouseEvent("contextmenu", { bubbles: true, cancelable: true, clientX: 90, clientY: 20 })); });
    const m = must(document.querySelector<HTMLElement>('[role="menu"][aria-label="View options"]'), "View options");
    expect(m.textContent).toContain("Close view");
    expect(b.querySelector('.tb-view button[aria-label="View options"]')?.getAttribute("aria-expanded")).toBe("true");
    act(() => { window.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true, cancelable: true })); });
    expect(document.querySelector('[role="menu"]')).toBeNull();
  });

  it("offers the bar's own buttons on a right click on its bare ground, and not on a button", () => {
    mount();
    const b = band();
    const right = (el: Element) => act(() => { el.dispatchEvent(new MouseEvent("contextmenu", { bubbles: true, cancelable: true, clientX: 500, clientY: 20 })); });
    const bar = () => document.querySelector<HTMLElement>('[role="menu"][aria-label="Top bar"]');
    right(must(b.querySelector('[data-testid="topbar-controls"]'), "Controls"));
    expect(bar()).toBeNull();
    const ground = must(b.querySelector(".window-drag-space"), "bare ground");
    right(ground);
    const row = (words: string) => must([...must(bar(), "Top bar menu").querySelectorAll<HTMLElement>('[role="menuitem"]')].find((r) => r.textContent === words), words);
    expect(bar()?.textContent).not.toContain("remote access"); // it was never used here
    expect(row("Top bar settings")).toBeTruthy();
    act(() => row("Show search button").click());
    expect(b.querySelector('[data-testid="band-search"]')).not.toBeNull();
    right(ground);
    act(() => row("Hide search button").click());
    expect(b.querySelector('[data-testid="band-search"]')).toBeNull();
  });

  it("keeps the focused More actions button as the tab stop when the toolbar widens", () => {
    winW.value = 1000;
    mount();
    const controls = () => [...band().querySelectorAll<HTMLButtonElement>(".tb-acts button[data-tbact]")];
    const names = () => controls().map(b => b.getAttribute("aria-label"));
    const currentStops = () => controls().filter(b => b.tabIndex === 0);
    const more = must(controls().at(-1), "More actions");
    const key = (target: HTMLElement, k: string) => act(() => {
      target.dispatchEvent(new KeyboardEvent("keydown", { key: k, bubbles: true, cancelable: true }));
    });
    expect(names()).toEqual(["New note", "More actions"]);
    const first = must(controls()[0], "New note");
    act(() => first.focus());
    key(first, "End");
    expect(document.activeElement).toBe(more);
    act(() => { winW.value = 1150; });
    expect(names()).toEqual(["New note", "Pin", "More actions"]);
    expect(controls().at(-1)).toBe(more);
    expect(document.activeElement).toBe(more);
    expect(currentStops()).toEqual([more]);
    key(more, "ArrowRight");
    expect(document.activeElement).toBe(first);
    key(first, "End");
    key(more, "ArrowLeft");
    expect(document.activeElement).toBe(controls()[1]);
    expect(currentStops()).toEqual([controls()[1]]);
    key(must(controls()[1], "Pin"), "End");
    act(() => { winW.value = 1000; });
    expect(document.activeElement).toBe(more);
    expect(currentStops()).toEqual([more]);
  });

  it("shows Edit layout in the band where the layout buttons are not", () => {
    act(() => { winW.value = 700; });
    mount();
    reachable(band().querySelector(".tb-edit"), "Edit layout");
  });

  it("shows the pane count without hover while it is in use", () => {
    layout.value = { mode: 2, items: [{ id: "v1", appId: APP, viewId: "main", slot: "pane" }, { id: "v2", appId: "dev.test.timer", viewId: "main", slot: "pane" }] } as never;
    mount();
    const panes = must(band().querySelector<HTMLElement>('.tb-layouts .ib[aria-label="1 pane"]'), "1 pane");
    expect(panes.closest("[data-rest]")).toBeNull();
  });

  it("has Panes at the top of the Layout picker and Edit layout behind More…", () => {
    mount();
    act(() => must(band().querySelector<HTMLButtonElement>(".lp-btn"), "Layout picker").click());
    const picker = must(document.querySelector<HTMLElement>('[role="menu"][aria-label="Arrange and saved layouts"]'), "picker");
    expect(picker.querySelectorAll(".lp-panes .ib")).toHaveLength(3);
    const rows = () => [...picker.querySelectorAll<HTMLElement>('[role="menuitem"].mi')];
    expect(rows().some((r) => r.textContent?.includes("Edit layout"))).toBe(false);
    act(() => must(rows().find((r) => r.textContent?.includes("More…")), "More…").click());
    expect(rows().some((r) => r.textContent?.includes("Edit layout"))).toBe(true);
  });
});

describe("saved layouts in the Layout picker", () => {
  const saved = (n: number): SavedLayout => ({ id: `s${n}`, name: `Layout ${n}`, kind: n === 7 ? "recipe" : "structure", pinned: false, mode: 1, weights: [1], createdAt: n, updatedAt: n } as SavedLayout);
  const openPicker = () => {
    mount();
    act(() => must(band().querySelector<HTMLButtonElement>(".lp-btn"), "Layout picker").click());
    return must(document.querySelector<HTMLElement>('[role="menu"][aria-label="Arrange and saved layouts"]'), "picker");
  };
  const names = (p: HTMLElement) => [...p.querySelectorAll(".lp-saved .lp-name")].map((e) => e.textContent);
  const more = (p: HTMLElement) => [...p.querySelectorAll<HTMLButtonElement>('[role="menuitem"]')].find((b) => b.textContent?.includes("More…"));

  it("shows the first five, and More… shows the rest (recipes too) in place", () => {
    savedLayouts.value = [1, 2, 3, 4, 5, 6, 7].map(saved);
    const p = openPicker();
    expect(names(p)).toEqual(["Layout 1", "Layout 2", "Layout 3", "Layout 4", "Layout 5"]);
    act(() => must(more(p), "More…").click());
    expect(names(p)).toEqual(["Layout 1", "Layout 2", "Layout 3", "Layout 4", "Layout 5", "Layout 6", "Layout 7"]);
    expect(more(p)).toBeUndefined();
    expect(document.activeElement?.getAttribute("aria-label")).toBe("Apply Layout 6");
  });

  it("shows a short list whole; More… adds only the ways to arrange", () => {
    savedLayouts.value = [1, 2, 3, 4, 5].map(saved);
    const p = openPicker();
    expect(names(p)).toHaveLength(5);
    act(() => must(more(p), "More…").click());
    expect(names(p)).toHaveLength(5);
  });
});

describe("the status items", () => {
  it("shows the first ones, and the button beside them opens the rest", () => {
    statusItems.value = { [APP]: status(APP, 3, "Synced"), "dev.test.timer": status("dev.test.timer", 2, "04:12"), "dev.test.music": status("dev.test.music", 1, "Playing") };
    mount();
    const items = must(band().querySelector<HTMLElement>('[role="group"][aria-label="Status"]'), "status items");
    expect([...items.querySelectorAll(".tb-st-t")].map((t) => t.textContent)).toEqual(["Synced", "04:12"]);
    const more = must(items.querySelector<HTMLButtonElement>('[data-testid="now-button"]'), "Right now");
    expect(more.querySelector(".quiet-n")?.textContent).toBe("1");
    act(() => more.click());
    const now = must(document.querySelector<HTMLElement>('[role="dialog"][aria-label="Right now"] [aria-label="App status"]'), "App status");
    expect([...now.querySelectorAll(".now-t")].map((r) => r.textContent)).toEqual(["Notes", "Timer", "Music"]);
    act(() => closeNow());
  });

  it("with nothing to say, the button rests and Controls has the way in", () => {
    mount();
    reachable(band().querySelector('[data-testid="now-button"]'), "Right now");
    act(() => band().querySelector<HTMLButtonElement>('[data-testid="topbar-controls"]')?.click());
    const row = must([...document.querySelectorAll<HTMLElement>('[aria-label="Controls"] [role="menuitem"]')].find((r) => r.textContent?.startsWith("Right now…")), "Right now…");
    act(() => row.click());
    expect(document.querySelector('[role="dialog"][aria-label="Right now"]')?.textContent).toContain("All quiet");
    act(() => closeNow());
  });
});

describe("Controls", () => {
  it("says in its tip what is on, and until when", () => {
    expect(controlsTip(["Do Not Disturb"], "until 6:00 PM")).toBe("Do Not Disturb is on until 6:00 PM");
    expect(controlsTip(["Presenting"], "until 6:00 PM")).toBe("Presenting is on");
    expect(controlsTip(["Presenting", "Do Not Disturb"], "until 6:00 PM")).toBe("Presenting and Do Not Disturb are on");
    expect(controlsTip(["Presenting", "Do Not Disturb", "Quiet hour"], "")).toBe("Presenting, Do Not Disturb and Quiet hour are on");
  });

  it("says what is on in its name, with a dot", () => {
    mount();
    const c = () => must(band().querySelector<HTMLButtonElement>('[data-testid="topbar-controls"]'), "Controls");
    expect(c().getAttribute("aria-label")).toBe("Controls");
    act(() => { presenting.value = true; });
    expect(c().getAttribute("aria-label")).toBe("Controls: Presenting on");
    // The Presenting chip is gone from the band; the dot and the name say it instead.
    expect(band().querySelector(".tb-pres-chip")).toBeNull();
    expect(c().querySelector(".tb-ctl-dot")).not.toBeNull();
  });

  it("says what waits for you while a focus block runs, with a larger dot", () => {
    mount();
    const c = () => must(band().querySelector<HTMLButtonElement>('[data-testid="topbar-controls"]'), "Controls");
    act(() => { focusDimActive.value = true; });
    expect(c().getAttribute("aria-label")).toBe("Controls: Focus block on");
    expect(c().querySelector(".tb-ctl-dot[data-waiting]")).toBeNull();
    act(() => { focusLog.value = [{ id: "m1", kind: "mention", outcome: "dot", from: "Ana", text: "Can you look?", at: 0 }]; });
    expect(c().getAttribute("aria-label")).toBe("Controls: Focus block on. 1 thing is waiting for you");
    expect(c().querySelector(".tb-ctl-dot[data-waiting]")).not.toBeNull();
    act(() => { focusDimActive.value = false; focusLog.value = []; });
    expect(c().getAttribute("aria-label")).toBe("Controls");
  });

  it("has a windows row only when another window is open, in plain words", () => {
    mount();
    const controls = () => act(() => must(band().querySelector<HTMLButtonElement>('[data-testid="topbar-controls"]'), "Controls").click());
    controls();
    expect(must(document.querySelector('[role="menu"][aria-label="Controls"]'), "Controls menu").textContent).not.toContain("Windows…");
    controls();
    act(() => { peerWindows.value = [{ windowId: "win_2", title: "Agent", views: [], focusedAt: 0 }] as never; });
    act(() => must(band().querySelector<HTMLButtonElement>('[data-testid="topbar-controls"]'), "Controls").click());
    const menu = must(document.querySelector<HTMLElement>('[role="menu"][aria-label="Controls"]'), "Controls menu");
    expect(menu.textContent).toContain("Windows…");
    expect(menu.textContent).toContain("1 other window is open");
    expect(menu.textContent).not.toContain("runtimes");
    act(() => { peerWindows.value = []; });
  });
});
