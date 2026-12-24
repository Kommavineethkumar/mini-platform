// What the person put in the menu bar popover (and so the notch island): placed widgets, pinned quick actions, and the apps whose
// activities or status items they hid there. One core setting, saved the way the top bar saves its choices. The glance relay
// (glanceBoot.ts) turns this into what is drawn; nothing here draws.
import * as MINI from "@mini/types/appIds";
import { computed, signal } from "@preact/signals";
import type { Manifest } from "@mini/types";
import { supportsPlacement } from "@mini/types";
import { api } from "../api/client";
import { GLANCE_ACTIONS_MAX, GLANCE_WIDGETS_MAX } from "./glanceModel";
import { appById, eventTaps, readSetting, failToast, toast } from "./store";

export const MENUBAR_KEY = "menubar.surface";

/** `input`: what the person chose it to show (state/widgetOptions.ts); absent, it shows what it shows by itself. A widget stands here once. */
export interface MenubarWidgetRef { app: string; widget: string; input?: Record<string, unknown> }
export interface MenubarActionRef { appId: string; id: string }
export interface MenubarPrefs {
  widgets: MenubarWidgetRef[];
  /** Widgets shown without being placed (`MENUBAR_DEFAULT_WIDGETS`) that the person turned off. Absent when there are none. */
  offWidgets?: MenubarWidgetRef[];
  actions: MenubarActionRef[];
  /** Apps whose live activities are kept out of the menu bar. */
  hideActivities: string[];
  /** Apps whose status items are kept out of the menu bar. */
  hideStatus: string[];
}
export type MenubarHideKind = "activities" | "status";
export const EMPTY_MENUBAR: MenubarPrefs = { widgets: [], actions: [], hideActivities: [], hideStatus: [] };
/**
 * Shown until the person turns them off in Customize, each only while it has something to say (glanceBoot.ts `glanceWidgets`): the
 * next event, the focus timer and my tasks. In the order they are drawn.
 */
export const MENUBAR_DEFAULT_WIDGETS: readonly MenubarWidgetRef[] = [
  { app: MINI.schedule, widget: "next" },
  { app: MINI.focus, widget: "active" },
  { app: MINI.teamboard, widget: "my-open" },
];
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
  const refs = (v: unknown) => arr(v).flatMap((x) => { const o = rec(x); return o && id(o.app) && id(o.widget) ? [{ app: o.app, widget: o.widget }] : []; });
  // A list from before widgets had choices has no `input`, and reads as it did.
  const placed = arr(r.widgets).flatMap((x) => refs([x]).map((ref): MenubarWidgetRef => { const input = rec(rec(x)?.input); return input && Object.keys(input).length ? { ...ref, input } : ref; }));
  const off = uniq(refs(r.offWidgets), wKey, HIDDEN_MAX);
  const actions = arr(r.actions).flatMap((x) => { const o = rec(x); return o && id(o.appId) && id(o.id) ? [{ appId: o.appId, id: o.id }] : []; });
  return {
    widgets: uniq(placed, wKey, GLANCE_WIDGETS_MAX),
    ...(off.length ? { offWidgets: off } : {}),
    actions: uniq(actions, aKey, GLANCE_ACTIONS_MAX),
    hideActivities: uniq(arr(r.hideActivities).filter(id), (x) => x, HIDDEN_MAX),
    hideStatus: uniq(arr(r.hideStatus).filter(id), (x) => x, HIDDEN_MAX),
  };
}

export const menubarWidgetsFull = (p: MenubarPrefs) => p.widgets.length >= GLANCE_WIDGETS_MAX;
export const menubarActionsFull = (p: MenubarPrefs) => p.actions.length >= GLANCE_ACTIONS_MAX;
export const hasMenubarWidget = (p: MenubarPrefs, w: MenubarWidgetRef) => p.widgets.some((x) => wKey(x) === wKey(w));
export const hasMenubarAction = (p: MenubarPrefs, a: MenubarActionRef) => p.actions.some((x) => aKey(x) === aKey(a));

type WidgetApp = { enabled: boolean; manifest: Pick<Manifest, "widgets"> };
/** Installed apps by id, as the store keeps them. */
export type WidgetApps = ReadonlyMap<string, WidgetApp>;
const same = (a: MenubarWidgetRef, b: MenubarWidgetRef) => wKey(a) === wKey(b);
export const isMenubarDefaultWidget = (w: MenubarWidgetRef) => MENUBAR_DEFAULT_WIDGETS.some((d) => same(d, w));
/** The default widgets that can be drawn now: their app is installed, on, and lets them be placed here. */
const offered = (apps: WidgetApps) => MENUBAR_DEFAULT_WIDGETS.filter((d) => {
  const a = apps.get(d.app);
  return !!a?.enabled && !!a.manifest.widgets?.some((w) => w.id === d.widget && supportsPlacement(w, "menubar"));
});

