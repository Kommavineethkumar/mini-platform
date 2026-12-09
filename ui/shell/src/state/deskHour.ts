// The desk at this hour (labs.deskhour; docs/design/mini-vision/start.html#desk, CRITIQUE.md row "start | The desk at this
// hour"; CRITIQUE's consolidation: "the desk scene is a skin of The next thing"). The start page (the first empty pane)
// becomes a quiet scene of a desk whose light follows the hour on this device's clock: morning light, afternoon, the
// evening lamp, night. The things on the desk are real: the one next thing (state/nextThing.ts) as a note, today's next
// Schedule event as a card, a kept Cairn stone, the season on now as a wall calendar (labs.seasons), and the pane the
// Ambient rim lights (labs.rim) as the laptop. Each opens with one press; nothing runs on its own.
//
// Pure: no DOM, no signals, no network. The store (state/deskHourStore.ts) gathers the inputs; frame/DeskHour.tsx draws.
import { LATE_MS, type MiseEvent } from "./mise";
import type { NextThing } from "./nextThing";
import { RIM_RANK, RIM_WORD, type RimKind } from "./rim";

export type DeskPhase = "morning" | "afternoon" | "evening" | "night";
export const DESK_PHASES: readonly DeskPhase[] = ["morning", "afternoon", "evening", "night"];

/** Where each phase starts, in minutes after midnight: morning 5:00, afternoon 12:00, evening 17:00, night 21:00. */
export const PHASE_START: Record<DeskPhase, number> = { morning: 5 * 60, afternoon: 12 * 60, evening: 17 * 60, night: 21 * 60 };
/** The sun crosses the window from 6:00 to 20:00. */
export const SUNRISE_MIN = 6 * 60;
export const SUNSET_MIN = 20 * 60;
/** Where the light stands in each phase when it must not drift (reduced motion): 9:00, 14:30, 19:00; the moon at night. */
export const STILL_MIN: Record<DeskPhase, number> = { morning: 9 * 60, afternoon: 14 * 60 + 30, evening: 19 * 60, night: 0 };

/** The scene's window, in its own units: the sun and moon are placed inside it. */
export const WINDOW_W = 200;
export const WINDOW_H = 160;

/** Minutes after local midnight of `t`, by this device's clock. */
export const minuteOfDay = (t: number) => { const d = new Date(t); return d.getHours() * 60 + d.getMinutes(); };
const dayKey = (t: number) => { const d = new Date(t); return d.getFullYear() * 10000 + (d.getMonth() + 1) * 100 + d.getDate(); };
const clamp01 = (v: number) => Math.max(0, Math.min(1, v));

/** Which phase of the day a minute after midnight is in. */
export function deskPhase(minute: number): DeskPhase {
  const m = ((Math.floor(minute) % 1440) + 1440) % 1440;
  if (m >= PHASE_START.night || m < PHASE_START.morning) return "night";
  if (m >= PHASE_START.evening) return "evening";
  if (m >= PHASE_START.afternoon) return "afternoon";
  return "morning";
}

/** The scene, in a few words: what the light is doing. */
export const PHASE_WORDS: Record<DeskPhase, string> = { morning: "Morning light", afternoon: "Afternoon light", evening: "Evening, the lamp is on", night: "Night, the lamp is on" };
/** "this morning", for sentences. */
export const PHASE_WHEN: Record<DeskPhase, string> = { morning: "this morning", afternoon: "this afternoon", evening: "this evening", night: "tonight" };

export interface Light {
  /** The sun (day) or the moon (night), in window units. */
  body: "sun" | "moon";
  x: number;
  y: number;
}

/** The sun on its arc at `minute`: low on the left at sunrise, high at midday, low on the right at sunset. */
function sunAt(minute: number): Light {
  const f = clamp01((minute - SUNRISE_MIN) / (SUNSET_MIN - SUNRISE_MIN));
  return { body: "sun", x: Math.round((20 + f * (WINDOW_W - 40)) * 10) / 10, y: Math.round((WINDOW_H - 24 - Math.sin(Math.PI * f) * (WINDOW_H - 60)) * 10) / 10 };
}
const MOON: Light = { body: "moon", x: WINDOW_W - 52, y: 40 };

/**
 * Where the light stands. `still` (reduced motion) keeps it at one place per phase, so it never drifts; otherwise the sun
 * follows the minute. The moon never moves.
 */
export function lightAt(minute: number, still = false): Light {
  const phase = deskPhase(minute);
  if (phase === "night") return MOON;
  const m = still ? STILL_MIN[phase] : minute;
  if (m < SUNRISE_MIN || m > SUNSET_MIN) return MOON; // before sunrise or after sunset, the moon is out
  return sunAt(m);
}

// ------------------------------------------------------------------ the things on the desk

/** A Cairn stone as the desk needs it (state/cairn.ts `Stone`). */
export interface DeskStone { id: string; title: string; app: string; state: "draft" | "kept" | "dissolved"; createdAt: number; keptAt?: number }
/** The pane the Ambient rim lights most (state/rim.ts). */
export interface DeskRim { paneId: string; app: string; kind: RimKind }

