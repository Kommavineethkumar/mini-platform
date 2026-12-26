// What of the live activities (state/islandActivities.ts) the person lets Mini show, and in which order: the apps they turned off
// (`topbar.alerts` `live: false`, one choice for every place), and what they pinned. The top band, the menu bar, a paired phone and the
// "In progress" page (pages/progress) all read it here, so they never disagree.
import { computed } from "@preact/signals";
import type { ActivityState, LiveActivity } from "@mini/sdk/activities";
import { isStale } from "@mini/sdk/activities";
import { activityState, type ShownEntry } from "./islandActivities";
import { nowPrefs } from "./nowPrefs";
import { islandEntries } from "./store";
import { alertPrefs } from "./proactive";

/** Whether an app may show live activities. Mini's own (a timer, a stopwatch) always may: the person started each one. */
export const mayShow = (appId: string): boolean => appId.startsWith("core") || alertPrefs.value[appId]?.live !== false;

export function withoutHidden(st: ActivityState, may: (appId: string) => boolean): ActivityState {
  if (Object.values(st.items).every((a) => may(a.appId))) return st;
  return { ...st, items: Object.fromEntries(Object.entries(st.items).filter(([, a]) => may(a.appId))) };
}
/** The registry, and the old-style entries, without the apps that may not show any. A request is never left out: it waits for an answer. */
export const shownState = computed(() => withoutHidden(activityState.value, mayShow));
export const shownLegacy = computed(() => islandEntries.value.filter((e) => e.kind === "needs" || mayShow(e.appId)));

/** What the person pinned, one choice for "Right now" (state/now.ts), its place in the top bar, and the first places on "In progress". */
export const pinnedKeys = computed<ReadonlySet<string>>(() => new Set(nowPrefs.value.pins));

/** Most pressing first: pinned, then by how much it matters, what is still true before what is out of date, and what is over soonest. */
export function pressing(list: readonly ShownEntry[], pinned: ReadonlySet<string>): ShownEntry[] {
  const weight = { urgent: 0, high: 1, normal: 2, low: 3 } as const;
  const rank = (a: ShownEntry) => (a.endedAt ? 9 : a.stale ? 8 : weight[a.priority] ?? 2);
  const soon = (a: ShownEntry) => (a.endedAt || a.stale ? Number.POSITIVE_INFINITY : a.endsAt ?? Number.POSITIVE_INFINITY);
  const by = (x: number, y: number) => (x === y ? 0 : x < y ? -1 : 1);
  const held = (a: ShownEntry) => (pinned.has(a.key) && !a.endedAt ? 0 : 1);
  return [...list].sort((a, b) => by(held(a), held(b)) || by(rank(a), rank(b)) || by(soon(a), soon(b)) || by(b.startedSeenAt, a.startedSeenAt) || by(b.seq, a.seq));
}

/** One from before a restart or a reload that nobody brought up to date is not worth the band's room; the page still has it. */
export const quietInBand = (a: Pick<LiveActivity, "key" | "kind" | "progress" | "steps" | "staleAt" | "endedAt" | "expiresAt" | "resumedAt">, back: ReadonlySet<string>, now: number): boolean =>
  isStale(a, now) && a.expiresAt === undefined && (a.resumedAt !== undefined || back.has(a.key));
