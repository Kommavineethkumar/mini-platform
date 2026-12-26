// Limits: when Mini has used more than the person allows for a while, once for each time it happens, and when it is over. It goes
// by the record (timeline/record.ts) alone, so the same record always gives the same answer, and nothing is told twice. Pure.
//
// Once for each time: an episode opens after ten minutes over the limit and closes only after ten minutes clearly under it, so a
// number that swings around the limit is one episode. Sleep does not end one; closing Mini does. Disk is measured every few hours
// and does not jump about, so for disk one measurement is enough.
import { type Metric, limitOf, recorded, runs, usualOf } from "../timeline/read";
import { REST } from "../timeline/parts";
import { DAY, GAP, HOUR, LOOK_EVERY, MINUTE, type Slot, type UseRecord } from "../timeline/record";

export type What = Metric;
export const WHATS: readonly What[] = ["mem", "cpu", "disk"];
/** Bytes, or percent of one processor core. `since`: when the person set it; what Mini used before is not held against it. */
export interface Limit { at: number; since: number }
/** `held`: quiet, or Do Not Disturb; it is told afterwards if it is still so. `failed`: Mini would not show the notice. */
export type Told = "yes" | "held" | "failed";
/** `calm`: back under the limit. `closed`: Mini was closed. `changed`: the person changed or took away the limit. */
export type End = "calm" | "closed" | "changed";
export interface Episode {
  id: string; what: What; limit: number; from: number;
  /** Null while it lasts. */
  to: number | null; end: End | null;
  top: number; topAt: number;
  /** The part of Mini, or the folder, that made most of it, as people know it. `folder`: the folder's id (core/folderAdvice.ts). */
  part: string | null; folder: string | null;
  told: Told;
}
export interface AlertState { on: boolean; limits: Record<What, Limit | null>; quietUntil: number; episodes: Episode[] }
export const noAlerts = (): AlertState => ({ on: false, limits: { mem: null, cpu: null, disk: null }, quietUntil: 0, episodes: [] });

/** How long it must last, either way. A run comes every five minutes, give or take a few seconds. */
export const HOLD = 10 * MINUTE;
const SLACK = MINUTE;
/** Under this share of the limit it counts as back to normal. */
const CALM: Record<What, number> = { mem: 0.93, cpu: 0.8, disk: 0.97 };
/** As long as the record goes back, since each one opens its moment there. */
export const KEEP_FOR = 7 * DAY, MOST = 40;

export const openOf = (s: AlertState, what: What): Episode | null => s.episodes.find((e) => e.what === what && e.to === null) ?? null;
const amount = (s: Slot, what: What) => (what === "disk" ? s.disk ?? 0 : s[what]);
const mean = (slots: readonly Slot[], what: What) => slots.reduce((n, s) => n + amount(s, what) * s.weight, 0) / Math.max(1, recorded(slots));

/** The last slots for which `ok` holds, without a break. */
function tail(slots: readonly Slot[], ok: (s: Slot) => boolean): Slot[] {
  let i = slots.length;
  while (i > 0 && ok(slots[i - 1] as Slot)) i--;
  return slots.slice(i);
}
/** When what a slot says began. A processor reading is the average since the one before, so it stands for the time up to it too. */
const began = (s: Slot, what: What) => s.from - (what === "cpu" ? Math.min(s.weight, LOOK_EVERY) : 0);
function lasting(slots: readonly Slot[], what: What): number {
  const a = slots[0], b = slots[slots.length - 1];
  return a && b ? b.to - began(a, what) : 0;
}

/** The part that went furthest over what it usually takes, when it made at least half of what is too much; else the largest, when it is a good share. */
export function partBehind(over: readonly Slot[], all: readonly Slot[], what: "mem" | "cpu"): string | null {
  const sum = (slots: readonly Slot[]) => {
    const by = new Map<string, number>(), total = Math.max(1, recorded(slots));
    for (const s of slots) for (const p of s.parts) by.set(p.name, (by.get(p.name) ?? 0) + (p[what] * s.weight) / total);
    return by;
  };
  const now = sum(over), before = usualOf(all, what), usual = before ? sum(all) : null, value = mean(over, what);
  const ranked = [...now].filter(([n]) => n !== REST).map(([name, v]) => ({ name, v, more: v - (usual?.get(name) ?? 0) }));
  const grew = usual && before ? ranked.sort((a, b) => b.more - a.more)[0] : undefined;
  if (grew && before && value > before.mid && grew.more >= (value - before.mid) / 2) return grew.name;
  const most = ranked.sort((a, b) => b.v - a.v)[0];
  return most && most.v >= value * 0.35 ? most.name : null;
}

