// "In focus now": who in this team workspace or project is in a focus block, and until when. The rules, without a page or a room.
//
// What is shared: one entry in the team room "in-focus" for each person who chose to share, under their own user id: their name,
// the end of the block that runs, and `from`, a random tag that only tells a person's own computers apart. Never what the block is
// about, when it began, or that one is paused or was stopped: those simply have no entry.
// Whose an entry is comes from the `by` the Portal recorded, never from what is written in it.
//
// The page writes it, since a worker cannot open a room, and it writes while Focus is open (on screen or put aside by Mini). With
// Focus closed nothing is written: a block started from the menu bar is not shown to anyone, and one stopped from there stays in the
// room until the end it was given or until Focus is next open. Nobody shows an entry past its end.
//
// The choice is kept on this computer, for each place (a workspace, or a project in it): switching it on in one project shows
// nothing to the people of another.
import { BLOCK_MAX } from "./moreTime";

export const ROOM = "in-focus";
const MINUTE = 60_000;
/** The shortest block Focus starts; with less left than this there is nothing to join. */
export const JOIN_MIN = 15;
/** An end further away than this is no focus block. An hour over the longest block, for a computer whose clock is off. */
const FARTHEST = (BLOCK_MAX + 60) * MINUTE;
const NAME_MAX = 200;
const TAG = /^[a-z0-9]{1,24}$/;

/** What one person shares. */
export interface Spot { name: string; until: number; from: string }
export interface SpotEntry { id: string; by: string; value: Spot }

const isObj = (v: unknown): v is Record<string, unknown> => typeof v === "object" && v !== null && !Array.isArray(v);

/** For the room: why a value is not a person's entry, or null. */
export function spotProblem(_id: string, value: unknown): string | null {
  if (!isObj(value)) return "not an entry";
  if (typeof value.name !== "string" || value.name.length > NAME_MAX) return "name";
  if (typeof value.until !== "number" || !Number.isSafeInteger(value.until) || value.until <= 0) return "until";
  if (typeof value.from !== "string" || !TAG.test(value.from)) return "from";
  return null;
}

// ---------------------------------------------------------------- the choice, kept on this computer

export interface Sharing { /** This computer's tag, "" until something was shared from it. */ from: string; /** The scope keys it is on in. */ places: readonly string[] }
const NOTHING: Sharing = { from: "", places: [] };
const PLACES_MAX = 100;

export function parseSharing(stored: unknown): Sharing {
  if (!isObj(stored) || typeof stored.from !== "string" || !TAG.test(stored.from)) return NOTHING;
  return { from: stored.from, places: Array.isArray(stored.places) ? stored.places.filter((p): p is string => typeof p === "string") : [] };
}
export const SHARING = { key: "focus.inFocus", parse: parseSharing, pack: (s: Sharing): unknown => s };

/** The choice for one place, changed. The same value back when it was so already. */
export function shareIn(s: Sharing, place: string, on: boolean, tag: string): Sharing {
  if (s.places.includes(place) === on) return s;
  const others = s.places.filter((p) => p !== place);
  return { from: s.from || tag, places: on ? [...others, place].slice(-PLACES_MAX) : others };
}

// ---------------------------------------------------------------- what to write

/** When the stored block ends, while it runs; null for none, a paused one or one that is over. */
export function runningUntil(session: unknown, now: number): number | null {
  if (!isObj(session) || session.status !== "active" || typeof session.endsAt !== "string") return null;
  const end = Date.parse(session.endsAt);
  return Number.isFinite(end) && end > now ? end : null;
}

/**
 * What this computer should do to the person's own entry: write it, take it away, or nothing (null). The answer comes from what
 * is stored alone, so two windows reach the same one and neither undoes the other. A second computer's entry is left alone while
 * it ends later: the person is in focus until the later of the two.
 */