export type DeskObject =
  | { kind: "note"; thing: NextThing }
  | { kind: "event"; eventId: string; start: number; when: string; title: string; private: boolean }
  | { kind: "stone"; stoneId: string; title: string; app: string }
  | { kind: "calendar"; season: string; day: string }
  | { kind: "laptop"; paneId: string; app: string; rim: RimKind };

export interface DeskInput {
  now: number;
  /** The one next thing (null when there is none, or its card would not show). */
  next: NextThing | null;
  /** Schedule's next events (empty when Schedule is missing, or titles must not show). */
  events: readonly MiseEvent[];
  /** Cairn's stones (empty with Cairn off). */
  stones: readonly DeskStone[];
  /** The season on now (null with Seasons off or none on). */
  season: string | null;
  /** The lit panes on screen (empty with the rim off). */
  rims: readonly DeskRim[];
  /** "14:00" in the person's clock. */
  time: (t: number) => string;
}

/** Today's next event on this device's clock: the first one still to start, or begun up to 10 minutes ago, today. */
export function todaysNext(events: readonly MiseEvent[], now: number): MiseEvent | null {
  const today = dayKey(now);
  let best: MiseEvent | null = null;
  for (const e of events) {
    if (e.start < now - LATE_MS || dayKey(e.start) !== today) continue;
    if (!best || e.start < best.start || (e.start === best.start && e.id < best.id)) best = e;
  }
  return best;
}

/** The kept stone to show: the one kept most lately. Drafts are the note's (The next thing picks them up). */
export function keptStone(stones: readonly DeskStone[]): DeskStone | null {
  let best: DeskStone | null = null;
  for (const s of stones) {
    if (s.state !== "kept" || !s.title.trim()) continue;
    const at = s.keptAt ?? s.createdAt;
    if (!best || at > (best.keptAt ?? best.createdAt)) best = s;
  }
  return best;
}

/** The pane to put on the laptop: the strongest light (waiting on you, then listening, then working). */
export function strongestRim(rims: readonly DeskRim[]): DeskRim | null {
  let best: DeskRim | null = null;
  for (const r of rims) if (!best || RIM_RANK[r.kind] > RIM_RANK[best.kind]) best = r;
  return best;
}

/** "at 14:00", "now", "started 5 minutes ago". */
export function whenOf(start: number, now: number, time: (t: number) => string): string {
  const d = Math.round((start - now) / 60_000);
  if (d > 0) return `at ${time(start)}`;
  if (d === 0) return "now";
  return `started ${-d} ${d === -1 ? "minute" : "minutes"} ago`;
}

/** The things on the desk now, left to right: the note, the event, the stone, the calendar, the laptop. Each at most once. */
export function deskObjects(i: DeskInput): DeskObject[] {
  const out: DeskObject[] = [];
  const n = i.next;
  if (n) out.push({ kind: "note", thing: n });
  const e = todaysNext(i.events, i.now);
  // The note already is this meeting: one object for one thing.
  if (e && !(n?.kind === "meeting" && n.key.startsWith(`event:${e.id}:`))) {
    out.push({ kind: "event", eventId: e.id, start: e.start, when: whenOf(e.start, i.now, i.time), title: e.private ? "A private event" : e.title, private: !!e.private });
  }
  const s = keptStone(i.stones);
  if (s && !(n?.act.kind === "stone" && n.act.stoneId === s.id)) out.push({ kind: "stone", stoneId: s.id, title: s.title, app: s.app });
  if (i.season) out.push({ kind: "calendar", season: i.season, day: new Date(i.now).toLocaleDateString([], { weekday: "long" }) });
  const r = strongestRim(i.rims);
  if (r) out.push({ kind: "laptop", paneId: r.paneId, app: r.app, rim: r.kind });
  return out;
}

/** The object's name, for its button: what it is and what a press does. */
export function objectLabel(o: DeskObject): string {
  switch (o.kind) {
    case "note": return `Note: ${o.thing.title}. ${o.thing.because}`;
    case "event": return `Today's next event, ${o.title}, ${o.when}. Opens Schedule.`;
    case "stone": return `Kept stone: ${o.title} in ${o.app}. Reopens it where you left it.`;
    case "calendar": return `${o.day}, ${o.season} season. Opens Seasons.`;
    case "laptop": return `${o.app}: ${RIM_WORD[o.rim]}. Goes to that pane.`;
  }
}

const NOUN: Record<DeskObject["kind"], string> = { note: "a note", event: "today's next event", stone: "a kept stone", calendar: "the calendar", laptop: "the laptop" };

/** "a, b and c". */
function list(items: readonly string[]): string {
  if (items.length <= 1) return items[0] ?? "";
  return `${items.slice(0, -1).join(", ")} and ${items[items.length - 1]}`;
}

/** The scene's sentence, for the region's name and the caption: "Morning light. On the desk: a note and today's next event." */
export function deskSentence(phase: DeskPhase, objects: readonly DeskObject[]): string {
  const on = objects.length ? `On the desk: ${list(objects.map((o) => NOUN[o.kind]))}.` : "The desk is clear.";
  return `${PHASE_WORDS[phase]}. ${on}`;
}
