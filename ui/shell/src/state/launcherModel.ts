// The "All apps" launcher's model. Pure: no store, no DOM, so it is unit-tested; state/launcher.ts wires it to the shell.
//
// What the sidebar shows is a choice, not a limit. The person pins apps; the sidebar shows one row of pins (`pinSlots`) and
// the rest are one press away in the launcher, whose Pinned section lists every pin. Before the person has pinned anything
// the sidebar shows what everybody uses first (`EVERYDAY_FIRST`), then the usual order.
import * as MINI from "@mini/types/appIds";
import { signal, type ReadonlySignal } from "@preact/signals";
import type { ShellApp } from "../api/client";
import { everydayWords } from "./appWords";
import { rankItems, type PaletteItem } from "./rank";

export const PIN_COLS = 4;
export const PIN_ROW_PX = 42;
export const MAX_PIN_ROWS = 4;
/** The sidebar shows one row of pins at rest (docs/dev/SIMPLE_FIRST.md); the others wait in the launcher's Pinned section. */
export const DEFAULT_PIN_ROWS = 1;
export const RECENT_KEPT = 12;
export const RECENT_SHOWN = 6;

/** Rows of pinned apps the sidebar shows: the rows asked for (one by default), as far as about a fifth of the window's height
 *  has room, and always at least one, never more than `MAX_PIN_ROWS`. */
export function pinRows(windowHeight: number, chosen = DEFAULT_PIN_ROWS): number {
  const fit = Math.floor((Math.max(0, windowHeight) * 0.2) / PIN_ROW_PX);
  return Math.max(1, Math.min(chosen, MAX_PIN_ROWS, fit));
}

/** How many pinned apps the sidebar can show at this window height. */
export const pinSlots = (windowHeight: number, cols = PIN_COLS, chosen = DEFAULT_PIN_ROWS) => pinRows(windowHeight, chosen) * cols;

/** Where an app came from: installed for the person alone, or for an organisation, workspace or project. */
export type Origin = "personal" | "org";
export const originOf = (a: Pick<ShellApp, "scope">): Origin => (a.scope?.kind === "user" || !a.scope ? "personal" : "org");

/** Simple first: until a person pins their own, the row starts with what most people open, not with the developer's tools. */
export const EVERYDAY_FIRST: readonly string[] = [MINI.browser, MINI.agent, MINI.notes, MINI.files];

const everydayOrder = (apps: ShellApp[]): ShellApp[] => {
  const first = EVERYDAY_FIRST.flatMap((id) => apps.filter((a) => a.id === id));
  return first.length ? [...first, ...apps.filter((a) => !EVERYDAY_FIRST.includes(a.id))] : apps;
};

/** The pinned ids that are still launchable, in the order the person pinned them (or the default order). */
export function pinnedApps(launchable: ShellApp[], stored: readonly string[] | null, defaultCount: number): ShellApp[] {
  if (stored === null) return everydayOrder(launchable).slice(0, defaultCount);
  const by = new Map(launchable.map((a) => [a.id, a]));
  const seen = new Set<string>();
  const out: ShellApp[] = [];
  for (const id of stored) {
    const a = by.get(id);
    if (a && !seen.has(id)) { seen.add(id); out.push(a); }
  }
  return out;
}

export interface SidebarApps {
  /** Every pinned app, shown or not. */
  pinned: ShellApp[];
  /** The pins that fit the sidebar now. */
  shown: ShellApp[];
  /** Installed apps the sidebar does not show: unpinned ones, and pins that did not fit. This is the launcher button's count. */
  hidden: ShellApp[];
}

