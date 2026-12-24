// Mise en place (labs.mise; docs/design/mini-vision/start.html#mise): before a known moment, Mini proposes the desk for
// it, the right apps in the right panes, as one composed proposal you set up in one press and put back in one undo.
// Every proposal says why ("Because your 10:00 Design review starts in 12 minutes.").
//
// Pure: no DOM, no signals. The store (state/miseStore.ts) gathers the signals and applies a proposal through the
// shell's one undo step (`replaceLayout`, or entering a room). Nothing here sends, edits or runs anything: a proposal is
// only an arrangement of views.
//
// Two local sources, no model:
//   - the next events on Schedule (its "Up next" widget, the same rows the sidebar shows): an event starting within the
//     lead time, or one that started a moment ago, gets its desk. A room whose name the event's title carries is that
//     desk; otherwise Schedule beside Notes searched for the event's title.
//   - Rooms you keep opening at this hour: a room's visits on earlier days, near this time of day, on the same weekday
//     (two weeks or more) or on most days (three days or more).
import type { Mode } from "./layout";
import type { SavedLayout, SavedPane } from "./savedLayouts";

export const SCHEDULE_APP = "dev.mini.schedule";
export const NOTES_APP = "dev.mini.notes";
/** How long before an event its desk is proposed. */
export const LEAD_MS = 30 * 60_000;
/** An event that started up to this long ago still gets its desk (you are a little late). */
export const LATE_MS = 10 * 60_000;
/** "Not now" on an event's desk lasts until this long after it starts. */
export const EVENT_SNOOZE_AFTER_MS = 15 * 60_000;
/** A room visit counts for "this hour" when its time of day is within this many minutes of now. */
export const HOUR_WINDOW_MIN = 45;
/** Visits older than this are not a habit any more. */
export const HABIT_DAYS = 35;
/** Same weekday on this many different days, or any day on `HABIT_ANY_DAYS` days, is a habit. */
export const HABIT_WEEKDAY_DAYS = 2;
export const HABIT_ANY_DAYS = 3;
/** "Never for this" rules kept; the oldest go first. */
export const MAX_NEVER = 50;
/** How long Put it back stays offered after Set it up. */
export const PUT_BACK_MS = 10 * 60_000;
export const MISE_KEY = "mini.mise.v1";

const DAY = 86_400_000;
const WEEKDAYS = ["Sunday", "Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday"];

/** An upcoming event, as Schedule's "Up next" widget lists it. */
export interface MiseEvent { id: string; title: string; start: number; private?: boolean }
/** What a proposal needs to know of a room. */
export interface MiseRoom { id: string; name: string; layout: SavedLayout; visits: readonly number[] }

export type MiseSource = { kind: "event"; eventId: string; start: number } | { kind: "habit"; roomId: string; weekday: boolean };

export interface MiseProposal {
  /** This proposal at this moment (what "Not now" snoozes). */
  key: string;
  /** What "Never for this" remembers: the event's title, or the room. */
  rule: string;
  /** What the desk is for: the event's title or the room's name. */
  name: string;
  /** "Set the desk for Design review". */
  title: string;
  /** The reason, one sentence. */
  because: string;
  /** The arrangement, as a bundle (applied with `bundleLayout`, one undo step). */
  layout: SavedLayout;
  /** Set when the desk is a room: setting it up enters the room. */
  roomId?: string;
  source: MiseSource;
  /** Higher first. */
  score: number;
  /** When a "Not now" for this moment runs out (ms since epoch). */
  until: number;
}

export interface MiseState {
  /** Proposal key to the time its "Not now" runs out. */
  snoozed: Record<string, number>;
  /** "Never for this" rules, oldest first. */
  never: string[];
}
export const emptyMise = (): MiseState => ({ snoozed: {}, never: [] });

export interface MiseInput {
  now: number;
  events: readonly MiseEvent[];
  rooms: readonly MiseRoom[];
  state: MiseState;
  /** The view can open here (installed, enabled, has that view). */
  available: (appId: string, viewId: string) => boolean;
  /** The screen already shows this arrangement (nothing to set up). */
  onScreen: (layout: SavedLayout) => boolean;
  /** "10:00" in the person's clock. */
  time: (t: number) => string;
  maxCols: Mode;
}

