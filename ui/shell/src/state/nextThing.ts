// The next thing (labs.nextthing; docs/design/mini-vision/start.html#next, CRITIQUE.md row "start | The next thing").
// The start page (the first empty pane) shows one suggestion, not a feed: the single next thing you are likely to want,
// with a because line saying why and one press to do it. Doing it only opens or arranges: it never sends, runs, edits or
// asks the Agent for anything. "Not now" is remembered on this device and teaches the ranking.
//
// Pure: no DOM, no signals, no network, no model. The store (state/nextThingStore.ts) gathers what Mini already keeps on
// this device and does the one press. Candidates, strongest first:
//   - meeting  an event on Schedule starting within 30 minutes (or that began up to 10 minutes ago): its room, when a room's
//              name is in the title, or Schedule beside Notes searched for the title (Mise en place's desk for it).
//   - draft    a Cairn stone left in an editing pane (Notes, an editor) that you have not been back to: continue it.
//   - room     a room you keep opening near this hour (Mise en place's habit rule over Rooms' visits).
//   - desk     an arrangement you keep having near this hour, from Tape's moments and Journal's entries.
//   - tab      the tab Gravity says you keep coming back to, when you have been away from it for a while.
// Mise en place's "Never for this" rules hold here too, so an event or room you ruled out there is not offered here.
import type { Mode } from "./layout";
import { NOTES_APP, EVENT_SNOOZE_AFTER_MS, HABIT_ANY_DAYS, HABIT_DAYS, HABIT_WEEKDAY_DAYS, HOUR_WINDOW_MIN, LATE_MS, LEAD_MS, eventBecause, eventLayout, habitOf, titleFitsRoom, words, type MiseEvent, type MiseRoom } from "./mise";
import type { SavedLayout } from "./savedLayouts";

export const NEXT_KEY = "mini.nextThing.v1";
/** After a "Not now", nothing else is offered for this long, except a meeting about to start. */
export const QUIET_MS = 10 * 60_000;
/** A dismissal counts against its rule for this long. */
export const DISMISS_DAYS = 14;
/** Each recent dismissal of a rule lowers its score by this much. */
export const DISMISS_PENALTY = 150;
/** This many recent dismissals of one rule and it is not offered until the oldest ages out. */
export const DISMISS_DROP = 3;
/** A draft stone is offered for this long after you left it; a kept stone for `KEPT_DAYS`. */
export const DRAFT_HOURS = 12;
export const KEPT_DAYS = 7;
/** "Not now" on a draft or a tab hides it for this long. */
export const ITEM_SNOOZE_MS = 3 * 3_600_000;
/** A tab needs at least this much Gravity weight, and to have been left this long, to be the next thing. */
export const TAB_MIN_WEIGHT = 3;
export const TAB_AWAY_MS = 30 * 60_000;
/** Answers kept at most. */
export const MAX_SNOOZED = 100;
export const MAX_RULES = 100;

const DAY = 86_400_000;
const WEEKDAYS = ["Sunday", "Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday"];

/** What a Cairn stone gives this lab (state/cairn.ts `Stone`). */
export interface NextStone { id: string; paneId: string; appId: string; app: string; title: string; kind: string; state: "draft" | "kept" | "dissolved"; createdAt: number }
/** One time an arrangement stood: a Tape moment or a Journal entry, rooms left out (Rooms' visits cover those). */
export interface DeskVisit {
  at: number;
  /** Which apps and views stood in which columns: the same desk from Tape and from Journal has the same signature. */
  sig: string;
  /** The apps' names, by column. */
  names: string[];
  ref: { kind: "moment" | "journal"; id: string };
}
/** A sidebar tab with its Gravity weight. */
export interface NextTab { key: string; appId: string; id: string; title: string; app: string; weight: number; lastVisit: number; selected: boolean }

export type NextAct =
  | { kind: "layout"; layout: SavedLayout }
  | { kind: "room"; roomId: string }
  | { kind: "stone"; stoneId: string }
  | { kind: "moment"; momentId: string }
  | { kind: "journal"; entryId: string }
  | { kind: "tab"; appId: string; entryId: string };

export type NextKind = "meeting" | "draft" | "room" | "desk" | "tab";

export interface NextThing {
  kind: NextKind;
  /** This suggestion at this moment (what "Not now" snoozes). */
  key: string;
  /** What dismissals count against (the event's title, the room, the desk, the tab). */
  rule: string;
  /** The suggestion, as one short line: "Open the notes for Design review". */
  title: string;
  /** Why, one sentence. */
  because: string;
  act: NextAct;
  score: number;
  /** When a "Not now" for this moment runs out. */
  until: number;
}

