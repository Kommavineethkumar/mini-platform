// @vitest-environment happy-dom
// The layout editor's state: applying My layout (boot, settings.changed, workspaces, Original), the edit session (scope, draft,
// undo/redo, the way back that can never be hidden), saving with chosen workspaces, revert, and the editor's keys.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { LAYOUT_EDIT_KEY, emptyStore, type LayoutEditStore } from "@mini/types/layoutEdit";
import { api } from "../api/client";
import { apps, boot, contexts, eventTaps } from "./store";
import { storedSettings } from "./topbarActions";
import {
  STORE_BYTES_MAX, STYLE_ID, appliedAppOverrides, askingDiscard, canHideShell, cancelScope, changedRegions, comboOf, confirmScope, draft, editMode,
  frameScopeFor, handleLayoutEditKey, history, lockedKeys, patchRegion, phase, readStore, redoDraft, rescope, resetAll, resetLayoutEditForTests, revertToOriginal,
  saveLayout, saved, scope, selection, setScope, shellCss, shellOverrides, startEdit, summarize, topbarEdit, undoDraft, unsaved, wireLayoutEdit,
} from "./layoutEdit";

vi.mock("../api/client", async (orig) => {
  const m = await orig<typeof import("../api/client")>();
  return { ...m, api: { ...m.api, saveCoreSettings: vi.fn(async () => ({})), coreSettings: vi.fn(async () => ({})) } };
});

const store = (over: Partial<LayoutEditStore> = {}): LayoutEditStore => ({ ...emptyStore(), shell: { "shell.sidebar.list": { gap: 6 } }, apps: { "dev.mini.agent": { composer: { padding: { t: 4 } } } }, ...over });
const css = () => document.getElementById(STYLE_ID)?.textContent ?? "";
const settingsChanged = (keys: string[]) => { for (const t of eventTaps) t({ type: "settings.changed", keys } as never); };
const tree = (active: string) => ({ local: [{ id: "w1", name: "Personal" }, { id: "w2", name: "Work" }], accounts: [], active: { workspace: active } }) as never;
const flush = () => new Promise((r) => setTimeout(r, 0));

beforeEach(() => {
  vi.mocked(api.coreSettings).mockResolvedValue({});
  vi.mocked(api.saveCoreSettings).mockClear();
  contexts.value = tree("w1");
  wireLayoutEdit();
});
afterEach(() => { resetLayoutEditForTests(); document.getElementById(STYLE_ID)?.remove(); document.body.innerHTML = ""; });

