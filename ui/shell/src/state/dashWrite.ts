// Dashboard that writes itself, the shell's half (labs.dashwrite; docs/design/mini-vision/apps.html "Dashboard that writes itself",
// CRITIQUE.md row "apps | Dashboard that writes itself"). The shell notices how each app is used on this device and sends the
// Dashboard one hint per app: a because line of at most 80 characters and the plain facts behind it, which the Dashboard lists
// under Why?. The Dashboard picks the widget, draws it as a ghost and adds it only when the person presses Add.
//
// Pure: no DOM, no signals, no network, no model, no clock of its own (every function takes `now`). Sources, each optional:
//   opens     the shell's own record of app opens (app id and time, nothing else), kept on this device while the lab is on:
//             an app opened on 3 or more days in two weeks; "most mornings" when most of those days had an open in the morning.
//   counted   the host's usage counters (AK10: opens in the last 7 days), for an app the record has not caught yet.
//   room      Rooms' visits: an app that sits in a room you entered on 3 or more days in two weeks.
//   schedule  Schedule's "Up next" rows (times only, never titles): 2 or more events in the coming week.
//   gravity   Gravity's weights: an app with sidebar tabs you keep going back to.
// Words carry app names, room names, days, times and counts; never a title, a page or any item of an app's data.
//
// Each rule also says which lines it rests on (one line per moment: an open, a room entry, an event, a return to a tab), with an
// id that names the moment rather than the words, and a because line for when only some of them still count. The Dashboard
// shows those lines as switches and works the hint out again from the ones left on (apps/dashboard/src/core/dashWrite.ts).
import { DASHWRITE_LIMITS, cleanReason, type DashWriteHint, type DashWriteLine, type DashWritePart, type DashWriteSignal } from "@mini/types";

export const DASHWRITE_KEY = "mini.dashWrite.v1";
const DAY = 86_400_000;
/** The record keeps this many days of opens. */
export const KEEP_DAYS = 28;
/** Opens kept at most. */
export const MAX_OPENS = 2000;
/** The window every rule looks at. */
export const WINDOW_DAYS = 14;
/** Days in the window an app must have been opened (or a room entered) on. */
export const MIN_DAYS = 3;
/** Share of those days in one part of the day for "most mornings". */
export const PART_SHARE = 0.6;
/** Opens the host counted in 7 days before an app counts without the record (the AK10 usage threshold). */
export const COUNTED_OPENS = 8;
/** Schedule events in the coming week before Schedule is proposed. */
export const MIN_EVENTS = 2;
/** A tab counts when its Gravity weight is at least this (The next thing's threshold). */
export const TAB_WEIGHT = 3;

export interface OpenRec { app: string; at: number }
export interface DashWriteState { opens: OpenRec[] }
export const emptyDashWrite = (): DashWriteState => ({ opens: [] });

/** What the hints need to know of an installed app. */
export interface DwApp { id: string; name: string; enabled: boolean; widgets: number }
export interface DwRoom { id: string; name: string; apps: readonly string[]; visits: readonly number[] }
export interface DwTab { appId: string; weight: number; lastVisit: number }

export interface DashWriteInput {
  now: number;
  apps: ReadonlyMap<string, DwApp>;
  opens: readonly OpenRec[];
  /** The host's counters: opens in the last 7 days, per app. */
  counted?: readonly { app: string; opens: number }[];
  rooms?: readonly DwRoom[];
  /** Schedule's next events: start times only. */
  events?: readonly number[];
  scheduleApp?: string;
  tabs?: readonly DwTab[];
  /** "9:04" in the person's clock. */
  time: (t: number) => string;
  /** Apps never hinted (the Dashboard itself, the core). */
  skip?: ReadonlySet<string>;
}

// ---------------------------------------------------------------- the record

/** A new open: kept, the oldest dropped past `KEEP_DAYS` and `MAX_OPENS`. */
export function noteOpen(st: DashWriteState, app: string, now: number): DashWriteState {
  if (!app) return st;
  const opens = [...st.opens.filter((o) => o.at > now - KEEP_DAYS * DAY), { app, at: now }];
  return { opens: opens.length > MAX_OPENS ? opens.slice(-MAX_OPENS) : opens };
}

