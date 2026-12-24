// Apps that grow (lab `labs.grow`, portal.html "Apps that grow"; CRITIQUE row 2/2/4): the pure model. Library › Installed draws
// each installed app as a tile whose size follows how much it helps you (how often you open it and how long it has your focus in
// the last 30 days) and which fades, then wilts, when you stop opening it. A wilted app may carry a quiet "Uninstall it?" nudge; only
// the person's press there starts removal, through the app's own Uninstall and its confirmation. Every tile says why it is the
// size it is in one sentence, so size is never the only signal.
//
// The record is kept on this device only (localStorage `GROW_KEY`): per app, a few day buckets of opens, focused seconds and widget
// uses (a widget of the app expanded, its details opened or one of its buttons run, at a lower weight than an open), the last time
// it was used, when Mini first saw it installed, and a "Not now" until. No titles, pages or content, nothing sent.
//
// "Weeks from now" (`projectTile`) is a preview only: it works out from the record how the tiles would look if use went on as it
// is, and changes, notes and stores nothing.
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
  /** Widget uses worth one open in the size score: using a widget counts, but less than opening the app. */
  widgetsPerOpen: 4,
  /** How far ahead "Weeks from now" looks. */
  previewWeeks: 8,
} as const;

/** One day of use: the day's local midnight, opens, focused seconds, and widget uses (left out while there are none). */
export type GrowDay = [day: number, opens: number, secs: number, widgets?: number];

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
        ? (r.days as unknown[]).filter((d): d is GrowDay => Array.isArray(d) && (d.length === 3 || d.length === 4) && d.every(num) && d.slice(1).every((x) => (x as number) >= 0))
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

/** The widget uses of a day (0 for a day written before widget use was counted). */
export const widgetsOf = (d: GrowDay): number => d[3] ?? 0;

/** A day with more added to it; the widget count is written only once there is one, so older days read back unchanged. */
function bump(d: GrowDay, opens: number, secs: number, widgets: number): GrowDay {
  const w = widgetsOf(d) + widgets;
  return w > 0 ? [d[0], d[1] + opens, d[2] + secs, w] : [d[0], d[1] + opens, d[2] + secs];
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
  return touch(s, id, now, (d) => bump(d, 1, 0, 0), true);
}

/** The app had the person's focus for `secs` seconds (capped per tick). */
export function noteDwell(s: GrowState, id: string, secs: number, now: number): GrowState {
  const add = Math.min(Math.max(0, Math.round(secs)), GROW.maxDwellSec);
  if (!add) return s;
  return touch(s, id, now, (d) => bump(d, 0, add, 0), true);
}

/**
 * The person used one of the app's widgets: expanded it, opened its details or ran one of its buttons. It counts toward the app's
 * size at a quarter of an open (`widgetsPerOpen`), and as use, so an app kept only for its widget does not wilt.
 */
