// @vitest-environment happy-dom
// Flows SHL-15 and SHL-19 in the frame: Rename in the band's layout picker (Enter saves, Escape cancels and the picker stays
// open, an empty or taken name is refused in words under the field), Delete with Undo from the picker and the sidebar's
// menu, and Apply of a received layout naming its sender with Undo.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { h, render } from "preact";
import { act } from "preact/test-utils";
import { encodeBundle } from "@mini/types/layoutBundle";
import { Frame } from "./Frame";
import { apps, contexts, layout, sidebarCollapsed, toasts, winW } from "../state/store";
import { columns, emptyLayout, type ViewItem } from "../state/layout";
import { SAVED_LAYOUTS_KEY, saveCurrentLayout, savedLayouts } from "../state/savedLayouts";
import { decodeHere, sharedWithMe, team, type Arrangement, type Bundle } from "../state/sharedLayouts";
import { layoutsOpen } from "./sidebar/PinnedLayouts";

vi.mock("./sidebar/commands", () => ({ sidebarCommand: vi.fn() }));
vi.mock("./layer/FrameLayer", () => ({ FrameLayer: () => null, FrameSlot: () => null, syncFrameLayerNow: () => {} }));
vi.mock("../api/client", async (orig) => {
  const m = await orig<typeof import("../api/client")>();
  const never = () => new Promise(() => {});
  return { ...m, api: { ...m.api, saveCoreSettings: vi.fn(async () => ({})), coreSettings: vi.fn(async () => ({})), portal: vi.fn(never), orgConfig: vi.fn(never), invoke: vi.fn(never) } };
});

const NOTES = "dev.mini.notes", TERM = "dev.mini.terminal";
const app = (id: string, name: string) => ({ id, enabled: true, scope: { kind: "local" }, manifest: { name, category: "tool", capabilities: [], entry: { ui: "index.html" }, views: [{ id: "main", title: name, slots: ["pane", "dock"] }] } }) as never;
const term: ViewItem = { id: "t1", appId: TERM, viewId: "main", slot: "pane" };
const notes: ViewItem = { id: "n1", appId: NOTES, viewId: "main", slot: "pane" };
const local = { local: [{ id: "local:home", name: "Home" }], accounts: [], active: { workspace: "local:home" } } as never;
const portal = {
  local: [],
  accounts: [{ id: "acct_1", portalUrl: "https://p", user: { id: "usr_r", email: "r@a", name: "Rahul" }, orgs: [{ id: "acme", name: "Acme", role: "member", workspaces: [{ id: "ws_1", name: "Eng", role: "member", projects: [] }] }] }],
  active: { account: "acct_1", org: "acme", workspace: "acct_1/ws_1" },
} as never;

let root: HTMLElement;
const click = (el: Element | null | undefined) => act(() => { (el as HTMLElement).click(); });
const must = <T,>(x: T | null | undefined): T => { if (x === null || x === undefined) throw new Error("expected it to be there"); return x; };
const pickerOrNull = () => document.querySelector<HTMLElement>('[role="menu"][aria-label="Arrange and saved layouts"]');
const picker = () => must(pickerOrNull());
const openPicker = () => click(document.querySelector('.tb-layouts [aria-label="Arrange and saved layouts"]'));
const names = () => [...picker().querySelectorAll<HTMLElement>(".lp-row .lp-name")].map((n) => n.textContent);
const field = () => must(picker().querySelector<HTMLInputElement>(".lp-rename input"));
const type = (text: string) => act(() => { const el = field(); el.value = text; el.dispatchEvent(new Event("input", { bubbles: true })); });
const key = (k: string) => act(() => { field().dispatchEvent(new KeyboardEvent("keydown", { key: k, bubbles: true, cancelable: true })); });
const lastToast = () => must(toasts.value.at(-1));
const stored = () => JSON.parse(must(localStorage.getItem(SAVED_LAYOUTS_KEY)));

