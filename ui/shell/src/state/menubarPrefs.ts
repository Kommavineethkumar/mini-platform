// What the person put in the menu bar popover (and so the notch island): placed widgets, pinned quick actions, and the apps whose
// activities or status items they hid there. One core setting, saved the way the top bar saves its choices. The glance relay
// (glanceBoot.ts) turns this into what is drawn; nothing here draws.
import { signal } from "@preact/signals";
import type { Manifest } from "@mini/types";
import { supportsPlacement } from "@mini/types";
import { api, explain } from "../api/client";
import { GLANCE_ACTIONS_MAX, GLANCE_WIDGETS_MAX } from "./glanceModel";
import { eventTaps, readSetting, toast } from "./store";

export const MENUBAR_KEY = "menubar.surface";

export interface MenubarWidgetRef { app: string; widget: string }
export interface MenubarActionRef { appId: string; id: string }
export interface MenubarPrefs {
  widgets: MenubarWidgetRef[];
  actions: MenubarActionRef[];
  /** Apps whose live activities are kept out of the menu bar. */
  hideActivities: string[];
  /** Apps whose status items are kept out of the menu bar. */
  hideStatus: string[];
}
export type MenubarHideKind = "activities" | "status";
export const EMPTY_MENUBAR: MenubarPrefs = { widgets: [], actions: [], hideActivities: [], hideStatus: [] };
const HIDDEN_MAX = 200;
const ID_MAX = 200;

const rec = (v: unknown): Record<string, unknown> | null => (v && typeof v === "object" && !Array.isArray(v) ? (v as Record<string, unknown>) : null);
const id = (v: unknown): v is string => typeof v === "string" && v.length > 0 && v.length <= ID_MAX;
function uniq<T>(list: T[], key: (x: T) => string, max: number): T[] {
  const seen = new Set<string>();
  const out: T[] = [];
  for (const x of list) {
    const k = key(x);
    if (seen.has(k)) continue;
    seen.add(k);
    out.push(x);
    if (out.length === max) break;
  }
  return out;
}
const wKey = (w: MenubarWidgetRef) => `${w.app}/${w.widget}`;
const aKey = (a: MenubarActionRef) => `${a.appId}/${a.id}`;

/** Whatever was stored, as prefs: wrong shapes and repeats are dropped, and the caps (4 widgets, 6 actions) hold. Never throws. */
export function parseMenubarPrefs(raw: unknown): MenubarPrefs {
  const r = rec(raw);
  if (!r) return EMPTY_MENUBAR;
  const arr = (v: unknown) => (Array.isArray(v) ? v : []);
  const widgets = arr(r.widgets).flatMap((x) => { const o = rec(x); return o && id(o.app) && id(o.widget) ? [{ app: o.app, widget: o.widget }] : []; });
  const actions = arr(r.actions).flatMap((x) => { const o = rec(x); return o && id(o.appId) && id(o.id) ? [{ appId: o.appId, id: o.id }] : []; });
  return {
    widgets: uniq(widgets, wKey, GLANCE_WIDGETS_MAX),
    actions: uniq(actions, aKey, GLANCE_ACTIONS_MAX),
    hideActivities: uniq(arr(r.hideActivities).filter(id), (x) => x, HIDDEN_MAX),
    hideStatus: uniq(arr(r.hideStatus).filter(id), (x) => x, HIDDEN_MAX),
  };
}

export const menubarWidgetsFull = (p: MenubarPrefs) => p.widgets.length >= GLANCE_WIDGETS_MAX;
export const menubarActionsFull = (p: MenubarPrefs) => p.actions.length >= GLANCE_ACTIONS_MAX;
export const hasMenubarWidget = (p: MenubarPrefs, w: MenubarWidgetRef) => p.widgets.some((x) => wKey(x) === wKey(w));
export const hasMenubarAction = (p: MenubarPrefs, a: MenubarActionRef) => p.actions.some((x) => aKey(x) === aKey(a));

/** The same prefs back when the widget is already there or the menu bar is full. */
export function addMenubarWidget(p: MenubarPrefs, w: MenubarWidgetRef): MenubarPrefs {
  return hasMenubarWidget(p, w) || menubarWidgetsFull(p) ? p : { ...p, widgets: [...p.widgets, { app: w.app, widget: w.widget }] };
}
export function removeMenubarWidget(p: MenubarPrefs, w: MenubarWidgetRef): MenubarPrefs {
  return hasMenubarWidget(p, w) ? { ...p, widgets: p.widgets.filter((x) => wKey(x) !== wKey(w)) } : p;
}
export function pinMenubarAction(p: MenubarPrefs, a: MenubarActionRef): MenubarPrefs {
  return hasMenubarAction(p, a) || menubarActionsFull(p) ? p : { ...p, actions: [...p.actions, { appId: a.appId, id: a.id }] };
}
export function unpinMenubarAction(p: MenubarPrefs, a: MenubarActionRef): MenubarPrefs {
  return hasMenubarAction(p, a) ? { ...p, actions: p.actions.filter((x) => aKey(x) !== aKey(a)) } : p;
}
export function setMenubarAppShown(p: MenubarPrefs, appId: string, kind: MenubarHideKind, shown: boolean): MenubarPrefs {
  const field = kind === "activities" ? "hideActivities" : "hideStatus";
  const has = p[field].includes(appId);
  if (shown === !has) return p;
  return { ...p, [field]: shown ? p[field].filter((x) => x !== appId) : [...p[field], appId] };
}
export const isMenubarDefault = (p: MenubarPrefs) => !p.widgets.length && !p.actions.length && !p.hideActivities.length && !p.hideStatus.length;

