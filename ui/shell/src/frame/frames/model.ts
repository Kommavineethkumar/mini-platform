// Shared, pure selectors every theme frame reads, so a frame draws chrome without re-deriving what is open, current or busy.
import { computed, type ReadonlySignal } from "@preact/signals";
import type { InstalledApp } from "@mini/types";
import type { IslandMap } from "../../state/island";
import type { ShellLayout, ViewItem } from "../../state/layout";
import { entries } from "../../state/sidebar";
import type { SbEntry } from "../../state/sidebarModel";
import { appById, apps, badges, contexts, focused, islands, layout } from "../../state/store";

export interface ChromeApp { app: InstalledApp; open: boolean; current: boolean; working: boolean; badge: number }
export interface ChromeList { kind: SbEntry["kind"]; title: string; entries: readonly SbEntry[] }

/** One row per installed app: open (has a view), current (the focused view's app), working (island says busy), badge count. */
export function chromeApps(apps: readonly InstalledApp[], layout: ShellLayout, focused: ViewItem | null, islands: IslandMap, badges: Readonly<Record<string, number>>): ChromeApp[] {
  const open = new Set(layout.items.map((v) => v.appId));
  // Busy means kind "working", as the sidebar's `data-working` does; "done" fades, "needs"/"listening" are not busy.
  const working = new Set(Object.values(islands).filter((e) => e.kind === "working").map((e) => e.appId));
  return apps.map((app) => ({ app, open: open.has(app.id), current: focused?.appId === app.id, working: working.has(app.id), badge: badges[app.id] ?? 0 }));
}

const TITLES: Record<Exclude<SbEntry["kind"], "item">, string> = { tab: "Tabs", chat: "Chats", session: "Sessions", task: "Tasks", run: "Runs" };
const ORDER: readonly SbEntry["kind"][] = ["tab", "chat", "session", "task", "run", "item"];
/** Tabs and chats are shown from every app; the other kinds only for the focused app. */
const GLOBAL = new Set<SbEntry["kind"]>(["tab", "chat"]);

/** Lists ordered tabs, chats, then the focused app's remaining kinds; empty lists are dropped. `appName` titles the `item` list. */
export function chromeLists(entries: readonly SbEntry[], focusedAppId: string | null, appName = "Items"): ChromeList[] {
  const out: ChromeList[] = [];
  for (const kind of ORDER) {
    const mine = entries.filter((e) => e.kind === kind && (GLOBAL.has(kind) || e.appId === focusedAppId));
    if (mine.length) out.push({ kind, title: kind === "item" ? appName : TITLES[kind], entries: mine });
  }
  return out;
}

export const frameApps: ReadonlySignal<ChromeApp[]> = computed(() => chromeApps(apps.value, layout.value, focused.value, islands.value, badges.value));
export const frameLists: ReadonlySignal<ChromeList[]> = computed(() => {
  const id = focused.value?.appId ?? null;
  return chromeLists(entries.value, id, id ? appById.value.get(id)?.manifest.name : undefined);
});
/** Same expression as Sidebar.tsx's `userName`. */
export const frameUserName: ReadonlySignal<string> = computed(() => {
  const t = contexts.value;
  return t?.accounts[0]?.user.name ?? t?.accounts[0]?.user.email ?? "You";
});