/** Split the launchable apps into what the sidebar draws and what only the launcher reaches. `slots` = room for apps. */
export function sidebarApps(launchable: ShellApp[], stored: readonly string[] | null, slots: number): SidebarApps {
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
export interface InstallLike { scope: ShellApp["scope"]; label: string; enabled: boolean; required: boolean; active?: boolean }
export interface Badge { label: string; origin: Origin; active: boolean }

export interface LauncherApp {
  app: ShellApp;
  pinned: boolean;
  /** Where the install that runs here came from. */
  origin: Origin;
  /** Every install, as badges: "Personal", "Organisation Acme". The one that runs here comes first. */
  badges: Badge[];
  /** Required by the organisation: cannot be uninstalled by the person. */
  required: boolean;
}

/** Badges from an app's installs (switched-off ones are left out unless they are all there is). Without installs: from its own scope. */
export function badgesOf(app: ShellApp, installs?: readonly InstallLike[]): Badge[] {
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

/** Palette items for apps: the same ranking the palette uses, so "Open app…" and the launcher agree. */
export function appItems(apps: ShellApp[], installs?: ReadonlyMap<string, readonly InstallLike[]>): PaletteItem[] {
  return apps.map((a) => ({ id: `app:${a.id}`, kind: "app" as const, title: a.manifest.name, sub: a.manifest.description ?? a.id, keywords: [a.id, a.manifest.category ?? "", ...(a.nameBefore ? [a.nameBefore] : []), ...(a.sharedBy ? [a.sharedBy] : []), ...everydayWords(a.id), ...badgesOf(a, installs?.get(a.id)).map((b) => (b.origin === "org" ? `organisation org ${b.label}` : "personal"))], data: { appId: a.id } }));
}

/**
 * Group every launchable app for the launcher: Pinned (in the person's order), Recent (opened lately, not pinned, newest
 * first) and All apps (everything, A to Z). With a query: one fuzzy-ranked list.
 */
export function groupApps(launchable: ShellApp[], o: { pinned: readonly string[]; recent: readonly string[]; query?: string; installs?: ReadonlyMap<string, readonly InstallLike[]> }): LauncherGroups {
  const pin = new Set(o.pinned);
  const row = (a: ShellApp): LauncherApp => {
    const installs = o.installs?.get(a.id);
    const badges = badgesOf(a, installs);
    return { app: a, pinned: pin.has(a.id), origin: badges[0].origin, badges, required: installs?.length ? installs.some((i) => i.required && i.enabled) : !!a.required };
  };
  const by = new Map<string, ShellApp>();
  for (const app of launchable) by.set(app.id, app);
  const q = (o.query ?? "").trim();
  if (q) {
    const ranked = rankItems(appItems(launchable, o.installs), q, "apps", Infinity);
    const results = ranked.map((i) => by.get((i.data as { appId: string }).appId)).filter((a): a is ShellApp => !!a).map(row);
    return { pinned: [], recent: [], all: [], results };
  }
  const pinned = o.pinned.map((id) => by.get(id)).filter((a): a is ShellApp => !!a).map(row);
  const recent = o.recent.map((id) => by.get(id)).filter((a): a is ShellApp => !!a && !pin.has(a.id)).slice(0, RECENT_SHOWN).map(row);
  const { compare } = new Intl.Collator(undefined, { sensitivity: "base" });
  const all = [...launchable].sort((a, b) => compare(a.manifest.name, b.manifest.name)).map(row);
  return { pinned, recent, all, results: null };
}

/** How many tiles get a number key (flow LIB-17: ⌘1 to ⌘9 on macOS, Ctrl+1 to Ctrl+9 elsewhere). */
export const NUMBERED_TILES = 9;
export type NumberedGroup = "pinned" | "recent" | "all" | "results";
export interface NumberedTile { group: NumberedGroup; appId: string; digit: number }

/**
 * The tiles a number key opens, in the order they are drawn (flow LIB-17, `portal.html#flow=LIB-17`): the search results while
 * searching, otherwise Pinned, then Recent, then All apps. An app drawn twice (pinned, and again in All apps) gets one number,
 * on its first tile, so ⌘1 to ⌘9 are nine different apps.
 */
export function numberedTiles(g: LauncherGroups, n = NUMBERED_TILES): NumberedTile[] {
  const order: [NumberedGroup, LauncherApp[]][] = g.results ? [["results", g.results]] : [["pinned", g.pinned], ["recent", g.recent], ["all", g.all]];
  const out: NumberedTile[] = [];
  const seen = new Set<string>();
  for (const [group, rows] of order) {
    for (const r of rows) {
      if (out.length >= n) return out;
      if (seen.has(r.app.id)) continue;
      seen.add(r.app.id);
      out.push({ group, appId: r.app.id, digit: out.length + 1 });
    }
  }
  return out;
}

/** The digit a number key carries (Digit1..Digit9 or Numpad1..Numpad9), or null. By code, so Shift and the layout do not change it. */
export function tileDigit(code: string): number | null {
  const m = /^(?:Digit|Numpad)([1-9])$/.exec(code);
  return m ? Number(m[1]) : null;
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