export function pruneDashWrite(st: DashWriteState, now: number): DashWriteState {
  const opens = st.opens.filter((o) => o.at > now - KEEP_DAYS * DAY && o.at <= now + 60_000);
  return opens.length === st.opens.length ? st : { opens };
}

/** Read what was saved, leniently: anything unreadable is an empty record. */
export function parseDashWrite(raw: string | null | undefined): DashWriteState {
  if (!raw) return emptyDashWrite();
  try {
    const v = JSON.parse(raw) as { opens?: unknown };
    const list = Array.isArray(v?.opens) ? v.opens : [];
    const opens: OpenRec[] = [];
    for (const o of list) {
      const r = o as { app?: unknown; at?: unknown };
      if (typeof r?.app === "string" && r.app.length <= 200 && typeof r.at === "number" && Number.isFinite(r.at)) opens.push({ app: r.app, at: r.at });
    }
    return { opens: opens.sort((a, b) => a.at - b.at).slice(-MAX_OPENS) };
  } catch { return emptyDashWrite(); }
}

// ---------------------------------------------------------------- words

const WEEKDAYS = ["Sunday", "Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday"];
const dayKey = (t: number) => { const d = new Date(t); return `${d.getFullYear()}-${d.getMonth()}-${d.getDate()}`; };
const startOfDay = (t: number) => { const d = new Date(t); d.setHours(0, 0, 0, 0); return d.getTime(); };

export type DayPart = "morning" | "afternoon" | "evening" | "night";
export function partOf(t: number): DayPart {
  const h = new Date(t).getHours();
  return h >= 5 && h < 12 ? "morning" : h >= 12 && h < 17 ? "afternoon" : h >= 17 && h < 23 ? "evening" : "night";
}
const PLURAL: Record<DayPart, string> = { morning: "mornings", afternoon: "afternoons", evening: "evenings", night: "nights" };

/** "Monday at 9:04", "today at 9:04", "yesterday at 9:04". */
export function when(t: number, now: number, time: (t: number) => string): string {
  const today = startOfDay(now), day = startOfDay(t);
  const name = day === today ? "today" : day === today - DAY ? "yesterday" : day > today && day <= today + DAY ? "tomorrow" : WEEKDAYS[new Date(t).getDay()];
  return `${name} at ${time(t)}`;
}
const cap = (s: string) => s.charAt(0).toUpperCase() + s.slice(1);

/** The distinct days in `ts`, newest first: the first moment of each. */
function firstOfDays(ts: readonly number[]): number[] {
  const byDay = new Map<string, number>();
  for (const t of [...ts].sort((a, b) => a - b)) { const k = dayKey(t); if (!byDay.has(k)) byDay.set(k, t); }
  return [...byDay.values()].sort((a, b) => b - a);
}

interface Part {
  signal: DashWriteSignal; because: string; evidence: string[]; score: number;
  /** The moments the rule rests on, newest first, as lines the person can switch off. */
  lines: DashWriteLine[];
  /** The because line while only some lines count; `{n}` is how many. */
  partial: { one: string; many: string };
}
const line = (id: string, text: string): DashWriteLine => ({ id, text });

// ---------------------------------------------------------------- the rules

