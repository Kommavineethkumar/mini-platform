// What a day leaves for a check-in, from Schedule, Focus and Notes: finished and coming meetings, time focused by title, and
// to-dos ticked off or due. Pure: service.ts asks the other apps, App.tsx draws the list, and nothing is picked for the person.
//
// A check-in in a project is read by other people, so only what a line needs is kept: an event's title and time, never who was
// there, its notes or its link. An event Schedule gives out as busy only is left out and not counted anywhere, and in a team
// workspace so is every event only the person can see, whatever they let Schedule tell. In the person's own workspace, where a
// check-in stays on this device, those are named. Every answer is checked before it is used.
import type { Candidate } from "./core";
import { dateWords, dayWords, localDay } from "./days";

const DAY = 86_400_000;
/** The furthest back meetings and focus blocks are looked for. */
export const BACK_DAYS = 3;
/** Ticked to-dos go back to the last check-in, and no further than this. */
const TICKED_DAYS = 14;
const MOST = 10, NEXT_DAY_MOST = 3;

const rec = (v: unknown): Record<string, unknown> | null => (v && typeof v === "object" && !Array.isArray(v) ? (v as Record<string, unknown>) : null);
const line = (v: unknown, max = 140): string => {
  const t = typeof v === "string" ? v.replace(/\s+/g, " ").trim() : "";
  return t.length > max ? `${t.slice(0, max - 1).replace(/[\uD800-\uDBFF]$/, "")}…` : t;
};
const same = (title: string): string => title.toLocaleLowerCase();
const midnight = (at: number, days = 0): number => { const d = new Date(at); return new Date(d.getFullYear(), d.getMonth(), d.getDate() + days).getTime(); };
const pad = (n: number): string => String(n).padStart(2, "0");
/** A local day as YYYY-MM-DD. */
export const dayKey = (at: number): string => { const d = new Date(at); return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`; };

/** From when a finished meeting or block counts: after the last check-in when that was before today, else all of today; at most three days back. */
export function sinceWhen(last: number | null, now: number): number {
  const today = midnight(now);
  return last === null || last >= today ? today : Math.max(last, midnight(now, -BACK_DAYS));
}
/** From when a ticked to-do counts: the last check-in itself, or today when there is none. */
export const tickedSince = (last: number | null, now: number): number =>
  last === null || last > now ? midnight(now) : Math.max(last, now - TICKED_DAYS * DAY);

/** The days off where the person is, 1 for Monday to 7 for Sunday. */
function daysOff(): number[] {
  try {
    const locale = new Intl.Locale(new Intl.DateTimeFormat().resolvedOptions().locale) as Intl.Locale & { weekInfo?: { weekend?: number[] }; getWeekInfo?(): { weekend?: number[] } };
    const off = (locale.getWeekInfo?.() ?? locale.weekInfo)?.weekend;
    if (Array.isArray(off) && off.length < 7) return off;
  } catch { /* an engine without it: Saturday and Sunday */ }
  return [6, 7];
}
/** The start of the next day that is not a day off. */
export function nextWorkingDay(now: number, off: readonly number[] = daysOff()): number {
  let day = midnight(now, 1);
  for (let i = 0; i < 6 && off.includes(new Date(day).getDay() || 7); i++) day = midnight(day, 1);
  return day;
}

/** The days to ask Schedule for, both included. */
export const meetingDays = (last: number | null, now: number): { from: string; to: string } =>
  ({ from: dayKey(sinceWhen(last, now)), to: dayKey(nextWorkingDay(now)) });

// ------------------------------------------------------------------ meetings

/** Local wall time as Schedule writes it, `YYYY-MM-DDTHH:mm`. */
function wallTime(v: unknown): number | null {
  const m = typeof v === "string" ? /^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2})/.exec(v) : null;
  if (!m) return null;
  const [y = 0, mo = 1, d = 1, h = 0, min = 0] = m.slice(1).map(Number);
  const at = new Date(y, mo - 1, d, h, min).getTime();
  return Number.isFinite(at) ? at : null;
}
const clock = (at: number): string => new Date(at).toLocaleTimeString(undefined, { hour: "numeric", minute: "2-digit" }).replace(/\s+/g, " ");
const listed = (words: string[]): string => (words.length < 2 ? words.join("") : `${words.slice(0, -1).join(", ")} and ${words.at(-1)}`);
const capital = (s: string): string => s.replace(/^\p{Ll}/u, c => c.toLocaleUpperCase());
/** What Schedule calls an event it holds back, and one that has no title. */
const NO_TITLE = new Set(["a private event", "an event"]);

interface Meeting { title: string; start: number; end: number }

/**
 * The person's meetings as lines: finished ones as "Met: Design review", the rest of today's as "Design review at 11:00", and the
 * first of the next working day's with its day. One title is one line. `shared`: a team workspace, where only events Schedule says
 * are this person's own count. Null when the answer is not one that can be used.
 */
export function meetingCandidates(out: unknown, { now, last, shared, off }: { now: number; last: number | null; shared: boolean; off?: readonly number[] }): Candidate[] | null {
  const answer = rec(out);
  if (!answer || !Array.isArray(answer.events) || typeof answer.problem === "string" || (shared && answer.own !== true)) return null;
  const since = sinceWhen(last, now), tomorrow = midnight(now, 1), next = nextWorkingDay(now, off), after = midnight(next, 1);
  const meetings = answer.events.flatMap((x): Meeting[] => {
    const e = rec(x), title = line(e?.title, 120), start = wallTime(e?.start), end = wallTime(e?.end);
    if (!e || e.busy === true || (shared && e.private === true) || !title || NO_TITLE.has(same(title)) || start === null || end === null || end <= start) return [];
    return [{ title, start, end }];
  }).sort((a, b) => a.start - b.start);
  const fold = (list: Meeting[]): Meeting[][] => {
    const by = new Map<string, Meeting[]>();
    for (const m of list) by.set(same(m.title), [...(by.get(same(m.title)) ?? []), m]);
    return [...by.values()];
  };
  const met = fold(meetings.filter(m => m.end <= now && m.end > since)).slice(-MOST);
  const today = fold(meetings.filter(m => m.end > now && m.start < tomorrow)).slice(0, MOST);
  const named = new Set(today.flatMap(([m]) => (m ? [same(m.title)] : [])));
  const later = fold(meetings.filter(m => m.start >= next && m.start < after)).filter(([m]) => m && !named.has(same(m.title))).slice(0, NEXT_DAY_MOST);
  const nextDay = next === tomorrow ? "tomorrow" : `on ${new Date(next).toLocaleDateString(undefined, { weekday: "long" })}`;
  /** Something that runs over a day or more, or began on an earlier day, has no hour worth saying. */
  const hours = (list: Meeting[], from: number): string => (list.some(m => m.start < from || m.end - m.start >= DAY) ? "" : ` at ${listed(list.map(m => clock(m.start)))}`);
  const row = (kind: string, [m]: Meeting[], bucket: Candidate["bucket"], title: string, detail?: string): Candidate[] =>
    m ? [{ key: `schedule:${kind}:${same(m.title)}`, source: "schedule", bucket, title, detail }] : [];
  return [
    ...met.flatMap(list => row("met", list, "done", `Met: ${list[0]?.title}`, list.length > 1 ? `${list.length} times` : list[0] && whenWords(list[0].end, now))),
    ...today.flatMap(list => row("today", list, "today", `${list[0]?.title}${hours(list, midnight(now))}`, (list[0]?.start ?? 0) > now ? "Later today" : "On now")),
    ...later.flatMap(list => row("next", list, "today", `${list[0]?.title} ${nextDay}${hours(list, next)}`, "Next working day")),
  ];
}
function whenWords(at: number, now: number): string {
  const ago = localDay(now) - localDay(at);
  return ago === 0 ? "Today" : ago === 1 ? "Yesterday" : capital(new Date(at).toLocaleDateString(undefined, { weekday: "long" }));
}

// ------------------------------------------------------------------ time focused

/** "45 min", "1 h 40 min", "2 h". */
export function lengthWords(minutes: number): string {
  const all = Math.round(minutes), h = Math.floor(all / 60), m = all % 60;
  return [h && `${h} h`, (m || !h) && `${m} min`].filter(Boolean).join(" ");
}

/** Focus blocks since the last check-in, one line for each title with the time put together: "Launch plan, 1 h 40 min focused". */
export function focusCandidates(out: unknown, last: number | null = null, now = Date.now()): Candidate[] | null {
  const digests = rec(out)?.digests;
  if (!Array.isArray(digests)) return null;
  const by = new Map<string, { title: string; minutes: number; blocks: number; first: number }>();
  for (const x of digests) {
    const d = rec(x), title = line(d?.title);
    if (!d || typeof d.id !== "string" || !d.id || !title) continue;
    const ended = typeof d.completedAt === "string" ? Date.parse(d.completedAt) : NaN;
    if (last !== null && ended <= last) continue; // told in that check-in, or left out of it
    const had = by.get(same(title)) ?? { title, minutes: 0, blocks: 0, first: now };
    const spent = typeof d.focusedMin === "number" && Number.isFinite(d.focusedMin) ? Math.max(0, d.focusedMin) : 0;
    by.set(same(title), { title: had.title, minutes: had.minutes + spent, blocks: had.blocks + 1, first: Math.min(had.first, Number.isFinite(ended) ? ended : now) });
  }
  return [...by].slice(0, MOST).map(([key, f]) => ({
    key: `focus:${key}`, source: "focus", bucket: "done", detail: `${f.blocks === 1 ? "1 focus block" : `${f.blocks} focus blocks`}${localDay(f.first) === localDay(now) ? "" : f.blocks === 1 ? `, ${dayWords(f.first, now)}` : `, since ${dayWords(f.first, now)}`}`,
    title: Math.round(f.minutes) > 0 ? `${f.title}, ${lengthWords(f.minutes)} focused` : f.title,
  }));
}

// ------------------------------------------------------------------ to-dos

function todos(out: unknown): { note: string; noteId: string; text: string; due: string }[] | null {
  const list = rec(out)?.todos;
  if (!Array.isArray(list)) return null;
  const seen = new Set<string>();
  return list.flatMap(x => {
    const t = rec(x), text = line(t?.text), noteId = line(t?.noteId);
    if (!t || !text || !noteId || seen.has(same(text))) return [];
    seen.add(same(text));
    return [{ text, noteId, note: line(t.note, 60), due: typeof t.due === "string" && /^\d{4}-\d{2}-\d{2}$/.test(t.due) ? t.due : "" }];
  });
}
const from = (note: string): string => (note ? `from “${note}”` : "from Notes");

/** To-dos ticked off in Notes (`notes.todos.ticked.v1`), under Done. */
export const tickedCandidates = (out: unknown): Candidate[] | null =>
  todos(out)?.slice(0, MOST).map(t => ({ key: `todo:done:${t.noteId}:${same(t.text)}`, source: "notes", bucket: "done", title: t.text, detail: `Ticked, ${from(t.note)}` })) ?? null;

/** Open to-dos in Notes dated today or before (`notes.todos.dated.v1`), under Today: today's first, then the latest dates. */
export function dueCandidates(out: unknown, now: number): Candidate[] | null {
  const today = dayKey(now);
  return todos(out)?.filter(t => t.due && t.due <= today).sort((a, b) => b.due.localeCompare(a.due)).slice(0, MOST).map(t => {
    const [y = 0, m = 1, d = 1] = t.due.split("-").map(Number);
    const when = t.due === today ? "Due today" : `Was due ${dateWords(new Date(y, m - 1, d, 12).getTime(), now)}`;
    return { key: `todo:due:${t.noteId}:${same(t.text)}`, source: "notes" as const, bucket: "today" as const, title: t.text, detail: `${when}, ${from(t.note)}` };
  }) ?? null;
}