// ------------------------------------------------------------------ words

/** Lower case words of a title, without punctuation. */
export function words(s: string): string[] {
  return s.toLowerCase().normalize("NFKD").replace(/[̀-ͯ]/g, "").split(/[^\p{L}\p{N}]+/u).filter(Boolean);
}
const norm = (s: string) => words(s).join(" ");

/** Does the event's title carry the room's name (every word of it, in order)? "Design review" fits "Weekly design review". */
export function titleFitsRoom(title: string, room: string): boolean {
  const r = norm(room);
  return !!r && ` ${norm(title)} `.includes(` ${r} `);
}

const minutes = (n: number) => `${n} ${n === 1 ? "minute" : "minutes"}`;

/** The because line of an event's desk. */
export function eventBecause(e: MiseEvent, now: number, time: (t: number) => string): string {
  const d = Math.round((e.start - now) / 60_000);
  if (d > 0) return `Because your ${time(e.start)} ${e.title} starts in ${minutes(d)}.`;
  if (d === 0) return `Because ${e.title} starts now.`;
  return `Because ${e.title} started ${minutes(-d)} ago.`;
}

// ------------------------------------------------------------------ time of day

const minuteOfDay = (t: number) => { const d = new Date(t); return d.getHours() * 60 + d.getMinutes(); };
const dayKey = (t: number) => { const d = new Date(t); return d.getFullYear() * 10000 + (d.getMonth() + 1) * 100 + d.getDate(); };
const startOfDay = (t: number) => { const d = new Date(t); d.setHours(0, 0, 0, 0); return d.getTime(); };
const atMinute = (now: number, m: number) => startOfDay(now) + m * 60_000;

export interface Habit { weekdayDays: number; anyDays: number; usual: number }

/**
 * How often a room was opened near this time of day on earlier days: distinct days on the same weekday and on any day,
 * and the usual minute of day (the median, to five minutes). Null when it was already opened near now today, or never
 * near this hour.
 */
export function habitOf(visits: readonly number[], now: number): Habit | null {
  const today = startOfDay(now);
  const nowMin = minuteOfDay(now);
  const near = visits.filter((v) => Math.abs(minuteOfDay(v) - nowMin) <= HOUR_WINDOW_MIN);
  if (near.some((v) => v >= today && v <= now)) return null; // already done today
  const past = near.filter((v) => v < today && v >= today - HABIT_DAYS * DAY);
  if (!past.length) return null;
  const any = new Set(past.map(dayKey));
  const wd = new Date(now).getDay();
  const same = new Set(past.filter((v) => new Date(v).getDay() === wd).map(dayKey));
  const mins = past.map(minuteOfDay).sort((a, b) => a - b);
  const mid = mins[Math.floor(mins.length / 2)]!;
  return { weekdayDays: same.size, anyDays: any.size, usual: Math.round(mid / 5) * 5 };
}

// ------------------------------------------------------------------ layouts

/** Schedule beside Notes searched for the event's title (Notes alone, or Schedule alone, when the other is missing). */
export function eventLayout(e: MiseEvent, available: MiseInput["available"]): SavedLayout | null {
  const panes: SavedPane[] = [];
  if (available(SCHEDULE_APP, "main")) panes.push({ col: panes.length, appId: SCHEDULE_APP, viewId: "main" });
  if (available(NOTES_APP, "main")) panes.push({ col: panes.length, appId: NOTES_APP, viewId: "main", params: { query: e.title } });
  if (!panes.length) return null;
  const mode = panes.length as Mode;
  return { id: `mise_${e.id}`, name: e.title, kind: "bundle", pinned: false, mode, weights: Array.from({ length: mode }, () => 1), panes, createdAt: 0, updatedAt: 0 };
}

/** The views a layout opens that can open here. */
export function openable(l: SavedLayout, available: MiseInput["available"], maxCols: Mode): number {
  const n = Math.min(l.mode, maxCols);
  return (l.panes ?? []).filter((p) => p.col < n && available(p.appId, p.viewId)).length + (l.dock?.appId && l.dock.viewId && available(l.dock.appId, l.dock.viewId) ? 1 : 0);
}

