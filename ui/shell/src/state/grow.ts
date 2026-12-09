// Apps that grow (lab `labs.grow`, portal.html "Apps that grow"; CRITIQUE row 2/2/4): the pure model. Library › Installed draws
// each installed app as a tile whose size follows how much it helps you (how often you open it and how long it has your focus in
// the last 30 days) and which fades, then wilts, when you stop opening it. A wilted app may carry a quiet "Remove it?" nudge; only
// the person's press there starts removal, through the app's own Uninstall and its confirmation. Every tile says why it is the
// size it is in one sentence, so size is never the only signal.
//
// The record is kept on this device only (localStorage `GROW_KEY`): per app, a few day buckets of opens and focused seconds, the
// last time it was used, when Mini first saw it installed, and a "Not now" until. No titles, pages or content, nothing sent.
// Updates never reset growth: the record is keyed by app id and only a fresh install (an id that was not installed before) starts over.

export const GROW_KEY = "mini.grow";
const DAY = 86_400_000;

export const GROW = {
  /** The days a tile's size looks back over. */
  windowDays: 30,
  /** Unused this long, a tile starts to fade (a little grey). */
  fadeDays: 14,
  /** Unused this long, a tile wilts (grey and drooping) and may offer removal. */
  wiltDays: 42,
  /** "Not now" on the nudge keeps it quiet this long. */
  snoozeDays: 42,
  /** A record with no activity for this long is forgotten (the app is probably gone). */
  keepDays: 120,
  /** At most this many apps are kept. */
  maxApps: 300,
  /** At most this many seconds are credited for one tick of focus, so a sleeping laptop never counts as use. */
  maxDwellSec: 60,
  /** Focused minutes worth one open in the size score. */
  minutesPerOpen: 5,
} as const;

/** One day of use: the day's local midnight, opens, focused seconds. */
export type GrowDay = [day: number, opens: number, secs: number];

export interface GrowApp {
  days: GrowDay[];
  /** The last time it was opened or had focus. */
  last?: number;
  /** When Mini first saw it installed while watching. */
  seen: number;
  /** True when it was installed after Mini started watching (so "since you installed it"). */
  fresh?: boolean;
  /** "Not now" on the nudge: quiet until this time. */
  snooze?: number;
}

export interface GrowState {
  /** When Mini started watching (the lab first came on). */
  since: number;
  apps: Record<string, GrowApp>;
  /** The app ids installed when Mini last looked, so a reinstall starts over and an update does not. */
  known: string[];
}

export const emptyGrow = (now: number): GrowState => ({ since: now, apps: {}, known: [] });

/** Local midnight of the day `t` falls in. */
export function dayOf(t: number): number {
  const d = new Date(t);
  d.setHours(0, 0, 0, 0);
  return d.getTime();
}

const num = (v: unknown): v is number => typeof v === "number" && Number.isFinite(v);

/** Read a stored record; anything malformed is dropped rather than trusted. */
export function parseGrow(raw: string | null, now: number): GrowState {
  if (!raw) return emptyGrow(now);
  let v: unknown;
  try { v = JSON.parse(raw); } catch { return emptyGrow(now); }
  if (!v || typeof v !== "object") return emptyGrow(now);
  const o = v as Record<string, unknown>;
  const since = num(o.since) && o.since <= now ? o.since : now;
  const apps: Record<string, GrowApp> = {};
  if (o.apps && typeof o.apps === "object") {
    for (const [id, a] of Object.entries(o.apps as Record<string, unknown>)) {
      if (!id || !a || typeof a !== "object") continue;
      const r = a as Record<string, unknown>;
      const days = Array.isArray(r.days)
        ? (r.days as unknown[]).filter((d): d is GrowDay => Array.isArray(d) && d.length === 3 && d.every(num) && (d[1] as number) >= 0 && (d[2] as number) >= 0)
        : [];
      apps[id] = {
        days,
        seen: num(r.seen) ? r.seen : since,
        ...(num(r.last) ? { last: r.last } : {}),
        ...(r.fresh === true ? { fresh: true } : {}),
        ...(num(r.snooze) ? { snooze: r.snooze } : {}),
      };
    }
  }
  const known = Array.isArray(o.known) ? (o.known as unknown[]).filter((x): x is string => typeof x === "string") : [];
  return { since, apps, known };
}