/**
 * The choices as they take effect: what the person placed, then the default widgets they did not turn off, while there is room.
 * What is drawn, counted and called full is read from this; what is saved is the plain choices, so a default never becomes one.
 */
export function withMenubarDefaults(p: MenubarPrefs, apps: WidgetApps): MenubarPrefs {
  const add = offered(apps).filter((d) => !hasMenubarWidget(p, d) && !p.offWidgets?.some((x) => same(x, d)));
  return add.length && !menubarWidgetsFull(p) ? { ...p, widgets: [...p.widgets, ...add].slice(0, GLANCE_WIDGETS_MAX) } : p;
}
const withOff = ({ offWidgets: _was, ...p }: MenubarPrefs, off: MenubarWidgetRef[]): MenubarPrefs => (off.length ? { ...p, offWidgets: uniq(off, wKey, HIDDEN_MAX) } : p);

/** The same prefs back when the widget is already there or the menu bar is full. A default widget is only no longer off. */
export function addMenubarWidget(p: MenubarPrefs, w: MenubarWidgetRef): MenubarPrefs {
  if (hasMenubarWidget(p, w) || menubarWidgetsFull(p)) return p;
  if (!isMenubarDefaultWidget(w)) return { ...p, widgets: [...p.widgets, { app: w.app, widget: w.widget }] };
  const off = p.offWidgets ?? [];
  return off.some((x) => same(x, w)) ? withOff(p, off.filter((x) => !same(x, w))) : p;
}
/**
 * Set what one of the widgets there shows, where it stands. A default widget with a choice is one the person placed; without one it is a
 * default again. The same prefs back when it is not there or nothing changes.
 */