const mount = (ctx: never = local) => {
  contexts.value = ctx;
  root = document.createElement("div"); document.body.appendChild(root);
  act(() => render(h(Frame, {}), root));
};
beforeEach(() => {
  vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
  vi.stubGlobal("fetch", vi.fn(() => new Promise(() => {})));
  localStorage.removeItem(SAVED_LAYOUTS_KEY);
  savedLayouts.value = []; toasts.value = [];
  apps.value = [app(TERM, "Terminal"), app(NOTES, "Notes")];
  winW.value = 1400; sidebarCollapsed.value = false;
  layoutsOpen.value = true; // the sidebar's "Layouts · N" row starts folded; these tests work in the open list
});
afterEach(() => {
  act(() => render(null, root)); root.remove();
  layout.value = emptyLayout(); apps.value = []; contexts.value = null; savedLayouts.value = []; toasts.value = []; team.value = null; sharedWithMe.value = []; layoutsOpen.value = false;
  localStorage.removeItem(SAVED_LAYOUTS_KEY);
  vi.useRealTimers(); vi.unstubAllGlobals(); vi.clearAllMocks();
});

describe("Rename in the layout picker (SHL-15)", () => {
  it("edits the name in place; Enter saves it, and focus goes back to the row's Rename", () => {
    mount();
    act(() => { layout.value = { mode: 2, items: [term, notes] }; });
    act(() => { saveCurrentLayout({ name: "Writing desk" }); });
    openPicker();
    click(picker().querySelector('[aria-label="Rename Writing desk"]'));
    expect(field().value).toBe("Writing desk");
    expect(document.activeElement).toBe(field());
    expect(field().hasAttribute("data-own-escape")).toBe(true);
    type("Launch desk");
    key("Enter");
    expect(must(savedLayouts.value[0]).name).toBe("Launch desk");
    expect(stored()[0].name).toBe("Launch desk");
    expect(picker().querySelector(".lp-rename")).toBeNull();
    expect(names()).toEqual(["Launch desk"]);
    act(() => { vi.runOnlyPendingTimers(); });
    expect(document.activeElement).toBe(picker().querySelector('[aria-label="Rename Launch desk"]'));
  });

  it("a Return that ends a word written with an input method does not end the name", () => {
    mount();
    act(() => { layout.value = { mode: 2, items: [term, notes] }; });
    act(() => { saveCurrentLayout({ name: "Writing desk" }); });
    openPicker();
    click(picker().querySelector('[aria-label="Rename Writing desk"]'));
    type("Launch");
    act(() => { field().dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", isComposing: true, bubbles: true, cancelable: true })); });
    expect(field().value).toBe("Launch");
    key("Enter");
    expect(picker().querySelector(".lp-rename")).toBeNull();
  });

  it("refuses an empty name or one already taken, in words under the field, and changes nothing", () => {
    mount();
    act(() => { saveCurrentLayout({ name: "Writing desk", includeApps: false }); saveCurrentLayout({ name: "Review bench", includeApps: false }); });
    openPicker();
    click(picker().querySelector('[aria-label="Rename Writing desk"]'));
    type("   ");
    key("Enter");
    const errOrNull = () => picker().querySelector<HTMLElement>(".lp-rename-err");
    const err = () => must(errOrNull());
    expect(err().getAttribute("role")).toBe("alert");
    expect(err().textContent).toBe("A layout needs a name. Type one, or press Escape to keep the old one.");
    expect(field().getAttribute("aria-invalid")).toBe("true");
    expect(field().getAttribute("aria-describedby")).toBe(err().id);
    type("REVIEW bench");
    expect(errOrNull()).toBeNull(); // typing clears the reason
    click(picker().querySelector(".lp-rename .lp-savebtn"));
    expect(err().textContent).toBe("Another saved layout is already called “Review bench”. Pick a different name.");
    expect(savedLayouts.value.map((s) => s.name)).toEqual(["Review bench", "Writing desk"]);
  });

  it("Escape cancels the rename and keeps the picker open; the next Escape closes it", () => {
    mount();
    act(() => { saveCurrentLayout({ name: "Writing desk", includeApps: false }); });
    openPicker();
    click(picker().querySelector('[aria-label="Rename Writing desk"]'));
    type("Something else");
    key("Escape");
    expect(pickerOrNull()).not.toBeNull();
    expect(picker().querySelector(".lp-rename")).toBeNull();
    expect(names()).toEqual(["Writing desk"]);
    expect(must(savedLayouts.value[0]).name).toBe("Writing desk");
    act(() => { document.body.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true, cancelable: true })); });
    expect(pickerOrNull()).toBeNull();
  });
});