/** Opens from the record: on how many days, and whether most of them fall in one part of the day. */
export function opensPart(app: DwApp, opens: readonly OpenRec[], now: number, time: (t: number) => string): Part | null {
  const mine = opens.filter((o) => o.app === app.id && o.at <= now && o.at > now - WINDOW_DAYS * DAY).map((o) => o.at);
  const days = firstOfDays(mine);
  if (days.length < MIN_DAYS) return null;
  const parts = new Map<DayPart, Set<string>>();
  for (const t of mine) { const p = partOf(t); let set = parts.get(p); if (!set) { set = new Set(); parts.set(p, set); } set.add(dayKey(t)); }
  let best: { part: DayPart; days: number } | null = null;
  for (const [part, set] of parts) if (!best || set.size > best.days) best = { part, days: set.size };
  const week = days.filter((t) => t > now - 7 * DAY).length;
  let because: string;
  let score = 10 * days.length;
  const habit = best && best.days >= MIN_DAYS && best.days / days.length >= PART_SHARE ? best.part : null;
  if (habit) {
    because = `You open ${app.name} most ${PLURAL[habit]}`;
    score += partOf(now) === habit ? 15 : 5;
  } else if (week >= 5) because = `You open ${app.name} most days`;
  else because = `You opened ${app.name} on ${days.length} days in the last two weeks`;
  // The evidence: the moments of the days in the winning part when there is one, else each day's first open.
  const shown = habit ? firstOfDays(mine.filter((t) => partOf(t) === habit)) : days;
  const lines = shown.slice(0, 4).map((t) => line(`opens:${app.id}:${t}`, `Opened ${when(t, now, time)}`));
  const evidence = lines.map((l) => l.text);
  evidence.push(`${mine.length} ${mine.length === 1 ? "open" : "opens"} on ${days.length} days, noticed on this device`);
  const partial = { one: `You opened ${app.name} on 1 day that still counts`, many: `You opened ${app.name} on {n} days that still count` };
  return { signal: "opens", because, evidence, score, lines, partial };
}

/** The host's counters, for an app the record has not caught yet. */
export function countedPart(app: DwApp, opens: number): Part | null {
  if (opens < COUNTED_OPENS) return null;
  const because = `You opened ${app.name} ${opens} times this week`, text = `${opens} opens counted on this computer in the last 7 days`;
  return { signal: "counted", because, evidence: [text], score: Math.min(60, 5 * opens), lines: [line(`counted:${app.id}`, text)], partial: { one: because, many: because } };
}

/** An app in a room you keep entering. */
export function roomPart(app: DwApp, rooms: readonly DwRoom[], now: number, time: (t: number) => string): Part | null {
  let best: Part | null = null;
  for (const r of rooms) {
    if (!r.apps.includes(app.id)) continue;
    const days = firstOfDays(r.visits.filter((v) => v <= now && v > now - WINDOW_DAYS * DAY));
    if (days.length < MIN_DAYS) continue;
    const week = days.filter((t) => t > now - 7 * DAY).length;
    const because = week >= 5 ? `${app.name} is in ${r.name}, a room you enter most days` : `${app.name} is in ${r.name}, a room you entered on ${days.length} days`;
    // A room entry is the same moment for every app in the room: switched off once, it counts for none of them.
    const lines = days.slice(0, 3).map((t) => line(`room:${r.id}:${t}`, `Entered the room ${r.name} ${when(t, now, time)}`));
    const partial = { one: `${app.name} is in ${r.name}, a room you entered on 1 day that still counts`, many: `${app.name} is in ${r.name}, a room you entered on {n} days that still count` };
    const part: Part = { signal: "room", because, evidence: lines.map((l) => l.text), score: 6 * days.length, lines, partial };
    if (!best || part.score > best.score) best = part;
  }
  return best;
}

/** Schedule, when the coming week has events on it. Times only. */
export function schedulePart(app: DwApp, events: readonly number[], now: number, time: (t: number) => string): Part | null {
  const soon = events.filter((t) => t >= now - 30 * 60_000 && t <= now + 7 * DAY).sort((a, b) => a - b);
  if (soon.length < MIN_EVENTS) return null;
  const today = soon.filter((t) => startOfDay(t) === startOfDay(now)).length;
  const because = today >= MIN_EVENTS ? `You have ${today} events on ${app.name} today` : `You have ${soon.length} events on ${app.name} this week`;
  const lines = soon.slice(0, 3).map((t) => line(`event:${app.id}:${t}`, `An event ${when(t, now, time)}`));
  const partial = { one: `You have 1 event on ${app.name} that still counts`, many: `You have {n} events on ${app.name} that still count` };
  return { signal: "schedule", because, evidence: lines.map((l) => l.text), score: 8 * Math.min(soon.length, 6), lines, partial };
}

