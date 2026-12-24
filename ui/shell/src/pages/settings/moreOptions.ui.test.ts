// @vitest-environment happy-dom
// Simple first (docs/dev/SIMPLE_FIRST.md) in Settings: the rows most people never change sit under a "More options"
// disclosure (SettingsUi `MoreOptions`, the page's `<details class="set-disc">`). It starts closed, opens by itself once what
// it hides has a value, never closes by itself, and a row inside is still reached by search (`focusSetting` opens it).
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { h, render } from "preact";
import { act } from "preact/test-utils";
import { api, bootstrap } from "../../api/client";
import { apps } from "../../state/store";
import { labA11yPreview } from "../../state/labs";
import { setToolsSide, toolsSide } from "../../state/toolsPanel";
import { hideSidebarOnCollapse, setSidebarCollapsed, sidebarCollapsed, sidebarHidden, sidebarTint } from "../../state/store";
import { Appearance } from "./Appearance";
import { General } from "./General";
import { MoreOptions, Setting, focusSetting, focusSettingSoon } from "./SettingsUi";

beforeAll(async () => {
  (window as unknown as Record<string, unknown>).__MINI__ = Object.freeze({ token: "shell-token", hostUrl: "http://127.0.0.1:7410", desktop: false, platform: "linux" });
  vi.stubGlobal("fetch", async () => new Response("{}", { status: 200, headers: { "content-type": "application/json" } }));
  await bootstrap();
});

function must<T>(v: T | null | undefined, what: string): T {
  if (v === null || v === undefined) throw new Error(`missing: ${what}`);
  return v;
}
let root: HTMLDivElement;
const settle = async () => { for (let i = 0; i < 6; i++) await act(async () => { await new Promise((r) => setTimeout(r, 2)); }); };
const disc = (name: string) => must(root.querySelector<HTMLDetailsElement>(`details.set-disc[data-more="${name}"]`), `the ${name} disclosure`);

beforeEach(() => { root = document.createElement("div"); document.body.appendChild(root); });
afterEach(() => { act(() => { render(null, root); }); root.remove(); vi.restoreAllMocks(); });

describe("MoreOptions", () => {
  const draw = (open: boolean) => act(() => { render(h(MoreOptions, { name: "t", open }, h(Setting, { id: "inside", title: "Inside" })), root); });

  it("starts closed, with its rows in the page", () => {
    draw(false);
    expect(disc("t").open).toBe(false);
    expect(disc("t").querySelector("summary")?.textContent).toBe("More options");
    expect(root.querySelector('[data-setting="inside"]')).not.toBeNull();
  });

  it("opens by itself once what it hides has a value, and stays open when the value goes back", () => {
    draw(false);
    draw(true);
    expect(disc("t").open).toBe(true);
    draw(false);
    expect(disc("t").open).toBe(true);
  });

  it("is open from the start when what it hides already has a value", () => {
    draw(true);
    expect(disc("t").open).toBe(true);
  });

  it("is opened by a search jump to a row inside", () => {
    draw(false);
    expect(focusSetting("inside", root)).toBe(true);
    expect(disc("t").open).toBe(true);
  });
});

describe("Settings › General › More options", () => {
  let core: Record<string, unknown>;
  const props = { navigate: vi.fn(), openApp: vi.fn(), toast: vi.fn() };
  const mount = async () => { await act(async () => { render(h(General, props as never), root); }); await settle(); };
  beforeEach(() => {
    vi.stubGlobal("fetch", async () => new Response("{}", { status: 200, headers: { "content-type": "application/json" } }));
    core = {};
    vi.spyOn(api, "coreSettings").mockImplementation(async () => structuredClone(core));
    vi.spyOn(api, "saveCoreSettings").mockImplementation(async (s: Record<string, unknown>) => { Object.assign(core, s); return {} as never; });
    vi.spyOn(api, "catalog").mockResolvedValue([]);
    apps.value = [];
  });

  it("starts with what a person wants on the first day, then how Mini opens", async () => {
    await mount();
    await vi.waitFor(() => expect(root.querySelector('[data-setting="start-page"]')).not.toBeNull());
    const rows = [...root.querySelectorAll<HTMLElement>("[data-setting]")].map((r) => r.dataset.setting);
    expect(rows.filter((r) => ["bring-in", "welcome-tour", "start-page", "reopen-windows", "tips"].includes(r ?? ""))).toEqual(["bring-in", "welcome-tour", "start-page", "reopen-windows", "tips"]);
  });
  afterEach(() => { vi.unstubAllGlobals(); });

  it("keeps Layout mode, My layout and Quicklinks under a closed disclosure, and the start page in front", async () => {
    await mount();
    const more = disc("general-more");
    expect(more.open).toBe(false);
    for (const id of ["layout-mode", "my-layout", "quicklinks"]) expect(more.querySelector(`[data-setting="${id}"]`), id).not.toBeNull();
    expect(must(root.querySelector('[data-setting="start-page"]'), "start page").closest("details")).toBeNull();
  });

  it("a search jump to Layout mode opens it", async () => {
    await mount();
    expect(focusSetting("layout-mode", root)).toBe(true);
    expect(disc("general-more").open).toBe(true);
  });

  it("is open by itself when a quicklink is saved", async () => {
    core = { "palette.quicklinks": [{ title: "Wiki", url: "https://example.com/?q={query}" }] };
    await mount();
    expect(disc("general-more").open).toBe(true);
  });
});