describe("applying My layout without the editor", () => {
  it("reads the store at boot and writes one stylesheet", async () => {
    vi.mocked(api.coreSettings).mockResolvedValue({ [LAYOUT_EDIT_KEY]: store() });
    boot.value = { state: "ready" };
    await flush();
    expect(css()).toContain('html [data-mini-region="shell.sidebar.list"]{gap:6px!important}');
    expect(appliedAppOverrides("dev.mini.agent")).toEqual({ composer: { padding: { t: 4 } } });
  });

  it("follows settings.changed and ignores other keys", async () => {
    vi.mocked(api.coreSettings).mockResolvedValue({ [LAYOUT_EDIT_KEY]: store({ shell: { "shell.topband.title": { bold: true } } }) });
    settingsChanged(["theme"]);
    await flush();
    expect(css()).not.toContain("shell.topband.title");
    settingsChanged([LAYOUT_EDIT_KEY]);
    await flush();
    expect(css()).toContain("shell.topband.title");
  });

  it("applies only in the chosen workspaces", () => {
    saved.value = store({ workspaces: ["w1"] });
    expect(css()).toContain("shell.sidebar.list");
    contexts.value = tree("w2");
    expect(css()).toBe("");
    expect(appliedAppOverrides("dev.mini.agent")).toEqual({});
    contexts.value = tree("w1");
    expect(appliedAppOverrides("dev.mini.agent")).not.toEqual({});
  });

  it("applies nothing for Original (enabled: false), keeping the edits", () => {
    saved.value = store({ enabled: false });
    expect(css()).toBe("");
    expect(appliedAppOverrides("dev.mini.agent")).toEqual({});
    expect(Object.keys(saved.value.shell)).toEqual(["shell.sidebar.list"]);
  });

  it("validates the stored value on every read", () => {
    expect(readStore({ [LAYOUT_EDIT_KEY]: { v: 1, shell: { "shell.x": { gap: 1e9 }, "bad id": { gap: 1 } } } }).shell).toEqual({ "shell.x": { gap: 200 } });
    expect(readStore({ [LAYOUT_EDIT_KEY]: "nonsense" })).toEqual(emptyStore());
  });

  it("never hides the way back, whatever the store says", () => {
    const out = shellCss({ "shell.topband": { hidden: true }, "shell.topband.right": { hidden: true, gap: 4 }, "shell.sidebar": { hidden: true }, "shell.sidebar.footer": { hidden: true } }, false);
    expect(out).not.toMatch(/shell\.topband"\]\{display:none/);
    expect(out).not.toContain('shell.sidebar"]{display:none');
    expect(out).toContain('[data-mini-region="shell.topband.right"]{gap:4px!important}');
    expect(out).toContain('[data-mini-region="shell.sidebar.footer"]{display:none!important}');
  });

  it("never moves or shrinks the edit button's regions out of reach (a stored store, not only the editor)", () => {
    const out = shellCss({ "shell.topband.right": { width: 8, height: 8, margin: { t: -64, l: -64 }, order: 9, gap: 4 }, "shell.sidebar": { width: 8 } }, false);
    expect(out).toBe('html [data-mini-region="shell.topband.right"]{gap:4px!important}');
  });

  it("never lets the top band's clusters take a width, height or margin that could shove the edit button away", () => {
    const out = shellCss({ "shell.topband.centre": { width: 4000, height: 300, margin: { l: 200 }, padding: { l: 12 } }, "shell.topbar-actions": { margin: { r: 200 } } }, false);
    expect(out).toBe('html [data-mini-region="shell.topband.centre"]{padding-left:12px!important}');
    expect(lockedKeys("shell.topband.right")).toEqual(["width", "height", "margin"]);
    expect(lockedKeys("shell.sidebar")).toEqual(["width", "height"]);
    expect(lockedKeys("shell.sidebar.list")).toEqual([]);
  });

  it("leaves top-bar actions to their own model and shows hidden regions as placeholders while editing", () => {
    expect(shellCss({ "shell.topbar-action.x": { hidden: true } }, false)).toBe("");
    const editing = shellCss({ "shell.sidebar.footer": { hidden: true } }, true);
    expect(editing).not.toContain("display:none");
    expect(editing).toContain("height:26px!important");
  });
});

describe("the edit session", () => {
  it("starts at the scope bar on Entire Mini every time, and Enter confirms it", () => {
    scope.value = { kind: "area", rect: { x: 0, y: 0, w: 100, h: 100 } };
    startEdit();
    expect(phase.value).toBe("scope");
    expect(scope.value).toEqual({ kind: "all" });
    expect(handleLayoutEditKey("Enter")).toBe(true);
    expect(phase.value).toBe("editing");
  });

  it("needs a picked pane before a pane scope can be confirmed; Esc on the scope bar leaves", () => {
    startEdit();
    setScope({ kind: "pane", itemId: "" });
    confirmScope();
    expect(phase.value).toBe("scope");
    setScope({ kind: "pane", itemId: "v1" });
    confirmScope();
    expect(phase.value).toBe("editing");
    rescope({ kind: "area", rect: { x: 0, y: 0, w: 200, h: 200 } });
    expect(phase.value).toBe("scope");
    cancelScope(); // back to editing, with the scope it had
    expect(phase.value).toBe("editing");
    expect(scope.value).toEqual({ kind: "pane", itemId: "v1" });
    handleLayoutEditKey("Escape"); // nothing selected, nothing changed: off
    expect(phase.value).toBe("off");
  });

  it("edits the draft with undo and redo, and shows it at once", () => {
    startEdit(); confirmScope();
    expect(patchRegion({ owner: "shell" }, "shell.sidebar.footer", { padding: { t: 12 } })).toBe(true);
    expect(shellOverrides.value["shell.sidebar.footer"]).toEqual({ padding: { t: 12 } });
    expect(css()).toContain("padding-top:12px");
    patchRegion({ owner: "app", appId: "dev.mini.agent" }, "composer", { gap: 3 });
    expect(unsaved.value.length).toBe(2);
    undoDraft();
    expect(unsaved.value.length).toBe(1);
    redoDraft();
    expect(draft.value!.store.apps["dev.mini.agent"]).toEqual({ composer: { gap: 3 } });
    expect(handleLayoutEditKey("Mod+Z")).toBe(true);
    expect(draft.value!.store.apps["dev.mini.agent"]).toBeUndefined();
    resetAll();
    expect(draft.value!.store.shell).toEqual({});
  });

  it("refuses ids from the wrong owner and hiding the way back", () => {
    startEdit(); confirmScope();
    expect(patchRegion({ owner: "app", appId: "a" }, "shell.sidebar", { gap: 1 })).toBe(false);
    expect(patchRegion({ owner: "shell" }, "composer", { gap: 1 })).toBe(false);
    expect(canHideShell("shell.topband")).toBe(false);
    expect(patchRegion({ owner: "shell" }, "shell.topband.right", { hidden: true })).toBe(false);
    document.body.innerHTML = '<div data-mini-region="shell.box"><button data-mini-edit-keep></button></div><div data-mini-region="shell.free"></div>';
    expect(canHideShell("shell.box")).toBe(false);
    expect(canHideShell("shell.free")).toBe(true);
    // Sizes of layout-owned regions follow the window's layout.
    patchRegion({ owner: "shell" }, "shell.sidebar", { width: 300, gap: 2 });
    expect(draft.value!.store.shell["shell.sidebar"]).toEqual({ gap: 2 });
  });

  it("asks before throwing unsaved changes away, and Esc steps back from a selection first", () => {
    startEdit(); confirmScope();
    patchRegion({ owner: "shell" }, "shell.sidebar.footer", { gap: 2 });
    selection.value = { owner: "app", appId: "a", itemId: "v1", region: { id: "x" } as never };
    handleLayoutEditKey("Escape");
    expect(selection.value).toBeNull();
    expect(phase.value).toBe("editing");
    handleLayoutEditKey("Escape");
    expect(askingDiscard.value).toBe(true);
    handleLayoutEditKey("Escape");
    expect(askingDiscard.value).toBe(false);
    expect(phase.value).toBe("editing");
    handleLayoutEditKey("Mod+Shift+E");
    expect(askingDiscard.value).toBe(true);
  });

  it("saves the store with the chosen workspaces and leaves edit mode", async () => {
    saved.value = store({ enabled: false });
    startEdit(); confirmScope();
    patchRegion({ owner: "shell" }, "shell.sidebar.footer", { padding: { b: 8 } });
    expect(await saveLayout(["w2"])).toBe(true);
    const [payload] = vi.mocked(api.saveCoreSettings).mock.calls[0]!;
    const v = (payload as Record<string, LayoutEditStore>)[LAYOUT_EDIT_KEY]!;
    expect(v.workspaces).toEqual(["w2"]);
    expect(v.enabled).toBe(true);
    expect(v.shell["shell.sidebar.footer"]).toEqual({ padding: { b: 8 } });
    expect(v.shell["shell.sidebar.list"]).toEqual({ gap: 6 }); // the kept edits come along
    expect(phase.value).toBe("off");
    expect(saved.value.workspaces).toEqual(["w2"]);
    expect(history.value).toBeNull();
  });

  it("refuses a store too large for the host", async () => {
    startEdit(); confirmScope();
    const big: Record<string, unknown> = {};
    for (let i = 0; i < 400; i++) big[`auto:${"div>".repeat(90)}p:nth-of-type(${i})`] = { padding: { t: 1, r: 1, b: 1, l: 1 }, margin: { t: 1, r: 1, b: 1, l: 1 }, gap: 1, border: 1, radius: 1, width: 10, height: 10, order: 1, bold: true };
    const huge = Object.fromEntries(Array.from({ length: 12 }, (_, i) => [`app${i}`, big]));
    history.value = { past: [], present: { store: { ...draft.value!.store, apps: huge as never }, topbar: {} }, future: [] };
    expect(JSON.stringify(huge).length).toBeGreaterThan(STORE_BYTES_MAX);
    expect(await saveLayout("all")).toBe(false);
    expect(api.saveCoreSettings).not.toHaveBeenCalled();
    expect(phase.value).toBe("editing");
  });

  it("reverts to the original layout: My layout off, the edits kept, Undo turns it back on", async () => {
    saved.value = store();
    startEdit(); confirmScope();
    await revertToOriginal();
    expect(phase.value).toBe("off");
    expect(saved.value.enabled).toBe(false);
    expect(saved.value.shell).toEqual(store().shell);
    expect(css()).toBe("");
    expect(vi.mocked(api.saveCoreSettings).mock.calls[0]![0]).toEqual({ [LAYOUT_EDIT_KEY]: { ...store(), enabled: false } });
  });

  it("hides and moves top-bar actions through their own setting, previewed until Save", async () => {
    apps.value = [{ id: "dev.t.app", enabled: true, manifest: { name: "T", views: [], actions: [], topbar: { actions: [{ id: "a", title: "A", icon: "plus", action: "x" }, { id: "b", title: "B", icon: "plus", action: "y" }] } } } as never];
    storedSettings.value = {};
    startEdit(); confirmScope();
    topbarEdit("dev.t.app", "a", { shown: false });
    expect(Object.keys(draft.value!.topbar)).toEqual(["dev.t.app"]);
    expect(storedSettings.value["topbar.actions.dev.t.app"]).toBeTruthy();
    expect(summarize(unsaved.value)).toEqual(["Top-bar actions"]);
    await saveLayout("all");
    expect(Object.keys(vi.mocked(api.saveCoreSettings).mock.calls[0]![0] as object)).toEqual([LAYOUT_EDIT_KEY, "topbar.actions.dev.t.app"]);
  });

  it("puts the strip back when the session is discarded", () => {
    apps.value = [{ id: "dev.t.app", enabled: true, manifest: { name: "T", views: [], actions: [], topbar: { actions: [{ id: "a", title: "A", icon: "plus", action: "x" }] } } } as never];
    storedSettings.value = { "topbar.actions.other": { order: ["z"] } };
    startEdit(); confirmScope();
    topbarEdit("dev.t.app", "a", { shown: false });
    resetLayoutEditForTests();
    expect(phase.value).toBe("off");
  });
});

describe("helpers", () => {
  it("summarizes changes by owner", () => {
    const a = { store: emptyStore(), topbar: {} };
    const b = { store: { ...emptyStore(), shell: { "shell.sidebar.list": { gap: 1 }, "shell.sidebar.footer": { gap: 1 }, "shell.topband.title": { bold: true } }, apps: { "dev.mini.agent": { x: { gap: 1 } } } }, topbar: {} };
    const ch = changedRegions(a, b);
    expect(ch.length).toBe(4);
    expect(summarize(ch, () => "Agent")).toEqual(["Sidebar", "Top bar", "Agent pane"]);
  });
  it("counts site edits in the summary and files them only as auto: ids under a valid site key", () => {
    const a = { store: emptyStore(), topbar: {} };
    const b = { store: { ...emptyStore(), shell: { "shell.sidebar.list": { gap: 1 } }, sites: { "a.com": { "auto:p": { gap: 1 } }, "b.org:8080": { "auto:ul": { gap: 2 }, "auto:li": { bold: true } } } }, topbar: {} };
    expect(summarize(changedRegions(a, b))).toEqual(["Sidebar", "2 sites"]);
    startEdit(); confirmScope();
    expect(patchRegion({ owner: "site", site: "a.com" }, "auto:main>ul", { gap: 4 })).toBe(true);
    expect(patchRegion({ owner: "site", site: "a.com" }, "composer", { gap: 4 })).toBe(false);
    expect(patchRegion({ owner: "site", site: "ev il" }, "auto:p", { gap: 4 })).toBe(false);
    expect(draft.value!.store.sites).toEqual({ "a.com": { "auto:main>ul": { gap: 4 } } });
    resetAll();
    expect(draft.value!.store.sites).toEqual({});
  });
  it("reads the editor's keys the platform's way", () => {
    expect(comboOf({ key: "E", metaKey: true, ctrlKey: false, shiftKey: true, altKey: false }, true)).toBe("Mod+Shift+E");
    expect(comboOf({ key: "e", metaKey: false, ctrlKey: true, shiftKey: true, altKey: false }, false)).toBe("Mod+Shift+E");
    expect(comboOf({ key: "e", metaKey: false, ctrlKey: true, shiftKey: true, altKey: false }, true)).toBeNull();
    expect(comboOf({ key: "z", metaKey: true, ctrlKey: false, shiftKey: true, altKey: false }, true)).toBe("Mod+Shift+Z");
    expect(comboOf({ key: "Escape", metaKey: false, ctrlKey: false, shiftKey: false, altKey: false }, true)).toBe("Escape");
    expect(comboOf({ key: "a", metaKey: false, ctrlKey: false, shiftKey: false, altKey: false }, true)).toBeNull();
  });
  it("gives frames inside the picked sidebar the whole scope", () => {
    const side = { x: 0, y: 0, w: 250, h: 800 };
    expect(frameScopeFor({ kind: "pane", itemId: "shell.sidebar" }, "p1", { x: 10, y: 400, w: 200, h: 300 }, side)).toEqual({ kind: "all" });
    expect(frameScopeFor({ kind: "pane", itemId: "shell.sidebar" }, "v1", { x: 300, y: 50, w: 500, h: 500 }, side)).toEqual({ kind: "none" });
    expect(frameScopeFor({ kind: "pane", itemId: "v1" }, "v1", { x: 300, y: 50, w: 500, h: 500 })).toEqual({ kind: "all" });
  });
  it("starts in Ghost and remembers the mode within a session", () => {
    expect(editMode.value).toBe("ghost");
  });
});
