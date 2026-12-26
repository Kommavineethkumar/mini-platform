// @vitest-environment happy-dom
import { afterEach, describe, expect, it, vi } from "vitest";
import { api } from "../api/client";
import { GLANCE_ACTIONS_MAX, GLANCE_WIDGETS_MAX } from "./glanceModel";
import {
  addMenubarWidget, EMPTY_MENUBAR, isMenubarDefault, MENUBAR_KEY, menubarPrefs, parseMenubarPrefs, pinMenubarAction, placedInMenubar,
  removeMenubarWidget, resetMenubar, saveMenubar, setMenubarAppShown, setMenubarInput, unpinMenubarAction, withMenubarDefaults, type MenubarPrefs, type WidgetApps,
} from "./menubarPrefs";

const many = <T,>(n: number, f: (i: number) => T) => Array.from({ length: n }, (_, i) => f(i));
const manifests: Record<string, unknown> = {
  "dev.mini.capital": { widgets: [{ id: "pnl", title: "Capital", action: "x", placements: ["dashboard", "menubar"] }, { id: "big", title: "Chart", action: "x" }] },
  "dev.mini.notes": { topbar: { actions: [{ id: "new", title: "New note", icon: "plus", action: "notes.create.v1" }] } },
};
const manifestOf = (id: string) => manifests[id] as never;

afterEach(() => { vi.restoreAllMocks(); menubarPrefs.value = EMPTY_MENUBAR; });

describe("menu bar prefs", () => {
  it("parses nothing, and anything that is not prefs, as empty", () => {
    for (const raw of [null, undefined, 1, "x", [], { widgets: "no", actions: 3, hideActivities: {}, hideStatus: null }]) {
      expect(parseMenubarPrefs(raw)).toEqual(EMPTY_MENUBAR);
    }
  });

  it("enforces the caps of 4 and 6 and drops repeats and wrong shapes", () => {
    expect(GLANCE_WIDGETS_MAX).toBe(4);
    expect(GLANCE_ACTIONS_MAX).toBe(6);
    const p = parseMenubarPrefs({
      widgets: [{ app: "a", widget: "w0" }, { app: "a", widget: "w0" }, { app: "", widget: "w" }, { app: 1 }, null, ...many(9, (i) => ({ app: "a", widget: `x${i}` }))],
      actions: [{ appId: "a", id: "a0" }, { appId: "a", id: "a0" }, { id: "x" }, ...many(9, (i) => ({ appId: "a", id: `y${i}` }))],
      hideActivities: ["a", "a", 3, ""], hideStatus: ["b"], extra: true,
    });
    expect(p.widgets).toHaveLength(4);
    expect(p.widgets[0]).toEqual({ app: "a", widget: "w0" });
    expect(p.widgets[1]).toEqual({ app: "a", widget: "x0" });
    expect(p.actions).toHaveLength(6);
    expect(p.hideActivities).toEqual(["a"]);
    expect(p.hideStatus).toEqual(["b"]);
    expect(Object.keys(p).sort()).toEqual(["actions", "hideActivities", "hideStatus", "widgets"]);
  });

  it("adds and removes without repeats, and stops at the caps", () => {
    let p: MenubarPrefs = EMPTY_MENUBAR;
    for (let i = 0; i < 6; i++) p = addMenubarWidget(p, { app: "a", widget: `w${i}` });
    expect(p.widgets.map((w) => w.widget)).toEqual(["w0", "w1", "w2", "w3"]);
    expect(addMenubarWidget(p, { app: "a", widget: "w0" })).toBe(p);
    p = removeMenubarWidget(p, { app: "a", widget: "w1" });
    expect(p.widgets.map((w) => w.widget)).toEqual(["w0", "w2", "w3"]);
    expect(removeMenubarWidget(p, { app: "a", widget: "nope" })).toBe(p);
    for (let i = 0; i < 8; i++) p = pinMenubarAction(p, { appId: "a", id: `a${i}` });
    expect(p.actions).toHaveLength(6);
    expect(pinMenubarAction(p, { appId: "a", id: "a0" })).toBe(p);
    expect(unpinMenubarAction(p, { appId: "a", id: "a0" }).actions).toHaveLength(5);
    expect(unpinMenubarAction(p, { appId: "b", id: "a0" })).toBe(p);
  });

  it("hides and shows an app's activities and status separately", () => {
    let p = setMenubarAppShown(EMPTY_MENUBAR, "a", "activities", false);
    expect(p).toMatchObject({ hideActivities: ["a"], hideStatus: [] });
    expect(setMenubarAppShown(p, "a", "activities", false)).toBe(p);
    p = setMenubarAppShown(p, "a", "status", false);
    p = setMenubarAppShown(p, "a", "activities", true);
    expect(p).toMatchObject({ hideActivities: [], hideStatus: ["a"] });
    expect(setMenubarAppShown(p, "b", "status", true)).toBe(p);
  });

  it("draws only what installed apps still offer, and keeps the stored choice", () => {
    const p = parseMenubarPrefs({
      widgets: [{ app: "dev.mini.capital", widget: "pnl" }, { app: "dev.mini.capital", widget: "big" }, { app: "dev.mini.capital", widget: "gone" }, { app: "dev.gone", widget: "w" }],
      actions: [{ appId: "dev.mini.notes", id: "new" }, { appId: "dev.mini.notes", id: "gone" }, { appId: "dev.gone", id: "x" }],
    });
    expect(placedInMenubar(p, manifestOf)).toEqual({
      widgets: [{ appId: "dev.mini.capital", widget: "pnl", title: "Capital" }],
      actions: [{ appId: "dev.mini.notes", id: "new", label: "New note", icon: "plus" }],
    });
    expect(p.widgets).toHaveLength(4);
    expect(placedInMenubar(EMPTY_MENUBAR, manifestOf)).toEqual({ widgets: [], actions: [] });
  });

  it("saves under one core setting and resetMenubar clears everything", async () => {
    vi.spyOn(api, "coreSettings").mockResolvedValue({});
    const save = vi.spyOn(api, "saveCoreSettings").mockResolvedValue(undefined as never);
    const p = pinMenubarAction(addMenubarWidget(EMPTY_MENUBAR, { app: "a", widget: "w" }), { appId: "a", id: "x" });
    await saveMenubar(p);
    expect(save).toHaveBeenLastCalledWith({ [MENUBAR_KEY]: p });
    expect(menubarPrefs.value).toBe(p);
    await saveMenubar(p);
    expect(save).toHaveBeenCalledTimes(1);
    await resetMenubar();
    expect(save).toHaveBeenLastCalledWith({ [MENUBAR_KEY]: null });
    expect(isMenubarDefault(menubarPrefs.value)).toBe(true);
  });

  it("puts the earlier choices back when the save fails", async () => {
    vi.spyOn(api, "saveCoreSettings").mockRejectedValue(new Error("offline"));
    await saveMenubar(addMenubarWidget(EMPTY_MENUBAR, { app: "a", widget: "w" }));
    expect(menubarPrefs.value).toBe(EMPTY_MENUBAR);
  });
});

