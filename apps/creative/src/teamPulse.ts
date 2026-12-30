// Team space (Labs): one calm page for the team a Creative workspace or project belongs to. What the team is making
// together, what is going on right now, what is coming, who has been around and what they did, and the team's pulse:
// how lively the last four weeks have been and when the team tends to gather.
//
// The idea comes from Vinny's prototype "Apps made together" (references/live-building-design/team-space.html): a team
// space with a banner of the team's things, "building now" counts, a gallery and "Around the Guild" with what each person
// is doing. Nothing is copied. What is Mini's own:
// - "Going now" is read from what people are really doing, not only from the schedule: a session counts as going while
//   cards, votes or reactions are landing in it, and says who is writing ("Ana and Ken are adding cards"). Most Creative
//   sessions have no times at all, so a schedule alone would miss them;
// - the session rooms are read quietly, with presence off (as Feedback comes home does, feedbackLink.ts), so looking at the
//   team space never shows the person inside a session they have not opened;
// - the pulse is a slim strip of the last 28 days in the kinds' own colour family, with today's bar breathing while
//   something is going, and two plain sentences under it that say the same thing in words (never the bars alone);
// - the team's rhythm is noticed, not configured: "You mostly gather on Tuesdays, in the morning". When nothing is going
//   at a time the team usually gathers, the page offers one quiet way to start, in the kind the team uses most.
//
// Everything in this file is pure: the panel and the tests share it. Times are bucketed by the person's own local days.

import { KIND_LABEL, SESSION_ID, validItem, type Card, type CardReaction, type Kind, type Listed, type Person, type SessionList, type Vote } from "./model";

/** Creative's own Labs switch, in its manifest (default off). */
export const TEAM_SPACE_SETTING = "labsTeamSpace";
/** The lab is on only when the setting is exactly `true`. */
export function teamSpaceLab(settings: Readonly<Record<string, unknown>> | null | undefined): boolean {
  return settings?.[TEAM_SPACE_SETTING] === true;
}

/** A session counts as going while something landed in it this recently. */
export const LIVELY_MS = 10 * 60_000;
/** The pulse covers this many days, today last. */
export const PULSE_DAYS = 28;
/** The rhythm looks this far back. */
export const RHYTHM_DAYS = 56;
/** At most this many session rooms are read for one look at the team: the ones on now, then the most recent. */
export const READ_MAX = 8;
/** At most this many sessions show under "Coming up" and "Lately". */
export const COMING_MAX = 3;
export const LATELY_MAX = 4;
/** At most this many people show under "Around the team" before "N more". */
export const PEOPLE_MAX = 8;

const DAY = 86_400_000;

/** One thing a person did in a session: wrote a card, voted, reacted. */
export interface Mark { by: Person; at: number; what: "card" | "vote" | "react" }
/** What one quiet read of a session room found. `cards` counts the cards on the board now (any writer). */
export interface SessionRead { marks: Mark[]; cards: number }

/** The marks a session room holds, from its entries; anything that does not read as a session item is left out. */
export function marksOf(entries: Iterable<{ id: string; value: unknown }>): SessionRead {
  const marks: Mark[] = [];
  let cards = 0;
  for (const e of entries) {
    if (validItem(e.id, e.value) !== null) continue;
    const v = e.value as { t: string };
    if (v.t === "card") {
      cards++;
      const c = v as Card;
      // A card an app wrote ("What changed in Builder") is no person's doing.
      if (c.by && Number.isFinite(c.at)) marks.push({ by: c.by, at: c.at, what: "card" });
    } else if (v.t === "vote") {
      const x = v as Vote;
      if (Number.isFinite(x.at)) marks.push({ by: x.by, at: x.at, what: "vote" });
    } else if (v.t === "react") {
      const x = v as CardReaction;
      if (Number.isFinite(x.at)) marks.push({ by: x.by, at: x.at, what: "react" });
    }
  }
  marks.sort((a, b) => b.at - a.at);
  return { marks, cards };
}

/** When a session counts as having happened: its start time when it has one, else when it was made. */
const whenOf = (r: Listed): number => r.starts ?? r.at;

/**
 * The sessions worth reading for one look at the team: the ones on now, then the most recent ones, at most `max`. A
 * session still to come has nothing to read yet, so it is left out.
 */
export function sessionsToRead(list: SessionList, max = READ_MAX): string[] {
  const out = list.now.map((r) => r.session);
  for (const r of list.earlier) {
    if (out.length >= max) break;
    out.push(r.session);
  }
  return out.slice(0, max).filter((s) => SESSION_ID.test(s));
}

