// When a person hears about the pages they watch (docs/design/page-updates.md). Pure: what changed and has not been looked at, what
// they were told already, the time and their choices go in; one notice at most, and when to ask again, come out.
//
// A watch the person marked "Tell me right away" may send a notice of its own. Everything else waits for one summary a day at the
// time they chose. Nothing goes out in quiet hours or while Mini's Do Not Disturb is on, a marked page included: it waits.
//
// This file keeps no list of changes. The page watcher owns that list, and with it what has been seen, so a change looked at
// anywhere (the new tab page, Mini's home, the page itself) is not in the next summary.

/** A watched page that is not as it was when the person last looked at it. One per watch, however often it changed since. */
export interface PageChange {
  /** The watch's own id. */
  watch: string;
  title: string;
  url: string;
  /** What it says now, as a short mark that is the same whenever the page says the same. */
  now: string;
  /** The same mark for what the person last saw. */
  was: string;
  /** When it last changed (ms). */
  at: number;
  /** When the person last looked at it, or began to watch it (ms). */
  seenAt: number;
  /** What a notice about this page alone says ("Tickets now says “On sale”."). */
  says?: string;
  /** The person marked this watch "Tell me right away". */
  rightAway?: boolean;
}

export interface UpdatePrefs {
  /** "09:00" on the person's own clock, or null: no summary, the changes only wait in Mini. */
  summaryAt: string | null;
  /** Nothing goes out between these two times. Null: no quiet hours. */
  quiet: { from: string; to: string } | null;
}
export const SUMMARY_AT = "09:00", QUIET_FROM = "22:00", QUIET_TO = "08:00";
export const DEFAULT_PREFS: UpdatePrefs = { summaryAt: SUMMARY_AT, quiet: { from: QUIET_FROM, to: QUIET_TO } };

/** Mini's Do Not Disturb as `notify/dnd` answers it. */
export interface Dnd { on: boolean; until: number | null }

/** What the person has been told. */
export interface Told {
  v: 1;
  /** Per watch: the marks they were told about, newest last, each with when. */
  pages: Record<string, { now: string; at: number }[]>;
  /** When the last notice of a "right away" page went out. */
  alertAt: number;
  /** The last summary time that is dealt with, sent or not. */
  slot: number;
  /** A summary time found late (the computer was asleep, Mini was closed), and when it was found. */
  late?: { slot: number; found: number };
}

const MIN = 60_000, HOUR = 60 * MIN, DAY = 24 * HOUR;
/** Changes of "right away" pages this close together share one notice. */
export const ALERT_GAP_MS = 10 * MIN;
/** A page sends at most this many notices of its own in 24 hours; after that its changes wait for the summary. */
export const ALERTS_A_DAY = 3;
/** A summary this much after its time is late. */
export const LATE_MS = 15 * MIN;
/** After a late start the pages get this long to be looked at again, so one summary holds everything. */
export const GATHER_MS = 20 * MIN;
/** A late summary is left out when the next one is this near: that one says it all. */
export const NEXT_IS_NEAR_MS = 3 * HOUR;
/** Do Not Disturb without an end is asked about again this often, and only while something waits for it. */
export const DND_AGAIN_MS = 15 * MIN;
/** Marks kept per watch, and for how long while the page is as the person last saw it. */
const MARKS = 12, KEEP_MS = 7 * DAY;

// ---------------------------------------------------------------- the clock

export const isClock = (v: unknown): v is string => typeof v === "string" && /^([01]\d|2[0-3]):[0-5]\d$/.test(v);
const minutes = (clock: string): number => Number(clock.slice(0, 2)) * 60 + Number(clock.slice(3));
/** This clock time on the day of `ms`, `days` later. Made from the parts of a date, so a day of 23 or 25 hours is right too. */
function clockOn(ms: number, clock: string, days = 0): number {
  const d = new Date(ms), m = minutes(clock);
  return new Date(d.getFullYear(), d.getMonth(), d.getDate() + days, Math.floor(m / 60), m % 60, 0, 0).getTime();
}
const nextClock = (ms: number, clock: string): number => { const today = clockOn(ms, clock); return today > ms ? today : clockOn(ms, clock, 1); };
const lastClock = (ms: number, clock: string): number => { const today = clockOn(ms, clock); return today <= ms ? today : clockOn(ms, clock, -1); };

/** Whether a clock time falls in quiet hours. They may run past midnight; the same time twice means none. */
export function isQuietClock(clock: string, quiet: UpdatePrefs["quiet"]): boolean {
  if (!quiet) return false;
  const t = minutes(clock), from = minutes(quiet.from), to = minutes(quiet.to);
  return from < to ? t >= from && t < to : from > to && (t >= from || t < to);
}
const two = (n: number): string => String(n).padStart(2, "0");
const clockOf = (ms: number): string => { const d = new Date(ms); return `${two(d.getHours())}:${two(d.getMinutes())}`; };
/** When the quiet hours going on now end, or null outside them. */
export const quietUntil = (now: number, quiet: UpdatePrefs["quiet"]): number | null => (quiet && isQuietClock(clockOf(now), quiet) ? nextClock(now, quiet.to) : null);