export interface NextState {
  /** Key to the time its "Not now" runs out. */
  snoozed: Record<string, number>;
  /** Rule to the times it was dismissed, oldest first. */
  dismissed: Record<string, number[]>;
  /** Nothing but a meeting is offered before this (just after a "Not now"). */
  quietUntil: number;
}
export const emptyNext = (): NextState => ({ snoozed: {}, dismissed: {}, quietUntil: 0 });

export interface NextInput {
  now: number;
  events: readonly MiseEvent[];
  rooms: readonly MiseRoom[];
  stones: readonly NextStone[];
  desks: readonly DeskVisit[];
  tabs: readonly NextTab[];
  state: NextState;
  /** Mise en place's "Never for this" rules (`event:<title words>`, `room:<id>`). */
  miseNever: readonly string[];
  /** Mise en place's answers that still hold ("Not now", or set up already): proposal key to when each runs out. */
  miseSnoozed: Readonly<Record<string, number>>;
  /** The view can open here. */
  available: (appId: string, viewId: string) => boolean;
  /** The screen already shows this arrangement. */
  onScreen: (layout: SavedLayout) => boolean;
  /** The panes on screen (view ids), so a stone whose pane is still showing is not offered. */
  paneIds: ReadonlySet<string>;
  /** The room you are in, if any. */
  roomId: string | null;
  /** The signature of the desk on screen (`deskSig`). */
  deskSig: string;
  /** "10:00" in the person's clock. */
  time: (t: number) => string;
  maxCols: Mode;
}

// ------------------------------------------------------------------ small helpers

const norm = (s: string) => words(s).join(" ");
const minuteOfDay = (t: number) => { const d = new Date(t); return d.getHours() * 60 + d.getMinutes(); };
const startOfDay = (t: number) => { const d = new Date(t); d.setHours(0, 0, 0, 0); return d.getTime(); };
const dayKey = (t: number) => { const d = new Date(t); return d.getFullYear() * 10000 + (d.getMonth() + 1) * 100 + d.getDate(); };
const atMinute = (now: number, m: number) => startOfDay(now) + m * 60_000;

/** The signature of a desk: its columns' app and view, in order ("dev.mini.editor/main,dev.mini.terminal/main"). */
export function deskSig(cols: readonly ({ appId: string; viewId: string } | null | undefined)[]): string {
  return cols.map((c) => (c ? `${c.appId}/${c.viewId}` : "-")).join(",");
}

/** "Editor beside Terminal", "Browser, Notes beside Editor". */
export function besideWords(names: readonly string[]): string {
  if (names.length <= 1) return names[0] ?? "";
  return `${names.slice(0, -1).join(", ")} beside ${names[names.length - 1]}`;
}

/** "at 16:40", "yesterday at 16:40", "on Monday at 16:40" (earlier this week), "on 3 Dec" (older). */
export function whenWords(t: number, now: number, time: (t: number) => string): string {
  const days = Math.round((startOfDay(now) - startOfDay(t)) / DAY);
  if (days <= 0) return `at ${time(t)}`;
  if (days === 1) return `yesterday at ${time(t)}`;
  if (days < 7) return `on ${WEEKDAYS[new Date(t).getDay()]} at ${time(t)}`;
  return `on ${new Date(t).toLocaleDateString([], { day: "numeric", month: "short" })}`;
}

/** Dismissals of `rule` that still count at `now`. */
export const recentDismissals = (s: NextState, rule: string, now: number) => (s.dismissed[rule] ?? []).filter((t) => t > now - DISMISS_DAYS * DAY && t <= now).length;

// ------------------------------------------------------------------ candidates

