// Who and when, from the words of a card ("Priya to send the deck by Friday", "@Ben", "tomorrow"), and a day in a few words. What
// a task from a card starts with (CardTask.tsx, MakeTasks.tsx) and what an action item suggests (actionItems.ts) are read here, so a
// card says the same whichever way it becomes a task. Only suggestions: the person sees them and can change or clear both.
// Pure; when the words leave a doubt, nothing is suggested.
import type { Card, Person } from "./model";

/** A person on the Board, as `teamboard.project.people.v1` lists them. */
export interface BoardPerson { id: string; name: string; email?: string }

const DAY = /^\d{4}-\d{2}-\d{2}$/;
/** A real calendar day, written `YYYY-MM-DD`. */
export function isDay(x: unknown): x is string {
  if (typeof x !== "string" || !DAY.test(x)) return false;
  const [y, m, d] = x.split("-").map(Number) as [number, number, number];
  const t = new Date(Date.UTC(y, m - 1, d));
  return t.getUTCFullYear() === y && t.getUTCMonth() === m - 1 && t.getUTCDate() === d;
}

/** `YYYY-MM-DD` of the local day of `at`. */
export function dayOf(at: number): string {
  const d = new Date(at);
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
}
const localDate = (day: string): Date => {
  const [y, m, d] = day.split("-").map(Number) as [number, number, number];
  return new Date(y, m - 1, d, 12);
};
const plusDays = (day: string, n: number): string => {
  const d = localDate(day);
  d.setDate(d.getDate() + n);
  return dayOf(d.getTime());
};
const daysBetween = (from: string, to: string): number => Math.round((localDate(to).getTime() - localDate(from).getTime()) / 86_400_000);
/** 0 Sunday … 6 Saturday. */
const weekday = (day: string): number => localDate(day).getDay();
/** The next `wd` on or after `day` (`strict`: after). */
const nextWeekday = (day: string, wd: number, strict = false): string => {
  const n = (wd - weekday(day) + 7) % 7;
  return plusDays(day, n === 0 && strict ? 7 : n);
};

/** The quick dates the who-and-when card offers: today, tomorrow, this week's Friday (next week's on a weekend) and next Monday. */
export function quickDays(today: string): { day: string; label: string }[] {
  const friday = weekday(today) === 6 || weekday(today) === 0 ? nextWeekday(today, 5, true) : nextWeekday(today, 5);
  const out = [
    { day: today, label: "Today" },
    { day: plusDays(today, 1), label: "Tomorrow" },
    { day: friday, label: "This Friday" },
    { day: nextWeekday(today, 1, true), label: "Next week" },
  ];
  // Friday may be today or tomorrow: each day is offered once, with its plainest word.
  const seen = new Set<string>();
  return out.filter((d) => {
    if (seen.has(d.day)) return false;
    seen.add(d.day);
    return true;
  });
}

/** "Dec 23". */
export const dayMonth = (day: string, locale?: string): string => localDate(day).toLocaleDateString(locale, { month: "short", day: "numeric" });

/** A due day in a few words: "Today", "Tomorrow", "Fri", "Dec 23", "Was due Dec 15". */
export function dueWords(due: string, today: string, locale?: string): string {
  const n = daysBetween(today, due);
  const short = dayMonth(due, locale);
  if (n < 0) return `Was due ${short}`;
  if (n === 0) return "Today";
  if (n === 1) return "Tomorrow";
  if (n < 7) return localDate(due).toLocaleDateString(locale, { weekday: "short" });
  return short;
}

/** A day someone's words name, on the card's row in a list: "Fri, Jan 1". One that is past says so. */
export const dayWords = (day: string, today: string, locale?: string): string =>
  day < today ? dueWords(day, today, locale) : localDate(day).toLocaleDateString(locale, { weekday: "short", month: "short", day: "numeric" });

/** The same day said in full, for a screen reader and a title: "Friday, December 20". */
export function dueLong(due: string, locale?: string): string {
  return localDate(due).toLocaleDateString(locale, { weekday: "long", month: "long", day: "numeric" });
}

