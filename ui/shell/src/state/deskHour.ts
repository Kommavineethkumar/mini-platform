// The desk at this hour (labs.deskhour): the home page (frame/Home.tsx) in the light of the hour, with the day's list. The
// light follows this device's clock (morning, afternoon, evening, night) and the sun, then the moon, crosses a small arc
// beside the greeting. The list is real: what is still to come on today's Schedule (the rest of the day with Mise en place or
// The next thing on), a pane the Ambient rim lights (labs.rim), a kept Cairn stone, a break when one is due and the season on
// now (labs.seasons). Each opens with one press; nothing runs on its own. The one next thing has its own card on the page
// (frame/NextThingCard.tsx), so here it only keeps its meeting or stone from being listed twice.
//
// It began as a drawn desk (docs/design/mini-vision/start.html#desk) whose window, floor and plant took most of the page and
// left the useful part in the middle; what stood on the desk is now this list (docs/design/home.md).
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
/** Where the light stands in each phase when it must not drift (reduced motion): 9:00, 14:30, 19:00, and 1:00 at night. */
export const STILL_MIN: Record<DeskPhase, number> = { morning: 9 * 60, afternoon: 14 * 60 + 30, evening: 19 * 60, night: 60 };

/** The sky the sun and moon cross, in the arc's own units (its drawing is this many pixels too). */
export const SKY_W = 120;
export const SKY_H = 44;
/** Where the ground is: a body on this line is rising or setting. */
export const SKY_GROUND = 36;

/** Minutes after local midnight of `t`, by this device's clock. */
export const minuteOfDay = (t: number) => { const d = new Date(t); return d.getHours() * 60 + d.getMinutes(); };
const dayKey = (t: number) => { const d = new Date(t); return d.getFullYear() * 10000 + (d.getMonth() + 1) * 100 + d.getDate(); };

/** Which phase of the day a minute after midnight is in. */
export function deskPhase(minute: number): DeskPhase {
  const m = ((Math.floor(minute) % 1440) + 1440) % 1440;
  if (m >= PHASE_START.night || m < PHASE_START.morning) return "night";
  if (m >= PHASE_START.evening) return "evening";
  if (m >= PHASE_START.afternoon) return "afternoon";
  return "morning";
}

export const PHASE_WORDS: Record<DeskPhase, string> = { morning: "Morning", afternoon: "Afternoon", evening: "Evening", night: "Night" };

export interface Light {
  /** The sun (day) or the moon (night), in the sky's units. */
  body: "sun" | "moon";
  x: number;
  y: number;
}

const round = (v: number) => Math.round(v * 10) / 10;
/** A point of the arc, `f` of the way across: on the ground at either end, highest in the middle. */
export const arcAt = (f: number): { x: number; y: number } => ({ x: round(8 + f * (SKY_W - 16)), y: round(SKY_GROUND - Math.sin(Math.PI * f) * (SKY_GROUND - 8)) });
/** The arc as an SVG path. */
export const ARC_PATH = `M${Array.from({ length: 25 }, (_, i) => { const p = arcAt(i / 24); return `${p.x} ${p.y}`; }).join("L")}`;

const DAY_MIN = SUNSET_MIN - SUNRISE_MIN;
/**
 * Where the light stands: the sun from 6:00 to 20:00, then the moon until 6:00, each low on the left when it rises, high
 * half way and low on the right when it sets. `still` (reduced motion) keeps it at one place per phase, so it never drifts.
 */
export function lightAt(minute: number, still = false): Light {
  const m = still ? STILL_MIN[deskPhase(minute)] : minute;
  if (m >= SUNRISE_MIN && m <= SUNSET_MIN) return { body: "sun", ...arcAt((m - SUNRISE_MIN) / DAY_MIN) };
  return { body: "moon", ...arcAt(((m - SUNSET_MIN + 1440) % 1440) / (1440 - DAY_MIN)) };
}

// ------------------------------------------------------------------ the day's list

/** A Cairn stone as the desk needs it (state/cairn.ts `Stone`). */
export interface DeskStone { id: string; title: string; app: string; state: "draft" | "kept" | "dissolved"; createdAt: number; keptAt?: number }
/** The pane the Ambient rim lights most (state/rim.ts). */
export interface DeskRim { paneId: string; app: string; kind: RimKind }

/** Why a break is due: a long stretch at the desk, or a focus block that just ended. `minutes`: how long it ran. */
export interface DeskBreak { why: "stretch" | "focus"; minutes: number }

