// How learning goes, day by day: what is kept of it, and what the Progress page says. Pure, and the person's own: none of it goes to
// a workspace.
//
// What is kept. Each deck's record has one short text, `history`: the day it was begun, and for every day with answers how many
// there were, how many new cards were begun, how many known cards came back, and how many of those were remembered. It is written
// with the answer itself (worker.ts), so the counts never differ from the cards. It is text, and not an object, because the list of
// decks, the widget and the launcher read all records: they pass over it without taking it apart. A year of daily answers is
// about 5 KB.
//
//   "fs6;fs1:c;fs6:o.5.9.8"   begun on day fs6 (a day of days.ts, in base 36). On fs1: 12 answers. On fs6: 24, 5 new, 8 of 9 remembered.
//
// Days before it was begun come from `answers`, which every deck kept for a week: of those only the number of answers is known.
import { counted, dateText, dayOf } from "./days";
import type { Card, DayLoad, Deck } from "./decks";
import { type At, comesBack, HARD_FIRST_MIN, MINUTE, type Plan, STEP_MIN } from "./schedule";

/** So many days with answers are kept, the newest ones. They are counted and not dated: a clock that was wrong for a day drops nothing. */
export const HISTORY_DAYS = 371;
/** A card that comes back after so many days is well known. */
export const WELL_KNOWN_DAYS = 21;
/** The share that was remembered looks so many days back, today included. */
export const REMEMBERED_DAYS = 30;
/** The cards of the next weeks, today included. */
export const COMING_DAYS = 21;
/** Forgotten so many times, a card needs something else than one more review. */
export const OFTEN = 3;
export const OFTEN_MAX = 20;

/** `came`: cards in review that were asked. `kept`: those of them that were not answered Again. */
export interface DayCount { answers: number; begun: number; came: number; kept: number }
export interface History { /** The first day of which all is known. */ since: number; days: Map<number, DayCount> }

const LINE = /^([0-9a-z]{1,6}):([0-9a-z.]{1,40})$/;
const whole = (s: string | undefined): number => { const n = s ? Number.parseInt(s, 36) : 0; return Number.isSafeInteger(n) && n > 0 ? n : 0; };

/** A stored history, or null when there is none that can be read. A day that cannot be read is left out, the others stay. */
export function readHistory(text: unknown): History | null {
  if (typeof text !== "string" || !/^[0-9a-z]{1,6}(?:;|$)/.test(text)) return null;
  const [since, ...lines] = text.split(";"), days = new Map<number, DayCount>();
  for (const line of lines) {
    const [, day, counts] = LINE.exec(line) ?? [];
    if (!day || !counts) continue;
    const [answers, begun, came, kept] = counts.split(".").map(whole);
    if (answers) days.set(Number.parseInt(day, 36), { answers, begun: begun ?? 0, came: came ?? 0, kept: Math.min(came ?? 0, kept ?? 0) });
  }
  return { since: whole(since), days };
}
export function writeHistory({ since, days }: History): string {
  const kept = [...days].sort(([a], [b]) => a - b).slice(-HISTORY_DAYS);
  return [since.toString(36), ...kept.map(([day, d]) => `${day.toString(36)}:${[d.answers, d.begun, d.came, d.kept].map((n) => n.toString(36)).join(".").replace(/(?:\.0)+$/, "")}`)].join(";");
}

/** What is known of a deck's days. A deck that nobody answered since histories are kept still has its last week. */
export function historyOf(deck: Pick<Deck, "history" | "answers">, today: number): History | null {
  const kept = readHistory(deck.history);
  if (kept) return kept;
  const week = Object.entries(deck.answers ?? {});
  return week.length ? { since: today, days: new Map(week.map(([day, answers]) => [+day, { answers, begun: 0, came: 0, kept: 0 }])) } : null;
}

/** An answer to a card that stood at `was` is counted (1), or taken back (-1). Before `countAnswer`: the first time takes the last week over. */
export function record(deck: Deck, day: number, was: Plan, forgot: boolean, by: 1 | -1): void {
  const history = by === 1 ? historyOf(deck, day) ?? { since: day, days: new Map<number, DayCount>() } : readHistory(deck.history);
  if (!history) return;
  const d = history.days.get(day) ?? { answers: 0, begun: 0, came: 0, kept: 0 }, came = was.k === "review", more = (n: number, yes: boolean) => Math.max(0, n + (yes ? by : 0));
  const next = { answers: more(d.answers, true), begun: more(d.begun, was.k === "new"), came: more(d.came, came), kept: more(d.kept, came && !forgot) };
  if (next.answers) history.days.set(day, next); else history.days.delete(day);
  // With its only answer taken back it is as if none was given.
  if (history.days.size) deck.history = writeHistory(history); else delete deck.history;
}

/** Whether an answer was Again, from the card before and after it. Only of a card in review: the others were not known yet. */
export const wasForgotten = (before: Plan, after: Plan): boolean => before.k === "review" && after.k === "learn";
/** The day an answer was given, from what it did to the card: an undo just after midnight takes it back from the day before. */
export function dayAnswered(after: Plan, now: At): number {
  if (after.k === "review") return Math.min(now.day, after.due - after.ivl);
  if (after.k !== "learn") return now.day;
  // The first step is one minute after Again and six after Hard. An answer from the time to come is not one, so then it was Hard.
  const again = after.due - STEP_MIN[0] * MINUTE, ms = after.step === 1 ? after.due - STEP_MIN[1] * MINUTE : again <= now.ms ? again : after.due - HARD_FIRST_MIN * MINUTE;
  return Math.min(now.day, dayOf(ms));
}