// ------------------------------------------------------------------ words

/** "now", "4 min ago", "2 hr ago", "yesterday", "Tuesday", "Dec 3": how long ago, in the fewest words that are still clear. */
export function agoText(at: number, now: number, locale?: string): string {
  const ms = now - at;
  if (!(ms >= 0) || ms < 60_000) return "just now";
  const mins = Math.floor(ms / 60_000);
  if (mins < 60) return `${mins} min ago`;
  const hours = Math.floor(mins / 60);
  const today = startOfDay(now);
  if (at >= today) return `${hours} hr ago`;
  if (at >= today - DAY) return "yesterday";
  if (at >= today - 6 * DAY) return new Date(at).toLocaleDateString(locale, { weekday: "long" });
  return new Date(at).toLocaleDateString(locale, { month: "short", day: "numeric" });
}

/** "Asha", "Asha and Ben", "Asha, Ben and 2 others". */
export function namesText(names: readonly string[], max = 2): string {
  const n = [...new Set(names.map((x) => x.trim()).filter(Boolean))];
  if (n.length === 0) return "";
  if (n.length === 1) return n[0];
  if (n.length === 2) return `${n[0]} and ${n[1]}`;
  if (n.length <= max + 1) return `${n.slice(0, -1).join(", ")} and ${n[n.length - 1]}`;
  const rest = n.length - max;
  return `${n.slice(0, max).join(", ")} and ${rest} ${rest === 1 ? "other" : "others"}`;
}

const plural = (n: number, one: string, many = `${one}s`): string => `${n} ${n === 1 ? one : many}`;

/** What a session's lanes are about, in one word for the kind: "adding cards", "adding ideas", "adding notes". */
function addingWords(kind: Kind): string {
  return kind === "brainstorm" ? "adding ideas" : kind === "meeting" ? "adding notes" : kind === "review" ? "adding thoughts" : "adding cards";
}

// ------------------------------------------------------------------ local days

/** Local midnight before `at`. */
export function startOfDay(at: number): number {
  const d = new Date(at);
  return new Date(d.getFullYear(), d.getMonth(), d.getDate()).getTime();
}
/** Local midnight `days` days after the midnight `day` (days are not always 24 hours long). */
function addDays(day: number, days: number): number {
  const d = new Date(day);
  return new Date(d.getFullYear(), d.getMonth(), d.getDate() + days).getTime();
}

export type Part = "morning" | "afternoon" | "evening";
export function partOf(at: number): Part {
  const h = new Date(at).getHours();
  return h < 12 ? "morning" : h < 17 ? "afternoon" : "evening";
}

const WEEKDAYS = ["Sundays", "Mondays", "Tuesdays", "Wednesdays", "Thursdays", "Fridays", "Saturdays"] as const;

// ------------------------------------------------------------------ the view

export interface Going {
  row: Listed;
  /** Who did something in it lately, newest first. */
  writers: Person[];
  /** When something last landed in it; absent when nothing has (a scheduled session nobody has written in yet). */
  lastAt?: number;
  /** On now by its schedule. */
  scheduled: boolean;
  /** Cards on its board, when it was read. */
  cards?: number;
  /** One line: "Ana and Ken are adding ideas", "On now · 20 min left", "Started 5 min ago". */
  line: string;
}

export interface Teammate {
  id: string; name: string; hue: number;
  /** Has Creative open in this team right now. */
  here: boolean;
  lastAt?: number;
  /** What they did last, in words: "Added 3 cards to Spring planning". */
  did?: string;
  /** The session that was in. */
  session?: string;
}

export interface PulseDay {
  /** Local midnight of the day. */
  day: number;
  /** Sessions that had something happen that day. */
  sessions: number;
  /** Cards, votes and reactions that day (from the sessions read). */
  marks: number;
  /** 0 (nothing) to 4 (the busiest day of the four weeks). */
  level: 0 | 1 | 2 | 3 | 4;
  today: boolean;
}

export interface Rhythm { day?: number; part?: Part; text: string }

export interface Lately { row: Listed; cards?: number; makers: Person[]; lastAt?: number }

export interface TeamView {
  going: Going[];
  coming: Listed[];
  lately: Lately[];
  people: Teammate[];
  pulse: PulseDay[];
  /** The pulse in words: "12 sessions in the last 4 weeks." */
  summary: string;
  rhythm: Rhythm | null;
  /** This week against the weeks before it: "This week: 3 sessions, busier than usual." */
  week: string;
  /** A quiet offer to start, when the team usually gathers around now and nothing is going. */
  nudge: { kind: Kind; text: string } | null;
  /** The kinds the team has used lately, most used first (the banner's tiles). */
  kinds: Kind[];
}

