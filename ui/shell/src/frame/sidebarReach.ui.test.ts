// @vitest-environment happy-dom
// The calmer sidebar (docs/dev/SIMPLE_FIRST.md) moves controls, it never removes them: the sidebar menu shows every layout behind
// its "Layout: …" row, a detached window's scope is a menu row, "All apps" is the last tile of the pinned row, Settings stays
// in the footer, the Agent stays there only where there is no top bar, and the Library is in the All apps launcher's footer.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { h, render } from "preact";
import { act } from "preact/test-utils";
import { Frame } from "./Frame";
import { Sidebar } from "./Sidebar";
import { Launcher } from "./Launcher";
import { apps, focusedId, layout, sidebarCollapsed, sidebarHidden, sidebarSheet, winW } from "../state/store";
import { layoutMode } from "../state/layoutModeModel";
import { skinTarget } from "../state/stageModeModel";
import { attachStage, enterStrip } from "../state/stageMode";
import { sidebarLayout } from "../state/sidebar";
import { launcher } from "../state/launcher";
import { LAYOUTS } from "../state/sidebarModel";
import type { ShellLayout } from "../state/layout";
import { must } from "../testSupport";

vi.mock("./sidebar/commands", () => ({ sidebarCommand: vi.fn() }));
vi.mock("./Panes", () => ({ Panes: () => null, isInteracting: () => false, ViewBody: () => null, PaneHeader: () => null, dropHoverSignal: { value: null }, arrange: vi.fn() }));
vi.mock("./layer/FrameLayer", () => ({ FrameLayer: () => null }));
vi.mock("../api/client", async (orig) => {
  const m = await orig<typeof import("../api/client")>();
  return { ...m, api: { ...m.api, saveCoreSettings: vi.fn(async () => ({})), coreSettings: vi.fn(async () => ({})) } };
});

const app = (id: string, name: string) => ({ id, version: "1.0.0", enabled: true, scope: { kind: "local" }, manifest: { name, category: "productivity", capabilities: [], entry: { ui: "index.html" }, views: [{ id: "main", title: name, slots: ["pane"] }] } }) as never;
const empty = () => ({ mode: 1, items: [] }) as ShellLayout;
let root: HTMLElement;
const menuButton = () => must(root.querySelector<HTMLButtonElement>('.sidebar [aria-label="Sidebar menu: layout"]'), "the sidebar menu button");
const rows = () => [...document.querySelectorAll<HTMLElement>('[role="menu"][aria-label="Sidebar"] [role="menuitem"]')];
const row = (start: string) => rows().find((r) => r.textContent?.startsWith(start));
const footer = () => must(root.querySelector<HTMLElement>(".sidebar .sb-foot"), "the sidebar footer");

beforeEach(() => {
  vi.stubGlobal("fetch", vi.fn(() => new Promise(() => {})));
  apps.value = ["Alpha", "Beta", "Gamma", "Delta", "Epsilon", "Zeta"].map((n) => app(`dev.test.${n.toLowerCase()}`, n));
  winW.value = 1400; sidebarCollapsed.value = false; sidebarHidden.value = false; sidebarSheet.value = false; layoutMode.value = "shell";
  layout.value = empty(); focusedId.value = null; sidebarLayout.value = "thread";
  root = document.createElement("div"); document.body.appendChild(root);
});
afterEach(() => {
  act(() => { attachStage(); });
  act(() => render(null, root)); root.remove();
  launcher.hide(); apps.value = []; layout.value = empty(); focusedId.value = null; skinTarget.value = null; sidebarLayout.value = "browser";
  vi.unstubAllGlobals(); vi.clearAllMocks();
});

describe("the sidebar menu", () => {
  it("names the current layout in one row, and that row shows every layout in place", () => {
    act(() => render(h(Frame, {}), root));
    act(() => menuButton().click());
    const labels = LAYOUTS.map((l) => l.label);
    // At rest: one row for the layouts, none of the layouts themselves.
    expect(row("Layout: ")?.textContent).toBe("Layout: Classic…");
    expect(rows().filter((r) => labels.includes(r.textContent ?? "")).length).toBe(0);
    expect(rows().length).toBeLessThanOrEqual(10);
    act(() => must(row("Layout: ")).click());
    // The menu stays open, the row is gone, every layout is there, and the keyboard is on the current one.
    expect(row("Layout: ")).toBeUndefined();
    for (const l of LAYOUTS) expect(row(l.label), l.label).toBeDefined();
    expect(document.activeElement?.textContent).toContain("Classic");
    act(() => must(row("To do")).click());
    expect(sidebarLayout.value).toBe("zero");
  });

  it("keeps the order: Layout, Add a widget, New folder, New space, Hide sidebar, Sidebar settings, then behind More… Sidebar only, Fill window and Close window", () => {
    act(() => render(h(Frame, {}), root));
    act(() => menuButton().click());
    const read = () => rows().map((r) => r.querySelector(".mi-lbl, .t")?.textContent ?? r.textContent ?? "");
    expect(read().some((n) => n.startsWith("Close window"))).toBe(false);
    act(() => must(row("More…")).click());
    expect(document.activeElement?.textContent).toContain("Sidebar only");
    const names = read();
    const order = ["Layout: ", "Add a widget…", "New folder…", "New space…", "Hide sidebar", "Sidebar settings…", "Sidebar only", "Fill window", "Close window"];
    expect(order.map((o) => names.findIndex((n) => n.startsWith(o)))).toEqual(order.map((_, i) => i));
    expect(names.some((n) => n.includes("Launcher strip"))).toBe(false);
  });

  it("offers a detached window's scope as a Show row, and only there", () => {
    act(() => render(h(Sidebar, { detachedAppIds: ["dev.test.alpha"] }), root));
    expect(root.querySelector(".sb-scope")).toBeNull();
    act(() => menuButton().click());
    expect(row("Show: ")?.textContent).toContain("Show: This window's apps");
    act(() => render(null, root));
    act(() => render(h(Sidebar, { sheet: false }), root));
    act(() => menuButton().click());
    expect(row("Show: ")).toBeUndefined();
  });
});

