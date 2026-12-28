// "Switch apps": every open app as a card with a picture of what it shows, the pairs you keep, and where you have been
// (frame/switcher/Switcher.tsx; docs/design/app-switcher.md). This file says what the cards are; nothing here draws.
import { computed, signal } from "@preact/signals";
import * as MINI from "@mini/types/appIds";
import { lockedNow, presenting, shieldFromGlance } from "./audience";
import { parked } from "./frames";
import { sameContext } from "./contextSwitch";
import { launcherApps } from "./launcher";
import { isPrivateView } from "./layoutRecall";
import type { ViewItem } from "./layout";
import { openRows, type OpenRow } from "./openApps";
import { activeContext, isRuntimeWindow, layout, paletteOpen } from "./store";
import type { ShellApp } from "../api/client";

export const switcherOpen = signal(false);
/** The key was pressed again while it is up: the next card. A count, so each press is heard. */
export const switcherSteps = signal(0);
/** Opened with an app already chosen for one side ("Open side by side…"). */
export const switcherPick = signal<string | null>(null);

/** Whether there is anything to switch to: another open app. */
export function openSwitcher(pick: string | null = null): boolean {
  if (isRuntimeWindow || lockedNow.peek()) return false;
  paletteOpen.value = false;
  switcherPick.value = pick;
  switcherOpen.value = true;
  return true;
}
export function closeSwitcher(): void { switcherOpen.value = false; switcherPick.value = null; }
/** The key: opens it, and goes on to the next card while it is up. */
export function switcherKey(): void { if (switcherOpen.peek()) switcherSteps.value++; else openSwitcher(); }

/** The open apps, the one used last first: the one in front, then the one before it. */
export const recentRows = computed<OpenRow[]>(() => [...openRows.value].sort((a, b) => Number(b.front) - Number(a.front) || b.at - a.at));

/** The view that stands for an open app: the one on screen, else the one that waits hidden and was used last. */
export function viewOf(appId: string): ViewItem | null {
  const on = layout.value.items.filter((i) => i.appId === appId && i.slot !== "sidebar-panel");
  if (on.length) return on.find((i) => i.slot === "pane") ?? on[0] ?? null;
  const ctx = activeContext.value;
  return parked.value.filter((p) => p.item.appId === appId && (!p.context || sameContext(p.context, ctx))).sort((a, b) => b.lastActive - a.lastActive)[0]?.item ?? null;
}

/** Apps whose picture is never drawn small: what they show is meant for one look at a time. */
const NO_PICTURE: ReadonlySet<string> = new Set([MINI.vault]);
/** Whether a card may show what a view shows. Never while the person presents or somebody is looking on. */
export const mayPicture = (i: ViewItem): boolean => !presenting.value && !shieldFromGlance.value && !NO_PICTURE.has(i.appId) && !isPrivateView(i);

const words = (q: string): string[] => q.toLowerCase().split(/\s+/).filter(Boolean);
/** Every word starts a word of `text`, or stands in it. Pure. */
export const matches = (q: string, text: string): boolean => { const t = text.toLowerCase(); return words(q).every((w) => t.includes(w)); };

/** The apps that are not open, for a query: a pair can start with one, and Enter opens it. */
export function closedApps(q: string, max = 8): ShellApp[] {
  if (!q.trim()) return [];
  const open = new Set(openRows.value.map((r) => r.appId));
  const starts = (a: ShellApp) => a.manifest.name.toLowerCase().startsWith(q.trim().toLowerCase());
  return launcherApps.value.filter((a) => !open.has(a.id) && matches(q, `${a.manifest.name} ${a.nameBefore ?? ""}`)).sort((a, b) => Number(starts(b)) - Number(starts(a))).slice(0, max);
}