export type DeskObject =
  | { kind: "pane"; paneId: string; app: string; rim: RimKind }
  | { kind: "event"; eventId: string; start: number; time: string; when: string; title: string; private: boolean }
  | { kind: "break"; why: DeskBreak["why"]; minutes: number }
  | { kind: "stone"; stoneId: string; title: string; app: string }
  | { kind: "season"; season: string };

export interface DeskInput {
  now: number;
  /** The one next thing, which has its own card (null when there is none, or its card would not show). */
  next: NextThing | null;
  /** The event another card on the page already offers (Mise en place's): never a second row. */
  offered?: string | null;
  /** Schedule's next events (empty when Schedule is missing, or titles must not show). */
  events: readonly MiseEvent[];
  /** Cairn's stones (empty with Cairn off). */
  stones: readonly DeskStone[];
  /** The season on now (null with Seasons off or none on). */
  season: string | null;
  /** The lit panes on screen (empty with the rim off). */
  rims: readonly DeskRim[];
  /** Schedule's events for the rest of the day: the read Mise en place or The next thing already makes (empty with both off). */
  due?: readonly MiseEvent[];
  /** A break that is due now (state `breakDue`), or null. */
  rest?: DeskBreak | null;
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

/** The pane to list: the strongest light (waiting on you, then listening, then working). */
export function strongestRim(rims: readonly DeskRim[]): DeskRim | null {
  let best: DeskRim | null = null;
  for (const r of rims) if (!best || RIM_RANK[r.kind] > RIM_RANK[best.kind]) best = r;
  return best;
}

/** At most this many after the next event: Schedule's widget hands over four rows. */
export const MAX_LATER = 3;

/**
 * Today's other items: still to come (or begun up to 10 minutes ago), today on this device's clock, soonest
 * first, leaving out the ids already on the page (the next event, the next thing's meeting).
 */
export function dueToday(events: readonly MiseEvent[], now: number, skip: ReadonlySet<string>): MiseEvent[] {
  const today = dayKey(now);
  const seen = new Set<string>();
  return events
    .filter((e) => {
      if (skip.has(e.id) || seen.has(e.id) || e.start < now - LATE_MS || dayKey(e.start) !== today) return false;
      seen.add(e.id);
      return true;
    })
    .sort((a, b) => a.start - b.start || (a.id < b.id ? -1 : a.id > b.id ? 1 : 0))
    .slice(0, MAX_LATER);
}

// ------------------------------------------------------------------ a break, after a long stretch

/** A stretch at the desk this long and a break is due. */
export const BREAK_AFTER_MIN = 90;
/** A gap this long between the desk's minute ticks (the window out of sight, Mini locked, or away) ends a stretch. */
export const STRETCH_GAP_MS = 5 * 60_000;
/** A focus block at least this long earns a break when it ends. */
export const FOCUS_BREAK_MIN = 25;
/** After a focus block ends, the break is offered this long (unless the break is taken first). */
export const FOCUS_BREAK_SHOWS_MS = 20 * 60_000;

/** A stretch at the desk: when it began and when it was last seen going on. */
export interface Stretch { start: number; last: number }

/**
 * The stretch after one more minute at the desk. `away` (the window out of sight, Mini locked, or Glance-safe's idle mark)
 * ends it; a gap longer than `STRETCH_GAP_MS` since it was last seen means it ended in between, so a new one starts now.
 */
export function stepStretch(s: Stretch | null, now: number, away: boolean): Stretch | null {
  if (away) return null;
  if (!s || now - s.last > STRETCH_GAP_MS || now < s.start) return { start: now, last: now };
  return now === s.last ? s : { start: s.start, last: now };
}

export interface BreakInput {
  now: number;
  stretch: Stretch | null;
  /** When the person last took a break (a focus block that ended before that does not count again). */
  takenAt: number | null;
  /** The focus block that ended last (Focus dims the world, with its lab on), or null. */
  focus: { startedAt: number; endedAt: number } | null;
  /** A focus block is running now: no break in the middle of it. */
  focusing: boolean;
}

/** Is a break due now, and why: a focus block that just ended first, else a long stretch. Null when not. */
export function breakDue(b: BreakInput): DeskBreak | null {
  if (b.focusing) return null;
  const f = b.focus;
  if (f && f.endedAt <= b.now && b.now - f.endedAt <= FOCUS_BREAK_SHOWS_MS && (b.takenAt === null || b.takenAt < f.endedAt)) {
    const minutes = Math.round((f.endedAt - f.startedAt) / 60_000);
    if (minutes >= FOCUS_BREAK_MIN) return { why: "focus", minutes };
  }
  const s = b.stretch;
  if (s && s.last >= b.now - STRETCH_GAP_MS) {
    const minutes = Math.floor((b.now - s.start) / 60_000);
    if (minutes >= BREAK_AFTER_MIN) return { why: "stretch", minutes };
  }
  return null;
}

/** "1 h 40 min", "50 min", "2 h". */
export function lengthWords(minutes: number): string {
  const h = Math.floor(minutes / 60), m = minutes % 60;
  if (!h) return `${m} min`;
  return m ? `${h} h ${m} min` : `${h} h`;
}

/** "at 14:00", "now", "started 5 minutes ago". */
export function whenOf(start: number, now: number, time: (t: number) => string): string {
  const d = Math.round((start - now) / 60_000);
  if (d > 0) return `at ${time(start)}`;
  if (d === 0) return "now";
  return `started ${-d} ${d === -1 ? "minute" : "minutes"} ago`;
}

/** The event id a meeting suggestion stands for ("event:<id>:<start>"), or null. */
const meetingOf = (n: NextThing | null): string | null => (n?.kind === "meeting" && n.key.startsWith("event:") ? n.key.slice(6, n.key.lastIndexOf(":")) : null);

/**
 * The day's list now: the pane that is lit, today's events by time, a break that is due, a kept stone, the season. Each
 * thing at most once, and never what the next thing's card already is.
 */
export function deskObjects(i: DeskInput): DeskObject[] {
  const out: DeskObject[] = [];
  const r = strongestRim(i.rims);
  if (r) out.push({ kind: "pane", paneId: r.paneId, app: r.app, rim: r.kind });
  const shown = new Set<string>();
  const met = meetingOf(i.next);
  if (met) shown.add(met);
  if (i.offered) shown.add(i.offered);
  const first = todaysNext(i.events, i.now);
  const today = first && !shown.has(first.id) ? [first] : [];
  for (const e of today) shown.add(e.id);
  today.push(...dueToday(i.due ?? [], i.now, shown));
  for (const e of today) {
    out.push({ kind: "event", eventId: e.id, start: e.start, time: i.time(e.start), when: whenOf(e.start, i.now, i.time), title: e.private ? "A private event" : e.title, private: !!e.private });
  }
  if (i.rest) out.push({ kind: "break", why: i.rest.why, minutes: i.rest.minutes });
  const s = keptStone(i.stones);
  if (s && !(i.next?.act.kind === "stone" && i.next.act.stoneId === s.id)) out.push({ kind: "stone", stoneId: s.id, title: s.title, app: s.app });
  if (i.season) out.push({ kind: "season", season: i.season });
  return out;
}

/** The row's words: what it is, and the quieter line under it. */
export function objectWords(o: DeskObject): { title: string; sub: string } {
  switch (o.kind) {
    case "pane": return { title: o.app, sub: RIM_WORD[o.rim] };
    case "event": return { title: o.title, sub: o.when.startsWith("at ") ? "" : `${o.when[0]?.toUpperCase()}${o.when.slice(1)}` };
    case "break": return { title: "Take a break", sub: o.why === "focus" ? `After ${lengthWords(o.minutes)} of focus` : `After ${lengthWords(o.minutes)} without one` };
    case "stone": return { title: o.title, sub: `Kept from ${o.app}` };
    case "season": return { title: o.season, sub: "The season on now" };
  }
}

/** The row's name, for its button: what it shows, in the order it is read, so it can be said out loud, and what a press does. */
export function objectLabel(o: DeskObject): string {
  switch (o.kind) {
    case "pane": return `${o.app}: ${RIM_WORD[o.rim]}. Goes to that pane.`;
    case "event": return `${o.time} ${o.title}${o.when.startsWith("at ") ? "" : `, ${o.when}`}. Opens Schedule.`;
    case "break": return `Take a break, ${o.why === "focus" ? `after ${lengthWords(o.minutes)} of focus` : `after ${lengthWords(o.minutes)} without one`}. Mini counts again from now.`;
    case "stone": return `${o.title}, kept from ${o.app}. Reopens it where you left it.`;
    case "season": return `${o.season}, the season on now. Opens Seasons.`;
  }
}
