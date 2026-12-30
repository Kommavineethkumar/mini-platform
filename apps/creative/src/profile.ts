// Your Creative profile (Labs): what one person has made across the sessions of a workspace or project. Everything here is
// pure, so the sheet (Profile.tsx) and the tests share it.
//
// What a person did is read from the shared rooms themselves, never kept anywhere new: the list of sessions says who started
// each one, and each session's own room says who wrote, voted for, reacted to or stacked which card. A session someone only
// watched leaves nothing behind, so it is not on their profile; the sheet says so in one line.
import { isKind, listSessions, type Entry, type Kind, type Person, type SessionInfo } from "./model";

/** Creative's own Labs switch, in its manifest (default off). */
export const PROFILE_SETTING = "labsProfile";
/** The lab is on only when the setting is exactly `true`. */
export function profileLab(settings: Readonly<Record<string, unknown>> | null | undefined): boolean {
  return settings?.[PROFILE_SETTING] === true;
}

/** How many sessions, newest first, a profile reads the rooms of. Older ones still count when the person started them. */
export const PROFILE_READ_MAX = 24;
/** How many days the making strip shows: twelve weeks, a column a week. */
export const STRIP_DAYS = 84;
const DAY = 86_400_000;

/** What one person did in one session. */
export interface SessionPart {
  session: string; title: string; kind: Kind;
  /** When the session was made, or when it is (or was) on. */
  at: number;
  /** The person started it. */
  started: boolean;
  cards: number; votes: number; reactions: number; stacks: number;
  /** The other people who did something there, by how much, most first. */
  with: Person[];
  /** On now, by its time on the Schedule. */
  live: boolean;
  /** The room was read; "pending" while it is being read; "unread" when it is too old to read or could not be read. */
  read: "read" | "pending" | "unread";
}

/** A session remixed from another (the remix stream's `SessionInfo.from`): only what a profile needs of it. */
export interface RemixFrom { id: string; title: string; makers: Person[] }

export interface Remix { session: string; title: string; kind: Kind; at: number; by: Person; from: RemixFrom }

export interface Profile {
  person: Person;
  /** Newest first. */
  sessions: SessionPart[];
  totals: { sessions: number; started: number; cards: number; votes: number; reactions: number };
  /** The day of the person's first session here, when there is one. */
  since?: number;
  /** The kind of session they are in most, when one kind leads. */
  mostly?: Kind;
  /** The people they made things with most, with how many sessions they shared. */
  madeWith: { person: Person; sessions: number }[];
  /** Remixes this person made, and remixes others made of their sessions. */
  remixes: { mine: Remix[]; ofTheirs: Remix[] };
  /** How many things they did on each of the last STRIP_DAYS days, oldest first (the last is today). */
  days: number[];
  /** Days in a row, up to today, with something made (yesterday counts while today is still empty). */
  streak: number;
}

const isRecord = (x: unknown): x is Record<string, unknown> => typeof x === "object" && x !== null && !Array.isArray(x);
const personOf = (x: unknown): Person | null =>
  isRecord(x) && typeof x.id === "string" && x.id.trim() !== "" && typeof x.name === "string" && x.name.trim() !== "" ? { id: x.id, name: x.name } : null;

/**
 * What a session says it was remixed from, read defensively: the remix stream owns `SessionInfo.from` and its validation,
 * a profile only needs the id, the title and who made the original. Anything else, or nothing, is null.
 */
export function remixFrom(info: unknown): RemixFrom | null {
  // An older version may have left only the copy with who started it (model.ts, `Starter`).
  const f = isRecord(info) ? info.from ?? (isRecord(info.by) ? info.by.from : undefined) : undefined;
  if (!isRecord(f) || typeof f.title !== "string") return null;
  // Remix a session (Labs) names the original in `from.session` (model.ts, `RemixFrom`); `from.id` is read as well.
  const id = typeof f.id === "string" && f.id !== "" ? f.id : typeof f.session === "string" && f.session !== "" ? f.session : null;
  if (id === null) return null;
  const makers = Array.isArray(f.makers) ? f.makers.map(personOf).filter((p): p is Person => p !== null) : [];
  return { id, title: f.title, makers };
}

/** What one person did in one room's entries: counts, the times they did it at, and who else did something there. Cards from before
 *  `since` were brought along by a remix, so they are not work done here. */
export interface Tally { cards: number; votes: number; reactions: number; stacks: number; times: number[]; others: Map<string, { person: Person; n: number }> }