/** When the summary really comes: a time inside quiet hours moves to their end. */
export const summaryClock = (p: UpdatePrefs): string | null => (p.summaryAt && p.quiet && isQuietClock(p.summaryAt, p.quiet) ? p.quiet.to : p.summaryAt);

// ---------------------------------------------------------------- what is kept, and the person's choices

export const nothingTold = (now: number): Told => ({ v: 1, pages: {}, alertAt: 0, slot: now });

/** Marks are kept for every page the person has not looked at, so a long one is kept as a number for its words. The same words are the same mark. */
export function markOf(words: string): string {
  if (words.length <= 60) return words;
  let a = 0x811c9dc5, b = 0x01000193;
  for (let i = 0; i < words.length; i++) { const c = words.charCodeAt(i); a = Math.imul(a ^ c, 0x01000193); b = Math.imul(b ^ c, 0x85ebca6b) + i; }
  return `#${words.length}.${(a >>> 0).toString(36)}.${(b >>> 0).toString(36)}`;
}

const isObj = (v: unknown): v is Record<string, unknown> => typeof v === "object" && v !== null && !Array.isArray(v);
/** A time that can be true: a clock that ran ahead and was put right must not keep Mini silent until then. */
const past = (v: unknown, now: number): number => (typeof v === "number" && Number.isFinite(v) && v > 0 ? Math.min(v, now) : 0);

/** What was kept, with anything that is not right left out. Nothing kept yet: the person starts now, and today's summary time is behind them. */
export function readTold(raw: unknown, now: number): Told {
  if (!isObj(raw) || raw.v !== 1) return nothingTold(now);
  const pages: Told["pages"] = {};
  for (const [watch, list] of Object.entries(isObj(raw.pages) ? raw.pages : {})) {
    if (!Array.isArray(list)) continue;
    const marks = list.flatMap((m) => (isObj(m) && typeof m.now === "string" ? [{ now: markOf(m.now), at: past(m.at, now) }] : []));
    if (marks.length) pages[watch] = marks.slice(-MARKS);
  }
  const late = isObj(raw.late) && typeof raw.late.slot === "number" ? { slot: past(raw.late.slot, now), found: past(raw.late.found, now) } : undefined;
  return { v: 1, pages, alertAt: past(raw.alertAt, now), slot: past(raw.slot, now) || now, ...(late ? { late } : {}) };
}

/** The Browser's settings, read as choices. A time that is not one is taken for the default. */
export function readPrefs(s: Readonly<Record<string, unknown>> | undefined): UpdatePrefs {
  const clock = (v: unknown, or: string) => (isClock(v) ? v : or);
  return {
    summaryAt: s?.updatesSummary === false ? null : clock(s?.updatesSummaryAt, SUMMARY_AT),
    quiet: s?.updatesQuiet === false ? null : { from: clock(s?.updatesQuietFrom, QUIET_FROM), to: clock(s?.updatesQuietTo, QUIET_TO) },
  };
}

// ---------------------------------------------------------------- what is news

/** Marks the person was told about since they last looked. What they were told before that is behind them: the same change is news again. */
const toldOf = (told: Told, c: PageChange) => (told.pages[c.watch] ?? []).filter((m) => m.at > c.seenAt);

/**
 * What the person does not know yet, newest first. Not news: a page back to what they last saw, and one that says again what they
 * were told since, so a page that goes back and forth is told about once.
 */
export function news(changes: readonly PageChange[], told: Told): PageChange[] {
  return changes.filter((c) => c.now !== c.was && !toldOf(told, c).some((m) => m.now === c.now)).sort((a, b) => b.at - a.at || a.watch.localeCompare(b.watch));
}

/** A marked page may speak for itself while it has not done so too often today. */
const maySpeak = (c: PageChange, told: Told, now: number): boolean => !!c.rightAway && toldOf(told, c).filter((m) => now - m.at < DAY).length < ALERTS_A_DAY;

// ---------------------------------------------------------------- the decision

export interface Notice { kind: "alert" | "summary"; pages: PageChange[] }
export interface Plan {
  /** Send this. `told` already counts it as sent: keep `told` first, then send, so two runs at once never say it twice. */
  send: Notice | null;
  told: Told;
  /** Ask again then, or when a page changes. Null: nothing to wait for. */
  wakeAt: number | null;
}