/** The highest moment from `from` to `to`. */
export function topOf(record: Pick<UseRecord, "slots">, what: What, from: number, to: number): { top: number; topAt: number } | null {
  let best: Slot | null = null;
  for (const s of record.slots) if (s.to >= from && s.from <= to && (!best || amount(s, what) > amount(best, what))) best = s;
  return best ? { top: amount(best, what), topAt: (best.from + best.to) / 2 } : null;
}

export interface Judged { state: AlertState; opened: Episode[]; ended: Episode[] }

/** The state after a look. The same object when nothing changed, so nothing needs to be written. */
export function judge(s: AlertState, record: UseRecord, now: number): Judged {
  const opened: Episode[] = [], ended: Episode[] = [], last = record.slots[record.slots.length - 1];
  // Nobody looked just now: there is nothing new to go by.
  if (!s.on || !last || now - last.to > GAP) return { state: s, opened, ended };
  let episodes = s.episodes;
  const lines = runs(record.slots, record.gaps), run = lines[lines.length - 1] ?? [];
  const close = (e: Episode, to: number, end: End) => {
    const at = Math.max(e.from, to), high = topOf(record, e.what, e.from, at), done: Episode = { ...e, to: at, end, ...(high && high.top > e.top ? high : {}) };
    episodes = episodes.map((x) => (x.id === e.id ? done : x));
    ended.push(done);
  };
  for (const what of WHATS) {
    const limit = s.limits[what];
    if (!limit) continue;
    let live = episodes.find((e) => e.what === what && e.to === null) ?? null;
    const quit = live && record.gaps.find((g) => g.closed && g.to > (live as Episode).from);
    if (live && quit) { close(live, quit.from, "closed"); live = null; }
    const slots = run.filter((x) => x.from >= limit.since && (what !== "disk" || x.disk !== null)), hold = what === "disk" ? 0 : HOLD - SLACK;
    if (live) {
      const calm = tail(slots, (x) => amount(x, what) <= limit.at * CALM[what]), first = calm[0];
      if (first && first.from >= live.from && lasting(calm, what) >= hold) close(live, first.from, "calm");
      continue;
    }
    // From the first reading over the limit; a dip that is not clearly under it does not start the count again.
    const near = tail(slots, (x) => amount(x, what) > limit.at * CALM[what]), at = near.findIndex((x) => amount(x, what) > limit.at), over = at < 0 ? [] : near.slice(at), first = over[0];
    const end = over[over.length - 1];
    if (!first || !end || lasting(over, what) < hold || mean(over, what) <= limit.at || (what === "disk" && amount(end, what) <= limit.at)) continue;
    const high = topOf({ slots: over }, what, first.from, now) ?? { top: amount(end, what), topAt: end.to };
    const e: Episode = { id: `${what}-${first.from}`, what, limit: limit.at, from: Math.max(limit.since, began(first, what)), to: null, end: null, ...high, part: what === "disk" ? null : partBehind(over, record.slots, what), folder: null, told: "held" };
    if (episodes.some((x) => x.id === e.id)) continue;
    episodes = [...episodes, e];
    opened.push(e);
  }
  return { state: episodes === s.episodes ? s : { ...s, episodes }, opened, ended };
}

/** What is past the end of the record goes, and the list stays short. */
export const prune = (s: AlertState, now: number): AlertState => ({ ...s, episodes: s.episodes.filter((e) => e.to === null || e.to > now - KEEP_FOR).slice(-MOST) });

/** New limits from now on. A limit that stays as it was keeps its episode; one that changed begins again. */
export function withLimits(s: AlertState, at: Record<What, number | null>, now: number): AlertState {
  const limits = { ...s.limits }, changed = new Set<What>();
  for (const what of WHATS) {
    const v = at[what];
    if (s.on && (s.limits[what]?.at ?? null) === v) continue;
    limits[what] = v === null ? null : { at: v, since: now };
    changed.add(what);
  }
  return { ...s, on: true, limits, episodes: endAll(s.episodes, now, changed) };
}
const endAll = (list: readonly Episode[], now: number, whats: ReadonlySet<What>) => list.map((e) => (e.to === null && whats.has(e.what) ? { ...e, to: Math.max(e.from, now), end: "changed" as const } : e));
/** The limits are kept, so turning them on again starts from the person's own. */
export const turnedOff = (s: AlertState, now: number): AlertState => ({ ...s, on: false, quietUntil: 0, episodes: endAll(s.episodes, now, new Set(WHATS)) });

