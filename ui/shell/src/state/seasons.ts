// Seasons (labs.seasons; docs/design/mini-vision/start.html#seasons): the person names a few seasons of their week, such
// as "Work", "Weekend" or "Exam month". Each brings a room to enter, the rooms placed at the top of the Rooms list, what
// Mini opens when it starts and how quiet it is (Do Not Disturb). Mini changes season on a schedule the person sets, or by
// hand, always says which season is on and why, and keeps one step back.
//
// Pure: no DOM, no signals, no host. The store (state/seasonsStore.ts) reads the clock, applies a season through the
// shell's own actions (enter a room, place rooms, two core settings) and keeps this state on this device.
//
// The schedule asks first by default: when a season's time comes, Mini offers it ("Change to Weekend?") and changes only
// on the press. The person can let it change without asking; even then it says so, with Go back. A season chosen by hand
// holds until the schedule's next change.
import { orderedRooms, type RoomsState } from "./rooms";

export const SEASONS_KEY = "mini.seasons.v1";
/** A few seasons, not a profile system. */
export const MAX_SEASONS = 6;
/** Times on one season's schedule. */
export const MAX_SLOTS = 6;
/** Rooms one season places at the top of the list. */
export const MAX_PINS = 8;
export const MAX_NAME = 40;
/** Minutes in a day: a slot's `to` of 1440 is midnight at the end of the day. */
export const DAY_MIN = 1440;
/** How far ahead the next change is looked for. */
const LOOK_DAYS = 8;

export const WEEKDAYS = ["Sunday", "Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday"] as const;
export const WEEKDAYS_SHORT = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"] as const;

/**
 * One time on a season's schedule: on these weekdays (0 is Sunday), from `from` to `to` (minutes of the day). `to` at or
 * before `from` runs past midnight into the next day ("Fridays 22:00 to 2:00"). 0 to 1440 is the whole day.
 */
export interface SeasonSlot { days: number[]; from: number; to: number }

export interface Season {
  id: string;
  name: string;
  /** The workspace its rooms live in (rooms belong to a workspace). */
  workspace: string;
  /** The room it enters, or null to leave the panes as they are. */
  room: string | null;
  /** The rooms it places at the top of the Rooms list, in order; null leaves the list as it is. */
  pins: string[] | null;
  /** What Mini opens when it starts (`general.startPage`), or null to leave it as it is. */
  start: string | null;
  /** Do Not Disturb while it is on. */
  quiet: boolean;
  /** When the schedule brings it. Empty: by hand only. */
  slots: SeasonSlot[];
}

/** How the season on now came on. */
export type SeasonHow = "hand" | "schedule" | "back";
export interface SeasonOn { id: string; how: SeasonHow; at: number }

/** What a change of season changed, so Go back can put exactly that back. */
export interface SeasonBack {
  at: number;
  /** The season on before (null: none). */
  from: string | null;
  /** The workspace the change happened in (rooms and pins are put back only there). */
  workspace: string;
  /** The room the window was in before, and whether the change put other panes on screen. */
  room: string | null;
  entered: boolean;
  /** The rooms placed at the top of the list before, when the change replaced them. */
  pins: string[] | null;
  /** The start page before, when the change set another one. */
  start: string | null;
  /** Do Not Disturb before, when the change turned it on or off. */
  dnd: { on: boolean; until: number | null } | null;
  /** Whether Seasons owned Do Not Disturb before. */
  quietOwned: boolean;
}

export interface SeasonsState {
  v: 1;
  /** In order: when two overlap on the schedule, the higher one wins. */
  seasons: Season[];
  on: SeasonOn | null;
  /** The schedule asks before changing season (default). False: it changes and says so, with Go back. */
  ask: boolean;
  /** "Not now" on the schedule's offer: not again for this stretch of time. */
  snoozed: { key: string; until: number } | null;
  /** One step back. */
  back: SeasonBack | null;
  /** Do Not Disturb is on because a season turned it on (so leaving the season may turn it off). */
  quietOwned: boolean;
}

export const emptySeasons = (): SeasonsState => ({ v: 1, seasons: [], on: null, ask: true, snoozed: null, back: null, quietOwned: false });
export const newSeasonId = (rand: () => number = Math.random) => `ss_${Array.from({ length: 8 }, () => Math.floor(rand() * 36).toString(36)).join("")}`;

// ------------------------------------------------------------------ cleaning