export function nextSpot(o: { sharing: Sharing; place: string; until: number | null; name: string; mine: Spot | undefined; now: number }): Spot | "remove" | null {
  const { sharing, mine, until } = o;
  const here = !!mine && mine.from === sharing.from, over = !!mine && mine.until <= o.now;
  if (!sharing.places.includes(o.place)) return here ? "remove" : null;
  if (until === null) return here || over ? "remove" : null;
  if (mine && !here && !over && mine.until >= until) return null;
  const name = o.name.slice(0, NAME_MAX);
  if (mine && here && mine.until === until && mine.name === name) return null;
  return { name, until, from: sharing.from };
}

// ---------------------------------------------------------------- what everyone sees

/** People whose blocks end in the same minute: one line, "Asha and Ben until 14:30". */
export interface FocusRow {
  key: string;
  until: number;
  /** The person looking is one of them. */
  me: boolean;
  /** The others, by name. */
  others: { id: string; name: string }[];
  names: string[];
  /** How long a block started now runs to end in the same minute; null when too little time is left, or nobody else is there. */
  join: number | null;
}

const minute = (ms: number) => Math.floor(ms / MINUTE);
// Characters that steer the direction of the text round them, and control characters: a name may not turn the line about.
const STEER = /[\p{Cc}\u200E\u200F\u202A-\u202E\u2066-\u2069]/gu;
export const cleanName = (name: string): string => name.replace(STEER, " ").replace(/\s+/g, " ").trim() || "Someone";

const current = (entries: readonly SpotEntry[], now: number) => entries.filter((e) => e.id === e.by && e.value.until > now && e.value.until - now <= FARTHEST);

export function focusRows(entries: readonly SpotEntry[], me: string | undefined, now: number): FocusRow[] {
  const rows = new Map<number, FocusRow>();
  for (const e of current(entries, now)) {
    const at = minute(e.value.until);
    const row = rows.get(at) ?? { key: String(at), until: at * MINUTE, me: false, others: [], names: [], join: null };
    if (e.by === me) row.me = true; else row.others.push({ id: e.by, name: cleanName(e.value.name) });
    rows.set(at, row);
  }
  for (const [at, row] of rows) {
    row.others.sort((a, b) => a.name.localeCompare(b.name) || a.id.localeCompare(b.id));
    row.names = row.others.map((o) => o.name);
    const left = at - minute(now);
    if (row.names.length && left >= JOIN_MIN && left <= BLOCK_MAX) row.join = left;
  }
  return [...rows.values()].sort((a, b) => a.until - b.until);
}

/** When the lines next change by themselves: a block ends, or too little of it is left to join. Null when nothing is due. */
export function nextChange(entries: readonly SpotEntry[], now: number): number | null {
  const due = current(entries, now).flatMap((e) => [e.value.until, (minute(e.value.until) - JOIN_MIN + 1) * MINUTE]).filter((t) => t > now);
  return due.length ? Math.min(...due) : null;
}

/** A line's people in order, with the words between them: "You", " and ", "Asha". Past three, "and 4 others". */
export function people(row: Pick<FocusRow, "me" | "names">): { text: string; name?: boolean }[] {
  const all = [...(row.me ? [{ text: "You" }] : []), ...row.names.map((text) => ({ text, name: true }))];
  const shown = all.length > 3 ? all.slice(0, 2) : all, more = all.length - shown.length;
  const parts = more ? [...shown, { text: `${more} others` }] : shown;
  return parts.flatMap((p, i) => (i === 0 ? [p] : [{ text: i === parts.length - 1 ? " and " : ", " }, p]));
}
/** Several lines as one, for someone in a block of their own: "You and 4 others". */
export const everyone = (rows: readonly FocusRow[]): Pick<FocusRow, "me" | "names"> => ({ me: rows.some((r) => r.me), names: rows.flatMap((r) => r.names) });
export const peopleWords = (row: Pick<FocusRow, "me" | "names">): string => people(row).map((p) => p.text).join("");