/** Which apps sit where, for de-duplication: the same arrangement from two sources is one proposal. */
export function layoutSig(l: SavedLayout): string {
  const cols = Array.from({ length: l.mode }, (_, k) => { const p = (l.panes ?? []).find((x) => x.col === k); return p ? `${p.appId}:${p.viewId}` : "-"; });
  return `${l.mode}|${cols.join(",")}|${l.dock?.appId ? `${l.dock.appId}:${l.dock.viewId}` : ""}`;
}

/** "Schedule beside Notes", "Browser, Editor beside Terminal with Agent in the dock". */
export function miseApps(l: SavedLayout, appName: (appId: string) => string): string {
  const cols = [...(l.panes ?? [])].sort((a, b) => a.col - b.col).map((p) => appName(p.appId));
  const main = cols.length > 1 ? `${cols.slice(0, -1).join(", ")} beside ${cols[cols.length - 1]}` : cols[0] ?? "";
  const dock = l.dock?.appId ? appName(l.dock.appId) : "";
  return dock ? `${main}${main ? " with " : ""}${dock} in the dock` : main;
}

// ------------------------------------------------------------------ proposals

function eventProposals(i: MiseInput): MiseProposal[] {
  const out: MiseProposal[] = [];
  for (const e of i.events) {
    // A private event is not named on the start page, and its title would be searched for on screen: never offered.
    if (e.private || !e.title.trim() || e.start > i.now + LEAD_MS || e.start < i.now - LATE_MS) continue;
    const room = i.rooms.find((r) => titleFitsRoom(e.title, r.name));
    const layout = room?.layout ?? eventLayout(e, i.available);
    if (!layout) continue;
    const mins = Math.max(0, Math.round((e.start - i.now) / 60_000));
    out.push({
      key: `event:${e.id}:${e.start}`, rule: `event:${norm(e.title)}`,
      name: e.title, title: `Get panes ready for ${e.title}`, because: eventBecause(e, i.now, i.time),
      layout, ...(room ? { roomId: room.id } : {}),
      source: { kind: "event", eventId: e.id, start: e.start },
      score: 1000 - mins, until: e.start + EVENT_SNOOZE_AFTER_MS,
    });
  }
  return out;
}

function habitProposals(i: MiseInput): MiseProposal[] {
  const out: MiseProposal[] = [];
  const wd = WEEKDAYS[new Date(i.now).getDay()]!;
  for (const r of i.rooms) {
    const h = habitOf(r.visits, i.now);
    if (!h) continue;
    const weekday = h.weekdayDays >= HABIT_WEEKDAY_DAYS;
    if (!weekday && h.anyDays < HABIT_ANY_DAYS) continue;
    const at = i.time(atMinute(i.now, h.usual));
    out.push({
      key: `habit:${r.id}:${dayKey(i.now)}`, rule: `room:${r.id}`,
      name: r.name, title: `Get panes ready for ${r.name}`,
      because: weekday ? `Because you usually open ${r.name} on ${wd}s around ${at}.` : `Because you open ${r.name} most days around ${at}.`,
      layout: r.layout, roomId: r.id, source: { kind: "habit", roomId: r.id, weekday },
      score: 500 + h.weekdayDays * 20 + h.anyDays * 5,
      until: Math.max(i.now + 30 * 60_000, atMinute(i.now, h.usual + HOUR_WINDOW_MIN)),
    });
  }
  return out;
}

/**
 * The proposals for now, best first: one per desk (a room from an event and from a habit is one), none that is snoozed, ruled out with "Never for this",
 * already on screen, or with nothing that can open here.
 */
export function proposeMise(i: MiseInput): MiseProposal[] {
  const never = new Set(i.state.never);
  const all = [...eventProposals(i), ...habitProposals(i)]
    .filter((p) => !never.has(p.rule) && !(p.roomId && never.has(`room:${p.roomId}`)) && !((i.state.snoozed[p.key] ?? 0) > i.now))
    .filter((p) => openable(p.layout, i.available, i.maxCols) > 0 && !i.onScreen(p.layout))
    .sort((a, b) => b.score - a.score || a.key.localeCompare(b.key));
  const seen = new Set<string>();
  const sigOf = (p: MiseProposal) => (p.roomId ? `room:${p.roomId}` : `${layoutSig(p.layout)}${JSON.stringify((p.layout.panes ?? []).map((x) => x.params ?? null))}`);
  return all.filter((p) => { const s = sigOf(p); if (seen.has(s)) return false; seen.add(s); return true; });
}