const isInt = (v: unknown, lo: number, hi: number): v is number => typeof v === "number" && Number.isInteger(v) && v >= lo && v <= hi;
const cleanName = (s: unknown) => (typeof s === "string" ? s.replace(/\s+/g, " ").trim().slice(0, MAX_NAME) : "");
const cleanId = (s: unknown) => (typeof s === "string" && s.length > 0 && s.length <= 80 ? s : null);

/** A valid slot, or null. */
export function cleanSlot(raw: unknown): SeasonSlot | null {
  const o = raw as Partial<SeasonSlot> | null;
  if (!o || typeof o !== "object" || !Array.isArray(o.days)) return null;
  const days = [...new Set(o.days.filter((d): d is number => isInt(d, 0, 6)))].sort((a, b) => a - b);
  if (!days.length || !isInt(o.from, 0, DAY_MIN - 1) || !isInt(o.to, 1, DAY_MIN) || o.from === o.to) return null;
  return { days, from: o.from, to: o.to };
}

/** A valid season, or null. */
export function cleanSeason(raw: unknown): Season | null {
  const o = raw as Partial<Season> | null;
  if (!o || typeof o !== "object") return null;
  const id = cleanId(o.id);
  const name = cleanName(o.name);
  if (!id || !name) return null;
  const pins = Array.isArray(o.pins) ? [...new Set(o.pins.map(cleanId).filter((x): x is string => !!x))].slice(0, MAX_PINS) : null;
  const slots = Array.isArray(o.slots) ? o.slots.map(cleanSlot).filter((x): x is SeasonSlot => !!x).slice(0, MAX_SLOTS) : [];
  const start = typeof o.start === "string" && o.start.length > 0 && o.start.length <= 200 ? o.start : null;
  return { id, name, workspace: typeof o.workspace === "string" ? o.workspace.slice(0, 200) : "", room: cleanId(o.room), pins, start, quiet: o.quiet === true, slots };
}

const cleanBack = (raw: unknown): SeasonBack | null => {
  const o = raw as Partial<SeasonBack> | null;
  if (!o || typeof o !== "object" || typeof o.at !== "number" || !Number.isFinite(o.at)) return null;
  const ids = (v: unknown) => (Array.isArray(v) ? v.map(cleanId).filter((x): x is string => !!x).slice(0, 40) : null);
  const d = o.dnd as { on?: unknown; until?: unknown } | null | undefined;
  return {
    at: o.at, from: cleanId(o.from), workspace: typeof o.workspace === "string" ? o.workspace : "", room: cleanId(o.room), entered: o.entered === true,
    pins: ids(o.pins), start: typeof o.start === "string" ? o.start : null,
    dnd: d && typeof d === "object" ? { on: d.on === true, until: typeof d.until === "number" && Number.isFinite(d.until) ? d.until : null } : null,
    quietOwned: o.quietOwned === true,
  };
};

/** Read the stored state; anything malformed is dropped. */
export function parseSeasons(raw: unknown): SeasonsState {
  let v = raw;
  if (typeof v === "string") { try { v = JSON.parse(v); } catch { return emptySeasons(); } }
  if (!v || typeof v !== "object") return emptySeasons();
  const o = v as Partial<Record<keyof SeasonsState, unknown>>;
  const seen = new Set<string>();
  const seasons = (Array.isArray(o.seasons) ? o.seasons : []).map(cleanSeason).filter((s): s is Season => !!s && !seen.has(s.id) && !!seen.add(s.id)).slice(0, MAX_SEASONS);
  const on0 = o.on as Partial<SeasonOn> | null | undefined;
  const on = on0 && typeof on0 === "object" && seasons.some((s) => s.id === on0.id) && (on0.how === "hand" || on0.how === "schedule" || on0.how === "back") && typeof on0.at === "number" && Number.isFinite(on0.at)
    ? { id: on0.id!, how: on0.how, at: on0.at } : null;
  const sz = o.snoozed as { key?: unknown; until?: unknown } | null | undefined;
  const snoozed = sz && typeof sz === "object" && typeof sz.key === "string" && sz.key.length <= 200 && typeof sz.until === "number" && Number.isFinite(sz.until) ? { key: sz.key, until: sz.until } : null;
  return { v: 1, seasons, on, ask: o.ask !== false, snoozed, back: cleanBack(o.back), quietOwned: o.quietOwned === true };
}

// ------------------------------------------------------------------ the schedule