function meetings(i: NextInput): NextThing[] {
  const never = new Set(i.miseNever);
  const out: NextThing[] = [];
  for (const e of i.events) {
    // A private event is not named on the start page, and its title would be searched for on screen: never offered.
    if (e.private || !e.title.trim() || e.start > i.now + LEAD_MS || e.start < i.now - LATE_MS) continue;
    const rule = `event:${norm(e.title)}`;
    // Turned away (or set up) on Mise en place's card: the same meeting does not come back on this one.
    if (never.has(rule) || (i.miseSnoozed[`event:${e.id}:${e.start}`] ?? 0) > i.now) continue;
    const room = i.rooms.find((r) => titleFitsRoom(e.title, r.name) && !never.has(`room:${r.id}`));
    if (room && room.id === i.roomId) continue; // already in its room
    const layout = room ? null : eventLayout(e, i.available);
    if (!room && (!layout || i.onScreen(layout))) continue;
    const notes = !!layout?.panes?.some((p) => p.appId === NOTES_APP);
    const mins = Math.max(0, Math.round((e.start - i.now) / 60_000));
    out.push({
      kind: "meeting", key: `event:${e.id}:${e.start}`, rule,
      title: room ? `Go to ${room.name} for ${e.title}` : notes ? `Open the notes for ${e.title}` : `Open ${e.title} on your Schedule`,
      because: eventBecause(e, i.now, i.time),
      act: room ? { kind: "room", roomId: room.id } : { kind: "layout", layout: layout! },
      score: 1000 - mins, until: e.start + EVENT_SNOOZE_AFTER_MS,
    });
  }
  return out;
}

function drafts(i: NextInput): NextThing[] {
  const out: NextThing[] = [];
  for (const s of i.stones) {
    if (s.kind !== "edit" || s.state === "dissolved" || !s.title.trim() || i.paneIds.has(s.paneId)) continue;
    const age = i.now - s.createdAt;
    if (age < 0 || age > (s.state === "kept" ? KEPT_DAYS * DAY : DRAFT_HOURS * 3_600_000)) continue;
    const hours = age / 3_600_000;
    out.push({
      kind: "draft", key: `stone:${s.id}`, rule: `draft:${s.appId}:${norm(s.title)}`,
      title: `Continue ${s.title}`,
      because: `Because you left ${s.title} in ${s.app} ${whenWords(s.createdAt, i.now, i.time)} and haven't been back to it.`,
      act: { kind: "stone", stoneId: s.id },
      score: Math.max(600, Math.round(800 - hours * 5)), until: i.now + ITEM_SNOOZE_MS,
    });
  }
  return out;
}

function roomHabits(i: NextInput): NextThing[] {
  const never = new Set(i.miseNever);
  const wd = WEEKDAYS[new Date(i.now).getDay()]!;
  const out: NextThing[] = [];
  for (const r of i.rooms) {
    if (r.id === i.roomId || never.has(`room:${r.id}`) || (i.miseSnoozed[`habit:${r.id}:${dayKey(i.now)}`] ?? 0) > i.now) continue;
    const h = habitOf(r.visits, i.now);
    if (!h) continue;
    const weekday = h.weekdayDays >= HABIT_WEEKDAY_DAYS;
    if (!weekday && h.anyDays < HABIT_ANY_DAYS) continue;
    const at = i.time(atMinute(i.now, h.usual));
    out.push({
      kind: "room", key: `room:${r.id}:${dayKey(i.now)}`, rule: `room:${r.id}`,
      title: `Open ${r.name}`,
      because: weekday ? `Because you usually open ${r.name} on ${wd}s around ${at}.` : `Because you open ${r.name} most days around ${at}.`,
      act: { kind: "room", roomId: r.id },
      score: 500 + h.weekdayDays * 20 + h.anyDays * 5,
      until: Math.max(i.now + 30 * 60_000, atMinute(i.now, h.usual + HOUR_WINDOW_MIN)),
    });
  }
  return out;
}

