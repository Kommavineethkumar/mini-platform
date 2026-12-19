// @vitest-environment happy-dom
// "Change it by pointing": "instead of the whole Settings window, only that part's settings open", for a part inside an app. A part's
// panel opens the app's own settings page naming the part and its rows; the page then shows only those rows under the part's name,
// with Show all settings (or Escape) to bring the whole page back on the row the person was on. Save still saves every row. Nothing is
// changed by opening the page.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { h, render } from "preact";
import { act } from "preact/test-utils";
import { AppSettings } from "./AppSettings";
import type { SettingDef } from "@mini/types";
import { api } from "../../api/client";
import { labTypedFields } from "../../state/labSignals";
import { layout } from "../../state/store";
import { emptyLayout } from "../../state/layout";
import { appPartFrom, openAppSettings, resetPointForTests } from "../../frame/layoutEdit/point";
import { appPartFilterFrom, type AppPartFilter } from "./appPartFilter";

const TERMINAL = "dev.mini.terminal";
const fixture = () => ({
  id: TERMINAL, version: "1.0.0", scope: { kind: "workspace", id: "w1" }, source: "local", sha256: "1", installedAt: 1, enabled: true, required: false,
  settings: { fontSize: 13, cursorStyle: "block", scheme: "mini", copyOnSelect: false }, grants: [], uninstallReview: { keep: "k", purge: "p" },
  manifest: {
    id: TERMINAL, name: "Terminal", version: "1.0.0", publisher: { name: "Mini" }, actions: [], views: [], capabilities: [],
    settings: [
      { key: "fontSize", type: "number", title: "Font size", default: 13 },
      { key: "cursorStyle", type: "enum", title: "Cursor", options: ["block", "bar", "underline"], default: "block" },
      { key: "scheme", type: "enum", title: "Colour scheme", options: ["mini", "paper"], default: "mini" },
      { key: "copyOnSelect", type: "boolean", title: "Copy on select", default: false },
    ],
  },
}) as unknown as Awaited<ReturnType<typeof api.app>>;

let root: HTMLElement;
beforeEach(() => {
  vi.stubGlobal("fetch", async () => new Response("", { status: 404 }));
  layout.value = emptyLayout();
  root = document.createElement("div");
  document.body.append(root);
});
afterEach(() => { act(() => { render(null, root); resetPointForTests(); }); root.remove(); vi.restoreAllMocks(); vi.unstubAllGlobals(); vi.useRealTimers(); });

const SCREEN: AppPartFilter = { name: "Terminal screen", rows: ["scheme", "gone", "fontSize"], at: 1 };
const rowKeys = () => [...root.querySelectorAll<HTMLElement>("[data-app-setting]")].map((e) => e.dataset.appSetting);
const sections = () => [...root.querySelectorAll<HTMLElement>("[data-app-section]")].map((e) => e.dataset.appSection);
const button = (label: string) => [...root.querySelectorAll("button")].find((b) => b.textContent?.trim() === label);
const settle = () => act(async () => { for (let i = 0; i < 6; i++) await new Promise((r) => setTimeout(r, 0)); });
const mount = (props: { part?: AppPartFilter; focus?: { section: string; row?: string; at?: unknown } }) => act(async () => {
  render(h(AppSettings, { appId: TERMINAL, tree: undefined, onBack() {}, openApp() {}, toast() {}, onGone() {}, ...props }), root);
});

