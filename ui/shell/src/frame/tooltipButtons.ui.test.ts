// @vitest-environment happy-dom
// The top band's pane-count and Edit layout buttons and the sidebar's "All apps" and menu buttons take the kit tooltip (design 7.6):
// in "kit" mode the label and the shortcut as keycaps, no `title`, the accessible name unchanged; in "native" mode the `title`
// is what it was before (label and shortcut in brackets).
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { h, render } from "preact";
import { act } from "preact/test-utils";
import { TOOLTIP_REST_MS, formatShortcut, setTooltipMode, shortcutTitle } from "@mini/kit";
import { Frame } from "./Frame";
import { apps, focusedId, layout, sidebarCollapsed, sidebarSheet, winW } from "../state/store";
import { must } from "../testSupport";
import { shortcutPrefs } from "../state/shortcuts";
import { EMPTY_PREFS } from "../state/shortcutsModel";
vi.mock("./sidebar/commands", () => ({ sidebarCommand: vi.fn() }));
vi.mock("./Panes", () => ({ Panes: () => null, isInteracting: () => false, ViewBody: () => null, PaneHeader: () => null, dropHoverSignal: { value: null } }));
vi.mock("./layer/FrameLayer", () => ({ FrameLayer: () => null }));

let root: HTMLElement;
beforeEach(() => {
  vi.useFakeTimers(); vi.stubGlobal("fetch", vi.fn(() => new Promise(() => {})));
  localStorage.clear();
  apps.value = [{ id: "dev.test.notes", enabled: true, scope: { kind: "local" }, manifest: { name: "Notes", category: "productivity", capabilities: [], entry: { ui: "index.html" }, views: [{ id: "main", title: "Notes", surface: "pane" }] } }] as never;
  winW.value = 1400; sidebarCollapsed.value = false; sidebarSheet.value = false;
  layout.value = { mode: 1, items: [] }; focusedId.value = null;
  root = document.createElement("div"); document.body.appendChild(root);
});
afterEach(() => {
  act(() => render(null, root)); root.remove(); document.getElementById("mini-overlay-root")?.remove();
  setTooltipMode("native"); vi.useRealTimers(); vi.unstubAllGlobals(); vi.clearAllMocks();
});

const pick = (sel: string) => must(root.querySelector<HTMLButtonElement>(sel));
const mount = () => act(() => render(h(Frame, {}), root));
const rest = (el: Element) => {
  act(() => { el.dispatchEvent(new PointerEvent("pointerenter", { pointerType: "mouse" })); });
  act(() => { vi.advanceTimersByTime(TOOLTIP_REST_MS + 20); });
  return document.querySelector<HTMLElement>('[role="tooltip"]');
};

const BUTTONS: { name: string; sel: string; label: string; shortcut: string | null; name_: string }[] = [
  { name: "top band, two panes", sel: '.tb-layouts .ib[aria-label="2 panes"]', label: "2 panes", shortcut: "Mod+2", name_: "2 panes" },
  { name: "sidebar, menu button", sel: '.sb-ib[aria-haspopup="menu"]', label: "Sidebar layout", shortcut: null, name_: "Sidebar menu: layout" },
];

describe.each(BUTTONS)("$name", (b) => {
  const nativeTitle = b.shortcut ? shortcutTitle(b.label, b.shortcut) : b.label;
  it("native mode: the title is what it was, the name is the same, no kit tooltip", () => {
    mount();
    const el = pick(b.sel);
    expect(el.getAttribute("title")).toBe(nativeTitle);
    expect(el.getAttribute("aria-label")).toBe(b.name_);
    expect(rest(el)).toBeNull();
  });
  it("kit mode: no title, the same name, and the tooltip says the label with the shortcut as keycaps", () => {
    setTooltipMode("kit");
    mount();
    const el = pick(b.sel);
    expect(el.hasAttribute("title")).toBe(false);
    expect(el.getAttribute("aria-label")).toBe(b.name_);
    const tip = must(rest(el));
    expect(tip.textContent).toContain(b.label);
    const caps = tip.querySelector("kbd.kbd");
    if (b.shortcut) expect(must(caps).textContent).toBe(formatShortcut(b.shortcut));
    else expect(caps).toBeNull();
    // it says more than the name (a shortcut, or a title that differs from the name), so it describes the button
    expect(el.getAttribute("aria-describedby")).toBe(tip.id);
  });
});

describe("top band, one look for every tip", () => {
  it("Inbox and the layout menu have the kit's tip too, which adds nothing to a name that says it", () => {
    setTooltipMode("kit");
    mount();
    for (const [sel, words] of [[".topband .tb-inbox", "Inbox"], [".topband .lp-btn", "Arrange and saved layouts"], [".topband .island", "Activity: nothing is running"]]) {
      const el = pick(sel);
      expect(el.hasAttribute("title"), sel).toBe(false);
      expect(must(rest(el)).textContent, sel).toBe(words);
      act(() => { el.dispatchEvent(new PointerEvent("pointerleave", { pointerType: "mouse" })); });
    }
    expect(pick(".topband .lp-btn").hasAttribute("aria-describedby")).toBe(false);
  });
  it("shows the key the person chose, and none once it has none", () => {
    setTooltipMode("kit");
    mount();
    const tip = () => { const el = pick('.tb-layouts .ib[aria-label="2 panes"]'); const t = must(rest(el)).querySelector("kbd.kbd")?.textContent; act(() => { el.dispatchEvent(new PointerEvent("pointerleave", { pointerType: "mouse" })); }); return t; };
    expect(tip()).toBe(formatShortcut("Mod+2"));
    act(() => { shortcutPrefs.value = { ...EMPTY_PREFS, overrides: { "layoutColumns.2": { key: "Mod+Alt+2" } } }; });
    expect(tip()).toBe(formatShortcut("Mod+Alt+2"));
    act(() => { shortcutPrefs.value = { ...EMPTY_PREFS, overrides: { "layoutColumns.2": { key: null } } }; });
    expect(tip()).toBeUndefined();
    act(() => { shortcutPrefs.value = EMPTY_PREFS; });
  });
});

describe("sidebar, All apps in the collapsed rail", () => {
  const sel = '.sb-top .app-row .app-btn[aria-label^="All apps"]';
  it("native: the title is `All apps (shortcut)`; kit: keycaps, no title, the name unchanged", () => {
    sidebarCollapsed.value = true;
    mount();
    const el = pick(sel);
    const name = el.getAttribute("aria-label");
    expect(el.getAttribute("title")).toBe(shortcutTitle("All apps", "Mod+Shift+A"));
    act(() => render(null, root));
    setTooltipMode("kit");
    mount();
    const kit = pick(sel);
    expect(kit.hasAttribute("title")).toBe(false);
    expect(kit.getAttribute("aria-label")).toBe(name);
    const tip = must(rest(kit));
    expect(tip.textContent).toContain("All apps");
    expect(must(tip.querySelector("kbd.kbd")).textContent).toBe(formatShortcut("Mod+Shift+A"));
  });
});
