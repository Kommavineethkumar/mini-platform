// One person's own story in the calendar: what they finished, week by week, and what was in the way, how long it stood and when it
// cleared. Pure: CalendarSide.tsx draws it.
//
// It knows only the check-ins that are loaded and says so. Two blockers are the same when their words are (standing.ts goes by the
// same rule). One cleared when its writer took it off the shared list (openBlockers.ts), or by their next check-in without it.
// It tells what happened and counts nothing against anybody: no total of days, no rate, no comparison.
import { parseCheckin, sameWords } from "./checkinBody";
import type { Update } from "./core";
import { dayIn, mondayOf } from "./calendar";
import { clearedId, wayKey, type RoomEntry } from "./openBlockers";

export interface Finished { text: string; update: string }
export interface DoneWeek { monday: string; lines: Finished[] }
export interface Stood {
  words: string; text: string;
  /** Check-ins it was in, the first and the last of them. */
  times: number; since: number; last: number;
  /** The check-in to open for it: the last it was in. */
  update: string;
  /** Cleared, came back and so on: how many times it came back. */
  again: number;
  /** `said`: its writer took it off the list. Else it was gone from the check-in of that moment. Null while it still stands. */
  cleared: { at: number; said: boolean } | null;
}
export interface Story { count: number; since: number; weeks: DoneWeek[]; stood: Stood[]; /** Written in a single check-in and gone by the next. */ once: Stood[] }

/** `posts`: one person's, oldest first. */
export function storyOf(who: string, posts: readonly Update[], zone: string, entries: readonly RoomEntry[] = []): Story {
  const weeks = new Map<string, Finished[]>(), stood = new Map<string, Stood & { open: boolean }>(), byId = new Map(entries.map(e => [e.id, e]));
  let read = 0, since = Infinity;
  for (const u of posts) {
    const parts = parseCheckin(u.body);
    if (!parts) continue;
    read++; since = Math.min(since, u.createdAt);
    if (parts.done.length) {
      const monday = mondayOf(dayIn(u.createdAt, zone)), lines = weeks.get(monday) ?? [];
      // The same line in two check-ins of one week is one thing finished.
      const has = new Set(lines.map(l => sameWords(l.text)));
      weeks.set(monday, [...parts.done.filter(d => !has.has(sameWords(d.text))).map(d => ({ text: d.text, update: u.id })), ...lines]);
    }
    const now = new Map(parts.blockers.map(b => [sameWords(b.text), b.text]));
    for (const s of stood.values()) if (s.open && !now.has(s.words)) { s.open = false; s.cleared = { at: u.createdAt, said: false }; }
    for (const [words, text] of now) {
      const s = stood.get(words);
      if (!s) stood.set(words, { words, text, times: 1, since: u.createdAt, last: u.createdAt, update: u.id, again: 0, cleared: null, open: true });
      else Object.assign(s, { text, times: s.times + 1, last: u.createdAt, update: u.id, again: s.again + (s.open ? 0 : 1), cleared: null, open: true });
    }
  }
  const all = [...stood.values()].map(({ open: _, ...s }): Stood => {
    const e = byId.get(clearedId(wayKey(who, s.words)));
    // Taken off the list after it was last written, and before a check-in was seen without it.
    return e?.value.kind === "cleared" && e.by === who && e.at >= s.last && (!s.cleared || e.at < s.cleared.at) ? { ...s, cleared: { at: e.at, said: true } } : s;
  });
  const order = (a: Stood, b: Stood) => Number(!!a.cleared) - Number(!!b.cleared) || b.last - a.last || a.text.localeCompare(b.text);
  return {
    count: read, since, weeks: [...weeks].map(([monday, lines]) => ({ monday, lines })).sort((a, b) => b.monday.localeCompare(a.monday)),
    stood: all.filter(s => s.times > 1 || !s.cleared).sort(order), once: all.filter(s => s.times === 1 && s.cleared).sort(order),
  };
}

/** "In 3 check-ins, since 8 Dec. Cleared by 16 Dec." `date` writes a moment as a day. */
export function stoodWords(s: Stood, date: (at: number) => string): string {
  const from = date(s.since), to = date(s.last);
  const long = s.times === 1 ? `In the check-in of ${from}` : from === to ? `In ${s.times} check-ins on ${from}` : `In ${s.times} check-ins, from ${from} to ${to}`;
  const again = s.again === 1 ? ", and it came back once" : s.again ? `, and it came back ${s.again} times` : "";
  return `${long}${again}. ${s.cleared ? `Cleared ${s.cleared.said ? "on" : "by"} ${date(s.cleared.at)}.` : "Still there in the latest one."}`;
}