describe("an app's settings opened from a part", () => {
  it("shows only the part's rows, in its order, under its name, and leaves the rest of the page out", async () => {
    vi.spyOn(api, "app").mockResolvedValue(fixture());
    await mount({ part: SCREEN, focus: { section: "settings", row: "scheme", at: 1 } });
    await vi.waitFor(() => expect(root.querySelector("h1")?.textContent).toBe("Terminal"));
    await settle();
    const group = root.querySelector<HTMLElement>('[role="group"][data-testid="app-part"]');
    expect(group).not.toBeNull();
    expect(group?.textContent).toContain("Terminal screen");
    expect(group?.textContent).toContain("2 settings style this part");
    expect(rowKeys()).toEqual(["scheme", "fontSize"]);
    expect(sections()).toEqual(["settings"]);
    expect(root.textContent).not.toContain("Actions it exports");
    // The row the panel named is lit and holds the keyboard.
    expect(document.activeElement?.closest("[data-app-setting]")?.getAttribute("data-app-setting")).toBe("scheme");
    await act(async () => { await new Promise((r) => setTimeout(r, 80)); });
    expect(root.querySelector('[role="status"]')?.textContent).toBe("Showing only the 2 settings for Terminal screen in Terminal settings.");
  });

  it("puts focus on the Typed Fields JSON textarea when opening, switching or clearing the part filter", async () => {
    const typed = labTypedFields.peek();
    const app = fixture();
    app.manifest.settings = [...(app.manifest.settings ?? []), { key: "templates", type: "json", title: "Templates" } as unknown as SettingDef];
    app.settings = { ...app.settings, templates: { weekly: true } };
    vi.spyOn(api, "app").mockResolvedValue(app);
    const save = vi.spyOn(api, "saveSettings");
    const textarea = () => root.querySelector('[data-app-setting="templates"] textarea');
    const press = async (label: string) => {
      const control = button(label);
      if (!control) throw new Error(`Missing ${label}`);
      await act(() => { control.focus(); control.click(); });
      await settle();
    };
    try {
      labTypedFields.value = true;
      await mount({
        part: { name: "Templates", rows: ["templates"], at: 1 },
        focus: { section: "settings", row: "templates", at: 1 },
      });
      await vi.waitFor(() => expect(textarea()).not.toBeNull());
      await settle();
      expect.soft(document.activeElement).toBe(textarea());

      await press("Show all settings");
      expect.soft(document.activeElement).toBe(textarea());
      await press("Show only these");
      expect.soft(document.activeElement).toBe(textarea());
      await press("Show all settings");
      await press("Hide marks");
      expect.soft(document.activeElement).toBe(textarea());
      expect(save).not.toHaveBeenCalled();
    } finally { labTypedFields.value = typed; }
  });

  it("Show all settings brings the whole page back on the row the keyboard was on", async () => {
    vi.spyOn(api, "app").mockResolvedValue(fixture());
    await mount({ part: SCREEN, focus: { section: "settings", row: "scheme", at: 1 } });
    await vi.waitFor(() => expect(rowKeys()).toEqual(["scheme", "fontSize"]));
    await settle();
    root.querySelector<HTMLElement>('[data-app-setting="fontSize"] input')?.focus();
    await act(() => { button("Show all settings")?.click(); });
    await settle();
    expect(root.querySelector('[data-testid="app-part"]')).toBeNull();
    expect(rowKeys()).toEqual(["fontSize", "cursorStyle", "scheme", "copyOnSelect"]);
    expect(sections()).toContain("granted");
    expect(sections()).toContain("updates");
    expect(root.querySelector('[data-app-setting="fontSize"]')?.classList.contains("app-set-flash")).toBe(true);
    expect(document.activeElement?.closest("[data-app-setting]")?.getAttribute("data-app-setting")).toBe("fontSize");
  });

  it("Escape inside the part's rows shows all settings too, and the same part opened again shows only its rows again", async () => {
    vi.spyOn(api, "app").mockResolvedValue(fixture());
    await mount({ part: SCREEN, focus: { section: "settings", row: "scheme", at: 1 } });
    await vi.waitFor(() => expect(rowKeys()).toEqual(["scheme", "fontSize"]));
    await settle();
    const ev = new KeyboardEvent("keydown", { key: "Escape", bubbles: true, cancelable: true });
    await act(() => { root.querySelector<HTMLElement>('[data-app-setting="scheme"] select')?.dispatchEvent(ev); });
    expect(ev.defaultPrevented).toBe(true);
    await settle();
    expect(rowKeys()).toHaveLength(4);
    await mount({ part: { ...SCREEN, at: 2 }, focus: { section: "settings", row: "scheme", at: 2 } });
    await settle();
    expect(rowKeys()).toEqual(["scheme", "fontSize"]);
    // Another open that names no part (pointing at a part that maps to another section) shows the whole page.
    await mount({ focus: { section: "updates", at: 3 } });
    await settle();
    expect(rowKeys()).toHaveLength(4);
  });

  it("Save from the part's rows saves every row, the hidden ones as they were", async () => {
    vi.spyOn(api, "app").mockResolvedValue(fixture());
    const save = vi.spyOn(api, "saveSettings").mockResolvedValue({} as never);
    await mount({ part: { name: "Terminal screen", rows: ["scheme"], at: 1 }, focus: { section: "settings", row: "scheme", at: 1 } });
    await vi.waitFor(() => expect(rowKeys()).toEqual(["scheme"]));
    expect(root.querySelector('[data-testid="app-part"]')?.textContent).toContain("1 setting styles this part");
    expect(save).not.toHaveBeenCalled();
    const sel = root.querySelector<HTMLSelectElement>('[data-app-setting="scheme"] select');
    if (!sel) throw new Error("no select");
    await act(() => { sel.value = "paper"; sel.dispatchEvent(new Event("change", { bubbles: true })); sel.dispatchEvent(new Event("input", { bubbles: true })); });
    await act(() => { button("Save")?.click(); });
    expect(save).toHaveBeenCalledTimes(1);
    expect(save.mock.calls[0]?.[1]).toMatchObject({ scheme: "paper", fontSize: 13, cursorStyle: "block", copyOnSelect: false });
  });

  it("shows the whole page when none of the part's rows is in the manifest", async () => {
    vi.spyOn(api, "app").mockResolvedValue(fixture());
    await mount({ part: { name: "Old part", rows: ["gone"], at: 1 }, focus: { section: "settings", row: "gone", at: 1 } });
    await vi.waitFor(() => expect(rowKeys()).toHaveLength(4));
    expect(root.querySelector('[data-testid="app-part"]')).toBeNull();
  });
});