export function tally(entries: readonly { id: string; value: unknown }[], person: string, since = Number.NEGATIVE_INFINITY): Tally {
  const out: Tally = { cards: 0, votes: 0, reactions: 0, stacks: 0, times: [], others: new Map() };
  for (const { value } of entries) {
    if (!isRecord(value)) continue;
    const by = personOf(value.by);
    if (!by) continue;
    const at = typeof value.at === "number" && Number.isFinite(value.at) ? value.at : undefined;
    if (value.t === "card" && at !== undefined && at < since) continue;
    if (by.id !== person) {
      const o = out.others.get(by.id);
      if (o) o.n++; else out.others.set(by.id, { person: by, n: 1 });
      continue;
    }
    if (value.t === "card") out.cards++;
    else if (value.t === "vote") out.votes++;
    else if (value.t === "react") out.reactions++;
    else if (value.t === "stack" || value.t === "stackname") out.stacks++;
    else continue;
    if (at !== undefined) out.times.push(at);
  }
  return out;
}

/** The start of the local day `at` falls in. */
export function dayStart(at: number): number {
  const d = new Date(at);
  d.setHours(0, 0, 0, 0);
  return d.getTime();
}

/** Days in a row with something done, counting back from today; an empty today does not break a run that reached yesterday. */
export function streakOf(days: readonly number[]): number {
  let i = days.length - 1;
  if (i >= 0 && days[i] === 0) i--;
  let n = 0;
  for (; i >= 0 && (days[i] ?? 0) > 0; i--) n++;
  return n;
}

/**
 * One person's profile in a workspace. `list` is the list of sessions; `rooms` maps a session id to its room's entries
 * once read (null when it could not be read; absent while it is still being read).
 */
export function buildProfile(person: Person, list: readonly Entry<SessionInfo>[], rooms: ReadonlyMap<string, readonly { id: string; value: unknown }[] | null>, now: number, pending: ReadonlySet<string> = new Set()): Profile {
  const listed = listSessions(list, now);
  const raw = new Map(list.map((e) => [e.id, e.value as unknown]));
  const rows = [...listed.now, ...listed.next, ...listed.earlier];
  const liveIds = new Set(listed.now.map((r) => r.session));
  const sessions: SessionPart[] = [];
  const together = new Map<string, { person: Person; sessions: number; weight: number }>();
  const today = dayStart(now);
  const first = today - (STRIP_DAYS - 1) * DAY;
  const days = new Array<number>(STRIP_DAYS).fill(0);
  const mark = (at: number) => {
    const day = dayStart(at);
    if (day < first || day > today) return;
    // Days, not 24-hour steps: a change to or from summer time leaves a day 23 or 25 hours long.
    const i = Math.round((day - first) / DAY);
    if (i >= 0 && i < STRIP_DAYS) days[i] = (days[i] ?? 0) + 1;
  };
  for (const r of rows) {
    const started = r.by.id === person.id;
    const entries = rooms.get(r.session);
    const t = entries ? tally(entries, person.id, remixFrom(raw.get(r.session)) ? r.at : undefined) : null;
    const did = t ? t.cards + t.votes + t.reactions + t.stacks : 0;
    if (!started && did === 0) continue;
    const others = t ? [...t.others.values()].sort((a, b) => b.n - a.n || a.person.name.localeCompare(b.person.name)) : [];
    // Who started it made something there too, even before their first card.
    if (!started && !others.some((o) => o.person.id === r.by.id)) others.push({ person: r.by, n: 0 });
    sessions.push({
      session: r.session, title: r.title, kind: r.kind, at: r.starts ?? r.at, started,
      cards: t?.cards ?? 0, votes: t?.votes ?? 0, reactions: t?.reactions ?? 0, stacks: t?.stacks ?? 0,
      with: others.map((o) => o.person), live: liveIds.has(r.session),
      read: entries ? "read" : entries === undefined && pending.has(r.session) ? "pending" : "unread",
    });
    if (started) mark(r.at);
    for (const at of t?.times ?? []) mark(at);
    for (const o of others) {
      const w = together.get(o.person.id);
      if (w) { w.sessions++; w.weight += o.n; } else together.set(o.person.id, { person: o.person, sessions: 1, weight: o.n });
    }
  }
  sessions.sort((a, b) => b.at - a.at || a.session.localeCompare(b.session));

  const kinds = new Map<Kind, number>();
  for (const s of sessions) kinds.set(s.kind, (kinds.get(s.kind) ?? 0) + 1);
  const ranked = [...kinds.entries()].sort((a, b) => b[1] - a[1]);
  const mostly = ranked.length > 0 && (ranked.length === 1 || (ranked[0]?.[1] ?? 0) > (ranked[1]?.[1] ?? 0)) ? ranked[0]?.[0] : undefined;

  const madeWith = [...together.values()]
    .sort((a, b) => b.sessions - a.sessions || b.weight - a.weight || a.person.name.localeCompare(b.person.name))
    .map(({ person: p, sessions: n }) => ({ person: p, sessions: n }));

  const mine: Remix[] = [], ofTheirs: Remix[] = [];
  const theirs = new Set(sessions.filter((s) => s.started).map((s) => s.session));
  for (const r of rows) {
    const from = remixFrom(raw.get(r.session));
    if (!from) continue;
    const remix: Remix = { session: r.session, title: r.title, kind: r.kind, at: r.at, by: r.by, from };
    if (r.by.id === person.id) mine.push(remix);
    else if (theirs.has(from.id) || from.makers.some((m) => m.id === person.id)) ofTheirs.push(remix);
  }
  const newest = (a: Remix, b: Remix) => b.at - a.at || a.session.localeCompare(b.session);
  mine.sort(newest); ofTheirs.sort(newest);

  const totals = { sessions: sessions.length, started: 0, cards: 0, votes: 0, reactions: 0 };
  for (const s of sessions) { if (s.started) totals.started++; totals.cards += s.cards; totals.votes += s.votes; totals.reactions += s.reactions; }
  const oldest = sessions.length > 0 ? Math.min(...sessions.map((s) => s.at)) : undefined;
  return {
    person, sessions, totals, ...(oldest !== undefined ? { since: oldest } : {}), ...(mostly ? { mostly } : {}),
    madeWith, remixes: { mine, ofTheirs }, days, streak: streakOf(days),
  };
}

