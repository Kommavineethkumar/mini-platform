// The "All apps" launcher's model. Pure: no store, no DOM, so it is unit-tested; state/launcher.ts wires it to the shell.
//
// What the sidebar shows is a choice, not a limit. The person pins apps; the sidebar shows as many pins as fit its height
// (`pinSlots`) and the rest are one press away in the launcher, which lists every installed app. Before the person has
// pinned anything the sidebar shows the first apps in the usual order (Browser, Agent, Terminal …), as it always did.
import { signal, type ReadonlySignal } from "@preact/signals";
import type { InstalledApp } from "@mini/types";
import { rankItems, type PaletteItem } from "./rank";

export const PIN_COLS = 4;
export const PIN_ROW_PX = 42;
export const MAX_PIN_ROWS = 4;
export const RECENT_KEPT = 12;
export const RECENT_SHOWN = 6;

/** Rows of pinned apps the sidebar has room for: about a fifth of the window's height, between one and four rows. */
export function pinRows(windowHeight: number): number {
  const rows = Math.floor((Math.max(0, windowHeight) * 0.2) / PIN_ROW_PX);
  return Math.max(1, Math.min(MAX_PIN_ROWS, rows));
}

/** How many pinned apps the sidebar can show at this window height. */
export const pinSlots = (windowHeight: number, cols = PIN_COLS) => pinRows(windowHeight) * cols;

/** Where an app came from: installed for the person alone, or for an organisation, workspace or project. */
export type Origin = "personal" | "org";
export const originOf = (a: Pick<InstalledApp, "scope">): Origin => (a.scope?.kind === "user" || !a.scope ? "personal" : "org");

/** The pinned ids that are still launchable, in the order the person pinned them (or the default order). */
export function pinnedApps(launchable: InstalledApp[], stored: readonly string[] | null, defaultCount: number): InstalledApp[] {
  if (stored === null) return launchable.slice(0, defaultCount);
  const by = new Map(launchable.map((a) => [a.id, a]));
  const seen = new Set<string>();
  const out: InstalledApp[] = [];
  for (const id of stored) {
    const a = by.get(id);
    if (a && !seen.has(id)) { seen.add(id); out.push(a); }
  }
  return out;
}

export interface SidebarApps {
  /** Every pinned app, shown or not. */
  pinned: InstalledApp[];
  /** The pins that fit the sidebar now. */
  shown: InstalledApp[];
  /** Installed apps the sidebar does not show: unpinned ones, and pins that did not fit. This is the launcher button's count. */
  hidden: InstalledApp[];
}

/** Split the launchable apps into what the sidebar draws and what only the launcher reaches. `slots` = room for apps. */
export function sidebarApps(launchable: InstalledApp[], stored: readonly string[] | null, slots: number): SidebarApps {
  const pinned = pinnedApps(launchable, stored, slots);
  const room = Math.max(0, slots);
  const shown = pinned.slice(0, room);
  const on = new Set(shown.map((a) => a.id));
  return { pinned, shown, hidden: launchable.filter((a) => !on.has(a.id)) };
}

/** The ids to store after a pin or unpin. `effective` are the ids pinned now (the default list when nothing was stored yet). */
export function togglePinned(effective: readonly string[], id: string): string[] {
  return effective.includes(id) ? effective.filter((x) => x !== id) : [...effective, id];
}

/** Move `id` to `toIndex` in the pinned order. Unknown id or same place: the same array. */
export function movePinned(effective: readonly string[], id: string, toIndex: number): string[] {
  const from = effective.indexOf(id);
  const to = Math.max(0, Math.min(effective.length - 1, Math.trunc(toIndex)));
  if (from < 0 || from === to || Number.isNaN(to)) return effective as string[];
  const out = effective.filter((x) => x !== id);
  out.splice(to, 0, id);
  return out;
}

/** Pin `id` at `toIndex` (used when an unpinned tile is dropped into Pinned). Already pinned: it moves there. */
export function insertPinned(effective: readonly string[], id: string, toIndex: number): string[] {
  if (effective.includes(id)) return movePinned(effective, id, toIndex);
  const to = Math.max(0, Math.min(effective.length, Number.isNaN(toIndex) ? effective.length : Math.trunc(toIndex)));
  const out = [...effective];
  out.splice(to, 0, id);
  return out;
}

// ---------------------------------------------------------------- the launcher's list

/** One install of an app (state/appList.ts `InstallBadge`, structurally). The host returns one app row with all of them. */
export interface InstallLike { scope: InstalledApp["scope"]; label: string; enabled: boolean; required: boolean; active?: boolean }
export interface Badge { label: string; origin: Origin; active: boolean }

export interface LauncherApp {
  app: InstalledApp;
  pinned: boolean;
  /** Where the install that runs here came from. */
  origin: Origin;
  /** Every install, as badges: "Personal", "Organisation Acme". The one that runs here comes first. */
  badges: Badge[];
  /** Required by the organisation: cannot be uninstalled by the person. */
  required: boolean;
}