describe("the part's rows marked on the whole page", () => {
  const marked = () => [...root.querySelectorAll<HTMLElement>("[data-app-setting][data-part-mark]")].map((e) => e.dataset.appSetting);
  const note = () => root.querySelector<HTMLElement>("[data-part-note]");
  const showAll = async () => {
    vi.spyOn(api, "app").mockResolvedValue(fixture());
    await mount({ part: SCREEN, focus: { section: "settings", row: "scheme", at: 1 } });
    await vi.waitFor(() => expect(rowKeys()).toEqual(["scheme", "fontSize"]));
    await settle();
    // Nothing is marked while only the part's rows show.
    expect(marked()).toEqual([]);
    expect(note()).toBeNull();
    await act(() => { button("Show all settings")?.click(); });
    await settle();
  };

  it("Show all settings marks the part's rows with a dot and names them above the rows, in the part's order", async () => {
    const save = vi.spyOn(api, "saveSettings");
    await showAll();
    expect(rowKeys()).toHaveLength(4);
    expect(marked()).toEqual(["fontSize", "scheme"]);
    expect(root.querySelectorAll("[data-app-setting] .app-part-mark")).toHaveLength(2);
    expect(root.querySelector('[data-app-setting="cursorStyle"] .app-part-mark')).toBeNull();
    expect(note()?.textContent).toContain("Marked on this page for Terminal screen: Colour scheme and Font size.");
    // The note sits in the app's settings, over the rows, and the marks change no value and save nothing.
    expect(note()?.closest('[data-app-section="settings"]')).not.toBeNull();
    expect(root.querySelector<HTMLSelectElement>('[data-app-setting="scheme"] select')?.value).toBe("mini");
    expect(save).not.toHaveBeenCalled();
    // The marked row's control keeps its own name; the dot is hidden from screen readers.
    expect(root.querySelector('[data-app-setting="scheme"] .app-part-mark')?.getAttribute("aria-hidden")).toBe("true");
    await act(async () => { await new Promise((r) => setTimeout(r, 80)); });
    expect(root.querySelector('[role="status"]')?.textContent).toBe("Showing all settings. The 2 settings for Terminal screen are marked: Colour scheme and Font size.");
  });

  it("Escape inside the part's rows marks them too", async () => {
    vi.spyOn(api, "app").mockResolvedValue(fixture());
    await mount({ part: SCREEN, focus: { section: "settings", row: "scheme", at: 1 } });
    await vi.waitFor(() => expect(rowKeys()).toEqual(["scheme", "fontSize"]));
    await settle();
    await act(() => { root.querySelector<HTMLElement>('[data-app-setting="scheme"] select')?.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true, cancelable: true })); });
    await settle();
    expect(marked()).toEqual(["fontSize", "scheme"]);
  });

  it("Show only these brings back only the part's rows, on the marked row the keyboard was on", async () => {
    await showAll();
    root.querySelector<HTMLElement>('[data-app-setting="fontSize"] input')?.focus();
    await act(() => { button("Show only these")?.click(); });
    await settle();
    expect(root.querySelector('[data-testid="app-part"]')?.textContent).toContain("Terminal screen");
    expect(rowKeys()).toEqual(["scheme", "fontSize"]);
    expect(note()).toBeNull();
    expect(document.activeElement?.closest("[data-app-setting]")?.getAttribute("data-app-setting")).toBe("fontSize");
    // And Show all settings marks them again.
    await act(() => { button("Show all settings")?.click(); });
    await settle();
    expect(marked()).toEqual(["fontSize", "scheme"]);
  });

  it("Hide marks takes every mark and the line away and keeps the keyboard on the page", async () => {
    await showAll();
    await act(() => { button("Hide marks")?.click(); });
    await settle();
    expect(marked()).toEqual([]);
    expect(root.querySelector(".app-part-mark")).toBeNull();
    expect(note()).toBeNull();
    expect(rowKeys()).toHaveLength(4);
    expect(document.activeElement?.closest("[data-app-setting]")?.getAttribute("data-app-setting")).toBe("scheme");
  });

  it("a new open of the page starts unmarked: another part, or none", async () => {
    await showAll();
    await mount({ part: { name: "Cursor", rows: ["cursorStyle"], at: 2 }, focus: { section: "settings", row: "cursorStyle", at: 2 } });
    await settle();
    expect(rowKeys()).toEqual(["cursorStyle"]);
    await act(() => { button("Show all settings")?.click(); });
    await settle();
    expect(marked()).toEqual(["cursorStyle"]);
    expect(note()?.textContent).toContain("Marked on this page for Cursor: Cursor.");
    await mount({ focus: { section: "updates", at: 3 } });
    await settle();
    expect(rowKeys()).toHaveLength(4);
    expect(marked()).toEqual([]);
    expect(note()).toBeNull();
  });

  it("marks nothing on a page that was never opened from a part", async () => {
    vi.spyOn(api, "app").mockResolvedValue(fixture());
    await mount({});
    await vi.waitFor(() => expect(rowKeys()).toHaveLength(4));
    await settle();
    expect(marked()).toEqual([]);
    expect(note()).toBeNull();
    expect(button("Show only these")).toBeUndefined();
  });
});

