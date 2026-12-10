// Rooms that drift, the shell's side (labs.drift; the model is state/drift.ts). Keeps the person's Recency or Pull choice on
// this device, and works out what pulls on each room from what the shell already holds: the rooms and their visits, the
// sidebar's rows, the approval requests, and the Schedule events Mise en place or The next thing already read. It reads
// nothing new from any app, asks no model and sends nothing. While the lab is off, while presenting or while Mini is
// locked, the list is in Recency order and nothing here is worked out.
import { computed, effect, signal } from "@preact/signals";
import { audienceContext, lockedNow } from "./audience";
import { isDriftSort, pullFacts, type DriftSort, type RoomPull } from "./drift";
import { labDrift } from "./labs";
import type { MiseEvent } from "./mise";
import { miseEvents } from "./miseStore";
import { nextEvents } from "./nextThingStore";
import { roomEntries, roomsState } from "./roomsStore";
import { pendingRequests } from "./store";
import { visibleInterval } from "./visibleInterval";

/** The person's choice, on this device only. */
export const DRIFT_KEY = "mini.rooms.order.v1";
/** How often "today" and "due" are looked at again while Pull is in use. */
export const DRIFT_TICK_MS = 60_000;

const local = typeof localStorage === "undefined" ? undefined : localStorage;
function readSort(): DriftSort {
  try { const v = JSON.parse(local?.getItem(DRIFT_KEY) ?? "null") as unknown; return isDriftSort(v) ? v : "recent"; } catch { return "recent"; }
}

/** Recency or Pull, as the person last picked on this device. */
export const driftSortPref = signal<DriftSort>(readSort());
export function setDriftSort(s: DriftSort) {
  driftSortPref.value = s;
  try { local?.setItem(DRIFT_KEY, JSON.stringify(s)); } catch { /* private mode or full: kept for this session */ }
}
if (typeof window !== "undefined") window.addEventListener("storage", (e) => { if (e.key === DRIFT_KEY || e.key === null) driftSortPref.value = readSort(); });

/** The choice can be shown and used: the lab is on, and nobody else is looking (not presenting, not locked). */
export const driftShown = computed(() => labDrift.value && !lockedNow.value && !audienceContext.value.presenting);
/** The order the Room list uses now. */
export const driftSort = computed<DriftSort>(() => (driftShown.value ? driftSortPref.value : "recent"));

/** The minute clock Pull is worked out against. */
export const driftClock = signal(Date.now());
effect(() => {
  if (driftSort.value !== "pull") return;
  driftClock.value = Date.now();
  return visibleInterval(() => { driftClock.value = Date.now(); }, DRIFT_TICK_MS);
});

/** Schedule events another lab already read, each once. */
function knownEvents(): MiseEvent[] {
  const byId = new Map<string, MiseEvent>();
  for (const e of [...miseEvents.value, ...nextEvents.value]) if (!byId.has(e.id)) byId.set(e.id, e);
  return [...byId.values()];
}

/** What pulls on each room, by room id; null unless the list is in Pull order. */
export const driftFacts = computed<Map<string, RoomPull> | null>(() => {
  if (driftSort.value !== "pull") return null;
  return pullFacts({ now: driftClock.value, rooms: roomsState.value.rooms, entries: roomEntries.value, requests: pendingRequests.value, events: knownEvents() });
});

/** Test hook: back to Recency, nothing stored. */
export function __resetDriftForTests() {
  try { local?.removeItem(DRIFT_KEY); } catch { /* ignore */ }
  driftSortPref.value = "recent";
  driftClock.value = Date.now();
}