/** The same hue the SDK gives a person's presence (collab.ts `hueOf`), so a face keeps its colour when they come and go. */
export function hueOfId(id: string): number {
  let h = 0;
  for (let i = 0; i < id.length; i++) h = (h * 31 + id.charCodeAt(i)) >>> 0;
  return h % 8;
}

/** Who is here, as the sessions list room's presence has them: one row per person. */
export interface HerePeer { id: string; name: string; hue?: number }

export interface TeamInput {
  list: SessionList;
  reads: ReadonlyMap<string, SessionRead>;
  here: readonly HerePeer[];
  now: number;
  /** Me: left out of "Around the team" (the page is about the others) but counted in the pulse. */
  self?: string;
  locale?: string;
}

/** The reads without the cards a remix brought along (Remix, Labs): those keep who wrote them and when, in another session. */
function madeThere(list: SessionList, reads: ReadonlyMap<string, SessionRead>): ReadonlyMap<string, SessionRead> {
  const out = new Map(reads);
  for (const r of [...list.now, ...list.next, ...list.earlier]) {
    const read = r.from ? reads.get(r.session) : undefined;
    if (read) out.set(r.session, { ...read, marks: read.marks.filter((m) => m.what !== "card" || m.at >= r.at) });
  }
  return out;
}

/** Sessions that had something happen in a day, per local day: the day it was held or made, and each day it was written in. */
function activeDays(list: SessionList, reads: ReadonlyMap<string, SessionRead>, from: number, now: number): { days: Map<number, Set<string>>; marks: Map<number, number>; times: number[] } {
  const days = new Map<number, Set<string>>();
  const marks = new Map<number, number>();
  const times: number[] = [];
  const mark = (session: string, at: number, count: boolean) => {
    if (at < from || at > now) return;
    const d = startOfDay(at);
    let s = days.get(d);
    if (!s) { s = new Set(); days.set(d, s); }
    // A session's first moment on a day is one occasion for the rhythm.
    if (!s.has(session)) times.push(at);
    s.add(session);
    if (count) marks.set(d, (marks.get(d) ?? 0) + 1);
  };
  for (const r of [...list.now, ...list.earlier]) {
    mark(r.session, whenOf(r), false);
    const read = reads.get(r.session);
    // Oldest first, so a day's first moment is its earliest.
    if (read) for (let i = read.marks.length - 1; i >= 0; i--) mark(r.session, read.marks[i].at, true);
  }
  return { days, marks, times };
}

/** When the team tends to gather, from the occasions of the last weeks; null until there is a pattern worth saying. */
export function rhythmOf(times: readonly number[]): Rhythm | null {
  if (times.length < 4) return null;
  const byDay = new Array<number>(7).fill(0);
  const byPart = new Map<Part, number>();
  for (const t of times) {
    byDay[new Date(t).getDay()]++;
    const p = partOf(t);
    byPart.set(p, (byPart.get(p) ?? 0) + 1);
  }
  let day = -1;
  byDay.forEach((n, i) => { if (day < 0 || n > byDay[day]) day = i; });
  const dayOk = byDay[day] >= 3 && byDay[day] / times.length >= 0.4 && byDay.filter((n) => n === byDay[day]).length === 1;
  let part: Part | undefined;
  let best = 0;
  for (const [p, n] of byPart) if (n > best) { best = n; part = p; }
  const partOk = !!part && best / times.length >= 0.6;
  if (!dayOk && !partOk) return null;
  const text = dayOk && partOk ? `The team mostly gathers on ${WEEKDAYS[day]}, in the ${part}.`
    : dayOk ? `The team mostly gathers on ${WEEKDAYS[day]}.`
    : `The team mostly gathers in the ${part}.`;
  return { ...(dayOk ? { day } : {}), ...(partOk && part ? { part } : {}), text };
}

