// Team today: what each person in a team workspace says they are on today, and what the team has together. Pure: the shape
// of a line in the shared room, which lines count now, and what may be taken from Schedule's answer. teamTodayState.ts holds
// the room; ui/TeamToday.tsx draws it.
//
// A line is one entry, kept under its writer's user id. Whose it is comes from `by`, which the Portal records: an entry whose
// id is not its `by` is nobody's line and is left out. A line lasts until midnight where it was written (`until`, a moment, so
// a teammate in another time zone sees it for exactly as long), and never longer than a day from when the Portal took it.

export const TEAM_ROOM = "team-today";
/** Kept in `storage.kv` (per workspace, this person's): true once they hid the card. */
export const TEAM_HIDDEN_KEY = "dashboard.teamToday.hidden";
export const LINE_MAX = 140;
const NAME_MAX = 64;
/** The longest a local day can be, with the hour a clock change adds, and a little for clocks that disagree. */
const LONGEST_DAY_MS = 26 * 3_600_000;
/** A line this young says nothing about when it was written. */
const JUST_NOW_MS = 2 * 60_000;

export interface TeamLine { text: string; name: string; until: number }
/** What the room gives for an entry (`CollabEntry`). `pending`: written here, not yet taken by the Portal. */
export interface LineEntry { id: string; value: unknown; by: string; at: number; pending?: boolean }
export interface ShownLine { id: string; name: string; text: string; at: number; pending: boolean }

const isObj = (v: unknown): v is Record<string, unknown> => typeof v === "object" && v !== null && !Array.isArray(v);
/** One line of plain words: no control or direction-changing characters, no runs of space, at most `max` characters. */
export function plain(v: unknown, max: number): string {
  if (typeof v !== "string") return "";
  const one = v.slice(0, max * 8).replace(/[\p{Cc}\u2028\u2029\u202a-\u202e\u2066-\u2069]/gu, " ").replace(/\s+/g, " ").trim();
  return [...one].slice(0, max).join("").trim();
}

/** The next local midnight after `now`, by the calendar (a clock change makes a day 23 or 25 hours long). */
export function dayEnd(now: number): number { const d = new Date(now); return new Date(d.getFullYear(), d.getMonth(), d.getDate() + 1).getTime(); }

export const newLine = (text: string, name: string, now: number): TeamLine => ({ text: plain(text, LINE_MAX), name: plain(name, NAME_MAX), until: dayEnd(now) });

/** Why the room must not keep a value (the room's `validate`), or null when it can be a line. */
export function lineProblem(_id: string, v: unknown): string | null {
  if (!isObj(v) || typeof v.until !== "number" || !Number.isFinite(v.until)) return "not a line for today";
  return plain(v.text, LINE_MAX) ? null : "an empty line";
}

/** The entry as a line that counts at `now`, or null: someone else's id, bad data, or a day that is over. */
export function lineOf(e: LineEntry, now: number): ShownLine | null {
  if (!e.id || e.by !== e.id || lineProblem(e.id, e.value) !== null) return null;
  const v = e.value as TeamLine;
  // `at` is the Portal's clock; a write still on its way has only this computer's.
  const at = Number.isFinite(e.at) && e.at > 0 ? e.at : now;
  if (v.until <= now || v.until <= at || v.until - at > LONGEST_DAY_MS) return null;
  return { id: e.id, name: plain(v.name, NAME_MAX) || "A teammate", text: plain(v.text, LINE_MAX), at, pending: e.pending === true };
}

/** The lines that count now: mine apart, everyone else's with the latest first. */
export function linesNow(entries: readonly LineEntry[], me: string | undefined, now: number): { mine: ShownLine | null; others: ShownLine[] } {
  const all = entries.flatMap((e) => lineOf(e, now) ?? []);
  const others = all.filter((l) => l.id !== me).sort((a, b) => b.at - a.at || a.id.localeCompare(b.id));
  return { mine: all.find((l) => l.id === me) ?? null, others };
}

/** When a line was written, in words, or "" while it is new. A day is named when it is not the reader's today. */
export function whenWords(at: number, now: number): string {
  if (now - at < JUST_NOW_MS) return "";
  const d = new Date(at), clock = d.toLocaleTimeString(undefined, { hour: "numeric", minute: "2-digit" });
  return d.toDateString() === new Date(now).toDateString() ? clock : `${d.toLocaleDateString(undefined, { weekday: "short" })} ${clock}`;
}

// ---------------------------------------------------------------- what the team has together

/** `late`: who said in Schedule that they will be late, and for how long, as one line. */
export interface TogetherEvent { id: string; at: number; time: string; title: string; late?: string }
export interface Together { events: TogetherEvent[]; more: boolean }
const EVENTS_SHOWN = 3, LATE_SHOWN = 2;
/** The kinds Schedule shares today. A kind this page does not know may be somebody's own time, so it is left out. */
const SHARED_KINDS: ReadonlySet<unknown> = new Set([undefined, "meeting", "brainstorm", "build", "review"]);

export function localTime(v: unknown): number | null {
  const m = typeof v === "string" ? /^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2})/.exec(v) : null;
  return m ? new Date(Number(m[1]), Number(m[2]) - 1, Number(m[3]), Number(m[4]), Number(m[5])).getTime() : null;
}

/**
 * The shared events in an answer of `schedule.events.list.v1`, soonest first. An event only the person can see comes back `busy` and
 * with no id, and is dropped. When the person lets Chat read those in full, the whole answer is marked `private` and a private event
 * looks like any other: then nothing is taken from it.
 */
export function sharedEvents(out: unknown): { id: string; at: number; title: string; late?: string; waits?: number }[] {
  if (!isObj(out) || !Array.isArray(out.events) || out.private !== undefined || out.problem !== undefined) return [];
  return out.events.flatMap((e) => {
    if (!isObj(e) || typeof e.id !== "string" || !e.id || (e.busy !== undefined && e.busy !== false) || !SHARED_KINDS.has(e.kind)) return [];
    const at = localTime(e.start);
    return at === null ? [] : [{ id: e.id, at, title: plain(e.title, 160) || "An event", ...lateOf(e.answers) }];
  }).sort((a, b) => a.at - b.at || a.id.localeCompare(b.id));
}
/** Who is running late, as Schedule says it ("Ben, about 10 min"), and until how long after the start the longest of them is waited for. */
function lateOf(answers: unknown): { late: string; waits: number } | null {
  const said = !isObj(answers) || !Array.isArray(answers.late) ? [] : answers.late.flatMap((w) => {
    const m = /, about (\d{1,3}) min$/.exec(plain(w, 100));
    return m ? [{ words: plain(w, 100), waits: Number(m[1]) * 60_000 }] : [];
  });
  if (!said.length) return null;
  const more = said.length - LATE_SHOWN;
  return { late: `Late: ${said.slice(0, LATE_SHOWN).map((s) => s.words).join("; ")}${more > 0 ? `; ${more} more` : ""}`, waits: Math.max(...said.map((s) => s.waits)) };
}
/** Today's shared events that have not started, and one that has while somebody on it is still on their way. */
export function togetherToday(out: unknown, now: number): Together {
  const end = dayEnd(now), events = sharedEvents(out).filter((e) => e.at + (e.waits ?? 0) > now && e.at < end);
  return { events: events.slice(0, EVENTS_SHOWN).map(({ waits: _, ...e }) => ({ ...e, time: new Date(e.at).toLocaleTimeString(undefined, { hour: "numeric", minute: "2-digit" }) })), more: events.length > EVENTS_SHOWN };
}