// ------------------------------------------------------------------ the person's answers

/** Drop snoozes that have run out. */
export function pruneMise(s: MiseState, now: number): MiseState {
  const snoozed = Object.fromEntries(Object.entries(s.snoozed).filter(([, t]) => t > now));
  return Object.keys(snoozed).length === Object.keys(s.snoozed).length ? s : { ...s, snoozed };
}
/** "Not now": not for this moment (until the proposal's own end). Also used once a desk is set, so it is not offered again. */
export function snoozeMise(s: MiseState, p: Pick<MiseProposal, "key" | "until">, now: number): MiseState {
  const base = pruneMise(s, now);
  return { ...base, snoozed: { ...base.snoozed, [p.key]: p.until } };
}
/** Take a "Not now" back, unless a newer one has replaced it. */
export function unsnoozeMise(s: MiseState, p: Pick<MiseProposal, "key" | "until">): MiseState {
  if (s.snoozed[p.key] !== p.until) return s;
  const { [p.key]: _gone, ...snoozed } = s.snoozed;
  return { ...s, snoozed };
}
/** "Never for this": not for this event title, or this room, again. */
export const neverMise = (s: MiseState, rule: string): MiseState => ({ ...s, never: [...s.never.filter((r) => r !== rule), rule].slice(-MAX_NEVER) });
/** Take a "Never for this" back. */
export const allowMise = (s: MiseState, rule: string): MiseState => (s.never.includes(rule) ? { ...s, never: s.never.filter((r) => r !== rule) } : s);

/** Read the stored answers; anything malformed is dropped. */
export function parseMise(raw: unknown): MiseState {
  let v = raw;
  if (typeof v === "string") { try { v = JSON.parse(v); } catch { return emptyMise(); } }
  if (!v || typeof v !== "object") return emptyMise();
  const o = v as { snoozed?: unknown; never?: unknown };
  const snoozed: Record<string, number> = {};
  if (o.snoozed && typeof o.snoozed === "object") for (const [k, t] of Object.entries(o.snoozed as Record<string, unknown>)) if (typeof t === "number" && Number.isFinite(t) && k.length <= 300) snoozed[k] = t;
  const never = Array.isArray(o.never) ? o.never.filter((r): r is string => typeof r === "string" && r.length > 0 && r.length <= 300).slice(-MAX_NEVER) : [];
  return { snoozed, never };
}

/**
 * Is this a personal workspace, by Schedule's own rule (apps/schedule/src/widgets.ts `isPersonalContext`)? Unknown (nothing
 * loaded yet) is no.
 */
export const isPersonalWorkspace = (c: { account?: string; workspace: string } | null | undefined): boolean => !!c && (!c.account || !c.workspace || c.workspace.startsWith("local:"));

/**
 * The events as the start page may name them. Schedule marks every event of a personal workspace `private`, because only this
 * person ever sees it, so there the mark sets nothing apart and is let go: the start page shows no event at all while Mini is
 * locked, presenting or someone may be looking. Beside a team's schedule the mark is an "Only me" event, and stays.
 */
export const nameableEvents = (events: readonly MiseEvent[], personal: boolean): readonly MiseEvent[] =>
  (personal ? events.map((e) => { if (!e.private) return e; const { private: _p, ...rest } = e; return rest; }) : events);

/** Schedule's "Up next" widget data as events. Rows without a title or a time are skipped. */
export function eventsFromWidget(data: unknown): MiseEvent[] {
  const items = (data as { items?: unknown } | null)?.items;
  if (!Array.isArray(items)) return [];
  const out: MiseEvent[] = [];
  for (const it of items) {
    const o = it as { id?: unknown; title?: unknown; time?: unknown; private?: unknown };
    if (typeof o?.id !== "string" || typeof o.title !== "string" || typeof o.time !== "number" || !Number.isFinite(o.time)) continue;
    const title = o.title.replace(/\s+/g, " ").trim().slice(0, 120);
    if (title) out.push({ id: o.id, title, start: o.time, ...(o.private === true ? { private: true } : {}) });
  }
  return out;
}
