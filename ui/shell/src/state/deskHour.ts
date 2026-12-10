// The desk at this hour (labs.deskhour; docs/design/mini-vision/start.html#desk, CRITIQUE.md row "start | The desk at this
// hour"; CRITIQUE's consolidation: "the desk scene is a skin of The next thing"). The start page (the first empty pane)
// becomes a quiet scene of a desk whose light follows the hour on this device's clock: morning light, afternoon, the
// evening lamp, night. The things on the desk are real: the one next thing (state/nextThing.ts) as a note, today's next
// Schedule event as a card, the rest of today's Schedule as sticky notes (with Mise en place or The next thing on), a kept
// Cairn stone, a mug when a break is due, the season on now as a wall calendar (labs.seasons), the pane the Ambient rim
// lights (labs.rim) as the laptop, and the Agent as a plant (idle, working, waiting on you). Each opens with one press;
// nothing runs on its own.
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

/** One of today's Schedule items, as a sticky note. A private one is never named. */
export interface DeskSticky { eventId: string; start: number; when: string; title: string; private: boolean }
/** Why a break is due: a long stretch at the desk, or a focus block that just ended. `minutes`: how long it ran. */
export interface DeskBreak { why: "stretch" | "focus"; minutes: number }
/** The Agent, as the plant: idle, working on a run, or waiting on you (a run waits, or it asked something). */
export type AgentMood = "idle" | "working" | "waiting";
export interface DeskAgent { mood: AgentMood; /** The run a press opens (the waiting one first), when there is one. */ runId?: string }

export type DeskObject =
  | { kind: "plant"; mood: AgentMood; runId?: string }
  | { kind: "note"; thing: NextThing }
  | { kind: "event"; eventId: string; start: number; when: string; title: string; private: boolean }
  | { kind: "stickies"; notes: DeskSticky[] }
  | { kind: "stone"; stoneId: string; title: string; app: string }
  | { kind: "mug"; why: DeskBreak["why"]; minutes: number }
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
  /** Schedule's events for the sticky notes: the read Mise en place or The next thing already makes (empty with both off). */
  due?: readonly MiseEvent[];
  /** A break that is due now (state `breakDue`), or null. */
  rest?: DeskBreak | null;
  /** The Agent, or null when no Agent app is installed. */
  agent?: DeskAgent | null;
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

/** At most this many sticky notes: Schedule's widget hands over four rows, one of which is often the event's card. */
export const MAX_STICKIES = 3;

/**
 * Today's other items, as sticky notes: still to come (or begun up to 10 minutes ago), today on this device's clock, soonest
 * first, leaving out the ids already on the desk (the event's card, the note's meeting).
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
    .slice(0, MAX_STICKIES);
}

// ------------------------------------------------------------------ the mug: a break, after a long stretch

/** A stretch at the desk this long and a break is due. */
export const BREAK_AFTER_MIN = 90;
/** A gap this long between the desk's minute ticks (the window out of sight, Mini locked, or away) ends a stretch. */
export const STRETCH_GAP_MS = 5 * 60_000;
/** A focus block at least this long earns a break when it ends. */
export const FOCUS_BREAK_MIN = 25;
/** After a focus block ends, the mug stays this long (unless the break is taken first). */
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
  /** When the person last took a break from the mug (a focus block that ended before that does not count again). */
  takenAt: number | null;
  /** The focus block that ended last (Focus dims the world, with its lab on), or null. */
  focus: { startedAt: number; endedAt: number } | null;
  /** A focus block is running now: no mug in the middle of it. */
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

/** The event id a meeting note stands for ("event:<id>:<start>"), or null. */
const noteEvent = (n: NextThing | null): string | null => (n?.kind === "meeting" && n.key.startsWith("event:") ? n.key.slice(6, n.key.lastIndexOf(":")) : null);

/**
 * The things on the desk now, left to right: the plant, the note, the event, the sticky notes, the stone, the mug, the
 * calendar, the laptop. Each at most once, and one thing is never two objects.
 */
export function deskObjects(i: DeskInput): DeskObject[] {
  const out: DeskObject[] = [];
  if (i.agent) out.push({ kind: "plant", mood: i.agent.mood, ...(i.agent.runId ? { runId: i.agent.runId } : {}) });
  const n = i.next;
  if (n) out.push({ kind: "note", thing: n });
  const shown = new Set<string>();
  const met = noteEvent(n);
  if (met) shown.add(met);
  const e = todaysNext(i.events, i.now);
  // The note already is this meeting: one object for one thing.
  if (e && !shown.has(e.id)) {
    out.push({ kind: "event", eventId: e.id, start: e.start, when: whenOf(e.start, i.now, i.time), title: e.private ? "A private event" : e.title, private: !!e.private });
    shown.add(e.id);
  }
  const due = dueToday(i.due ?? [], i.now, shown);
  if (due.length) {
    out.push({ kind: "stickies", notes: due.map((d) => ({ eventId: d.id, start: d.start, when: whenOf(d.start, i.now, i.time), title: d.private ? "A private event" : d.title, private: !!d.private })) });
  }
  const s = keptStone(i.stones);
  if (s && !(n?.act.kind === "stone" && n.act.stoneId === s.id)) out.push({ kind: "stone", stoneId: s.id, title: s.title, app: s.app });
  if (i.rest) out.push({ kind: "mug", why: i.rest.why, minutes: i.rest.minutes });
  if (i.season) out.push({ kind: "calendar", season: i.season, day: new Date(i.now).toLocaleDateString([], { weekday: "long" }) });
  const r = strongestRim(i.rims);
  if (r) out.push({ kind: "laptop", paneId: r.paneId, app: r.app, rim: r.kind });
  return out;
}

/** The plant's words for the Agent's mood. */
export const MOOD_WORD: Record<AgentMood, string> = { idle: "Idle", working: "Working", waiting: "Waiting on you" };

/** A sticky note's name, for its button. */
export const stickyLabel = (t: DeskSticky): string => `Due today: ${t.title}, ${t.when}. Opens Schedule.`;

/** The object's name, for its button: what it is and what a press does. */
export function objectLabel(o: DeskObject): string {
  switch (o.kind) {
    case "plant": return `The Agent, as a plant: ${MOOD_WORD[o.mood]}. ${o.runId ? (o.mood === "waiting" ? "Opens the run that waits on you." : "Opens the run it is working on.") : "Opens the Agent."}`;
    case "stickies": return `Due today: ${o.notes.length === 1 ? "1 sticky note" : `${o.notes.length} sticky notes`}.`;
    case "mug": return `A mug: a break is due, ${o.why === "focus" ? `after your ${lengthWords(o.minutes)} focus block` : `after ${lengthWords(o.minutes)} at the desk`}. Take it; the desk counts again from now.`;
    case "note": return `Note: ${o.thing.title}. ${o.thing.because}`;
    case "event": return `Today's next event, ${o.title}, ${o.when}. Opens Schedule.`;
    case "stone": return `Kept stone: ${o.title} in ${o.app}. Reopens it where you left it.`;
    case "calendar": return `${o.day}, ${o.season} season. Opens Seasons.`;
    case "laptop": return `${o.app}: ${RIM_WORD[o.rim]}. Goes to that pane.`;
  }
}

const NOUN: Record<DeskObject["kind"], string> = { plant: "the plant", note: "a note", event: "today's next event", stickies: "sticky notes", stone: "a kept stone", mug: "a mug", calendar: "the calendar", laptop: "the laptop" };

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