type ManifestOf = (appId: string) => Pick<Manifest, "widgets" | "topbar"> | undefined;

/**
 * The placed widgets and pinned actions that can be drawn now. An app that is gone or turned off, a widget that no longer lists the
 * `menubar` placement and an action the app no longer declares are left out; the stored choice stays, so it returns with the app.
 */
export function placedInMenubar(p: MenubarPrefs, manifestOf: ManifestOf): { widgets: { appId: string; widget: string; title: string }[]; actions: { appId: string; id: string; label: string; icon?: string }[] } {
  const widgets = p.widgets.flatMap((w) => {
    const def = manifestOf(w.app)?.widgets?.find((x) => x.id === w.widget);
    return def && supportsPlacement(def, "menubar") ? [{ appId: w.app, widget: w.widget, title: def.title }] : [];
  });
  const actions = p.actions.flatMap((a) => {
    const def = manifestOf(a.appId)?.topbar?.actions?.find((x) => x.id === a.id);
    return def ? [{ appId: a.appId, id: a.id, label: def.title, icon: def.icon }] : [];
  });
  return { widgets, actions };
}

// ---------------------------------------------------------------- state

export const menubarPrefs = signal<MenubarPrefs>(EMPTY_MENUBAR);

let wired = false;
/** Read the saved choices and keep them fresh (another window may change them). */
export function wireMenubarPrefs(): void {
  if (wired) return;
  wired = true;
  const load = async () => {
    const s = await api.coreSettings().catch(() => null);
    if (!s) return;
    const next = parseMenubarPrefs(readSetting<unknown>(s as Record<string, unknown>, MENUBAR_KEY, null));
    if (JSON.stringify(next) !== JSON.stringify(menubarPrefs.peek())) menubarPrefs.value = next;
  };
  void load();
  eventTaps.add((ev) => {
    if (ev.type !== "settings.changed") return;
    const keys = Array.isArray(ev.keys) ? (ev.keys as unknown[]) : [];
    if (!keys.length || keys.includes(MENUBAR_KEY)) void load();
  });
}

/** Keep `next` and store it; on failure the earlier choices come back and the person is told. */
export async function saveMenubar(next: MenubarPrefs): Promise<void> {
  const before = menubarPrefs.peek();
  if (next === before) return;
  menubarPrefs.value = next;
  try { await api.saveCoreSettings({ [MENUBAR_KEY]: isMenubarDefault(next) ? null : next }); } catch (e) { menubarPrefs.value = before; toast(explain(e), { icon: "warn" }); }
}
/** Nothing placed, nothing pinned, nothing hidden. */
export const resetMenubar = () => saveMenubar(EMPTY_MENUBAR);

// ---------------------------------------------------------------- the Customize dialog's rows

export interface CustomizeRows {
  widgets: { app: string; widget: string; title: string; appName: string; on: boolean }[];
  actions: { appId: string; id: string; title: string; icon?: string; appName: string; on: boolean }[];
  /** Apps that can post activities or status items (the `notify` capability), plus any app already hidden. */
  apps: { appId: string; name: string; activities: boolean; status: boolean }[];
}
type AppLike = { id: string; enabled: boolean; manifest: Pick<Manifest, "name" | "widgets" | "topbar" | "capabilities"> };

/** Everything the dialog offers, from the apps that are installed and on. Pure. */
export function customizeRows(p: MenubarPrefs, apps: readonly AppLike[]): CustomizeRows {
  const on = apps.filter((a) => a.enabled);
  return {
    widgets: on.flatMap((a) => (a.manifest.widgets ?? []).filter((w) => supportsPlacement(w, "menubar"))
      .map((w) => ({ app: a.id, widget: w.id, title: w.title, appName: a.manifest.name, on: hasMenubarWidget(p, { app: a.id, widget: w.id }) }))),
    actions: on.flatMap((a) => (a.manifest.topbar?.actions ?? [])
      .map((x) => ({ appId: a.id, id: x.id, title: x.title, icon: x.icon, appName: a.manifest.name, on: hasMenubarAction(p, { appId: a.id, id: x.id }) }))),
    apps: on.filter((a) => (a.manifest.capabilities ?? []).some((c) => c.id === "notify") || p.hideActivities.includes(a.id) || p.hideStatus.includes(a.id))
      .map((a) => ({ appId: a.id, name: a.manifest.name, activities: !p.hideActivities.includes(a.id), status: !p.hideStatus.includes(a.id) })),
  };
}
