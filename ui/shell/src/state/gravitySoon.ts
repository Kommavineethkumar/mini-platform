// Gravity (lab `labs.gravity`, design hub sidebar.html#gravity): "float back the moment something you are doing makes them
// relevant", with the third signal the hub names, the calendar ("Relevance signal needs care (opened note, agent run,
// calendar)"). Schedule, while it is open in Mini, tells the shell about the events on now or starting soon, and only what
// can match a tab (apps/schedule/src/gravitySoon.ts): each occurrence's id, title, times and the pages its join link and
// notes point to (origin and path, never a query, a fragment or the notes' words). When one of them points to a tab that
// sank, the sidebar offers it back with the reason ("linked in Audit review", "which starts in 5 min"), and only the person's
// "Bring back" moves it, with Undo (Thread.tsx `bringBack`). Kept in memory only, per Schedule frame, and dropped when the
// lab goes off, the frame reloads or goes away. Nothing here moves a tab, opens anything or reaches the Agent.
import { signal } from "@preact/signals";
import { SOON_MAX_PAGES, SOON_SCHEDULE_APP, type SoonEvent } from "./gravitySoonMsg";
import { RESURFACE_MAX, pageKey, type Resurface, type ResurfaceRow } from "./gravityResurface";
import { isPrivate as rowPrivate } from "./rooms";
import { keyOf, type SbEntry } from "./sidebarModel";

export { SOON_SCHEDULE_APP, type SoonEvent };

/** An event counts from this many minutes before it starts until it ends (Schedule's own window). */
export const SOON_AHEAD_MIN = 15;
const MINUTE = 60_000;

/** Pages as `pageKey` writes them (so they compare with a tab's address), each once, at most `SOON_MAX_PAGES`. */
function normalised(e: SoonEvent): SoonEvent {
  const pages: string[] = [];
  for (const p of e.pages) {
    const k = pageKey(p);
    if (k && !pages.includes(k)) pages.push(k);
    if (pages.length >= SOON_MAX_PAGES) break;
  }
  return { ...e, pages };
}

/** The events each Schedule frame told, by the frame's item id. Memory only. */
export const soonEvents = signal<ReadonlyMap<string, readonly SoonEvent[]>>(new Map());

/** Schedule said what is on now or soon in frame `itemId` (empty: nothing to relate). */
export function scheduleSoon(itemId: string, events: readonly SoonEvent[]): void {
  const told = events.map(normalised).filter((e) => e.pages.length);
  const cur = soonEvents.peek();
  if (!told.length && !cur.has(itemId)) return;
  const next = new Map(cur);
  if (told.length) next.set(itemId, told); else next.delete(itemId);
  soonEvents.value = next;
}

/** Forget every frame's events (the lab went off, or a test starts over). */
export function clearSoonEvents(): void {
  if (soonEvents.peek().size) soonEvents.value = new Map();
}

/**
 * The events on now or soon at `now`, soonest first, each once, from frames that are still there (`alive`). The shell checks
 * the time again itself, so an event that ended or a frame that went quiet is never offered.
 */
export function eventsNow(now: number, alive: (itemId: string) => boolean, told: ReadonlyMap<string, readonly SoonEvent[]> = soonEvents.value): SoonEvent[] {
  const out: SoonEvent[] = [];
  for (const [itemId, events] of told) {
    if (!alive(itemId)) continue;
    for (const e of events) {
      if (e.end <= now || e.start - now > SOON_AHEAD_MIN * MINUTE || out.some((x) => x.id === e.id)) continue;
      out.push(e);
    }
  }
  return out.sort((a, b) => a.start - b.start || (a.id < b.id ? -1 : a.id > b.id ? 1 : 0));
}

/** When the event is, in words: "which is on now", "which starts in 5 min". */
export function soonWhen(e: Pick<SoonEvent, "start" | "end">, now: number): string {
  if (e.start <= now) return "which is on now";
  const minutes = Math.max(1, Math.ceil((e.start - now) / MINUTE));
  return `which starts in ${minutes} min`;
}

/**
 * The sunk tabs linked from the soonest event that links to any, with why, or null when there are none. A tab whose page the
 * event's join link or notes point to, in the event's order. Never a private or redacted tab; at most `RESURFACE_MAX`. Pure.
 */
export function resurfaceOfEvents(events: readonly SoonEvent[], sunk: readonly SbEntry[], now: number, isPrivate: (e: SbEntry) => boolean = rowPrivate): Resurface | null {
  if (!events.length || !sunk.length) return null;
  const candidates = sunk.filter((e) => e.kind === "tab" && !e.redacted && !rowPrivate(e) && !isPrivate(e));
  if (!candidates.length) return null;
  for (const ev of events) {
    const rows: ResurfaceRow[] = [];
    const taken = new Set<string>();
    for (const p of ev.pages) {
      for (const e of candidates) {
        const k = keyOf(e);
        if (taken.has(k) || pageKey(e.url) !== p) continue;
        taken.add(k);
        rows.push({ entry: e, why: `linked in ${ev.title}` });
      }
    }
    if (!rows.length) continue;
    const shown = rows.slice(0, RESURFACE_MAX);
    return {
      focus: null, about: ev.title, when: soonWhen(ev, now), rows: shown,
      id: [`${SOON_SCHEDULE_APP}\u001f${ev.id}`, ...shown.map((r) => keyOf(r.entry)).sort()].join("\u001f"),
    };
  }
  return null;
}