describe("the widgets shown until they are turned off", () => {
  const NEXT = { app: "dev.mini.schedule", widget: "next" }, FOCUS = { app: "dev.mini.focus", widget: "active" }, MINE = { app: "dev.mini.teamboard", widget: "my-open" };
  const appWith = (w: string, o: { enabled?: boolean; placements?: string[] } = {}) => ({ enabled: o.enabled ?? true, manifest: { widgets: [{ id: w, title: w, action: "x", placements: o.placements ?? ["menubar"] }] } });
  const all = new Map([[NEXT.app, appWith("next")], [FOCUS.app, appWith("active")], [MINE.app, appWith("my-open")]]) as unknown as WidgetApps;
  const shown = (p: MenubarPrefs, apps = all) => withMenubarDefaults(p, apps).widgets;
  const mine = (n: number) => many(n, (i) => ({ app: "a", widget: `w${i}` }));

  it("adds them after what the person placed, up to the cap, and never over an earlier choice", () => {
    expect(shown(EMPTY_MENUBAR)).toEqual([NEXT, FOCUS, MINE]);
    expect(shown({ ...EMPTY_MENUBAR, widgets: [MINE] })).toEqual([MINE, NEXT, FOCUS]);
    expect(shown({ ...EMPTY_MENUBAR, widgets: mine(2) })).toEqual([...mine(2), NEXT, FOCUS]);
    const full = { ...EMPTY_MENUBAR, widgets: mine(4) };
    expect(withMenubarDefaults(full, all)).toBe(full);
  });

  it("gives no place to one whose app is missing, off or does not offer it", () => {
    const apps = new Map([[NEXT.app, appWith("next", { enabled: false })], [FOCUS.app, appWith("active", { placements: ["sidebar"] })]]) as unknown as WidgetApps;
    expect(withMenubarDefaults(EMPTY_MENUBAR, apps)).toBe(EMPTY_MENUBAR);
  });

  it("stays off once turned off, comes back when turned on, and reads old settings unchanged", () => {
    const off = removeMenubarWidget(EMPTY_MENUBAR, FOCUS, all);
    expect(off).toEqual({ ...EMPTY_MENUBAR, offWidgets: [FOCUS] });
    expect(isMenubarDefault(off)).toBe(false);
    expect(shown(off)).toEqual([NEXT, MINE]);
    expect(parseMenubarPrefs(JSON.parse(JSON.stringify(off)))).toEqual(off);
    expect(addMenubarWidget(off, FOCUS)).toEqual(EMPTY_MENUBAR);
    expect(addMenubarWidget(EMPTY_MENUBAR, FOCUS)).toBe(EMPTY_MENUBAR); // on already: a default is never saved as a choice
    expect(parseMenubarPrefs({ widgets: [NEXT], offWidgets: "no" })).toEqual({ ...EMPTY_MENUBAR, widgets: [NEXT] });
  });

  it("does not bring one in for a widget taken away", () => {
    const p = { ...EMPTY_MENUBAR, widgets: mine(2) };
    const next = removeMenubarWidget(p, { app: "a", widget: "w0" }, all);
    expect(next.offWidgets).toEqual([MINE]); // there was no room for it, so it was not on
    expect(shown(next)).toEqual([{ app: "a", widget: "w1" }, NEXT, FOCUS]);
    expect(removeMenubarWidget(p, MINE, all)).toBe(p);
  });
});