/** Midnight of the day `t` falls on, `off` days later (local time, so a change of clock is a short or long day). */
const dayAt = (t: number, off = 0) => { const d = new Date(t); return new Date(d.getFullYear(), d.getMonth(), d.getDate() + off).getTime(); };
/** `min` minutes into the day that starts at `day` (local time). */
const atMin = (day: number, min: number) => { const d = new Date(day); return new Date(d.getFullYear(), d.getMonth(), d.getDate(), 0, min).getTime(); };

/** A slot's stretch of time that begins on the day starting at `day`, or null when the slot is not on that weekday. */
export function slotSpan(slot: SeasonSlot, day: number): { from: number; until: number } | null {
  if (!slot.days.includes(new Date(day).getDay())) return null;
  return { from: atMin(day, slot.from), until: slot.to > slot.from ? atMin(day, slot.to) : atMin(day, DAY_MIN + slot.to) };
}

/** The stretch of a season's schedule `t` falls in, and the slot that makes it, or null. */
export function seasonSpanAt(season: Season, t: number): { from: number; until: number; slot: SeasonSlot } | null {
  for (const off of [0, -1]) {
    const day = dayAt(t, off);
    for (const slot of season.slots) {
      const s = slotSpan(slot, day);
      if (s && s.from <= t && t < s.until) return { ...s, slot };
    }
  }
  return null;
}

export interface Scheduled { season: Season; from: number; until: number; slot: SeasonSlot }

/** The season the schedule has on at `t` (the higher one when two overlap), or null. */
export function scheduledAt(seasons: readonly Season[], t: number): Scheduled | null {
  for (const season of seasons) {
    const s = seasonSpanAt(season, t);
    if (s) return { season, ...s };
  }
  return null;
}

/** When the schedule next brings a different season (or none), within eight days, or null when nothing changes. */
export function nextChange(seasons: readonly Season[], t: number): { at: number; to: Season | null } | null {
  const edges = new Set<number>();
  for (let off = -1; off <= LOOK_DAYS; off++) {
    const day = dayAt(t, off);
    for (const season of seasons) for (const slot of season.slots) {
      const s = slotSpan(slot, day);
      if (s) { if (s.from > t) edges.add(s.from); if (s.until > t) edges.add(s.until); }
    }
  }
  const now = scheduledAt(seasons, t)?.season.id ?? null;
  for (const e of [...edges].sort((a, b) => a - b)) {
    const then = scheduledAt(seasons, e)?.season ?? null;
    if ((then?.id ?? null) !== now) return { at: e, to: then };
  }
  return null;
}

/** What the clock asks for now: nothing, an offer ("Change to Weekend?"), or a change (when the person lets it change without asking). */
export type SeasonPlan =
  | { kind: "stay" }
  | { kind: "offer" | "switch"; season: Season; key: string; from: number; until: number; slot: SeasonSlot };

export function planSeason(s: SeasonsState, now: number): SeasonPlan {
  const due = scheduledAt(s.seasons, now);
  if (!due || s.on?.id === due.season.id) return { kind: "stay" };
  // Chosen by hand (or gone back to) after this stretch began: it holds until the schedule's next change.
  if (s.on && s.on.how !== "schedule" && s.on.at >= due.from) return { kind: "stay" };
  const key = `${due.season.id}:${due.from}`;
  if (s.snoozed && s.snoozed.key === key && s.snoozed.until > now) return { kind: "stay" };
  return { kind: s.ask ? "offer" : "switch", season: due.season, key, from: due.from, until: due.until, slot: due.slot };
}

// ------------------------------------------------------------------ words

/** "weekdays", "weekends", "every day", "Fridays", "Mondays and Thursdays". */
export function daysText(days: readonly number[]): string {
  const d = [...new Set(days)].sort((a, b) => a - b);
  if (d.length === 7) return "every day";
  if (d.join() === "1,2,3,4,5") return "weekdays";
  if (d.join() === "0,6") return "weekends";
  const names = d.map((x) => `${WEEKDAYS[x]}s`);
  return names.length > 1 ? `${names.slice(0, -1).join(", ")} and ${names[names.length - 1]}` : names[0] ?? "";
}

/** "weekdays 9:00 to 18:00", "weekends, all day", "Fridays from 18:00". `clock` writes a minute of the day in the person's clock. */
export function slotText(slot: SeasonSlot, clock: (min: number) => string): string {
  const days = daysText(slot.days);
  if (slot.from === 0 && slot.to === DAY_MIN) return `${days}, all day`;
  if (slot.to === DAY_MIN) return `${days} from ${clock(slot.from)}`;
  if (slot.from === 0) return `${days} until ${clock(slot.to)}`;
  return `${days} ${clock(slot.from)} to ${clock(slot.to)}`;
}

