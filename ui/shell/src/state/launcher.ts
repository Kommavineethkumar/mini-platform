// The "All apps" launcher wired to the shell: pins persisted as the core setting `sidebar.pinnedApps` (a list of app ids, in the
// order they were pinned; absent until the person pins or unpins something), recents kept on this device, the open state, and
// what the sidebar should draw. The model and its tests are in launcherModel.ts.
import { computed, effect, signal } from "@preact/signals";
import { api, type ShellApp } from "../api/client";
import { CORE } from "./layout";
import { dedupedApps } from "./appListStore";
import { createLauncherState, groupApps, pinSlots, sidebarApps, type InstallLike, type LauncherStorage } from "./launcherModel";
import { appById, contexts, eventTaps, failToast, focusView, focused, launchable, layout, maxPanes, openView, paletteOpen, popOut, readSetting, setMode, toast, winH } from "./store";
import { columns } from "./layout";
import { isDesktop, windowsSupported } from "./popWindows";
import { announce } from "./announce";
import { PREVIEW } from "./packPreview";
import { openOnStage } from "./stageMode";
import { appSlotsOf, arrangeOptions, viewForSlot, type ArrangeOption, type ArrangeTarget } from "./launcherArrange";
import { labPair } from "./labSignals";
import { tapPair } from "./pair";

const PIN_KEY = "mini.sidebar.pinnedApps";
const RECENT_KEY = "mini.apps.recent";
const SETTING = "sidebar.pinnedApps";
export const PINS_SETTING = SETTING;
/** What a change of the pins saves. With spaces (state/spaces.ts) the pins are the apps of the space in front, and both go in one write. */
export const pinSave: { keep: (ids: string[]) => Record<string, unknown> } = { keep: (ids) => ({ [SETTING]: ids }) };
/** Keep the pins on this device for the next start's first draw. */
export const keepPinsHere = (list: string[]): void => write(PIN_KEY, list);
/** The lines of tiles the pins may take in the sidebar: one, or more once the person has arranged them in folders or spaces. */
export const pinRowsWanted = signal(1);
const ls = typeof localStorage === "undefined" ? undefined : localStorage;
const read = <T>(k: string, d: T): T => { try { const v = ls?.getItem(k); return v == null ? d : (JSON.parse(v) as T); } catch { return d; } };
const write = (k: string, v: unknown) => { if (PREVIEW) return; /* a gallery preview shares the person's storage and writes none */ try { ls?.setItem(k, JSON.stringify(v)); } catch { /* private mode */ } };
const ids = (v: unknown): string[] | null => (Array.isArray(v) && v.every((x) => typeof x === "string") ? (v as string[]) : null);

const storage: LauncherStorage = {
  loadPinned: () => ids(read<unknown>(PIN_KEY, null)),
  savePinned(list) {
    write(PIN_KEY, list);
    void api.saveCoreSettings(pinSave.keep(list)).catch((e) => { failToast(e, { lead: "Your pinned apps could not be saved. " }); });
  },
  loadRecent: () => ids(read<unknown>(RECENT_KEY, [])) ?? [],
  saveRecent: (list) => write(RECENT_KEY, list),
};

export const launcher = createLauncherState(storage);
export const launcherOpen = launcher.open;

const CATEGORY_ICON: Record<string, string> = { browser: "globe", agent: "agent", developer: "term", productivity: "note", communication: "mail", data: "db", admin: "org", other: "box" };
/** The icon an app gets before its own icon.svg loads (or when it has none). */
export const categoryIcon = (a: ShellApp) => CATEGORY_ICON[a.manifest.category ?? ""] ?? "box";

/**
 * Bring an app's view to the front if it is open, otherwise open it. From the launcher strip this attaches the stage.
 * With the Pair lab on and a Pair split on screen, a pair member's icon goes to and from one pane (state/pair.ts).
 */
export function openApp(app: ShellApp) {
  openOnStage(() => {
    if (labPair.value && tapPair(app.id)) return;
    const it = layout.value.items.find((i) => i.appId === app.id && i.slot !== "sidebar-panel") ?? layout.value.items.find((i) => i.appId === app.id);
    if (it && appById.value.get(app.id)?.enabled) focusView(it.id);
    else openView({ appId: app.id });
  });
}

// ---------------------------------------------------------------- arranging from the launcher (state/launcherArrange.ts)

export type LauncherGroupId = "pinned" | "recent" | "all" | "results";
export interface LauncherDrag { appId: string; from: LauncherGroupId; x: number; y: number; over: ArrangeTarget | { pinIndex: number } | null }
/** The tile being dragged, and what it is over. */
export const launcherDrag = signal<LauncherDrag | null>(null);
/** The app id whose arrange bar is open. */
export const arrangeFor = signal<string | null>(null);

/** The four arrange targets for `app` in this window, now. */
export function arrangeOptionsFor(app: ShellApp): ArrangeOption[] {
  return arrangeOptions(app, { paneCount: columns(layout.value).length, maxPanes: maxPanes.value, slots: appSlotsOf(app), windows: !isDesktop() || windowsSupported() });
}

const ARRANGED: Record<ArrangeTarget, string> = { "attach-right": "opened to the right", split: "opened in a split", "dock-bottom": "docked at the bottom", window: "opened in its own window" };
/** The pane already showing `app`'s main view, if any: opening it again focuses that pane (state/layout.ts `openView`) rather than adding one. */
export function paneShowing(app: ShellApp): string | null {
  const main = app.manifest.views[0]?.id;
  return layout.value.items.find((i) => i.slot === "pane" && i.appId === app.id && i.viewId === main)?.id ?? null;
}

