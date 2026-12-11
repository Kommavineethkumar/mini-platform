// Gravity (lab `labs.gravity`): the `gravity.soon` message Schedule posts for the events on now or soon (apps/schedule/src/
// gravitySoon.ts), checked here before anything reads it (state/bridgeMsg.ts). Pure, no imports: what it keeps is ids, a
// title, two times and web addresses; everything else is dropped. Read only from a Schedule frame while the lab is on
// (frame/gravityBrowser.ts).

/** The message Schedule posts (apps/schedule/src/gravitySoon.ts `GRAVITY_SOON`). */
export const GRAVITY_SOON = "gravity.soon";
/** The Schedule app, the only sender the shell listens to. */
export const SOON_SCHEDULE_APP = "dev.mini.schedule";

/** At most this many events, and pages per event, are read from one message. */
export const SOON_MAX_EVENTS = 3;
export const SOON_MAX_PAGES = 20;

/** What the shell keeps about one event on now or soon. */
export interface SoonEvent {
  /** Schedule's id for this occurrence. */
  id: string;
  title: string;
  start: number;
  end: number;
  /** Pages its join link and notes point to, in Schedule's order. */
  pages: string[];
}

export interface GravitySoonMessage { type: "gravity.soon"; events: SoonEvent[] }

const ID = /^[A-Za-z0-9_\-:.@]{1,160}$/;

const webAddress = (p: string): boolean => {
  if (p.length > 2048) return false;
  try { return /^https?:$/.test(new URL(p).protocol); } catch { return false; }
};

const time = (x: unknown): x is number => typeof x === "number" && Number.isFinite(x) && x > 0;

/** Check a `gravity.soon` message from a frame; null when it is not one. An event that is not well formed is dropped. */
export function parseGravitySoon(d: Record<string, unknown>): GravitySoonMessage | null {
  if (!Array.isArray(d.events)) return null;
  const events: SoonEvent[] = [];
  for (const raw of d.events.slice(0, SOON_MAX_EVENTS * 2)) {
    if (!raw || typeof raw !== "object" || Array.isArray(raw)) continue;
    const o = raw as Record<string, unknown>;
    if (typeof o.id !== "string" || !ID.test(o.id) || events.some((e) => e.id === o.id)) continue;
    const title = typeof o.title === "string" ? o.title.replace(/\s+/g, " ").trim().slice(0, 120) : "";
    if (!title || !time(o.start) || !time(o.end) || o.end <= o.start) continue;
    const pages: string[] = [];
    if (Array.isArray(o.pages)) {
      for (const p of o.pages.slice(0, SOON_MAX_PAGES * 2)) {
        if (typeof p === "string" && webAddress(p) && !pages.includes(p)) pages.push(p);
        if (pages.length >= SOON_MAX_PAGES) break;
      }
    }
    if (!pages.length) continue;
    events.push({ id: o.id, title, start: o.start, end: o.end, pages });
    if (events.length >= SOON_MAX_EVENTS) break;
  }
  return { type: GRAVITY_SOON, events };
}