/** Everything the team space shows, from the session list, what the quiet reads found and who is here now. */
export function teamView({ list, reads: found, here, now, self, locale }: TeamInput): TeamView {
  const reads = madeThere(list, found);
  const today = startOfDay(now);

  // Going now: on by the schedule, or with something landing in it lately.
  const going: Going[] = [];
  const goingIds = new Set<string>();
  for (const r of [...list.now, ...list.earlier]) {
    const read = reads.get(r.session);
    const recent = read?.marks.filter((m) => now - m.at <= LIVELY_MS && m.at <= now + 60_000) ?? [];
    const scheduled = list.now.includes(r);
    if (!scheduled && recent.length === 0) continue;
    const writers: Person[] = [];
    const seen = new Set<string>();
    for (const m of recent) if (!seen.has(m.by.id)) { seen.add(m.by.id); writers.push(m.by); }
    const lastAt = read?.marks[0]?.at;
    const others = writers.filter((p) => p.id !== self);
    const line = others.length > 0
      ? `${namesText(others.map((p) => p.name))} ${others.length === 1 ? "is" : "are"} ${addingWords(r.kind)}`
      : recent.length > 0 ? `You were ${addingWords(r.kind)} ${agoText(recent[0].at, now, locale)}`
      : r.ends !== undefined && r.ends > now ? `On now · ${minutesLeft(r.ends, now)}`
      : "On now";
    going.push({ row: r, writers, ...(lastAt !== undefined ? { lastAt } : {}), scheduled, ...(read ? { cards: read.cards } : {}), line });
    goingIds.add(r.session);
  }
  going.sort((a, b) => (b.lastAt ?? 0) - (a.lastAt ?? 0) || whenOf(a.row) - whenOf(b.row));

  const coming = list.next.slice(0, COMING_MAX);

  // Lately: the most recent sessions that are not going, with what their boards hold.
  const lately: Lately[] = [];
  for (const r of list.earlier) {
    if (lately.length >= LATELY_MAX) break;
    if (goingIds.has(r.session)) continue;
    const read = reads.get(r.session);
    const makers: Person[] = [];
    const seen = new Set<string>();
    for (const p of [r.by, ...(read?.marks.map((m) => m.by) ?? [])]) if (!seen.has(p.id)) { seen.add(p.id); makers.push(p); }
    const lastAt = read?.marks[0]?.at;
    lately.push({ row: r, ...(read ? { cards: read.cards } : {}), makers, ...(lastAt !== undefined ? { lastAt } : {}) });
  }

  // Around the team: who is here now, then who did something most recently, each with the last thing they did.
  const people = new Map<string, Teammate>();
  const titleOf = new Map<string, string>();
  for (const r of [...list.now, ...list.next, ...list.earlier]) titleOf.set(r.session, r.title);
  const note = (p: Person, at: number, did: string, session: string) => {
    if (p.id === self || !p.id.trim() || at > now + 60_000) return;
    const was = people.get(p.id);
    if (was?.lastAt !== undefined && was.lastAt >= at) return;
    people.set(p.id, { id: p.id, name: p.name, hue: was?.hue ?? hueOfId(p.id), here: was?.here ?? false, lastAt: at, did, session });
  };
  for (const r of [...list.now, ...list.earlier]) {
    note(r.by, r.at, `Started ${r.title}`, r.session);
    const read = reads.get(r.session);
    if (!read) continue;
    // A person's newest mark in this session, and how many of each kind they made that day there.
    const newest = new Map<string, Mark>();
    for (const m of read.marks) if (!newest.has(m.by.id)) newest.set(m.by.id, m);
    for (const [id, m] of newest) {
      const day = startOfDay(m.at);
      const theirs = read.marks.filter((x) => x.by.id === id && startOfDay(x.at) === day);
      const cards = theirs.filter((x) => x.what === "card").length;
      const votes = theirs.filter((x) => x.what === "vote").length;
      const did = cards > 0 ? `Added ${plural(cards, "card")} to ${r.title}`
        : votes > 0 ? `Voted in ${r.title}`
        : `Reacted in ${r.title}`;
      note(m.by, m.at, did, r.session);
    }
  }
  for (const h of here) {
    if (h.id === self || !h.id.trim()) continue;
    const was = people.get(h.id);
    people.set(h.id, { ...(was ?? { id: h.id, name: h.name, hue: h.hue ?? hueOfId(h.id) }), name: h.name || was?.name || "", here: true });
  }
  const team = [...people.values()].sort((a, b) => Number(b.here) - Number(a.here) || (b.lastAt ?? 0) - (a.lastAt ?? 0) || a.name.localeCompare(b.name));

  // The pulse: the last 28 local days.
  const from = addDays(today, -(RHYTHM_DAYS - 1));
  const { days, marks, times } = activeDays(list, reads, from, now);
  const pulseFrom = addDays(today, -(PULSE_DAYS - 1));
  const raw: { day: number; sessions: number; marks: number; weight: number }[] = [];
  for (let i = 0; i < PULSE_DAYS; i++) {
    const day = addDays(pulseFrom, i);
    const sessions = days.get(day)?.size ?? 0;
    const m = marks.get(day) ?? 0;
    raw.push({ day, sessions, marks: m, weight: m + 3 * sessions });
  }
  const max = Math.max(0, ...raw.map((d) => d.weight));
  const pulse: PulseDay[] = raw.map((d) => ({
    day: d.day, sessions: d.sessions, marks: d.marks, today: d.day === today,
    level: (d.weight === 0 || max === 0 ? 0 : Math.max(1, Math.min(4, Math.ceil((4 * d.weight) / max)))) as PulseDay["level"],
  }));

  const inWindow = (a: number, b: number): number => {
    const s = new Set<string>();
    for (const [d, set] of days) if (d >= a && d < b) for (const x of set) s.add(x);
    return s.size;
  };
  const total = inWindow(pulseFrom, addDays(today, 1));
  const summary = total === 0 ? "No sessions in the last 4 weeks yet." : `${plural(total, "session")} in the last 4 weeks.`;

  // This week (the last 7 days) against the three weeks before it.
  const thisWeek = inWindow(addDays(today, -6), addDays(today, 1));
  const before = [1, 2, 3].map((w) => inWindow(addDays(today, -6 - 7 * w), addDays(today, -6 - 7 * (w - 1))));
  const usual = before.reduce((a, b) => a + b, 0) / before.length;
  const head = thisWeek === 0 ? "Nothing yet this week" : `This week: ${plural(thisWeek, "session")}`;
  const week = usual < 1 ? `${head}.`
    : thisWeek >= usual * 1.5 && thisWeek - usual >= 1 ? `${head}, busier than usual.`
    : thisWeek <= usual * 0.5 ? `${head}, quieter than usual.`
    : `${head}, about as usual.`;

  const rhythm = rhythmOf(times);

  // The kinds the team uses, most first.
  const kindCount = new Map<Kind, number>();
  for (const r of [...list.now, ...list.next, ...list.earlier]) if (whenOf(r) >= from) kindCount.set(r.kind, (kindCount.get(r.kind) ?? 0) + 1);
  const kinds = [...kindCount].sort((a, b) => b[1] - a[1]).map(([k]) => k);

  // Around now, on a day and part of day the team usually gathers, with nothing going and nothing held yet today.
  const heldToday = (days.get(today)?.size ?? 0) > 0;
  const fits = !!rhythm && (rhythm.day === undefined || rhythm.day === new Date(now).getDay()) && (rhythm.part === undefined || rhythm.part === partOf(now));
  const nudgeKind = kinds[0];
  const nudge = fits && going.length === 0 && !heldToday && nudgeKind
    ? { kind: nudgeKind, text: "Your team often gathers around now." } : null;

  return { going, coming, lately, people: team, pulse, summary, rhythm, week, nudge, kinds };
}