describe("the pinned row", () => {
  it("is one row of pins with All apps as its last tile, by its old name", () => {
    act(() => render(h(Frame, {}), root));
    const pins = must(root.querySelector<HTMLElement>('.sidebar .sb-pins[aria-label="Favourites and apps"]'), "the pinned row");
    const tiles = [...pins.children].filter((e) => e.tagName === "BUTTON" || e.querySelector("button"));
    const all = must(pins.querySelector<HTMLButtonElement>(".sb-allapps.sb-allapps-tile"), "the All apps tile");
    expect(tiles.at(-1)?.contains(all) || tiles.at(-1) === all).toBe(true);
    expect(pins.querySelectorAll(".app-btn").length).toBeLessThanOrEqual(4);
    expect(all.getAttribute("aria-label")).toBe("All apps, 2 not pinned");
    expect(all.getAttribute("aria-haspopup")).toBe("dialog");
    // The separate All apps row is gone.
    expect(root.querySelectorAll(".sidebar .sb-allapps").length).toBe(1);
    act(() => all.click());
    expect(launcher.open.value).toBe(true);
  });
});

describe("the apps row of the other layouts", () => {
  it("draws All apps as its icon alone and says how many more there are", () => {
    apps.value = ["Alpha", "Beta", "Gamma", "Delta", "Epsilon", "Zeta", "Eta", "Theta", "Iota"].map((n) => app(`dev.test.${n.toLowerCase()}`, n));
    sidebarLayout.value = "day";
    act(() => render(h(Frame, {}), root));
    const all = must(root.querySelector<HTMLButtonElement>('.sidebar .sb-apps [aria-label^="All apps"]'), "the All apps button");
    expect(all.getAttribute("aria-label")).toMatch(/^All apps, \d+ not pinned$/);
    expect(all.querySelector("svg")).not.toBeNull();
    expect(all.textContent).toBe("");
  });
});

describe("the footer", () => {
  it("keeps Settings, and leaves the Agent to the top bar and the Library to the launcher", () => {
    act(() => render(h(Frame, {}), root));
    expect(root.querySelector('.sb-foot button[aria-label="Settings"]')).not.toBeNull();
    expect(footer().querySelector('[aria-label="Agent"]')).toBeNull();
    expect(footer().querySelector('[aria-label="Library"]')).toBeNull();
    expect(root.querySelector('.topband [aria-label="Open agent panel"]')).not.toBeNull();
    expect(root.querySelector(".sidebar .sb-foot-sep")).not.toBeNull();
    expect(root.querySelector('.sidebar [data-mini-region="shell.sidebar.footer"]')).toBe(footer());
  });

  it("shows the Agent in the strip, where there is no top bar", () => {
    act(() => render(h(Frame, {}), root));
    act(() => { enterStrip(); });
    expect(footer().querySelector('[aria-label="Agent"]')).not.toBeNull();
    expect(root.querySelector('.sb-foot button[aria-label="Settings"]')).not.toBeNull();
    act(() => { attachStage(); });
    expect(footer().querySelector('[aria-label="Agent"]')).toBeNull();
  });

  it("shows the account as the avatar alone, titled You, when no organisation is active", () => {
    act(() => render(h(Frame, {}), root));
    const acct = must(root.querySelector<HTMLButtonElement>(".sidebar .acct-btn"), "the account button");
    expect(acct.getAttribute("aria-label")).toMatch(/^Account and organisation: /);
    expect(acct.getAttribute("title")).toBe("You");
    expect(acct.querySelector(".t")).toBeNull();
  });

  it("finds the Library in the All apps launcher's footer", () => {
    act(() => { launcher.show(); });
    act(() => render(h(Launcher, {}), root));
    const foot = must(root.querySelector<HTMLElement>('[role="dialog"][aria-label="All apps"] .lc-foot'), "the command bar footer");
    expect([...foot.querySelectorAll("button")].some((b) => b.textContent === "Library")).toBe(true);
  });
});

describe("the header and search rest until reached", () => {
  it("marks the menu button, Hide sidebar and the search keycap to show on hover or focus", () => {
    act(() => render(h(Frame, {}), root));
    const header = must(root.querySelector<HTMLElement>('.sidebar [data-mini-region="shell.sidebar.header"]'), "the header");
    expect(header.hasAttribute("data-rest-scope")).toBe(true);
    expect(menuButton().getAttribute("data-rest")).toBe("hover");
    const hide = must(header.querySelector<HTMLButtonElement>('[aria-label="Hide sidebar"]'), "Hide sidebar");
    expect(hide.closest('[data-rest="hover"]')).not.toBeNull();
    const search = must(root.querySelector<HTMLElement>(".sidebar .search-pill"), "the search row");
    expect(search.getAttribute("aria-label")).toMatch(/^Search, open or ask/);
    expect(search.querySelector('.kbd[data-rest="hover"]')).not.toBeNull();
  });
});