/** Open `app` at `target`. False (with the reason said) when the target is not available. */
export function arrangeApp(app: ShellApp, target: ArrangeTarget): boolean {
  const current = appById.value.get(app.id);
  const name = (current ?? app).manifest.name;
  const opt = current && arrangeOptionsFor(current).find((o) => o.id === target);
  if (!current?.enabled || !opt?.enabled) {
    const why = opt?.reason ?? `${name} cannot be opened there.`;
    toast(why, { icon: "warn" });
    announce(why);
    return false;
  }
  const main = current.manifest.views[0]?.id;
  if (target === "attach-right" && paneShowing(current)) {
    // Already on screen: "beside" would not move or copy it, so focus it and say that, not that it opened to the right.
    openOnStage(() => { openView({ appId: app.id }); });
    announce(`${name} is already open; showing it.`);
    return true;
  }
  openOnStage(() => {
    if (target === "attach-right") openView({ appId: app.id, placement: "beside" });
    else if (target === "split") { if (layout.value.mode === 1) setMode(2, true); openView({ appId: app.id, placement: "beside", newInstance: true }); }
    else if (target === "dock-bottom") openView({ appId: app.id, viewId: viewForSlot(current, "dock"), slot: "dock" });
    else if (main) popOut({ appId: app.id, viewId: main }, { keep: true });
  });
  announce(`${name} ${opt.label === "Replace focused" ? "replaced the focused pane" : ARRANGED[target]}.`);
  return true;
}

/** Move `app` to `toIndex` among the pins (pinning it there when it is not pinned), and say where it went. */
export function reorderPin(app: ShellApp, toIndex: number): void {
  const before = pinnedNow.value;
  const was = before.includes(app.id);
  const next = launcher.reorderPin(app.id, toIndex, before);
  const name = app.manifest.name;
  const at = next.indexOf(app.id);
  if (next === before) { announce(`${name} is already ${at <= 0 ? "first" : "last"}.`); return; }
  announce(`${was ? "" : "Pinned "}${name}, position ${at + 1} of ${next.length}`);
}
/** One place earlier or later among the pins (Alt+Shift+Arrow). */
export function movePin(app: ShellApp, dir: -1 | 1): void {
  const at = pinnedNow.value.indexOf(app.id);
  if (at >= 0) reorderPin(app, at + dir);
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
export const launcherApps = computed<ShellApp[]>(() => {
  // Both lists reference the same installed rows. A legacy sibling with a view
  // must not bring back a retired app or a blocked install selected for this context.
  const selected = new Set(entries.value.map((e) => e.app));
  const out: ShellApp[] = [];
  for (const a of launchable.value) { // launchable keeps the usual order (Browser, Agent, Terminal …)
    if (selected.delete(a)) out.push(a);
  }
  return out;
});

/** How many pinned apps fit the sidebar at this window height. */
export const appSlots = computed(() => pinSlots(winH.value, undefined, pinRowsWanted.value));

/** What the sidebar draws and what only the launcher reaches (its button shows `hidden.length`). */
export const sidebarAppSet = computed(() => sidebarApps(launcherApps.value, launcher.pinned.value, appSlots.value));

/** The ids pinned right now, including the default pins nobody chose yet. */
export const pinnedNow = computed(() => sidebarAppSet.value.pinned.map((a) => a.id));
export const isPinned = (id: string) => pinnedNow.value.includes(id);

/** Pin or unpin an app, with a toast that says where it went. */
export function togglePin(app: ShellApp) {
  const now = launcher.togglePin(app.id, pinnedNow.value);
  toast(now ? `${app.manifest.name} is pinned to the sidebar.` : `${app.manifest.name} is not pinned. Find it under All apps.`, { icon: "check" });
}

/**
 * Pin `ids` where the sidebar shows them: at the front (`first`), or on the last place of its one row when that is full, so a pin
 * the person just asked for is never out of sight. The toast says what moved out of the row, and Undo puts the pins back.
 */
export function pinInSight(ids: readonly string[], first = false): void {
  const kept = keepInSight(ids, first);
  if (!kept) return;
  const said = `${listOf(kept.added)} ${kept.added.length === 1 ? "is" : "are"} in the sidebar.${kept.moved.length ? ` ${listOf(kept.moved)} moved to All apps.` : ""}`;
  toast(said, { icon: "check", action: "Undo", undo: true, onAction: kept.undo });
}
/** The same without the toast, for a caller that says it itself: the names it pinned, those it moved out of the row, and the way back. */
export function keepInSight(ids: readonly string[], first = false): { added: string[]; moved: string[]; undo: () => void } | null {
  const before = pinnedNow.peek(), shown = sidebarAppSet.peek().shown.map((a) => a.id);
  const add = ids.filter((id) => launcherApps.peek().some((a) => a.id === id));
  if (!add.length) return null;
  const rest = before.filter((id) => !add.includes(id));
  const at = first ? 0 : Math.max(0, Math.min(rest.length, appSlots.peek() - add.length));
  setPins([...rest.slice(0, at), ...add, ...rest.slice(at)]);
  const name = (id: string) => appById.peek().get(id)?.manifest.name ?? "";
  const now = sidebarAppSet.peek().shown.map((a) => a.id);
  return { added: add.map(name), moved: shown.filter((id) => !now.includes(id)).map(name), undo: () => setPins(before) };
}
/** "Notes", "Notes and Reader", "Notes, Reader and Files". */
export const listOf = (names: readonly string[]): string => (names.length < 2 ? names.join("") : `${names.slice(0, -1).join(", ")} and ${names.at(-1)}`);
function setPins(ids: string[]): void { launcher.replacePinned(ids); storage.savePinned(ids); }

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
