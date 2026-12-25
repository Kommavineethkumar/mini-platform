// The days people say they are away, from Schedule, for what this app would otherwise wait for: a check-in day, a turn in the round,
// an answer about a blocker. Pure: useDaysAway.ts asks Schedule for the page, and worker.ts for the reminder and the widget.
//
// Only `away` of Schedule's answer is read, which holds what people chose to share with everyone here, and never an event: what is
// Only me on somebody's schedule says nothing. It is read for this person and never written to a room.
//
// Schedule gives a name and no id. So a name counts only while it can mean one person: the people of the project are known, one
// of them is called that, and nobody else here is. Two stretches of one name that share a day are two people. In every other case
// nothing is said, and everything waits as it would without Schedule.
import type { Update } from "./core";
import { isCapped } from "./checkinBody";
import { dayStart, dayString, plusDays } from "./days";
import { backAfter, backWords, isDay, type Away } from "./handover";
import { listNames, written, type Person } from "./round";
import type { Member } from "./whosin";

/** What Schedule is asked for: a week behind, for whoever has just come back, and what is ahead. It gives 31 days at most. */
export const daysAsked = (today: string): { from: string; to: string; limit: number } => ({ from: plusDays(today, -7), to: plusDays(today, 23), limit: 1 });

const NAME_MAX = 80, MOST = 200;
const plain = (v: unknown): string => typeof v === "string" ? v.replace(/[\p{Cc}\s]+/gu, " ").trim().slice(0, NAME_MAX) : "";
const nameKey = (name: string): string => plain(name).normalize("NFKC").toLocaleLowerCase();

/** One stretch as Schedule says it. `cover`: a name, or nothing. */
export interface Said extends Away { name: string; cover: string; yours: boolean }
/** Everything the answer says of who is away. An older Schedule, a refusal and what does not fit say nothing. */
export function readSaid(out: unknown): Said[] {
  const a = out && typeof out === "object" ? out as Record<string, unknown> : null;
  if (!a || !Array.isArray(a.away) || a.problem !== undefined) return [];
  return a.away.slice(0, MOST).flatMap((x: unknown): Said[] => {
    const s = (x && typeof x === "object" ? x : {}) as Record<string, unknown>, name = plain(s.person);
    return !name || !isDay(s.from) || !isDay(s.to) || s.to < s.from ? [] : [{ name, from: s.from, end: plusDays(s.to, 1), cover: plain(s.cover), yours: s.yours === true }];
  });
}

/** `back`: the first day they are here again. `cover`: who they said covers, when that can only be one person here. */
export interface Off { back: string; cover?: Person }
export interface DaysAway {
  /** Whether somebody is away on a day, "YYYY-MM-DD". */
  on(id: string, day: string): Off | undefined;
  /** The days away this person has just come back from, within the last week. */
  before(id: string, today: string): Away | undefined;
  /** Somebody is about to be asked, so it matters now. */
  want?(): void;
}
export const NOBODY_AWAY: DaysAway = { on: () => undefined, before: () => undefined };

/** `people`: who can add to the project; nothing is said of the others' names while they are not known. `feed`: whoever wrote here may share a name with one of them. */
export function daysAway(said: readonly Said[], people: readonly Member[] | null | undefined, feed: readonly Update[], me: string): DaysAway {
  if (!said.length) return NOBODY_AWAY;
  const called = new Map<string, Map<string, string>>();
  for (const { id, name } of [...written(feed, -Infinity).map(u => ({ id: u.who, name: u.author?.name ?? "" })), ...(people ?? [])]) {
    const key = nameKey(name);
    if (key) called.set(key, (called.get(key) ?? new Map()).set(id, plain(name)));
  }
  const only = (name: string): Person | undefined => {
    const [one, two] = called.get(nameKey(name)) ?? [];
    return one && !two && people?.some(p => p.id === one[0]) ? { id: one[0], name: one[1] } : undefined;
  };
  const stretches = (id: string): Said[] => {
    // Schedule does not always know who asks, and gives this person's days under their name then.
    const own = id === me ? said.filter(s => s.yours) : [];
    const list = (own.length ? own : said.filter(s => !s.yours && only(s.name)?.id === id)).sort((a, b) => a.from.localeCompare(b.from));
    return !own.length && list.some((s, i) => i > 0 && s.from < (list[i - 1]?.end ?? "")) ? [] : list;
  };
  return {
    on(id, day) {
      const list = stretches(id), now = list.find(s => s.from <= day && day < s.end);
      if (!now) return undefined;
      let back = backAfter(now);
      // Days off after days off: Friday, then the whole next week.
      for (const s of list) if (s.from <= back && back < s.end) back = backAfter(s);
      const cover = now.cover ? only(now.cover) : undefined;
      return { back, ...(cover && cover.id !== id ? { cover } : {}) };
    },
    before(id, today) {
      const list = stretches(id);
      return list.some(s => s.from <= today && today < s.end) ? undefined : list.filter(s => s.end <= today && plusDays(s.end, 7) > today).at(-1);
    },
  };
}

// ------------------------------------------------------------------ in words

/** "until Monday", or nothing on the day they are back where the reader is. */
export const untilWords = (off: Pick<Off, "back">, today: string): string => off.back > today ? `until ${backWords(off.back, today)}` : "";
/** "Rico is away until Monday.", "You are away until Monday.", "Rico is away until Monday, and Dana until 5 Jan." */
export function awayLine(list: readonly { name: string; back: string }[], today: string): string {
  const [one, two] = list, until = (x: { back: string }) => { const u = untilWords(x, today); return u && ` ${u}`; };
  if (!one) return "";
  if (!two || list.every(x => x.back === one.back)) return `${listNames(list.map(x => x.name))} ${two || one.name === "You" ? "are" : "is"} away${until(one)}.`;
  return list.length === 2 && until(one) && until(two) ? `${one.name} is away${until(one)}, and ${two.name}${until(two)}.` : `${listNames(list.map(x => x.name))} are away.`;
}

/** One line for whoever has just come back, until their own next check-in: "While you were away, Asha and Ben checked in 5 times." Nothing when nobody did. */
export function meanwhile(away: Away | undefined, feed: readonly Update[], me: string, nameOf: (id: string) => string | undefined): string {
  if (!away) return "";
  const from = dayStart(away.from), end = dayStart(away.end), all = written(feed, from);
  if (all.some(u => u.who === me && u.createdAt >= end)) return "";
  const posts = all.filter(u => u.who !== me && u.createdAt < end), who = [...new Map(posts.map(u => [u.who, nameOf(u.who) || u.author?.name.trim() || "Someone"])).values()];
  if (!who.length) return "";
  // Earlier ones may not be loaded, so they are not counted then.
  const unsure = isCapped(feed, true) && Math.min(...feed.map(u => u.createdAt)) > from;
  return `While you were away, ${listNames(who)} checked in${unsure || posts.length === who.length ? "" : ` ${posts.length} times`}.`;
}
/** Today, where the person is. */
export const todayHere = (): string => dayString(Date.now());