// ---------------------------------------------------------------- where to start

const GB = 1024 ** 3;
export interface Computer { memory: number; cores: number }
/** What Mini uses now, for a day with no history yet. */
export interface Now { mem: number; cpu: number; disk: number | null }
/** `max` leaves room to choose; `step` in the limit's own unit. */
export interface Scale { min: number; max: number; step: number }
const up = (v: number, step: number) => Math.ceil(v / step - 1e-9) * step;

/** Starting values: well above what is usual here, or a careful guess while too little was recorded. */
export function suggest(record: UseRecord | null, c: Computer, now: Now): { at: Record<What, number>; learned: boolean } {
  const slots = record?.slots ?? [], mem = usualOf(slots, "mem"), cpu = usualOf(slots, "cpu");
  const memory = up(mem ? Math.max(limitOf(mem, "mem"), mem.high * 1.5) : Math.max(c.memory / 4, now.mem * 1.5), GB / 4);
  // One core for ten minutes is what a person starts to hear or feel; less than that is ordinary work.
  const busy = up(Math.max(100, cpu ? limitOf(cpu, "cpu") : now.cpu * 2), 10);
  return {
    at: { mem: Math.min(Math.max(GB / 2, memory), Math.max(GB, c.memory * 0.9)), cpu: Math.min(busy, Math.max(80, c.cores * 90)), disk: now.disk === null ? 10 * GB : Math.max(5 * GB, up(now.disk * 1.5, GB)) },
    learned: mem !== null,
  };
}

/** The slider for each: round steps, and enough room above what is suggested, used and chosen. */
export function scaleOf(what: What, c: Computer, seen: readonly number[]): Scale {
  const most = Math.max(...seen);
  if (what === "cpu") return { min: 20, max: Math.max(100, Math.min(c.cores * 100, up(most * 2, 100))), step: 10 };
  if (what === "disk") return { min: GB, max: Math.max(20 * GB, up(most * 2, 5 * GB)), step: GB };
  return { min: GB / 4, max: Math.max(GB, Math.min(up(c.memory, GB), Math.max(4 * GB, up(most * 2, GB)))), step: GB / 4 };
}

// ---------------------------------------------------------------- as it is kept

const num = (v: unknown): v is number => typeof v === "number" && Number.isFinite(v);
const one = <T extends string>(v: unknown, of: readonly T[]): T | null => (of.includes(v as T) ? (v as T) : null);
const text = (v: unknown) => (typeof v === "string" && v.length > 0 && v.length <= 80 ? v : null);

export const packAlerts = (s: AlertState): unknown => ({ v: 1, ...s });
/** What was kept, or null when there is nothing that can be read. An episode that is broken is left out; the rest stays. */
export function unpackAlerts(v: unknown): AlertState | null {
  const k = v as (Partial<AlertState> & { v?: unknown }) | null | undefined;
  if (!k || typeof k !== "object" || k.v !== 1) return null;
  const limits = noAlerts().limits, given = (k.limits ?? {}) as Partial<Record<What, Partial<Limit> | null>>;
  for (const what of WHATS) { const l = given[what]; if (l && num(l.at) && l.at > 0) limits[what] = { at: l.at, since: num(l.since) ? l.since : 0 }; }
  const episodes: Episode[] = [];
  for (const e of Array.isArray(k.episodes) ? (k.episodes as Partial<Episode>[]) : []) {
    const what = one(e?.what, WHATS), id = text(e?.id);
    if (!what || !id || !num(e.from) || !num(e.limit) || !num(e.top) || !num(e.topAt) || !(e.to === null || num(e.to))) continue;
    episodes.push({ id, what, limit: e.limit, from: e.from, to: e.to, end: one(e.end, ["calm", "closed", "changed"] as const), top: e.top, topAt: e.topAt, part: text(e.part), folder: text(e.folder), told: one(e.told, ["yes", "held", "failed"] as const) ?? "yes" });
  }
  return { on: k.on === true, limits, quietUntil: num(k.quietUntil) ? k.quietUntil : 0, episodes };
}

/** `Quiet until tomorrow`: eight in the morning, on the person's own clock. */
export function tomorrow(now: number): number {
  const d = new Date(now);
  d.setDate(d.getDate() + 1);
  d.setHours(8, 0, 0, 0);
  return d.getTime();
}
export const QUIET_HOUR = HOUR, QUIET_WEEK = 7 * DAY;