/** "12 min left", "1 hr 5 min left". */
function minutesLeft(ends: number, now: number): string {
  const mins = Math.max(1, Math.ceil((ends - now) / 60_000));
  if (mins < 60) return `${mins} min left`;
  const h = Math.floor(mins / 60), m = mins % 60;
  return m === 0 ? `${h} hr left` : `${h} hr ${m} min left`;
}

/** The words for one pulse bar: "Tue, Dec 15: 2 sessions, 14 cards and votes". */
export function pulseDayText(d: PulseDay, locale?: string): string {
  const date = new Date(d.day).toLocaleDateString(locale, { weekday: "short", month: "short", day: "numeric" });
  if (d.sessions === 0 && d.marks === 0) return `${date}: quiet`;
  const parts = [plural(d.sessions, "session")];
  if (d.marks > 0) parts.push(`${d.marks} ${d.marks === 1 ? "card, vote or reaction" : "cards, votes and reactions"}`);
  return `${date}: ${parts.join(", ")}`;
}

/** "Start a brainstorm", "Start a meeting", "Start a build session", "Start a review". */
export const startWords = (kind: Kind): string => `Start a ${KIND_LABEL[kind].toLowerCase()}`;

/** When a coming session starts, in a few words: "Today at 2:00 PM", "Tomorrow at 9:30 AM", "Thu, Dec 24 at 10:00 AM". */
export function comingText(starts: number, now: number, locale?: string): string {
  const time = new Date(starts).toLocaleTimeString(locale, { hour: "numeric", minute: "2-digit" });
  const day = startOfDay(starts);
  const today = startOfDay(now);
  if (day === today) return `Today at ${time}`;
  if (day === addDays(today, 1)) return `Tomorrow at ${time}`;
  return `${new Date(starts).toLocaleDateString(locale, { weekday: "short", month: "short", day: "numeric" })} at ${time}`;
}