/** Several decks as one. */
export function together(all: readonly (History | null)[]): History | null {
  const known = all.filter((h) => h !== null), days = new Map<number, DayCount>();
  for (const h of known) for (const [day, d] of h.days) {
    const t = days.get(day);
    days.set(day, t ? { answers: t.answers + d.answers, begun: t.begun + d.begun, came: t.came + d.came, kept: t.kept + d.kept } : d);
  }
  return known.length ? { since: Math.min(...known.map((h) => h.since)), days } : null;
}

export interface Run { /** Days in a row up to today. A day that is not over yet breaks nothing. */ now: number; longest: number; /** Whether today is one of them. */ today: boolean }
export function runOf(days: ReadonlySet<number>, today: number): Run {
  let longest = 0, now = 0;
  for (const day of days) if (day <= today && !days.has(day - 1)) { let n = 1; while (day + n <= today && days.has(day + n)) n++; longest = Math.max(longest, n); }
  for (let day = days.has(today) ? today : today - 1; days.has(day); day--) now++;
  return { now, longest, today: days.has(today) };
}

export interface Standing { total: number; fresh: number; learning: number; known: number; wellKnown: number; paused: number }
/** Where the cards stand. A paused card is none of the four. */
export function standing(cards: readonly Pick<Card, "plan" | "paused">[]): Standing {
  const s: Standing = { total: cards.length, fresh: 0, learning: 0, known: 0, wellKnown: 0, paused: 0 };
  for (const { plan, paused } of cards) s[paused ? "paused" : plan.k === "new" ? "fresh" : plan.k === "learn" ? "learning" : plan.ivl >= WELL_KNOWN_DAYS ? "wellKnown" : "known"]++;
  return s;
}

export interface Forgotten { id: string; deck: string; deckName: string; front: string; back: string; times: number; comesBack: string }
export interface Report {
  /** The day it was made, as YYYY-MM-DD. All other days are written the same way. */
  today: string;
  ready: number;
  cards: { total: number; new: number; learning: number; known: number; wellKnown: number; paused: number };
  run: { days: number; longest: number; today: boolean };
  /** The days with answers, oldest first. `cameBack` and `remembered` are of cards in review, and left out of days before they were counted. */
  days: { date: string; answers: number; begun?: number; cameBack?: number; remembered?: number }[];
  /** The first day of which anything is known. Before it, a day without answers says nothing. */
  since?: string;
  /** The last 30 days. */
  remembered: { cameBack: number; remembered: number; /** The day these two were first counted, when that was later than 30 days ago. */ since?: string };
  ahead: { date: string; cards: number; minutes: number }[];
  forgotten: { total: number; cards: Forgotten[] };
  text: string;
}

const RUN_WORDS = (r: Run) => (r.now ? `${counted(r.now, "day")} in a row${r.today ? "" : ", today not yet"}` : "No days in a row now");
/** All of it. `cards`: those of the decks asked for, with the deck each is in. `history`: of those decks, and of deleted ones when all are asked for. */
export function report({ cards, history, ahead, ready, now }: { cards: readonly { deck: Pick<Deck, "id" | "name">; card: Card }[]; history: History | null; ahead: readonly DayLoad[]; ready: number; now: At }): Report {
  const today = now.day, days = [...(history?.days ?? [])].filter(([day]) => day <= today).sort(([a], [b]) => a - b), since = Math.min(history?.since ?? today, today), first = Math.min(since, days[0]?.[0] ?? since);
  const run = runOf(new Set(days.map(([day]) => day)), today), { fresh, ...s } = standing(cards.map((c) => c.card)), from = today - REMEMBERED_DAYS + 1;
  const last = days.filter(([day]) => day >= from), came = last.reduce((n, [, d]) => n + d.came, 0), kept = last.reduce((n, [, d]) => n + d.kept, 0);
  const often = cards.filter(({ card }) => !card.paused && card.plan.lapses >= OFTEN).sort((a, b) => b.card.plan.lapses - a.card.plan.lapses || a.card.plan.ease - b.card.plan.ease);
  const text = !cards.length && !days.length ? "There are no cards yet." : [
    days.length ? `${RUN_WORDS(run)}, longest ${run.longest}.` : "No card was answered yet.",
    `${counted(s.total, "card")}: ${fresh} new, ${s.learning} being learned, ${s.known} known, ${s.wellKnown} well known${s.paused ? `, ${s.paused} paused` : ""}.`,
    came ? `Remembered ${kept} of ${counted(came, "card")} that came back in the last ${REMEMBERED_DAYS} days${since > from ? `, counted since ${dateText(since)}` : ""}.` : "",
    often.length ? `Often forgotten: ${counted(often.length, "card")}.` : "",
  ].filter(Boolean).join(" ");
  return {
    today: dateText(today), ready, cards: { total: s.total, new: fresh, learning: s.learning, known: s.known, wellKnown: s.wellKnown, paused: s.paused },
    run: { days: run.now, longest: run.longest, today: run.today },
    days: days.map(([day, d]) => ({ date: dateText(day), answers: d.answers, ...(day >= since ? { begun: d.begun, cameBack: d.came, remembered: d.kept } : {}) })),
    ...(history ? { since: dateText(first) } : {}),
    remembered: { cameBack: came, remembered: kept, ...(since > from ? { since: dateText(since) } : {}) },
    ahead: ahead.map(({ day, ...d }) => ({ date: dateText(day), ...d })),
    forgotten: { total: often.length, cards: often.slice(0, OFTEN_MAX).map(({ deck, card }) => ({ id: card.id, deck: deck.id, deckName: deck.name, front: card.front, back: card.back, times: card.plan.lapses, comesBack: comesBack(card.plan, now) })) },
    text,
  };
}
