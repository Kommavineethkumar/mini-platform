// A notice for everyone: a few words one person puts at the top of the Dashboard of everyone in a team workspace, until a day they
// choose. Pure: what is in the shared room, which of it counts now, the days to choose from and the words. noticesState.ts holds
// the room; ui/Notices.tsx and ui/NoticeDialog.tsx draw it.
//
// Two kinds of entry, each only its own writer's. Whose it is comes from `by`, which the Portal records: an entry whose id does
// not end in its `by` is nobody's and is left out, so nobody can change a notice, or say Got it, for someone else.
//   notice.<key>.<writer>  the words, until when, and `rev`: one more each time the words or the link change.
//   seen.<key>.<person>    that person's Got it, for one writer and one `rev`. A changed notice asks for it anew.
// Hiding a notice without telling is not in the room at all: it is kept in the person's own storage.
import { targetOf, dayWords, type RoomEntry } from "./teamLinks";
import { plain } from "./teamToday";

export const NOTICES_ROOM = "notices";
/** The notices as this computer last saw them, in `storage.kv` (per workspace). */
export const NOTICES_LAST_KEY = "dashboard.notices.last";
/** What this person hid, in `storage.kv` (per workspace). Never in the room. */
export const NOTICES_HIDDEN_KEY = "dashboard.notices.hidden";
export const TEXT_MAX = 200;
/** The furthest day a notice can stay up to, counted from today. */
export const DAYS_MAX = 30;
/** Up in a workspace at once, and from one person. */
export const UP_MAX = 3, MINE_MAX = 2;
/** Shown at most: a few more than may be put up, for notices put up at the same moment. */
const SHOWN_MAX = 6;
const NAME_MAX = 64, DAY_MS = 24 * 3_600_000;
/** The days, today's rest, the hour a clock change adds, and a little for clocks that disagree. */
const LONGEST_MS = (DAYS_MAX + 1) * DAY_MS + 2 * 3_600_000;
/** A Got it stays this long after its notice is gone, in case the notice is put back. */
const LEFT_MS = DAY_MS;

/** `name`: how the writer is called, as they were when they wrote it. Who they are is only ever `by`. */
export interface NoticeValue { text: string; name: string; until: number; rev: number; url?: string }
export interface SeenValue { to: string; rev: number; name: string }
export type NoticesValue = NoticeValue | SeenValue;
interface Who { by: string; name: string; at: number }
export interface Notice extends Who {
  key: string; /** Its entry's id. */ id: string; text: string; url?: string; until: number; rev: number; seq: number; pending: boolean;
  /** Who pressed Got it for the notice as it is now, the first one first. */
  seen: (Who & { pending: boolean })[];
}

const isObj = (v: unknown): v is Record<string, unknown> => typeof v === "object" && v !== null && !Array.isArray(v);
const ID = /^(notice|seen)\.([A-Za-z0-9][A-Za-z0-9_-]{0,99})\.(.+)$/s;
const split = (id: string) => { const m = ID.exec(id); return m ? { kind: m[1], key: m[2] as string, whose: m[3] as string } : null; };
export const noticeId = (key: string, writer: string) => `notice.${key}.${writer}`;
export const seenId = (key: string, person: string) => `seen.${key}.${person}`;
/** One notice in one wording: what a person folds away. */
export const foldKey = (n: Pick<Notice, "key" | "by" | "rev">) => `${n.key}.${n.rev}.${n.by}`;

export const newNotice = (v: { text: string; until: number; rev: number; url?: string }, name: string): NoticeValue =>
  ({ text: plain(v.text, TEXT_MAX), name: plain(name, NAME_MAX), until: v.until, rev: v.rev, ...(v.url ? { url: v.url } : {}) });
export const newSeen = (n: Notice, name: string): SeenValue => ({ to: n.by, rev: n.rev, name: plain(name, NAME_MAX) });

/** Why the room must not keep a value (the room's `validate`), or null when it may. */
export function noticesProblem(id: string, v: unknown): string | null {
  const kind = split(id)?.kind;
  if (!kind || !isObj(v)) return "not a notice";
  if (typeof v.rev !== "number" || !Number.isSafeInteger(v.rev) || v.rev < 1) return "no version";
  if (kind === "seen") return typeof v.to === "string" && v.to ? null : "for nobody";
  if (typeof v.until !== "number" || !Number.isFinite(v.until)) return "no last day";
  if (v.url !== undefined && !targetOf({ url: v.url })?.url) return "not an address";
  return plain(v.text, TEXT_MAX) ? null : "no words";
}

const own = (e: RoomEntry) => { const p = noticesProblem(e.id, e.value) === null ? split(e.id) : null; return p && p.whose === e.by ? p : null; };