export function setMenubarInput(p: MenubarPrefs, w: MenubarWidgetRef, input: Record<string, unknown> | undefined): MenubarPrefs {
  const at = p.widgets.findIndex((x) => same(x, w)), bare = { app: w.app, widget: w.widget };
  if (at < 0 && (!isMenubarDefaultWidget(w) || !input || menubarWidgetsFull(p) || p.offWidgets?.some((x) => same(x, w)))) return p;
  if (JSON.stringify(p.widgets[at]?.input) === JSON.stringify(input)) return p;
  if (!input && isMenubarDefaultWidget(w)) return { ...p, widgets: p.widgets.filter((_, i) => i !== at) };
  const next = input ? { ...bare, input } : bare;
  return { ...p, widgets: at < 0 ? [...p.widgets, next] : p.widgets.map((x, i) => (i === at ? next : x)) };
}
/** `apps` says which default widgets had no room: they stay out, so taking one widget away never brings another in. */
export function removeMenubarWidget(p: MenubarPrefs, w: MenubarWidgetRef, apps: WidgetApps = new Map()): MenubarPrefs {
  const shown = withMenubarDefaults(p, apps);
  if (!hasMenubarWidget(shown, w)) return p;
  const out = offered(apps).filter((d) => same(d, w) || !hasMenubarWidget(shown, d));
  return withOff({ ...p, widgets: p.widgets.filter((x) => !same(x, w)) }, [...(p.offWidgets ?? []), ...out]);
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
export const isMenubarDefault = (p: MenubarPrefs) => !p.widgets.length && !p.offWidgets?.length && !p.actions.length && !p.hideActivities.length && !p.hideStatus.length;

type ManifestOf = (appId: string) => Pick<Manifest, "widgets" | "topbar"> | undefined;

/**
 * The placed widgets and pinned actions that can be drawn now. An app that is gone or turned off, a widget that no longer lists the
 * `menubar` placement and an action the app no longer declares are left out; the stored choice stays, so it returns with the app.
 */
export function placedInMenubar(p: MenubarPrefs, manifestOf: ManifestOf): { widgets: { appId: string; widget: string; title: string; input?: Record<string, unknown> }[]; actions: { appId: string; id: string; label: string; icon?: string }[] } {
  const widgets = p.widgets.flatMap((w) => {
    const def = manifestOf(w.app)?.widgets?.find((x) => x.id === w.widget);
    return def && supportsPlacement(def, "menubar") ? [{ appId: w.app, widget: w.widget, title: def.title, ...(w.input ? { input: w.input } : {}) }] : [];
  });
  const actions = p.actions.flatMap((a) => {
    const def = manifestOf(a.appId)?.topbar?.actions?.find((x) => x.id === a.id);
    return def ? [{ appId: a.appId, id: a.id, label: def.title, icon: def.icon }] : [];
  });
  return { widgets, actions };
}

// ---------------------------------------------------------------- state

export const menubarPrefs = signal<MenubarPrefs>(EMPTY_MENUBAR);

/** The choices as they take effect with the apps installed now (`withMenubarDefaults`). */
export const menubarChoices = computed(() => withMenubarDefaults(menubarPrefs.value, appById.value));

let wired = false;
/** The choices were read once: before that, what is here is not what the person has. */
let known = false;
let generation = 0, pending = 0;
let saveQueue = Promise.resolve();
async function readStored(): Promise<MenubarPrefs> {
  return parseMenubarPrefs(readSetting<unknown>(await api.coreSettings() as Record<string, unknown>, MENUBAR_KEY, null));
}
const show = (next: MenubarPrefs): void => { if (JSON.stringify(next) !== JSON.stringify(menubarPrefs.peek())) menubarPrefs.value = next; };
async function load(): Promise<void> {
  if (pending) return; // what is being saved is newer than any answer
  const mine = ++generation;
  try {
    const next = await readStored();
    if (mine !== generation) return;
    known = true;
    show(next);
  } catch { /* offline: keep what is shown */ }
}
/** Read the saved choices and keep them fresh (another window may change them). */
export function wireMenubarPrefs(): void {
  if (wired) return;
  wired = true;
  void load();
  eventTaps.add((ev) => {
    if (ev.type === "hello" && !known) void load();
    if (ev.type !== "settings.changed") return;
    const keys = Array.isArray(ev.keys) ? (ev.keys as unknown[]) : [];
    if (!keys.length || keys.includes(MENUBAR_KEY)) void load();
  });
}

/** Choices made before the stored ones were read knew of none of them: they join those. */
const joined = (had: MenubarPrefs, next: MenubarPrefs): MenubarPrefs => parseMenubarPrefs({
  widgets: [...had.widgets, ...next.widgets], offWidgets: [...(had.offWidgets ?? []), ...(next.offWidgets ?? [])], actions: [...had.actions, ...next.actions],
  hideActivities: [...had.hideActivities, ...next.hideActivities], hideStatus: [...had.hideStatus, ...next.hideStatus],
});
let stored: MenubarPrefs = EMPTY_MENUBAR;
/** Show `next` and store it, one save after the other; on failure the choices the host has come back and the person is told. */
export function saveMenubar(next: MenubarPrefs): Promise<void> {
  if (next === menubarPrefs.peek()) return saveQueue;
  if (!pending) stored = menubarPrefs.peek();
  const mine = ++generation, early = !known;
  menubarPrefs.value = next;
  ++pending;
  saveQueue = saveQueue.then(async () => {
    let to = next;
    if (early) {
      if (!known) { stored = await readStored(); known = true; }
      to = joined(stored, next);
      if (mine === generation) show(to);
    }
    await api.saveCoreSettings({ [MENUBAR_KEY]: isMenubarDefault(to) ? null : to });
    stored = to;
  }).catch((e: unknown) => { if (mine === generation) show(stored); failToast(e); }).finally(() => { --pending; });
  return saveQueue;
}
/** Nothing placed, nothing pinned, nothing hidden, and the default widgets back. */
export const resetMenubar = () => saveMenubar(EMPTY_MENUBAR);

// ---------------------------------------------------------------- the Customize dialog's rows

export interface CustomizeRows {
  widgets: { app: string; widget: string; title: string; appName: string; on: boolean; input?: Record<string, unknown> }[];
  actions: { appId: string; id: string; title: string; icon?: string; appName: string; on: boolean }[];
  /** Apps that can post activities or status items (the `notify` capability), plus any app already hidden. */
  apps: { appId: string; name: string; activities: boolean; status: boolean }[];
}
type AppLike = { id: string; enabled: boolean; manifest: Pick<Manifest, "name" | "widgets" | "topbar" | "capabilities"> };

/** Everything the dialog offers, from the apps that are installed and on. `p` is the choices as they take effect. Pure. */
export function customizeRows(p: MenubarPrefs, apps: readonly AppLike[]): CustomizeRows {
  const on = apps.filter((a) => a.enabled);
  return {
    widgets: on.flatMap((a) => (a.manifest.widgets ?? []).filter((w) => supportsPlacement(w, "menubar"))
      .map((w) => {
        const there = p.widgets.find((x) => same(x, { app: a.id, widget: w.id }));
        return { app: a.id, widget: w.id, title: w.title, appName: a.manifest.name, on: !!there, ...(there?.input ? { input: there.input } : {}) };
      })),
    actions: on.flatMap((a) => (a.manifest.topbar?.actions ?? [])
      .map((x) => ({ appId: a.id, id: x.id, title: x.title, icon: x.icon, appName: a.manifest.name, on: hasMenubarAction(p, { appId: a.id, id: x.id }) }))),
    apps: on.filter((a) => (a.manifest.capabilities ?? []).some((c) => c.id === "notify") || p.hideActivities.includes(a.id) || p.hideStatus.includes(a.id))
      .map((a) => ({ appId: a.id, name: a.manifest.name, activities: !p.hideActivities.includes(a.id), status: !p.hideStatus.includes(a.id) })),
  };
}
