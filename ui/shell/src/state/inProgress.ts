// What of the live activities (state/islandActivities.ts) the person lets Mini show, and in which order: the apps they turned off
// (`topbar.alerts` `live: false`, one choice for every place), and what they pinned. The top band, the menu bar, a paired phone and the
// "In progress" page (pages/progress) all read it here, so they never disagree.
import { computed, effect, signal, untracked } from "@preact/signals";
import type { ActivityState, LiveActivity } from "@mini/sdk/activities";
import { isStale } from "@mini/sdk/activities";
import { activityState, startOf, type ShownEntry } from "./islandActivities";
import { parseClosed as parseTimes } from "./islandKept";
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

// ---------------------------------------------------------------- pins

// Kept on this device: the entry's app and id and when it started, never its words. A pin is for one life of an entry, like a close.
export const PINNED_KEY = "mini.island.pinned.v1";
const PINNED_MAX = 32;
const stored = (): Record<string, number> => { try { return parseTimes(localStorage.getItem(PINNED_KEY)); } catch { return {}; } };
const pins = signal<Record<string, number>>(stored());
const same = (key: string, at: number | undefined) => at !== undefined && at === (startOf(key) ?? 0);

export const pinnedKeys = computed<ReadonlySet<string>>(() => {
  const items = activityState.value.items;
  return new Set(Object.entries(pins.value).filter(([key, at]) => items[key] && !items[key]?.endedAt && same(key, at)).map(([key]) => key));
});

function keep(next: Record<string, number>): void {
  pins.value = next;
  try { if (Object.keys(next).length) localStorage.setItem(PINNED_KEY, JSON.stringify(next)); else localStorage.removeItem(PINNED_KEY); } catch { /* private mode: until the page goes */ }
}
export function setPinned(key: string, on: boolean): void {
  const { [key]: _was, ...rest } = pins.peek();
  keep(Object.fromEntries((on ? [[key, startOf(key) ?? 0] as const, ...Object.entries(rest)] : Object.entries(rest)).slice(0, PINNED_MAX)));
}

/** Pinned ones first, in the order they had. In the band something urgent still comes before them. */
export function pinsFirst<T extends Pick<LiveActivity, "key" | "priority" | "endedAt">>(list: readonly T[], pinned: ReadonlySet<string>, urgentFirst = true): T[] {
  if (!pinned.size) return [...list];
  const place = (a: T) => (urgentFirst && a.priority === "urgent" && !a.endedAt ? 0 : pinned.has(a.key) ? 1 : 2);
  return list.map((a, i) => ({ a, i, p: place(a) })).sort((x, y) => x.p - y.p || x.i - y.i).map((x) => x.a);
}

/** Most pressing first: pinned, then by how much it matters, what is still true before what is out of date, and what is over soonest. */
export function pressing(list: readonly ShownEntry[], pinned: ReadonlySet<string>): ShownEntry[] {
  const weight = { urgent: 0, high: 1, normal: 2, low: 3 } as const;
  const rank = (a: ShownEntry) => (a.endedAt ? 9 : a.stale ? 8 : weight[a.priority] ?? 2);
  const soon = (a: ShownEntry) => (a.endedAt || a.stale ? Number.POSITIVE_INFINITY : a.endsAt ?? Number.POSITIVE_INFINITY);
  const by = (x: number, y: number) => (x === y ? 0 : x < y ? -1 : 1);
  return pinsFirst([...list].sort((a, b) => by(rank(a), rank(b)) || by(soon(a), soon(b)) || by(b.startedSeenAt, a.startedSeenAt) || by(b.seq, a.seq)), pinned, false);
}

/** One from before a restart or a reload that nobody brought up to date is not worth the band's room; the page still has it. */
export const quietInBand = (a: Pick<LiveActivity, "key" | "kind" | "progress" | "steps" | "staleAt" | "endedAt" | "expiresAt" | "resumedAt">, back: ReadonlySet<string>, now: number): boolean =>
  isStale(a, now) && a.expiresAt === undefined && (a.resumedAt !== undefined || back.has(a.key));

let wired = false;
/** Idempotent. A pin goes with its entry, and other windows of Mini hear of a change. */
export function wireInProgress(): void {
  if (wired) return;
  wired = true;
  const seen = new Set<string>();
  effect(() => {
    const items = activityState.value.items, gone: string[] = [];
    for (const key of Object.keys(pins.value)) {
      const up = items[key] && !items[key]?.endedAt && same(key, pins.value[key]);
      if (up) seen.add(key); else if (seen.delete(key) && !activityState.value.dismissed[key]) gone.push(key);
    }
    if (gone.length) untracked(() => keep(Object.fromEntries(Object.entries(pins.peek()).filter(([k]) => !gone.includes(k)))));
  });
  if (typeof window !== "undefined") window.addEventListener("storage", (e) => { if (e.key === PINNED_KEY) pins.value = stored(); });
}