/** Sidebar tabs of the app that Gravity says you keep going back to. Never a tab's title. */
export function gravityPart(app: DwApp, tabs: readonly DwTab[], now: number, time: (t: number) => string): Part | null {
  const mine = tabs.filter((t) => t.appId === app.id && t.weight >= TAB_WEIGHT);
  if (mine.length < 2) return null;
  const total = mine.reduce((n, t) => n + t.weight, 0);
  const recent = mine.filter((t) => t.lastVisit > 0 && t.lastVisit <= now).sort((a, b) => b.lastVisit - a.lastVisit);
  const lines = recent.slice(0, 3).map((t) => line(`gravity:${app.id}:${t.lastVisit}`, `Went back to one of them ${when(t.lastVisit, now, time)}`));
  return {
    signal: "gravity",
    because: `You keep going back to ${mine.length} ${app.name} tabs`,
    evidence: lines.map((l) => l.text),
    score: Math.min(50, 4 * total),
    lines,
    partial: { one: `You went back to a ${app.name} tab once, at a time that still counts`, many: `You went back to ${app.name} tabs {n} times that still count` },
  };
}

/**
 * The parts as the Dashboard gets them: strongest first, every part with at least one line while the budget allows, at most
 * `DASHWRITE_LIMITS.evidence` lines in all, ids unique within the hint. A part left with no line is not sent (nothing to switch).
 */
export function partsOf(parts: readonly Part[]): DashWritePart[] {
  const out: DashWritePart[] = [];
  const seen = new Set<string>();
  let budget: number = DASHWRITE_LIMITS.evidence;
  parts.forEach((p, i) => {
    const after = Math.min(parts.length - i - 1, Math.max(0, budget - 1));
    const take = Math.min(p.lines.length, budget - after);
    if (take <= 0) return;
    const lines: DashWriteLine[] = [];
    for (const l of p.lines.slice(0, take)) {
      let id = l.id.slice(0, DASHWRITE_LIMITS.lineId), k = 2;
      while (seen.has(id)) id = `${l.id.slice(0, DASHWRITE_LIMITS.lineId - 4)}#${k++}`;
      seen.add(id);
      const text = cleanReason(cap(l.text));
      if (text) lines.push({ id, text });
    }
    if (!lines.length) return;
    budget -= lines.length;
    out.push({ signal: p.signal, because: cleanReason(cap(p.because)), partial: { one: cleanReason(cap(p.partial.one)), many: cleanReason(cap(p.partial.many)) }, score: p.score, lines });
  });
  return out;
}

/**
 * One hint per app, strongest first, at most `DASHWRITE_LIMITS.hints`. The because line is the strongest rule's; the evidence is
 * every rule's, strongest rule first, at most `DASHWRITE_LIMITS.evidence` lines. Only enabled apps that have a widget are hinted.
 */
export function dashHints(i: DashWriteInput): DashWriteHint[] {
  const out: DashWriteHint[] = [];
  const counted = new Map((i.counted ?? []).map((c) => [c.app, c.opens]));
  for (const app of i.apps.values()) {
    if (!app.enabled || app.widgets < 1 || i.skip?.has(app.id)) continue;
    const parts: Part[] = [];
    const o = opensPart(app, i.opens, i.now, i.time);
    if (o) parts.push(o);
    else { const c = countedPart(app, counted.get(app.id) ?? 0); if (c) parts.push(c); }
    const r = i.rooms ? roomPart(app, i.rooms, i.now, i.time) : null;
    if (r) parts.push(r);
    const s = i.events && app.id === i.scheduleApp ? schedulePart(app, i.events, i.now, i.time) : null;
    if (s) parts.push(s);
    const g = i.tabs ? gravityPart(app, i.tabs, i.now, i.time) : null;
    if (g) parts.push(g);
    if (!parts.length) continue;
    parts.sort((a, b) => b.score - a.score);
    const because = cleanReason(cap(parts[0].because));
    if (!because) continue;
    out.push({
      app: app.id, appName: app.name, because,
      evidence: parts.flatMap((p) => p.evidence).map((e) => cleanReason(cap(e))).filter(Boolean).slice(0, DASHWRITE_LIMITS.evidence),
      signals: parts.map((p) => p.signal),
      score: parts.reduce((n, p) => n + p.score, 0),
      parts: partsOf(parts),
    });
  }
  return out.sort((a, b) => b.score - a.score || a.appName.localeCompare(b.appName)).slice(0, DASHWRITE_LIMITS.hints);
}
