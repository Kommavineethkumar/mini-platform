// The sidebar's widget block while the person has put nothing in it: one line that offers one ready-made set (state/widgetSets.ts), the
// one that fits the apps they open most, or "Plan my day" when that says nothing yet. It goes for good on this device once it was
// answered either way, or once they had a widget of their own. Reads only what is already there: the installed apps' manifests and the
// usage counters the host keeps (state/usage.ts); with counting off it offers the same line to everybody.
import { computed, signal } from "@preact/signals";
import { audienceContext, lockedNow } from "./audience";
import { appById, firstRun, firstRunShown } from "./store";
import { usageInfo } from "./usage";
import { setForApps, type OfferedSet } from "./widgetSets";
import { MINIS_OWN } from "./widgetsModel";
import { addAllToSidebar, mySets, sidebarLoaded, sidebarWidgets } from "./widgets";

/** localStorage: this device only. Anything stored means it was answered. */
export const OFFER_KEY = "mini.widgetOffer";
const read = (): boolean => { try { return localStorage.getItem(OFFER_KEY) !== null; } catch { return false; } };
const answered = signal(read());
export function settleWidgetOffer(): void {
  if (answered.peek()) return;
  answered.value = true;
  try { localStorage.setItem(OFFER_KEY, "1"); } catch { /* a refused store: it stays away while this window lives */ }
}

/** The person has, or had, a widget they chose themselves. */
export const hasOwnWidgets = computed(() => sidebarWidgets.value.some((w) => w.id !== MINIS_OWN) || mySets.value.sets.length > 0);

/** The set on offer, or null. */
export const offeredSet = computed<OfferedSet | null>(() => {
  if (answered.value || !sidebarLoaded.value || hasOwnWidgets.value) return null;
  if (firstRun.value || firstRunShown.value || lockedNow.value || audienceContext.value.presenting) return null;
  const u = usageInfo.value;
  if (u?.proactive === false) return null; // the organisation turned suggestions off
  const here = [...appById.value.values()].filter((a) => a.enabled);
  const has = new Map(here.flatMap((a) => (a.manifest.widgets ?? []).filter((w) => w.placements?.includes("sidebar")).map((w) => [`${a.id}/${w.id}`, w] as const)));
  return setForApps(has, u?.enabled ? new Map(u.apps.map((a) => [a.app, a.opens])) : new Map());
});

/** Adds the set as one change. The ids are for its Undo. */
export function takeOffer(o: OfferedSet): string[] {
  settleWidgetOffer();
  return addAllToSidebar(o.widgets);
}

/** Test hook: read this device's answer again. */
export function resetWidgetOfferForTest(): void { answered.value = read(); }