function deskHabits(i: NextInput): NextThing[] {
  const today = startOfDay(i.now);
  const nowMin = minuteOfDay(i.now);
  const wd = new Date(i.now).getDay();
  const bySig = new Map<string, DeskVisit[]>();
  for (const v of i.desks) {
    if (!v.sig || !v.names.length || Math.abs(minuteOfDay(v.at) - nowMin) > HOUR_WINDOW_MIN) continue;
    const list = bySig.get(v.sig) ?? [];
    list.push(v);
    bySig.set(v.sig, list);
  }
  const out: NextThing[] = [];
  for (const [sig, visits] of bySig) {
    if (sig === i.deskSig) continue; // it is on screen
    if (visits.some((v) => v.at >= today && v.at <= i.now)) continue; // already had it near now today
    const past = visits.filter((v) => v.at < today && v.at >= today - HABIT_DAYS * DAY);
    if (!past.length) continue;
    const any = new Set(past.map((v) => dayKey(v.at))).size;
    const same = new Set(past.filter((v) => new Date(v.at).getDay() === wd).map((v) => dayKey(v.at))).size;
    const weekday = same >= HABIT_WEEKDAY_DAYS;
    if (!weekday && any < HABIT_ANY_DAYS) continue;
    const latest = past.reduce((a, b) => (b.at > a.at ? b : a));
    const mins = past.map((v) => minuteOfDay(v.at)).sort((a, b) => a - b);
    const usual = Math.round(mins[Math.floor(mins.length / 2)]! / 5) * 5;
    const apps = besideWords(latest.names);
    const at = i.time(atMinute(i.now, usual));
    out.push({
      kind: "desk", key: `desk:${sig}:${dayKey(i.now)}`, rule: `desk:${sig}`,
      title: `Open ${apps}`,
      because: weekday ? `Because you usually have ${apps} on ${WEEKDAYS[wd]}s around ${at}.` : `Because you have ${apps} most days around ${at}.`,
      act: latest.ref.kind === "moment" ? { kind: "moment", momentId: latest.ref.id } : { kind: "journal", entryId: latest.ref.id },
      score: 400 + same * 20 + any * 5,
      until: Math.max(i.now + 30 * 60_000, atMinute(i.now, usual + HOUR_WINDOW_MIN)),
    });
  }
  return out;
}

function tabs(i: NextInput): NextThing[] {
  const out: NextThing[] = [];
  for (const t of i.tabs) {
    if (t.selected || !t.title.trim() || t.weight < TAB_MIN_WEIGHT || i.now - t.lastVisit < TAB_AWAY_MS) continue;
    out.push({
      kind: "tab", key: `tab:${t.key}:${dayKey(i.now)}`, rule: `tab:${t.key}`,
      title: `Go back to ${t.title}`,
      because: `Because it is the ${t.app} tab you keep coming back to, and you left it ${whenWords(t.lastVisit, i.now, i.time)}.`,
      act: { kind: "tab", appId: t.appId, entryId: t.id },
      score: 200 + Math.min(150, Math.round(t.weight * 10)), until: i.now + ITEM_SNOOZE_MS,
    });
  }
  return out;
}

/**
 * Every candidate now, best first, after the person's answers: none that is snoozed, dismissed three times lately, or (in
 * the quiet after a "Not now") anything but a meeting. Each recent dismissal lowers a rule's score.
 */
export function rankNext(i: NextInput): NextThing[] {
  const s = i.state;
  const quiet = s.quietUntil > i.now;
  return [...meetings(i), ...drafts(i), ...roomHabits(i), ...deskHabits(i), ...tabs(i)]
    .filter((c) => !((s.snoozed[c.key] ?? 0) > i.now))
    .filter((c) => !quiet || c.kind === "meeting")
    .map((c) => ({ c, n: recentDismissals(s, c.rule, i.now) }))
    .filter(({ n }) => n < DISMISS_DROP)
    .map(({ c, n }) => (n ? { ...c, score: c.score - n * DISMISS_PENALTY } : c))
    .sort((a, b) => b.score - a.score || a.key.localeCompare(b.key));
}

/** The one next thing, or null: the start page never shows more than one. */
export const nextThing = (i: NextInput): NextThing | null => rankNext(i)[0] ?? null;

// ------------------------------------------------------------------ words on the card

/** The press, as a short verb. */
export function doWords(t: Pick<NextThing, "kind">): string {
  switch (t.kind) {
    case "meeting": return "Open";
    case "draft": return "Continue";
    case "room": return "Open the room";
    case "desk": return "Open";
    case "tab": return "Go back";
  }
}

/** What the press opens, and that it only opens: "Opens Schedule beside Notes. Nothing is sent or run." */
export function opensWords(t: Pick<NextThing, "act">, appName: (appId: string) => string): string {
  const a = t.act;
  const what = a.kind === "layout" ? `Opens ${besideWords([...(a.layout.panes ?? [])].sort((x, y) => x.col - y.col).map((p) => appName(p.appId)))}.`
    : a.kind === "room" ? "Opens the room as you left it."
    : a.kind === "stone" ? "Reopens the pane where you left it."
    : a.kind === "moment" || a.kind === "journal" ? "Opens those panes; one undo puts yours back."
    : `Shows the tab in ${appName(a.appId)}.`;
  return `${what} Nothing is sent or run.`;
}

// ------------------------------------------------------------------ the person's answers