/** The notices that are up at `now`, the latest first. */
export function noticesNow(entries: readonly RoomEntry[], now: number): Notice[] {
  const up: Notice[] = [], seen: { key: string; v: SeenValue; who: Notice["seen"][number] }[] = [];
  for (const e of entries) {
    const p = own(e);
    if (!p) continue;
    // `at` is the Portal's clock; a write still on its way has only this computer's.
    const at = Number.isFinite(e.at) && e.at > 0 ? e.at : now, name = plain((e.value as { name?: unknown }).name, NAME_MAX);
    if (p.kind === "seen") { seen.push({ key: p.key, v: e.value as SeenValue, who: { by: e.by, name, at, pending: e.pending === true } }); continue; }
    const v = e.value as NoticeValue;
    if (v.until <= now || v.until <= at || v.until - at > LONGEST_MS) continue;
    up.push({ key: p.key, id: e.id, by: e.by, name, at, text: plain(v.text, TEXT_MAX), ...(v.url ? { url: v.url } : {}), until: v.until, rev: v.rev, seq: e.seq, pending: e.pending === true, seen: [] });
  }
  for (const n of up) n.seen = seen.filter((s) => s.key === n.key && s.v.to === n.by && s.v.rev === n.rev && s.who.by !== n.by).map((s) => s.who).sort((a, b) => a.at - b.at || (a.by < b.by ? -1 : 1));
  return up.sort((a, b) => b.at - a.at || (a.id < b.id ? -1 : 1)).slice(0, SHOWN_MAX);
}

/** This person's own entries that nothing needs any more: notices that are over, and a Got it whose notice has been gone for a day. */
export function overOf(entries: readonly RoomEntry[], me: string, now: number): RoomEntry[] {
  const up = new Set(noticesNow(entries, now).map((n) => `${n.key}.${n.by}`));
  return entries.filter((e) => {
    const p = e.by === me && !e.pending ? own(e) : null;
    if (!p) return false;
    return p.kind === "notice" ? (e.value as NoticeValue).until <= now : !up.has(`${p.key}.${(e.value as SeenValue).to}`) && now - e.at > LEFT_MS;
  }).slice(0, 40);
}

/** Why this person can't put up one more now, or null. */
export function noRoomFor(list: readonly Notice[], me: string | undefined): string | null {
  if (list.filter((n) => n.by === me).length >= MINE_MAX) return `You have ${MINE_MAX} notices up. Take one down to put up another.`;
  return list.length >= UP_MAX ? `${list.length} notices are up already. You can put up another once one of them ends or is taken down.` : null;
}

// ---------------------------------------------------------------- until when

export type Until = "today" | "tomorrow" | "week" | "day";
/** The end of the day `days` after today, by this computer's calendar (a clock change makes a day 23 or 25 hours long). */
export function endOfDay(now: number, days = 0): number { const d = new Date(now); return new Date(d.getFullYear(), d.getMonth(), d.getDate() + days + 1).getTime(); }
const two = (n: number) => String(n).padStart(2, "0");
/** A day as a date box writes it. */
export function dayValue(at: number): string { const d = new Date(at); return `${d.getFullYear()}-${two(d.getMonth() + 1)}-${two(d.getDate())}`; }

/** The moment a choice means, or null for a day that is not one, is over or is too far. */
export function untilOf(choice: Until, day: string, now: number): number | null {
  if (choice !== "day") return endOfDay(now, choice === "today" ? 0 : choice === "tomorrow" ? 1 : 7);
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(day);
  if (!m) return null;
  const at = new Date(Number(m[1]), Number(m[2]) - 1, Number(m[3]) + 1).getTime();
  return dayValue(at - 1) === day && at > now && at <= endOfDay(now, DAYS_MAX) ? at : null;
}

const longDay = (at: number) => new Date(at).toLocaleDateString(undefined, { weekday: "long", day: "numeric", month: "long" });
export const untilChoices = (now: number): { value: Until; label: string }[] => [
  { value: "today", label: "The end of today" },
  { value: "tomorrow", label: `Tomorrow, ${longDay(endOfDay(now, 1) - 1)}` },
  { value: "week", label: `A week, ${longDay(endOfDay(now, 7) - 1)}` },
  { value: "day", label: "Another day" },
];

// ---------------------------------------------------------------- words

/** "the end of tomorrow", for whoever reads it: the writer's midnight can be the middle of the reader's day, and then the time is said. */
export function endWords(until: number, now: number): string {
  const d = new Date(until), whole = d.getHours() === 0 && d.getMinutes() === 0, last = whole ? until - 1 : until;
  const day = dayValue(last), name = day === dayValue(now) ? "today" : day === dayValue(endOfDay(now, 1) - 1) ? "tomorrow"
    : last < endOfDay(now, 6) ? new Date(last).toLocaleDateString(undefined, { weekday: "long" }) : new Date(last).toLocaleDateString(undefined, { day: "numeric", month: "long" });
  return whole ? `the end of ${name}` : `${name} at ${d.toLocaleTimeString(undefined, { hour: "numeric", minute: "2-digit" })}`;
}
/** How long it stays. */
export const untilWords = (until: number, now: number): string => `Shown until ${endWords(until, now)}.`;

export const nameOf = (w: Pick<Who, "name">) => w.name || "A teammate";
/** Who put it up, and when. Whose it is comes from `by`, the name is what they go by. */
export function byWords(n: Notice, me: string | undefined, now: number): { who: string; did: string } {
  const when = dayWords(n.at, now);
  return { who: n.by === me ? "You" : nameOf(n), did: `${n.rev > 1 ? "changed this" : "put this up"}${when ? ` ${when}` : ""}.` };
}