/** The sessions whose rooms a profile reads: the newest first, at most PROFILE_READ_MAX, valid ids only. */
export function sessionsToRead(list: readonly Entry<SessionInfo>[], now: number): string[] {
  const l = listSessions(list, now);
  return [...l.now, ...l.next, ...l.earlier].sort((a, b) => (b.starts ?? b.at) - (a.starts ?? a.at)).slice(0, PROFILE_READ_MAX).map((r) => r.session);
}

/** A whole number from a string, the same every time: where a session's star sits in the sky. */
function hash(text: string): number {
  let h = 2166136261;
  for (let i = 0; i < text.length; i++) { h ^= text.charCodeAt(i); h = Math.imul(h, 16777619); }
  return h >>> 0;
}

/** One session as a star in the profile's sky: where it sits (0 to 100 across, 0 to 40 down), how bright, and its kind. */
export interface Star { session: string; kind: Kind; x: number; y: number; r: number; live: boolean; started: boolean; order: number }

/**
 * The profile's sky: each session the person was in is a star, oldest on the left and newest on the right, higher the more
 * they did there, its height nudged by its id so a row of quiet sessions does not sit on one line. Stars too close together
 * are spread so each stays visible.
 */
export function skyOf(sessions: readonly SessionPart[]): Star[] {
  const sorted = [...sessions].sort((a, b) => a.at - b.at || a.session.localeCompare(b.session));
  const n = sorted.length;
  return sorted.map((s, i) => {
    const did = s.cards + s.votes + s.reactions + s.stacks + (s.started ? 2 : 0);
    const lift = Math.min(1, Math.log2(1 + did) / 5);
    const jitter = ((hash(s.session) % 1000) / 1000 - 0.5) * 12;
    const x = n === 1 ? 50 : 6 + (88 * i) / (n - 1);
    const y = Math.max(5, Math.min(35, 30 - lift * 22 + jitter));
    return { session: s.session, kind: s.kind, x: Math.round(x * 10) / 10, y: Math.round(y * 10) / 10, r: Math.round((1.2 + lift * 1.6) * 10) / 10, live: s.live, started: s.started, order: i };
  });
}

/** What a person did in one session, in a few words: "Started it · 3 cards · 5 votes". */
export function partWords(p: Pick<SessionPart, "started" | "cards" | "votes" | "reactions" | "stacks" | "read">): string {
  const n = (count: number, one: string, many: string) => (count === 1 ? `1 ${one}` : `${count} ${many}`);
  const words: string[] = [];
  if (p.started) words.push("Started it");
  if (p.cards) words.push(n(p.cards, "card", "cards"));
  if (p.votes) words.push(n(p.votes, "vote", "votes"));
  if (p.reactions) words.push(n(p.reactions, "reaction", "reactions"));
  if (p.stacks) words.push(n(p.stacks, "stack", "stacks"));
  if (words.length === 0) return p.read === "pending" ? "Reading…" : "Was there";
  return words.join(" · ");
}

const KIND_PLURAL: Record<Kind, string> = { meeting: "meetings", brainstorm: "brainstorms", build: "build sessions", review: "reviews" };

/** The line under a person's name: how long they have made things here and what they are in most, in plain words. */
export function introLine(p: Pick<Profile, "since" | "mostly" | "totals">, locale?: string): string {
  if (p.totals.sessions === 0) return "No sessions here yet.";
  const parts: string[] = [];
  if (p.since !== undefined) {
    try { parts.push(`Making here since ${new Intl.DateTimeFormat(locale, { month: "long", year: "numeric" }).format(p.since)}`); } catch { /* no date line */ }
  }
  if (p.mostly && isKind(p.mostly) && p.totals.sessions > 1) parts.push(`mostly ${KIND_PLURAL[p.mostly]}`);
  return parts.length === 0 ? "" : `${parts.join(", ")}.`;
}

/** How a streak is said: nothing for none, "1 day" or "N days in a row". */
export function streakWords(n: number): string {
  return n <= 0 ? "" : n === 1 ? "1 day" : `${n} days in a row`;
}