/** The whole schedule in a line. */
export function scheduleText(season: Season, clock: (min: number) => string): string {
  return season.slots.length ? season.slots.map((x) => slotText(x, clock)).join("; ") : "By hand only";
}

export interface SeasonWords {
  /** A minute of the day: "18:00" or "6:00 PM". */
  clock: (min: number) => string;
  /** A time today: "9:12". */
  time: (t: number) => string;
  /** A day and time: "Friday 18:10". */
  dayTime: (t: number) => string;
}

/** Which season is on and why: "Work is on" and its because line. */
export function seasonWhy(s: SeasonsState, now: number, w: SeasonWords): { title: string; because: string } {
  const season = s.on ? s.seasons.find((x) => x.id === s.on!.id) : undefined;
  if (!season || !s.on) {
    return { title: "No season is on", because: s.seasons.length ? "Pick one, or give one a schedule and Mini will offer it when its time comes." : "Name a few seasons of your week, and Mini changes between them on your schedule or when you say." };
  }
  const next = nextChange(s.seasons, now);
  const holds = next ? ` It stays until ${w.dayTime(next.at)}, when your schedule ${next.to ? `brings ${next.to.name}` : "has no season"}.` : "";
  if (s.on.how === "schedule") {
    const span = seasonSpanAt(season, now) ?? seasonSpanAt(season, s.on.at);
    return { title: `${season.name} is on`, because: span ? `Because your schedule has ${season.name} on ${slotText(span.slot, w.clock)}.` : `Because your schedule turned it on at ${w.time(s.on.at)}.${holds}` };
  }
  if (s.on.how === "back") return { title: `${season.name} is on`, because: `Because you went back to it at ${w.time(s.on.at)}.${holds}` };
  return { title: `${season.name} is on`, because: `Because you chose it at ${w.time(s.on.at)}.${holds}` };
}

/** The schedule's offer in words: "Change to Weekend?" and "It is Friday 18:10. Your schedule has Weekend on Fridays from 18:00." */
export function offerWords(p: Extract<SeasonPlan, { kind: "offer" | "switch" }>, now: number, w: SeasonWords): { title: string; because: string } {
  return { title: `Change to ${p.season.name}?`, because: `It is ${w.dayTime(now)}. Your schedule has ${p.season.name} on ${slotText(p.slot, w.clock)}.` };
}

/** What a season brings, one line each, for its card and the editor. */
export function bringsText(season: Season, ctx: { workspace: string; roomName: (id: string) => string | undefined; startLabel: (v: string) => string }): string[] {
  const here = season.workspace === ctx.workspace;
  const out: string[] = [];
  if (season.room) {
    const n = here ? ctx.roomName(season.room) : undefined;
    out.push(n ? `Opens the ${n} room` : here ? "Its room was deleted, so the panes stay as they are" : "Its room is in another workspace, so the panes stay as they are");
  } else out.push("Leaves the panes as they are");
  if (season.pins) {
    const names = here ? season.pins.map(ctx.roomName).filter((x): x is string => !!x) : [];
    out.push(names.length ? `Puts ${names.length > 1 ? `${names.slice(0, -1).join(", ")} and ${names[names.length - 1]}` : names[0]} at the top of Rooms` : "Keeps no rooms at the top of Rooms");
  }
  if (season.start) out.push(`Mini opens ${ctx.startLabel(season.start)} when it starts`);
  out.push(season.quiet ? "Do Not Disturb: only urgent alerts come through" : "Alerts as usual");
  return out;
}

// ------------------------------------------------------------------ the person's changes

/** A season with the defaults a new one gets. */
export function makeSeason(o: Partial<Season> & { id: string; name: string; workspace: string }): Season {
  return cleanSeason({ room: null, pins: null, start: null, quiet: false, slots: [], ...o }) ?? { id: o.id, name: "Season", workspace: o.workspace, room: null, pins: null, start: null, quiet: false, slots: [] };
}

/** A name not taken yet: "Season", "Season 2". */
export function freeName(s: SeasonsState, base: string): string {
  const taken = new Set(s.seasons.map((x) => x.name.toLowerCase()));
  const b = cleanName(base) || "Season";
  if (!taken.has(b.toLowerCase())) return b;
  for (let i = 2; ; i++) if (!taken.has(`${b} ${i}`.toLowerCase())) return `${b} ${i}`;
}