function touch(s: GrowState, id: string, now: number, add: (d: GrowDay) => GrowDay, used: boolean): GrowState {
  const cur = s.apps[id] ?? { days: [], seen: now };
  const day = dayOf(now);
  const days = cur.days.some((d) => d[0] === day) ? cur.days.map((d) => (d[0] === day ? add(d) : d)) : [...cur.days, add([day, 0, 0])];
  const next: GrowApp = { ...cur, days, ...(used ? { last: now } : {}) };
  // Using the app again lifts a "Not now": the nudge would only come back after another six idle weeks anyway.
  if (used) delete next.snooze;
  return { ...s, apps: { ...s.apps, [id]: next } };
}

/** The person opened one of the app's views. */
export function noteOpen(s: GrowState, id: string, now: number): GrowState {
  return touch(s, id, now, (d) => [d[0], d[1] + 1, d[2]], true);
}

/** The app had the person's focus for `secs` seconds (capped per tick). */
export function noteDwell(s: GrowState, id: string, secs: number, now: number): GrowState {
  const add = Math.min(Math.max(0, Math.round(secs)), GROW.maxDwellSec);
  if (!add) return s;
  return touch(s, id, now, (d) => [d[0], d[1], d[2] + add], true);
}

/**
 * The apps installed now. An id that stayed installed keeps its record, so an update never resets growth. An id that was not
 * installed when Mini last looked (a new install, or one back after a removal) keeps any size it had but starts its idle clock
 * now. On Mini's first look, everything installed is watched from when Mini started watching.
 */
export function noteInstalled(s: GrowState, ids: readonly string[], now: number): GrowState {
  const before = new Set(s.known);
  const first = s.known.length === 0;
  let apps = s.apps;
  const uniq = [...new Set(ids)].sort();
  for (const id of uniq) {
    const cur = apps[id];
    if (before.has(id)) { if (!cur) apps = { ...apps, [id]: { days: [], seen: now } }; continue; }
    if (first) { if (!cur) apps = { ...apps, [id]: { days: [], seen: s.since } }; continue; }
    apps = { ...apps, [id]: { ...(cur ?? { days: [] }), seen: now, fresh: true } };
  }
  if (apps === s.apps && uniq.join("\n") === [...s.known].sort().join("\n")) return s;
  return { ...s, apps, known: uniq };
}

/** The lab came (back) on: Mini watches from now, so time it was off never counts as time unused. */
export function resumeGrow(s: GrowState, now: number): GrowState {
  return { ...s, since: now };
}

/** "Not now" on an app's nudge. */
export function snoozeNudge(s: GrowState, id: string, now: number): GrowState {
  const cur = s.apps[id];
  if (!cur) return s;
  return { ...s, apps: { ...s.apps, [id]: { ...cur, snooze: now + GROW.snoozeDays * DAY } } };
}

/** Drop day buckets older than the window and records idle past `keepDays` that are not installed; cap the count. */
export function pruneGrow(s: GrowState, now: number): GrowState {
  const from = dayOf(now) - GROW.windowDays * DAY;
  const known = new Set(s.known);
  let changed = false;
  const kept: [string, GrowApp][] = [];
  for (const [id, a] of Object.entries(s.apps)) {
    const active = Math.max(a.last ?? 0, a.seen);
    if (!known.has(id) && now - active > GROW.keepDays * DAY) { changed = true; continue; }
    const days = a.days.filter((d) => d[0] >= from);
    if (days.length !== a.days.length) changed = true;
    kept.push([id, days.length === a.days.length ? a : { ...a, days }]);
  }
  if (kept.length > GROW.maxApps) {
    kept.sort((x, y) => Number(known.has(y[0])) - Number(known.has(x[0])) || Math.max(y[1].last ?? 0, y[1].seen) - Math.max(x[1].last ?? 0, x[1].seen));
    kept.length = GROW.maxApps;
    changed = true;
  }
  return changed ? { ...s, apps: Object.fromEntries(kept) } : s;
}

export type GrowSize = 1 | 2 | 3 | 4;
/** growing: used lately; fading: unused for two weeks or more; wilted: unused for six weeks or more; still: cannot be opened. */
export type GrowStage = "growing" | "fading" | "wilted" | "still";

export interface GrowTile {
  appId: string;
  size: GrowSize;
  stage: GrowStage;
  /** Whole weeks unused (0 while growing). */
  weeks: number;
  /** One plain sentence: why the tile is this size (and why it is fading or wilted). */
  sentence: string;
  /** Show the quiet "Remove it?" nudge. */
  nudge: boolean;
}

export interface GrowAppFacts {
  id: string;
  /** Has a view the person can open; an app without one neither grows nor wilts. */
  opens: boolean;
  /** Required by the organisation: never nudged. */
  required?: boolean;
  /** A developer's copy: never nudged. */
  dev?: boolean;
}

/** The host's own counters for the app (AK10): opens over its last `windowDays`. */
export interface HostCount { opens: number; windowDays: number }

