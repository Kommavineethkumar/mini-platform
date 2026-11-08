// The "All apps" launcher wired to the shell: pins persisted as the core setting `sidebar.pinnedApps` (a list of app ids, in the
// order they were pinned; absent until the person pins or unpins something), recents kept on this device, the open state, and
// what the sidebar should draw. The model and its tests are in launcherModel.ts.
import { computed, effect } from "@preact/signals";
import type { InstalledApp } from "@mini/types";
import { api } from "../api/client";
import { CORE } from "./layout";
import { dedupedApps } from "./appListStore";
import { createLauncherState, groupApps, pinSlots, sidebarApps, type InstallLike, type LauncherStorage } from "./launcherModel";
import { contexts, eventTaps, focusView, focused, launchable, layout, openView, paletteOpen, readSetting, toast, winH } from "./store";

const PIN_KEY = "mini.sidebar.pinnedApps";
const RECENT_KEY = "mini.apps.recent";
const SETTING = "sidebar.pinnedApps";
const ls = typeof localStorage === "undefined" ? undefined : localStorage;
const read = <T>(k: string, d: T): T => { try { const v = ls?.getItem(k); return v == null ? d : (JSON.parse(v) as T); } catch { return d; } };
const write = (k: string, v: unknown) => { try { ls?.setItem(k, JSON.stringify(v)); } catch { /* private mode */ } };
const ids = (v: unknown): string[] | null => (Array.isArray(v) && v.every((x) => typeof x === "string") ? (v as string[]) : null);

const storage: LauncherStorage = {
  loadPinned: () => ids(read<unknown>(PIN_KEY, null)),
  savePinned(list) {
    write(PIN_KEY, list);
    void api.saveCoreSettings({ [SETTING]: list }).catch((e) => console.warn("[mini] could not save sidebar.pinnedApps", e));
  },
  loadRecent: () => ids(read<unknown>(RECENT_KEY, [])) ?? [],
  saveRecent: (list) => write(RECENT_KEY, list),
};

export const launcher = createLauncherState(storage);
export const launcherOpen = launcher.open;

const CATEGORY_ICON: Record<string, string> = { browser: "globe", agent: "agent", developer: "term", productivity: "note", communication: "mail", data: "db", admin: "org", other: "box" };
/** The icon an app gets before its own icon.svg loads (or when it has none). */
export const categoryIcon = (a: InstalledApp) => CATEGORY_ICON[a.manifest.category ?? ""] ?? "box";

/** Bring an app's view to the front if it is open, otherwise open it. */
export function openApp(app: InstalledApp) {
  const it = layout.value.items.find((i) => i.appId === app.id && i.slot !== "sidebar-panel") ?? layout.value.items.find((i) => i.appId === app.id);
  if (it) focusView(it.id); else openView({ appId: app.id });
}

/** Open the launcher (closing the palette: one thing at a time). */
export function openLauncher() { paletteOpen.value = false; launcher.show(); }
export function toggleLauncher() { if (launcher.open.value) launcher.hide(); else openLauncher(); }

/**
 * The apps that can be opened here, one per app id (L4's `dedupedApps`: the host returns one row per id with its `installs`;
 * an older host's row per scope is merged). `app` is the install that runs in this context; `installs` feed the badges.
 */
const entries = computed(() => dedupedApps(contexts.value ?? undefined));
export const installsById = computed<ReadonlyMap<string, readonly InstallLike[]>>(() => new Map(entries.value.map((e) => [e.id, e.installs])));
export const launcherApps = computed<InstalledApp[]>(() => {
  const by = new Map(entries.value.map((e) => [e.id, e.app]));
  const seen = new Set<string>();
  const out: InstalledApp[] = [];
  for (const a of launchable.value) { // launchable keeps the usual order (Browser, Agent, Terminal …)
    if (seen.has(a.id)) continue;
    seen.add(a.id);
    out.push(by.get(a.id) ?? a);
  }
  return out;
});

/** How many pinned apps fit the sidebar at this window height. */
export const appSlots = computed(() => pinSlots(winH.value));

/** What the sidebar draws and what only the launcher reaches (its button shows `hidden.length`). */
export const sidebarAppSet = computed(() => sidebarApps(launcherApps.value, launcher.pinned.value, appSlots.value));

/** The ids pinned right now, including the default pins nobody chose yet. */
export const pinnedNow = computed(() => sidebarAppSet.value.pinned.map((a) => a.id));
export const isPinned = (id: string) => pinnedNow.value.includes(id);

/** Pin or unpin an app, with a toast that says where it went. */
export function togglePin(app: InstalledApp) {
  const now = launcher.togglePin(app.id, pinnedNow.value);
  toast(now ? `${app.manifest.name} is pinned to the sidebar.` : `${app.manifest.name} is not pinned. Find it under All apps.`, { icon: "check" });
}

/** The launcher's groups for a query. */
export const launcherGroups = (query: string) => groupApps(launcherApps.value, { pinned: pinnedNow.value, recent: launcher.recent.value, query, installs: installsById.value });

let wired = false;
/** Start remembering recents and follow the pins in the host's settings. Idempotent. */
export function wireLauncher() {
  if (wired) return;
  wired = true;
  // Any way of opening an app (sidebar, palette, launcher, an app opening another) makes it recent once it has focus.
  effect(() => {
    const f = focused.value;
    if (f && f.appId !== CORE) launcher.touch(f.appId);
  });
  const pull = async () => {
    try {
      const v = ids(readSetting<unknown>((await api.coreSettings()) as Record<string, unknown>, SETTING, null));
      if (v) { write(PIN_KEY, v); launcher.replacePinned(v); }
    } catch { /* offline: keep what this device has */ }
  };
  void pull();
  eventTaps.add((ev) => {
    if (ev.type !== "settings.changed") return;
    const keys = Array.isArray(ev.keys) ? (ev.keys as unknown[]) : [];
    if (!keys.length || keys.includes(SETTING)) void pull();
  });
}