/** Drop snoozes and dismissals that have run out. */
export function pruneNext(s: NextState, now: number): NextState {
  const snoozed = Object.fromEntries(Object.entries(s.snoozed).filter(([, t]) => t > now));
  const cut = now - DISMISS_DAYS * DAY;
  const dismissed: Record<string, number[]> = {};
  let changed = Object.keys(snoozed).length !== Object.keys(s.snoozed).length;
  for (const [r, ts] of Object.entries(s.dismissed)) {
    const keep = ts.filter((t) => t > cut);
    if (keep.length !== ts.length) changed = true;
    if (keep.length) dismissed[r] = keep;
  }
  return changed ? { ...s, snoozed, dismissed } : s;
}

const capSnoozed = (o: Record<string, number>) => Object.fromEntries(Object.entries(o).sort((a, b) => a[1] - b[1]).slice(-MAX_SNOOZED));
const capRules = (o: Record<string, number[]>) => Object.fromEntries(Object.entries(o).sort((a, b) => (a[1][a[1].length - 1] ?? 0) - (b[1][b[1].length - 1] ?? 0)).slice(-MAX_RULES));

/** "Not now": not this moment, counted against its rule, and a short quiet so the next candidate does not pop in at once. */
export function notNowNext(s: NextState, t: Pick<NextThing, "key" | "rule" | "until">, now: number): NextState {
  const base = pruneNext(s, now);
  return {
    snoozed: capSnoozed({ ...base.snoozed, [t.key]: t.until }),
    dismissed: capRules({ ...base.dismissed, [t.rule]: [...(base.dismissed[t.rule] ?? []), now].slice(-DISMISS_DROP) }),
    quietUntil: now + QUIET_MS,
  };
}

/**
 * Take one "Not now" back: its snooze, its dismissal at `at`, and its quiet. If it started the current quiet, only
 * dismissals that still exist and are still quiet at `now` can continue it. A newer quiet stays as it was.
 */
export function undoNotNowNext(s: NextState, t: Pick<NextThing, "key" | "rule" | "until">, at: number, now: number): NextState {
  const snoozed = { ...s.snoozed };
  if (snoozed[t.key] === t.until) delete snoozed[t.key];
  const dismissed = { ...s.dismissed };
  const times = dismissed[t.rule] ?? [];
  const i = times.lastIndexOf(at);
  let quietUntil = s.quietUntil;
  if (i >= 0) {
    const rest = [...times.slice(0, i), ...times.slice(i + 1)];
    if (rest.length) dismissed[t.rule] = rest; else delete dismissed[t.rule];
    if (quietUntil === at + QUIET_MS) {
      quietUntil = 0;
      for (const stamps of Object.values(dismissed)) {
        for (const stamp of stamps) {
          const until = stamp + QUIET_MS;
          if (stamp <= now && until > now) quietUntil = Math.max(quietUntil, until);
        }
      }
    }
  }
  return { snoozed, dismissed, quietUntil };
}

/** Done: it was opened, so it is not offered again for this moment. Not a dismissal. */
export function doneNext(s: NextState, t: Pick<NextThing, "key" | "until">, now: number): NextState {
  const base = pruneNext(s, now);
  return { ...base, snoozed: capSnoozed({ ...base.snoozed, [t.key]: t.until }) };
}

/** Read the stored answers; anything malformed is dropped. */
export function parseNext(raw: unknown): NextState {
  let v = raw;
  if (typeof v === "string") { try { v = JSON.parse(v); } catch { return emptyNext(); } }
  if (!v || typeof v !== "object") return emptyNext();
  const o = v as { snoozed?: unknown; dismissed?: unknown; quietUntil?: unknown };
  const snoozed: Record<string, number> = {};
  if (o.snoozed && typeof o.snoozed === "object") for (const [k, t] of Object.entries(o.snoozed as Record<string, unknown>)) if (typeof t === "number" && Number.isFinite(t) && k.length <= 300) snoozed[k] = t;
  const dismissed: Record<string, number[]> = {};
  if (o.dismissed && typeof o.dismissed === "object") {
    for (const [k, ts] of Object.entries(o.dismissed as Record<string, unknown>)) {
      if (k.length > 300 || !Array.isArray(ts)) continue;
      const list = ts.filter((t): t is number => typeof t === "number" && Number.isFinite(t)).slice(-DISMISS_DROP);
      if (list.length) dismissed[k] = list;
    }
  }
  const quietUntil = typeof o.quietUntil === "number" && Number.isFinite(o.quietUntil) ? o.quietUntil : 0;
  return { snoozed: capSnoozed(snoozed), dismissed: capRules(dismissed), quietUntil };
}