describe("Settings › Appearance › Look", () => {
  const props = { navigate: vi.fn(), openApp: vi.fn(), toast: vi.fn() };
  const mount = async () => { await act(async () => { render(h(Appearance, props as never), root); }); await settle(); };
  beforeEach(() => {
    vi.stubGlobal("fetch", async () => new Response("{}", { status: 200, headers: { "content-type": "application/json" } }));
    vi.spyOn(api, "coreSettings").mockResolvedValue({});
    vi.spyOn(api, "saveCoreSettings").mockResolvedValue({} as never);
  });
  afterEach(() => { document.documentElement.classList.remove("mini-windows"); sidebarTint.value = "clear"; vi.unstubAllGlobals(); });

  it("keeps the sidebar extras, auto rules and per-app looks under closed disclosures, and the everyday rows in front", async () => {
    await mount();
    const side = disc("sidebar-more");
    expect(side.open).toBe(false);
    for (const id of ["sidebar-hover", "sidebar-color", "detached-sidebar", "sidebar-rows"]) expect(side.querySelector(`[data-setting="${id}"]`), id).not.toBeNull();
    const look = disc("look-more");
    expect(look.open).toBe(false);
    for (const id of ["auto-look", "auto-rules", "app-looks"]) expect(look.querySelector(`[data-setting="${id}"]`), id).not.toBeNull();
    expect(disc("theme-pack-more").querySelector('[data-testid="your-packs"]')).not.toBeNull();
    for (const id of ["text-size", "theme", "font", "accent", "density", "theme-pack", "sidebar-layout"]) expect(must(root.querySelector(`[data-setting="${id}"]`), id).closest("details"), id).toBeNull();
  });

  it("leaves out Look and the remote sessions row while there is nothing for them to control, and shows them to a search that asks", async () => {
    vi.spyOn(api, "relay").mockResolvedValue({ status: { state: "stopped" }, config: { autoStart: false, publicHostname: "" } } as never);
    await mount();
    for (const id of ["look", "topbar-relay"]) {
      expect(root.querySelector(`[data-setting="${id}"]`), id).toBeNull();
      const stop = focusSettingSoon(id, root, { every: 5 });
      for (let i = 0; i < 4; i++) await settle();
      stop();
      expect(must(root.querySelector(`[data-setting="${id}"]`), id).classList.contains("set-flash"), id).toBe(true);
    }
  });

  it("shows the remote sessions row once remote access is in use", async () => {
    vi.spyOn(api, "relay").mockResolvedValue({ status: { state: "running", sessions: 0 }, config: { autoStart: false, publicHostname: "" } } as never);
    await mount();
    expect(root.querySelector('[data-setting="topbar-relay"]')).not.toBeNull();
  });

  it("keeps the rarer accessibility choices behind one press, open by itself once one is set", async () => {
    await mount();
    const more = disc("a11y-more");
    expect(more.open).toBe(false);
    for (const id of ["transparency", "targets", "color-filter", "color-vision"]) expect(more.querySelector(`[data-setting="${id}"]`), id).not.toBeNull();
    for (const id of ["text-size", "motion", "contrast"]) expect(must(root.querySelector(`[data-setting="${id}"]`), id).closest("details"), id).toBeNull();
    act(() => { expect(focusSetting("targets", root)).toBe(true); });
    expect(more.open).toBe(true);
  });

  it("moves the side panel between the right of the window and the sidebar", async () => {
    await mount();
    const pick = (label: string) => {
      const buttons = root.querySelectorAll<HTMLButtonElement>(`[data-setting="side-panel"] button`);
      act(() => must([...buttons].find(b => b.textContent === label), label).click());
    };
    try {
      pick("Inside the sidebar");
      expect(toolsSide.value).toBe("left");
      pick("Right of the window");
      expect(toolsSide.value).toBe("right");
    } finally {
      setToolsSide("right");
    }
  });
  it("switches a collapsed sidebar between icons and hidden and remembers the choice when expanded", async () => {
    await mount();
    const pick = (id: string, label: string) => {
      const buttons = root.querySelectorAll<HTMLButtonElement>(`[data-setting="${id}"] button`);
      act(() => must([...buttons].find(b => b.textContent === label), label).click());
    };
    try {
      pick("sidebar", "Collapsed");
      expect(sidebarHidden.value).toBe(true);
      expect(sidebarCollapsed.value).toBe(false);
      pick("sidebar-collapse", "Show icons");
      expect(sidebarHidden.value).toBe(false);
      expect(sidebarCollapsed.value).toBe(true);
      pick("sidebar", "Expanded");
      expect(sidebarCollapsed.value).toBe(false);
      expect(localStorage.getItem("mini.hideSidebarOnCollapse")).toBe("false");
      pick("sidebar", "Collapsed");
      expect(sidebarCollapsed.value).toBe(true);
      pick("sidebar-collapse", "Hide completely");
      expect(sidebarHidden.value).toBe(true);
      expect(sidebarCollapsed.value).toBe(false);
    } finally {
      hideSidebarOnCollapse.value = true;
      setSidebarCollapsed(false);
    }
  });

  it("opens the sidebar extras by itself once one of them is not the default", async () => {
    sidebarTint.value = "blue";
    await mount();
    expect(disc("sidebar-more").open).toBe(true);
  });

  it("shows Window backdrop on Windows with the Accessibility lab on, and not elsewhere", async () => {
    expect(labA11yPreview.value).toBe(true);
    await mount();
    expect(root.querySelector('[data-setting="window-backdrop"]')).toBeNull();
    act(() => { render(null, root); });
    document.documentElement.classList.add("mini-windows");
    await mount();
    expect(must(root.querySelector('[data-setting="window-backdrop"]'), "window backdrop").closest("details")).toBeNull();
  });
});