/** Badges from an app's installs (switched-off ones are left out unless they are all there is). Without installs: from its own scope. */
export function badgesOf(app: InstalledApp, installs?: readonly InstallLike[]): Badge[] {
  if (!installs?.length) return [{ label: originOf(app) === "org" ? "Organisation" : "Personal", origin: originOf(app), active: true }];
  const on = installs.filter((i) => i.enabled);
  return (on.length ? on : installs).map((i, n) => ({ label: i.label, origin: originOf({ scope: i.scope }), active: i.active ?? n === 0 }));
}
export interface LauncherGroups {
  pinned: LauncherApp[];
  recent: LauncherApp[];
  all: LauncherApp[];
  /** Set while searching: one list, best match first, no groups. */
  results: LauncherApp[] | null;
}

const byName = (a: InstalledApp, b: InstalledApp) => a.manifest.name.localeCompare(b.manifest.name, undefined, { sensitivity: "base" });

/** Palette items for apps: the same ranking the palette uses, so "Open app…" and the launcher agree. */
export function appItems(apps: InstalledApp[], installs?: ReadonlyMap<string, readonly InstallLike[]>): PaletteItem[] {
  return apps.map((a) => ({ id: `app:${a.id}`, kind: "app" as const, title: a.manifest.name, sub: a.manifest.description ?? a.id, keywords: [a.id, a.manifest.category ?? "", ...badgesOf(a, installs?.get(a.id)).map((b) => (b.origin === "org" ? `organisation org ${b.label}` : "personal"))], data: { appId: a.id } }));
}

/**
 * Group every launchable app for the launcher: Pinned (in the person's order), Recent (opened lately, not pinned, newest
 * first) and All apps (everything, A to Z). With a query: one fuzzy-ranked list.
 */
export function groupApps(launchable: InstalledApp[], o: { pinned: readonly string[]; recent: readonly string[]; query?: string; installs?: ReadonlyMap<string, readonly InstallLike[]> }): LauncherGroups {
  const pin = new Set(o.pinned);
  const row = (a: InstalledApp): LauncherApp => {
    const installs = o.installs?.get(a.id);
    const badges = badgesOf(a, installs);
    return { app: a, pinned: pin.has(a.id), origin: badges[0]!.origin, badges, required: installs?.length ? installs.some((i) => i.required && i.enabled) : !!a.required };
  };
  const q = (o.query ?? "").trim();
  if (q) {
    const by = new Map(launchable.map((a) => [a.id, a]));
    const ranked = rankItems(appItems(launchable, o.installs), q, "apps", Infinity);
    const results = ranked.map((i) => by.get((i.data as { appId: string }).appId)).filter((a): a is InstalledApp => !!a).map(row);
    return { pinned: [], recent: [], all: [], results };
  }
  const by = new Map(launchable.map((a) => [a.id, a]));
  const pinned = o.pinned.map((id) => by.get(id)).filter((a): a is InstalledApp => !!a).map(row);
  const recent = o.recent.map((id) => by.get(id)).filter((a): a is InstalledApp => !!a && !pin.has(a.id)).slice(0, RECENT_SHOWN).map(row);
  const all = [...launchable].sort(byName).map(row);
  return { pinned, recent, all, results: null };
}

/** Keep the newest ids first, once each, at most `RECENT_KEPT`. */
export function touchRecent(recent: readonly string[], id: string): string[] {
  return [id, ...recent.filter((x) => x !== id)].slice(0, RECENT_KEPT);
}

// ---------------------------------------------------------------- state with injected persistence

export interface LauncherStorage {
  loadPinned(): string[] | null;
  savePinned(ids: string[]): void;
  loadRecent(): string[];
  saveRecent(ids: string[]): void;
}

export interface LauncherState {
  open: ReadonlySignal<boolean>;
  /** The stored pins (null: the person has not chosen yet). */
  pinned: ReadonlySignal<string[] | null>;
  recent: ReadonlySignal<string[]>;
  show(): void;
  hide(): void;
  toggle(): void;
  /** Pin or unpin `id`. `current` are the ids pinned now (so the first change starts from what the sidebar shows). */
  togglePin(id: string, current: readonly string[]): boolean;
  /** Move `id` to `toIndex` among the pins (pinning it there when it is not pinned). Returns the order after the move; nothing is saved when nothing moved. */
  reorderPin(id: string, toIndex: number, current: readonly string[]): string[];
  /** An app was opened: remember it as recent. */
  touch(id: string): void;
  /** The pins changed elsewhere (another window, the host's settings). */
  replacePinned(ids: string[] | null): void;
}

export function createLauncherState(storage: LauncherStorage): LauncherState {
  const open = signal(false);
  const pinned = signal<string[] | null>(storage.loadPinned());
  const recent = signal<string[]>(storage.loadRecent());
  return {
    open, pinned, recent,
    show() { open.value = true; },
    hide() { open.value = false; },
    toggle() { open.value = !open.value; },
    togglePin(id, current) {
      const next = togglePinned(current, id);
      pinned.value = next;
      storage.savePinned(next);
      return next.includes(id);
    },
    reorderPin(id, toIndex, current) {
      const next = insertPinned(current, id, toIndex);
      if (next === current) return next;
      pinned.value = next;
      storage.savePinned(next);
      return next;
    },
    touch(id) {
      if (recent.peek()[0] === id) return;
      const next = touchRecent(recent.peek(), id);
      recent.value = next;
      storage.saveRecent(next);
    },
    replacePinned(ids) { pinned.value = ids; },
  };
}