export const SIZE_WORD: Record<GrowSize, string> = { 1: "Small", 2: "Medium", 3: "Large", 4: "Very large" };

const times = (n: number) => (n === 1 ? "once" : n === 2 ? "twice" : `${n} times`);

/** "under a minute", "about 20 minutes", "about an hour", "about 4 hours". */
export function duration(secs: number): string {
  const m = Math.round(secs / 60);
  if (m < 1) return "under a minute";
  if (m < 60) return `about ${m} ${m === 1 ? "minute" : "minutes"}`;
  const h = Math.round(m / 60);
  return h === 1 ? "about an hour" : `about ${h} hours`;
}

const weeksText = (w: number) => (w === 1 ? "a week" : `${w} weeks`);
const daysText = (d: number) => (d <= 0 ? "today" : d === 1 ? "yesterday" : `${d} days ago`);

function sizeOf(score: number): GrowSize {
  return score >= 40 ? 4 : score >= 12 ? 3 : score >= 3 ? 2 : 1;
}

/** The tile for one app now. */
export function growTile(app: GrowAppFacts, rec: GrowApp | undefined, since: number, now: number, host?: HostCount): GrowTile {
  const base = { appId: app.id, weeks: 0, nudge: false };
  if (!app.opens) {
    return { ...base, size: 2, stage: "still", sentence: "Medium because it has no window to open: it works in the background, so it neither grows nor wilts." };
  }
  const from = dayOf(now) - (GROW.windowDays - 1) * DAY;
  let opens = 0;
  let secs = 0;
  for (const d of rec?.days ?? []) if (d[0] >= from) { opens += d[1]; secs += d[2]; }
  const localScore = opens + secs / 60 / GROW.minutesPerOpen;
  const hostOpens = host && host.opens > 0 ? host.opens : 0;
  const useHost = hostOpens > localScore;
  const score = useHost ? hostOpens : localScore;
  const size = sizeOf(score);

  // How long it has gone unused: since its last use here, since it was installed, or since Mini (last) began watching, whichever
  // is latest. The host's counters only say it was opened within their window, so they can keep a tile from fading but never
  // date a use.
  const seen = rec?.seen ?? since;
  const last = rec?.last ?? -Infinity;
  const ref = Math.max(last, seen, since);
  const byUse = last >= ref;
  const sinceWhat = rec?.fresh && seen >= since ? "you installed it" : "Mini started watching";
  const idleDays = Math.max(0, Math.floor((now - ref) / DAY));
  const hostRecent = hostOpens > 0 && host !== undefined && host.windowDays < GROW.fadeDays;
  const stage: GrowStage = hostRecent ? "growing" : idleDays >= GROW.wiltDays ? "wilted" : idleDays >= GROW.fadeDays ? "fading" : "growing";
  const weeks = stage === "growing" ? 0 : Math.floor(idleDays / 7);

  let why: string;
  if (useHost && host) why = `you opened it ${times(hostOpens)} in the last ${host.windowDays} days`;
  else if (opens > 0 && secs >= 60) why = `you opened it ${times(opens)} and used it for ${duration(secs)} in the last ${GROW.windowDays} days`;
  else if (opens > 0) why = `you opened it ${times(opens)} in the last ${GROW.windowDays} days`;
  else if (secs > 0) why = `you used it for ${duration(secs)} in the last ${GROW.windowDays} days`;
  else why = "";

  const unused = byUse ? `you haven't opened it in ${weeksText(weeks)}` : `Mini hasn't seen you open it in the ${weeksText(weeks)} since ${sinceWhat}`;
  let sentence: string;
  if (stage === "wilted") sentence = `${SIZE_WORD[size]} and wilted because ${unused}.`;
  else if (stage === "fading") sentence = why ? `${SIZE_WORD[size]} because ${why}, and fading because ${unused}.` : `${SIZE_WORD[size]} and fading because ${unused}.`;
  else if (why) sentence = `${SIZE_WORD[size]} because ${why}.`;
  else if (byUse) sentence = `${SIZE_WORD[size]} because you haven't opened it in the last ${GROW.windowDays} days.`;
  else sentence = `${SIZE_WORD[size]} because you haven't opened it since ${sinceWhat} ${daysText(idleDays)}; it grows as you use it.`;
  const nudge = stage === "wilted" && !app.required && !app.dev && !(rec?.snooze !== undefined && rec.snooze > now);
  return { ...base, size, stage, weeks, sentence, nudge };
}

/** The nudge on a wilted tile. */
export const nudgeText = (weeks: number) => `You haven't opened this in ${weeksText(weeks)}. Remove it?`;