describe("the panel's press", () => {
  it("names the part and its rows in the Library route, and the route reads back as the filter", () => {
    act(() => { openAppSettings(TERMINAL, "settings", "fontSize", appPartFrom({ label: "Terminal screen", section: "settings", row: "fontSize", rows: ["scheme"] })); });
    const params = layout.value.items.find((i) => i.viewId === "library")?.params as Record<string, unknown>;
    expect(params).toMatchObject({ appId: TERMINAL, section: "settings", row: "fontSize", partName: "Terminal screen", partRows: ["fontSize", "scheme"] });
    expect(appPartFilterFrom(params)).toMatchObject({ name: "Terminal screen", rows: ["fontSize", "scheme"] });
  });

  it("names no part for a section other than the app's settings", () => {
    act(() => { openAppSettings(TERMINAL, "widgets", undefined, { name: "Pill", rows: ["x"] }); });
    const params = layout.value.items.find((i) => i.viewId === "library")?.params as Record<string, unknown>;
    expect(params.partName).toBeUndefined();
    expect(appPartFilterFrom(params)).toBeNull();
  });
});

describe("appPartFrom, what a panel passes", () => {
  it("passes a part's label and every row it names, row first; nothing for a part with no row", () => {
    expect(appPartFrom({ label: "Terminal screen", section: "settings", row: "fontSize", rows: ["scheme", "fontSize"] })).toEqual({ name: "Terminal screen", rows: ["fontSize", "scheme"] });
    expect(appPartFrom({ label: "Widgets", section: "widgets" })).toBeUndefined();
    expect(appPartFrom({ label: "Notes list", section: "settings" })).toBeUndefined();
  });
});

it("keeps edits made while App Settings saves an earlier draft", async () => {
  const load = vi.spyOn(api, "app").mockResolvedValue(fixture());
  type Saved = Awaited<ReturnType<typeof api.saveSettings>>;
  let finish = (_saved: Saved): void => {};
  const pending = new Promise<Saved>(resolve => { finish = resolve; });
  const save = vi.spyOn(api, "saveSettings").mockReturnValueOnce(pending).mockResolvedValue({} as Saved);
  await mount({ part: SCREEN });
  await vi.waitFor(() => expect(rowKeys()).toContain("fontSize"));
  const pick = root.querySelector<HTMLSelectElement>('[data-app-setting="scheme"] select');
  const font = () => root.querySelector<HTMLInputElement>('[data-app-setting="fontSize"] input');
  if (!pick || !font()) throw new Error("Missing fixture controls");
  const edit = (el: HTMLInputElement | HTMLSelectElement, value: string) => {
    el.value = value;
    el.dispatchEvent(new Event("input", { bubbles: true }));
    el.dispatchEvent(new Event("change", { bubbles: true }));
  };
  try {
    await act(() => edit(pick, "paper"));
    await act(() => button("Save")?.click());
    expect(save).toHaveBeenCalledExactlyOnceWith(TERMINAL,
      expect.objectContaining({ scheme: "paper", fontSize: 13 }));
    const latest = font();
    if (!latest) throw new Error("Missing font size");
    await act(() => edit(latest, "17"));
    const persisted = fixture();
    persisted.settings = { ...persisted.settings, scheme: "paper" };
    load.mockResolvedValue(persisted);
  } finally {
    await act(async () => { finish({} as Saved); await pending; });
  }
  await vi.waitFor(() => expect(load).toHaveBeenCalledTimes(2));
  await settle();
  expect(font()?.value).toBe("17");
  const next = button("Save");
  expect(next?.disabled).toBe(false);
  await act(() => next?.click());
  expect(save).toHaveBeenLastCalledWith(TERMINAL, expect.objectContaining({ scheme: "paper", fontSize: 17 }));
});