describe("Delete with Undo (SHL-15)", () => {
  it("from the picker: gone at once, and Undo brings it back in its place", () => {
    mount();
    act(() => { saveCurrentLayout({ name: "One", includeApps: false }); saveCurrentLayout({ name: "Two", includeApps: false, pinned: true }); saveCurrentLayout({ name: "Three", includeApps: false }); });
    const before = structuredClone(savedLayouts.value);
    openPicker();
    click(picker().querySelector('[aria-label="Delete Two"]'));
    expect(names()).toEqual(["Three", "One"]);
    expect(lastToast()).toMatchObject({ text: "Deleted “Two”.", action: "Undo" });
    act(() => { lastToast().onAction?.(); });
    expect(savedLayouts.value).toEqual(before);
    expect(names()).toEqual(["Three", "Two", "One"]);
  });

  it("from the sidebar's menu too", () => {
    mount();
    act(() => { layout.value = { mode: 2, items: [term, notes] }; });
    act(() => { saveCurrentLayout({ name: "Pair", pinned: true }); });
    click(root.querySelector('.sb-lays [aria-label="More for Pair"]'));
    const menu = must(document.querySelector<HTMLElement>('[role="menu"][aria-label="Layout Pair"]'));
    click([...menu.querySelectorAll<HTMLElement>('[role="menuitem"]')].find((m) => m.textContent?.includes("Delete")));
    expect(savedLayouts.value).toEqual([]);
    expect(root.querySelector(".sb-lays")).toBeNull();
    act(() => { lastToast().onAction?.(); });
    expect(savedLayouts.value.map((s) => s.name)).toEqual(["Pair"]);
    expect(root.querySelector(".sb-lays")).not.toBeNull();
  });
});