/** `changes`: every watched page that changed since the person looked. `watching`: whether there is any watch at all. */
export function plan(changes: readonly PageChange[], before: Told, prefs: UpdatePrefs, now: number, dnd: Dnd, watching = true): Plan {
  const clock = summaryClock(prefs), told: Told = { ...before, pages: keptMarks(changes, before, now) };
  const fresh = news(changes, told), wakes: number[] = [];
  const wake = (at: number | null) => { if (at !== null && at > now) wakes.push(at); };
  const done = (send: Notice | null): Plan => {
    if (clock && watching) wake(nextClock(now, clock));
    return { send, told, wakeAt: wakes.length ? Math.min(...wakes) : null };
  };
  const tell = (kind: Notice["kind"], pages: PageChange[]): Plan => {
    for (const p of pages) told.pages[p.watch] = [...(told.pages[p.watch] ?? []), { now: p.now, at: now }].slice(-MARKS);
    return done({ kind, pages });
  };

  // Which summary time is open: the last one that has come, unless it is dealt with. Several missed days are one summary.
  let open: number | null = null;
  if (clock) {
    const slot = lastClock(now, clock);
    if (slot > told.slot) open = slot;
    if (open !== null && now - open > LATE_MS) {
      if (nextClock(now, clock) - now <= NEXT_IS_NEAR_MS) { told.slot = open; open = null; }
      else if (told.late?.slot !== open) told.late = { slot: open, found: now };
    }
  }
  if (open === null || told.late?.slot !== open) delete told.late;

  const quiet = quietUntil(now, prefs.quiet);
  if (quiet !== null || dnd.on) {
    // The summary time stays open and what is marked stays news, so both go out when the quiet ends. Mini was awake for it, so
    // there is nothing to gather then.
    if (open !== null && !told.late) told.late = { slot: open, found: open - GATHER_MS };
    const waits = open !== null ? fresh.length > 0 : fresh.some((c) => maySpeak(c, told, now)), noEnd = dnd.on && dnd.until === null;
    if (waits || (open !== null && !noEnd)) wake(Math.max(quiet ?? 0, dnd.on ? dnd.until ?? now + DND_AGAIN_MS : 0));
    return done(null);
  }

  if (open !== null) {
    const ready = told.late ? told.late.found + GATHER_MS : now;
    if (ready <= now) {
      told.slot = open;
      delete told.late;
      // A day with nothing new sends nothing. What is marked is in the summary too, so it is not told twice.
      return fresh.length ? tell("summary", [...fresh.filter((c) => c.rightAway), ...fresh.filter((c) => !c.rightAway)]) : done(null);
    }
    wake(ready);
  }

  const alert = fresh.filter((c) => maySpeak(c, told, now));
  if (!alert.length) {
    // Without a summary to fall back on, a page that spoke too often is heard again once its day is over.
    if (!clock) for (const c of fresh) if (c.rightAway) wake((toldOf(told, c).at(-ALERTS_A_DAY)?.at ?? now) + DAY);
    return done(null);
  }
  if (now - told.alertAt < ALERT_GAP_MS) { wake(told.alertAt + ALERT_GAP_MS); return done(null); }
  told.alertAt = now;
  return tell("alert", alert);
}

/**
 * Marks from before the person last looked are let go. A page that is not among the changes may only be back to what it was, and
 * change again tomorrow, so its marks stay a week.
 */
function keptMarks(changes: readonly PageChange[], told: Told, now: number): Told["pages"] {
  const here = new Map(changes.map((c) => [c.watch, c]));
  return Object.fromEntries(Object.entries(told.pages).flatMap(([watch, all]) => {
    const c = here.get(watch), marks = c ? toldOf(told, c) : all.filter((m) => now - m.at < KEEP_MS);
    return marks.length ? [[watch, marks]] : [];
  }));
}

// ---------------------------------------------------------------- the words

const NAME_MAX = 40;
/** Names in a notice; the page lists all of them. */
export const NAMED = 3;
const cut = (text: string, max: number): string => { const t = text.replace(/\s+/g, " ").trim(), all = [...t]; return all.length > max ? `${all.slice(0, max - 1).join("").trimEnd()}…` : t; };
const host = (url: string): string => /^https?:\/\/(?:www\.)?([^/:?#]+)/i.exec(url)?.[1] ?? "A page";
export const pageName = (c: Pick<PageChange, "title" | "url">): string => cut(c.title, NAME_MAX) || host(c.url);
const listed = (names: string[]): string => (names.length < 2 ? names.join("") : `${names.slice(0, -1).join(", ")} and ${names[names.length - 1]}`);

/**
 * The notice as one line. For one page it says what is new; for several only which, because the page behind it has the rest. The
 * number comes first, so a notice cut short still says how much there is.
 */
export function noticeText(n: Notice): string {
  const [first] = n.pages, total = n.pages.length;
  if (!first) return "";
  if (total === 1) return first.says ?? `${pageName(first)} changed.`;
  const names = n.pages.slice(0, total === NAMED + 1 ? NAMED - 1 : NAMED).map(pageName), rest = total - names.length;
  return `${total} pages you watch changed: ${listed(rest ? [...names, `${rest} more`] : names)}.`;
}
