// Your events from other workspaces (lab `labs.otherSchedules`; docs/design/other-schedules.md): the two messages Schedule posts
// (apps/schedule/src/useOtherPlaces.ts), checked here before anything reads them (state/bridgeMsg.ts). Pure, no imports. They hold days, a
// place's key and an event's id, never a workspace's address. Read only from a Schedule frame while the lab is on
// (frame/otherScheduleFrames.ts).

import * as MINI from "@mini/types/appIds";

/** The only sender the shell listens to. */
export const SCHEDULE_APP_ID = MINI.schedule;
/** Schedule asks for the days it shows. */
export const OTHERS_ASKED = "schedule.others";
/** The person pressed "Open in …" on an event of another place. */
export const OTHERS_OPEN = "schedule.others.open";
/** The most days one question can be about: a month's grid. */
export const OTHERS_MAX_DAYS = 42;

export interface OthersAskedMessage { type: "schedule.others"; from: string; to: string }
export interface OthersOpenMessage { type: "schedule.others.open"; place: string; id: string; day: string }

const DAY = /^(\d{4})-(\d{2})-(\d{2})$/;
/** The UTC midnight of a `YYYY-MM-DD` that is a real day, else null. For counting days only: local days are the same names. */
export function dayNumber(v: unknown): number | null {
  const m = typeof v === "string" ? DAY.exec(v) : null;
  if (!m) return null;
  const at = Date.UTC(Number(m[1]), Number(m[2]) - 1, Number(m[3]));
  return new Date(at).toISOString().slice(0, 10) === v ? at / 86_400_000 : null;
}
/** The key of a place, as the shell makes it (state/otherSchedules.ts `placeKey`). */
export const isPlaceKey = (v: unknown): v is string => typeof v === "string" && /^p[0-9a-f]{16}$/.test(v);
/** An event's id: 1 to 256 characters, no control characters. */
export const isEventId = (v: unknown): v is string => typeof v === "string" && v.length > 0 && v.length <= 256 && ![...v].some((ch) => { const c = ch.charCodeAt(0); return c < 0x20 || c === 0x7f; });

/** Null when it is not a question about 1 to `OTHERS_MAX_DAYS` days. */
export function parseOthersAsked(d: Record<string, unknown>): OthersAskedMessage | null {
  const from = dayNumber(d.from), to = dayNumber(d.to);
  return from !== null && to !== null && to >= from && to - from < OTHERS_MAX_DAYS ? { type: OTHERS_ASKED, from: d.from as string, to: d.to as string } : null;
}
export function parseOthersOpen(d: Record<string, unknown>): OthersOpenMessage | null {
  return isPlaceKey(d.place) && isEventId(d.id) && dayNumber(d.day) !== null ? { type: OTHERS_OPEN, place: d.place, id: d.id, day: d.day as string } : null;
}