describe("Rename from the sidebar (SHL-15)", () => {
  const sideField = () => must(root.querySelector<HTMLInputElement>(".sb-lays .lp-rename input"));
  const sideType = (text: string) => act(() => { const el = sideField(); el.value = text; el.dispatchEvent(new Event("input", { bubbles: true })); });
  const sideKey = (k: string) => act(() => { sideField().dispatchEvent(new KeyboardEvent("keydown", { key: k, bubbles: true, cancelable: true })); });
  const openRename = (name: string) => {
    click(root.querySelector(`.sb-lays [aria-label="More for ${name}"]`));
    const menu = must(document.querySelector<HTMLElement>(`[role="menu"][aria-label="Layout ${name}"]`));
    click([...menu.querySelectorAll<HTMLElement>('[role="menuitem"]')].find((m) => m.textContent?.includes("Rename")));
  };

  it("the pinned row's menu has Rename; the row becomes the name field and Enter saves", () => {
    mount();
    act(() => { layout.value = { mode: 2, items: [term, notes] }; });
    act(() => { saveCurrentLayout({ name: "Pair", pinned: true }); });
    openRename("Pair");
    expect(sideField().value).toBe("Pair");
    sideType("Review bench");
    sideKey("Enter");
    expect(savedLayouts.value.map((s) => s.name)).toEqual(["Review bench"]);
    expect(root.querySelector(".sb-lays .lp-rename")).toBeNull();
    expect(root.querySelector(".sb-lays .sb-lay .t")?.textContent).toBe("Review bench");
    act(() => { vi.runAllTimers(); });
    expect(document.activeElement?.getAttribute("aria-label")).toBe("More for Review bench");
  });

  it.each([true, false])("keeps newer keyboard focus after cancelling a pinned rename (before paint: %s)", beforePaint => {
    mount();
    act(() => { saveCurrentLayout({ name: "Pair", pinned: true }); });
    openRename("Pair");
    sideType("Discarded");
    const field = sideField();
    expect(document.activeElement).toBe(field);
    const outside = document.createElement("button");
    document.body.append(outside);
    try {
      const pressEscape = () => field.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true, cancelable: true }));
      act(() => {
        pressEscape();
        if (beforePaint) outside.focus();
      });
      if (!beforePaint) outside.focus();
      expect(field.isConnected).toBe(false);
      expect(savedLayouts.value.map(s => s.name)).toEqual(["Pair"]);
      expect(root.querySelector('[aria-label="More for Pair"]')).not.toBeNull();
      act(() => { vi.runOnlyPendingTimers(); });
      expect(document.activeElement).toBe(outside);
    } finally {
      outside.remove();
    }
  });

  it("refuses an empty or taken name under the field; Escape keeps the old name", () => {
    mount();
    act(() => { layout.value = { mode: 2, items: [term, notes] }; });
    act(() => { saveCurrentLayout({ name: "Pair", pinned: true }); saveCurrentLayout({ name: "Solo" }); });
    openRename("Pair");
    sideType("  ");
    sideKey("Enter");
    expect(root.querySelector(".sb-lays .lp-rename-err")?.textContent).toContain("A layout needs a name");
    sideType("solo");
    sideKey("Enter");
    expect(root.querySelector(".sb-lays .lp-rename-err")?.textContent).toContain("Pick a different name");
    sideKey("Escape");
    expect(savedLayouts.value.map((s) => s.name).sort()).toEqual(["Pair", "Solo"]);
    expect(root.querySelector(".sb-lays .lp-rename")).toBeNull();
  });
});

describe("Apply with Undo (SHL-15, SHL-19)", () => {
  it("a saved layout applied from the picker can be undone from its toast", () => {
    mount();
    act(() => { layout.value = { mode: 2, items: [term, notes] }; });
    act(() => { saveCurrentLayout({ name: "Pair" }); });
    const mine = { mode: 1 as const, items: [term] };
    act(() => { layout.value = mine; });
    openPicker();
    click(picker().querySelector('[aria-label="Apply Pair"]'));
    expect(columns(layout.value)).toHaveLength(2);
    expect(lastToast()).toMatchObject({ text: "Applied “Pair”.", action: "Undo" });
    act(() => { lastToast().onAction?.(); });
    expect(layout.value).toEqual(mine);
  });

  it("a layout someone shared says who sent it, and Undo returns the arrangement from before", async () => {
    mount(portal);
    const arrangement: Arrangement = { name: "Review bench", kind: "bundle", mode: 2, weights: [1, 1], panes: [{ col: 0, appId: NOTES, viewId: "main" }, { col: 1, appId: TERM, viewId: "main" }] };
    const b = encodeBundle({ name: "Review bench", parts: { arrangement } }) as Bundle;
    const mine = { mode: 1 as const, items: [term] };
    act(() => {
      layout.value = mine;
      sharedWithMe.value = [{ id: "m1", kind: "share", sender: "Tomas Reyes", senderAddress: "user:usr_t", at: 1, decoded: decodeHere(JSON.parse(JSON.stringify(b)), (id) => id === NOTES || id === TERM) }];
    });
    openPicker();
    await act(async () => { (picker().querySelector('[aria-label="Apply Review bench"]') as HTMLElement).click(); });
    expect(columns(layout.value).map((c) => c.appId)).toEqual([NOTES, TERM]);
    expect(lastToast()).toMatchObject({ text: "Applied Tomas Reyes’s “Review bench”.", action: "Undo" });
    act(() => { lastToast().onAction?.(); });
    expect(layout.value).toEqual(mine);
    expect(lastToast().text).toBe("Back to your arrangement.");
  });
});