export function noteWidget(s: GrowState, id: string, now: number): GrowState {
  return touch(s, id, now, (d) => bump(d, 0, 0, 1), true);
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
  /** Show the quiet "Uninstall it?" nudge. */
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
/** "a", "a and b", "a, b and c". */
const andList = (xs: readonly string[]) => (xs.length < 2 ? xs.join("") : `${xs.slice(0, -1).join(", ")} and ${xs[xs.length - 1]}`);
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
  let widgets = 0;
  for (const d of rec?.days ?? []) if (d[0] >= from) { opens += d[1]; secs += d[2]; widgets += widgetsOf(d); }
  const localScore = opens + secs / 60 / GROW.minutesPerOpen + widgets / GROW.widgetsPerOpen;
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
  else {
    const did = [
      ...(opens > 0 ? [`opened it ${times(opens)}`] : []),
      ...((opens > 0 ? secs >= 60 : secs > 0) ? [`used it for ${duration(secs)}`] : []),
      ...(widgets > 0 ? [`used its widgets ${times(widgets)}`] : []),
    ];
    why = did.length ? `you ${andList(did)} in the last ${GROW.windowDays} days` : "";
  }

  // Once a widget of the app has been used, idle time counts from the last use of either, and the sentence says so.
  const viaWidgets = (rec?.days ?? []).some((d) => widgetsOf(d) > 0);
  const unused = byUse
    ? `you haven't ${viaWidgets ? "used it or its widgets" : "opened it"} in ${weeksText(weeks)}`
    : `Mini hasn't seen you open it in the ${weeksText(weeks)} since ${sinceWhat}`;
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
export const nudgeText = (weeks: number) => `You haven't opened this in ${weeksText(weeks)}. Uninstall it?`;

// --- Weeks from now (a preview) ---------------------------------------------------------------------------------------------
/** Midnight of the day `n` days after the day of `t` (noon in between, so a daylight-saving change never lands on the wrong day). */
const dayAfter = (t: number, n: number): number => dayOf(dayOf(t) + n * DAY + DAY / 2);

/** How often the app was used lately, in words: "about 3 days a week", "about one day a month". */
function rateText(activeDays: number, watchedDays: number): string {
  const perWeek = (activeDays * 7) / watchedDays;
  if (perWeek >= 6.5) return "about every day";
  if (perWeek >= 1) { const n = Math.round(perWeek); return n === 1 ? "about one day a week" : `about ${n} days a week`; }
  const n = Math.max(1, Math.round((activeDays * GROW.windowDays) / watchedDays));
  return n === 1 ? "about one day a month" : `about ${n} days a month`;
}

/**
 * How the tile would look `weeks` weeks from `now` if use went on as it is ("Weeks from now" in the Garden). A preview only: it
 * reads the record and returns a tile, and changes, notes and stores nothing.
 *
 * "As it is" is the pattern of the last 30 days, repeated: the days the app was used are spread evenly over the days Mini watched
 * it, each with that window's average opens, focused time and widget uses, starting after the last day it was used. An app not
 * used in the window stays unused, so it fades and wilts on the same clock as the live tile. The host's own counters are taken
 * as they are now. At 0 weeks the tile is the live one; a preview never offers removal.
 */
export function projectTile(app: GrowAppFacts, rec: GrowApp | undefined, since: number, now: number, weeks: number, host?: HostCount): GrowTile {
  const w = Math.max(0, Math.min(GROW.previewWeeks, Math.round(weeks)));
  if (w === 0) return growTile(app, rec, since, now, host);
  const at = now + w * 7 * DAY;
  const when = `in ${w === 1 ? "1 week" : `${w} weeks`}`;
  if (!app.opens) {
    return { ...growTile(app, rec, since, at, host), nudge: false, sentence: `Would be medium ${when}, as now: it has no window to open, so it neither grows nor wilts.` };
  }
  const from = dayOf(now) - (GROW.windowDays - 1) * DAY;
  const active = (rec?.days ?? []).filter((d) => d[0] >= from && (d[1] > 0 || d[2] > 0 || widgetsOf(d) > 0));
  // The days Mini could have seen it used in the window: from when it began watching (or the install), at most the window.
  const watchedFrom = Math.max(since, rec?.seen ?? since, from);
  const watchedDays = Math.max(1, Math.min(GROW.windowDays, Math.round((dayOf(now) - dayOf(watchedFrom)) / DAY) + 1));
  let days = rec?.days ?? [];
  let last = rec?.last;
  if (active.length) {
    const n = active.length;
    const avg = (f: (d: GrowDay) => number) => active.reduce((a, d) => a + f(d), 0) / n;
    const opens = avg((d) => d[1]), secs = avg((d) => d[2]), widgets = avg(widgetsOf);
    const gap = Math.max(1, watchedDays / n);
    const anchor = Math.max(...active.map((d) => d[0]));
    const end = dayOf(at);
    const more: GrowDay[] = [];
    for (let k = 1; ; k++) {
      const day = dayAfter(anchor, Math.round(k * gap));
      if (day > end) break;
      more.push(widgets > 0 ? [day, opens, secs, widgets] : [day, opens, secs]);
    }
    days = [...days, ...more];
    if (more.length) last = Math.max(last ?? 0, more[more.length - 1][0]);
  }
  // The preview's record: the same app with the repeated days added and no "Not now" (a preview never offers removal anyway).
  const { snooze: _quiet, ...kept } = rec ?? { days: [], seen: since };
  const t = growTile(app, rec ? { ...kept, days, ...(last === undefined ? {} : { last }) } : undefined, since, at, host);
  const used = active.length > 0 || (host?.opens ?? 0) > 0;
  const what = `${SIZE_WORD[t.size].toLowerCase()}${t.stage === "wilted" ? " and wilted" : t.stage === "fading" ? " and fading" : ""}`;
  const how = used
    ? ` if you keep using it as you do now${active.length ? `, ${rateText(active.length, watchedDays)}` : `, opened ${times(host?.opens ?? 0)} in the last ${host?.windowDays ?? 0} days`}`
    : " if it stays unopened";
  const idle = t.stage === "wilted" || t.stage === "fading" ? `: unused for ${weeksText(t.weeks)} by then` : "";
  return { ...t, nudge: false, sentence: `Would be ${what} ${when}${how}${idle}.` };
}