const WEEKDAYS: Record<string, number> = { sun: 0, mon: 1, tue: 2, tues: 2, wed: 3, thu: 4, thur: 4, thurs: 4, fri: 5, sat: 6 };
const MONTHS = ["jan", "feb", "mar", "apr", "may", "jun", "jul", "aug", "sep", "oct", "nov", "dec"];
// Whole names only: "decide 3 options" and "market 5" name no day.
const MONTH = "jan(?:uary)?|feb(?:ruary)?|mar(?:ch)?|apr(?:il)?|may|june?|july?|aug(?:ust)?|sept?(?:ember)?|oct(?:ober)?|nov(?:ember)?|dec(?:ember)?";
const YEAR = "(?:,? (\\d{4})\\b)?";
const MONTH_DAY = new RegExp(`\\b(${MONTH})\\.? (\\d{1,2})(?:st|nd|rd|th)?\\b${YEAR}`);
// "Option 2 may work" is not the second of May.
const DAY_MONTH = new RegExp(`\\b(\\d{1,2})(?:st|nd|rd|th)? (may(?! [a-z])|${MONTH.replace("may|", "")})\\b${YEAR}`);

/** A date a card's words name ("by Friday", "tomorrow", "next week", "end of the month", "Dec 20", "in 3 days"), or null; never one that is past. */
export function guessDue(text: string, today: string): string | null {
  const t = ` ${text.toLowerCase().replace(/[’']/g, "'")} `;
  if (/\b(today(?!')|tonight|eod|end of (the )?day)\b/.test(t)) return today;
  if (/\btomorrow\b/.test(t)) return plusDays(today, 1);
  const iso = t.match(/\b(\d{4}-\d{2}-\d{2})\b/);
  if (iso && isDay(iso[1])) return iso[1] >= today ? iso[1] : null;
  const inN = t.match(/\bin (\d{1,2}|a|one|two|three) (day|days|week|weeks)\b/);
  if (inN) {
    const word = inN[1] as string;
    const n = word === "a" || word === "one" ? 1 : word === "two" ? 2 : word === "three" ? 3 : Number(word);
    return plusDays(today, (inN[2] as string).startsWith("week") ? n * 7 : n);
  }
  if (/\b(end of (the )?week|eow)\b/.test(t)) return weekday(today) === 6 || weekday(today) === 0 ? nextWeekday(today, 5, true) : nextWeekday(today, 5);
  if (/\bnext week\b/.test(t)) return nextWeekday(today, 1, true);
  if (/\b(end of (the )?month|eom)\b/.test(t)) {
    const d = localDate(today);
    return dayOf(new Date(d.getFullYear(), d.getMonth() + 1, 0, 12).getTime());
  }
  const md = t.match(MONTH_DAY), dm = md ? null : t.match(DAY_MONTH);
  const hit = md ? { month: md[1], day: md[2], year: md[3] } : dm ? { month: dm[2], day: dm[1], year: dm[3] } : null;
  if (hit) {
    const month = MONTHS.indexOf((hit.month as string).slice(0, 3)) + 1, year = Number(today.slice(0, 4));
    // Without its year, the one nearest to today: "Dec 3" said on Dec 24 is over and not a year away.
    const days = (hit.year ? [Number(hit.year)] : [year - 1, year, year + 1])
      .map((y) => `${y}-${String(month).padStart(2, "0")}-${String(hit.day).padStart(2, "0")}`).filter(isDay)
      .sort((a, b) => Math.abs(daysBetween(today, a)) - Math.abs(daysBetween(today, b)));
    return days[0] && days[0] >= today ? days[0] : null;
  }
  // A day's full name anywhere ("Friday"); a short one only after a word that sets a date ("by Fri"), as "sat" is a word.
  const wd = t.match(/\b(sun|mon|tues|wednes|thurs|fri|satur)day\b/) ?? t.match(/\b(?:by|on|before|this|next|until|till|due) (sun|mon|tues?|wed|thu(?:rs?)?|fri|sat)\b/);
  if (wd) {
    const key = (wd[1] as string).replace(/^wednes$/, "wed").replace(/^satur$/, "sat");
    const n = WEEKDAYS[key];
    if (n !== undefined) return /\bnext (sun|mon|tue|wed|thu|fri|sat)/.test(t) ? plusDays(nextWeekday(today, n, true), weekday(today) < n ? 7 : 0) : nextWeekday(today, n);
  }
  return null;
}

// ---------------------------------------------------------------- who

const escapeRe = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
const firstName = (name: string) => name.trim().split(/\s+/)[0] ?? "";

/** Before a name, these say that someone else is to do it, or that it is more than one person's. */
const NOT_DOING: ReadonlySet<string> = new Set(["ask", "tell", "remind", "invite", "thank", "email", "call", "message", "ping", "help", "to", "from", "with", "and", "or", "&"]);

/**
 * Who a card's words name as the one doing it: "@Priya", "Priya to send…", "Priya will…", "Priya:"; "I'll…" or "I will…"
 * is the card's writer. Only someone in `people`, matched by full or first name, and only when one person matches.
 */
export function guessOwner(text: string, people: readonly Person[], writer?: Person | null): Person | null {
  const t = text.replace(/[’]/g, "'"), low = t.toLowerCase();
  if (writer && /^\s*(?:(?:i'll|i will|i can)(?!'t|not| not| never)\b|i'm on it|me\b)/i.test(t)) return writer;
  const named = (says: (name: string) => boolean): Person | null => {
    const found = new Map<string, Person>();
    for (const p of people) {
      for (const n of new Set([p.name.trim(), firstName(p.name)])) {
        // Most people are not in the words at all, and a pattern for each would cost.
        if (n.length >= 2 && low.includes(n.toLowerCase()) && says(escapeRe(n))) found.set(p.id, p);
      }
    }
    return found.size === 1 ? ([...found.values()][0] as Person) : null;
  };
  return named((n) => new RegExp(`@${n}(?![\\w])`, "i").test(t))
    ?? named((n) => {
      const m = new RegExp(`(?:^|(\\S*)[\\s(]+)${n}(?:'s)?(?:\\s*:|\\s+(?:to|will|takes|owns|is on|handles|does)\\b)`, "i").exec(t);
      return m !== null && !NOT_DOING.has((m[1] ?? "").toLowerCase());
    });
}

/** The Board's person for someone in the session: the same id, else the one person of exactly that name. */
export function boardPersonOf(who: Person, people: readonly BoardPerson[]): BoardPerson | null {
  const id = bareId(who.id), byId = people.find((p) => bareId(p.id) === id);
  if (byId) return byId;
  const name = who.name.trim().toLowerCase(), same = people.filter((p) => p.name.trim().toLowerCase() === name);
  return same.length === 1 ? (same[0] as BoardPerson) : null;
}
const bareId = (id: string): string => id.replace(/^user:/, "");
/** A person as the Board takes them for a task. */
export const addressOf = (id: string): string => `user:${bareId(id)}`;

/** The day a card's words name, or null: counted from the day they were written, so "tomorrow" is over the day after. */
export function dueOf(card: Pick<Card, "text" | "at">, today: string): string | null {
  const written = dayOf(card.at), due = guessDue(card.text, written < today ? written : today);
  return due !== null && due >= today ? due : null;
}

/** Who and when a card's task starts with. Who waits for the Board's own list of people: only somebody on it can be given a task. */
export interface Says { due: string | null; who(people: readonly BoardPerson[]): BoardPerson | null }
/** As the card's action item has them, which people settled (its day may be past), else as the card's words say. */
export function cardSays(card: Pick<Card, "text" | "by" | "at">, item: { owner: Person | null; due: string | null } | undefined, today: string): Says {
  return {
    due: item ? item.due : dueOf(card, today),
    who(people) { const who = item ? item.owner : guessOwner(card.text, people, card.by); return who && boardPersonOf(who, people); },
  };
}