/** Add a season at the end. Refused (state as is) when there are already `MAX_SEASONS` or the id is taken. */
export function addSeason(s: SeasonsState, season: Season): SeasonsState {
  if (s.seasons.length >= MAX_SEASONS || s.seasons.some((x) => x.id === season.id)) return s;
  return { ...s, seasons: [...s.seasons, season] };
}

/** Change a season; the result is cleaned (an empty name keeps the old one, bad slots are dropped). */
export function editSeason(s: SeasonsState, id: string, patch: Partial<Omit<Season, "id">>): SeasonsState {
  const old = s.seasons.find((x) => x.id === id);
  if (!old) return s;
  const next = cleanSeason({ ...old, ...patch, name: cleanName(patch.name ?? old.name) || old.name, id });
  return next ? { ...s, seasons: s.seasons.map((x) => (x.id === id ? next : x)) } : s;
}

/** Remove a season (and the season on, if it was that one). Returns the season and its index, for an Undo. */
export function removeSeason(s: SeasonsState, id: string): { state: SeasonsState; removed: Season | null; index: number } {
  const index = s.seasons.findIndex((x) => x.id === id);
  if (index < 0) return { state: s, removed: null, index };
  const removed = s.seasons[index]!;
  return { state: { ...s, seasons: s.seasons.filter((x) => x.id !== id), on: s.on?.id === id ? null : s.on, back: s.back?.from === id ? null : s.back }, removed, index };
}
export function restoreSeason(s: SeasonsState, season: Season, index: number): SeasonsState {
  if (s.seasons.some((x) => x.id === season.id) || s.seasons.length >= MAX_SEASONS) return s;
  const seasons = [...s.seasons];
  seasons.splice(Math.max(0, Math.min(index, seasons.length)), 0, season);
  return { ...s, seasons };
}

/** Move a season up (-1) or down (1) the list: higher wins where two overlap. */
export function moveSeason(s: SeasonsState, id: string, dir: -1 | 1): SeasonsState {
  const i = s.seasons.findIndex((x) => x.id === id);
  const j = i + dir;
  if (i < 0 || j < 0 || j >= s.seasons.length) return s;
  const seasons = [...s.seasons];
  [seasons[i], seasons[j]] = [seasons[j]!, seasons[i]!];
  return { ...s, seasons };
}

/** "Not now" on the schedule's offer: not again until that stretch of time ends. */
export const snoozeOffer = (s: SeasonsState, p: { key: string; until: number }): SeasonsState => ({ ...s, snoozed: { key: p.key, until: p.until } });
/** Drop a "Not now" that has run out. */
export const pruneSeasons = (s: SeasonsState, now: number): SeasonsState => (s.snoozed && s.snoozed.until <= now ? { ...s, snoozed: null } : s);

/** Two seasons to start from: Work on weekdays 9:00 to 18:00, Weekend from Friday 18:00 to Sunday night. Nothing else is set. */
export function starterSeasons(workspace: string, rand: () => number = Math.random): Season[] {
  return [
    makeSeason({ id: newSeasonId(rand), name: "Work", workspace, slots: [{ days: [1, 2, 3, 4, 5], from: 9 * 60, to: 18 * 60 }] }),
    makeSeason({ id: newSeasonId(rand), name: "Weekend", workspace, slots: [{ days: [5], from: 18 * 60, to: DAY_MIN }, { days: [0, 6], from: 0, to: DAY_MIN }] }),
  ];
}

// ------------------------------------------------------------------ rooms

/** The rooms placed at the top of the list, in order. */
export const placedOf = (rs: RoomsState): string[] => orderedRooms(rs.rooms).filter((r) => r.pinned).map((r) => r.id);

/** "HH:MM" to minutes of the day, or null. "24:00" is midnight at the end of the day. */
export function parseClock(v: string): number | null {
  const m = /^(\d{1,2}):(\d{2})$/.exec(v.trim());
  if (!m) return null;
  const n = Number(m[1]) * 60 + Number(m[2]);
  return Number(m[2]) < 60 && n >= 0 && n <= DAY_MIN ? n : null;
}
/** Minutes of the day to "HH:MM" (for a time field). */
export const clockValue = (min: number) => `${String(Math.floor(min / 60) % 24).padStart(2, "0")}:${String(min % 60).padStart(2, "0")}`;