describe("the Customise dialog's rows", () => {
  const app = (id: string, enabled: boolean, manifest: Record<string, unknown>) => ({ id, enabled, manifest: { name: id.split(".").pop()!, ...manifest } }) as never;
  const list = [
    app("dev.mini.capital", true, { capabilities: [{ id: "notify" }], widgets: [{ id: "pnl", title: "Capital", action: "x", placements: ["menubar"] }, { id: "big", title: "Chart", action: "x" }] }),
    app("dev.mini.notes", true, { topbar: { actions: [{ id: "new", title: "New note", icon: "plus", action: "n" }] } }),
    app("dev.mini.off", false, { capabilities: [{ id: "notify" }], widgets: [{ id: "w", title: "Off", action: "x", placements: ["menubar"] }], topbar: { actions: [{ id: "a", title: "A", icon: "x", action: "n" }] } }),
  ];
  it("offers menu bar widgets, declared actions and notifying apps of apps that are on", async () => {
    const { customizeRows } = await import("./menubarPrefs");
    const p = parseMenubarPrefs({ widgets: [{ app: "dev.mini.capital", widget: "pnl" }], hideStatus: ["dev.mini.notes"] });
    const r = customizeRows(p, list);
    expect(r.widgets).toEqual([{ app: "dev.mini.capital", widget: "pnl", title: "Capital", appName: "capital", on: true }]);
    expect(r.actions).toEqual([{ appId: "dev.mini.notes", id: "new", title: "New note", icon: "plus", appName: "notes", on: false }]);
    // An app the person hid stays listed, so the choice can be undone.
    expect(r.apps).toEqual([
      { appId: "dev.mini.capital", name: "capital", activities: true, status: true },
      { appId: "dev.mini.notes", name: "notes", activities: true, status: false },
    ]);
  });
});

describe("what a widget there is set to show", () => {
  const next = { app: "dev.mini.schedule", widget: "next" }, pnl = { app: "dev.mini.capital", widget: "pnl" };
  it("reads a list from before there were choices as it was, and keeps a choice", () => {
    expect(parseMenubarPrefs({ widgets: [pnl] }).widgets).toEqual([pnl]);
    expect(parseMenubarPrefs({ widgets: [{ ...pnl, input: { a: 1 } }, { ...pnl, input: { a: 2 } }, { ...next, input: {} }, { app: "a", widget: "b", input: ["x"] }] }).widgets).toEqual([{ ...pnl, input: { a: 1 } }, next, { app: "a", widget: "b" }]);
    expect(parseMenubarPrefs({ offWidgets: [{ ...next, input: { a: 1 } }] }).offWidgets).toEqual([next]);
    expect(placedInMenubar(parseMenubarPrefs({ widgets: [{ ...pnl, input: { a: 1 } }] }), manifestOf).widgets).toEqual([{ appId: pnl.app, widget: "pnl", title: "Capital", input: { a: 1 } }]);
  });
  it("sets it where the widget stands, and a default one is a default again without it", () => {
    const p = parseMenubarPrefs({ widgets: [pnl, { app: "a", widget: "b" }] });
    const set = setMenubarInput(p, pnl, { a: 1 });
    expect(set.widgets).toEqual([{ ...pnl, input: { a: 1 } }, { app: "a", widget: "b" }]);
    expect(setMenubarInput(set, pnl, { a: 1 })).toBe(set);
    expect(setMenubarInput(set, pnl, undefined)).toEqual(p);
    expect(setMenubarInput(p, { app: "gone", widget: "w" }, { a: 1 })).toBe(p);
    const def = setMenubarInput(p, next, { calendar: "mine" });
    expect(def.widgets.at(-1)).toEqual({ ...next, input: { calendar: "mine" } });
    expect(setMenubarInput(def, next, undefined)).toEqual(p);
    const off = { ...p, offWidgets: [next] };
    expect(setMenubarInput(off, next, { calendar: "mine" })).toBe(off);
  });
});
