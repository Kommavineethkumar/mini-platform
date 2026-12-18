// Rewind (Labs): look back through a session and watch its board grow again.
// The idea comes from vibrant.design's "Earth Deep-Time Scroll Timeline" by manu (@quantapar)
// (https://vibrant.design/feed/36imvo0-earth-deep-time-scroll-timeline), a scroll-driven scrubber of fine ticks that
// walks the whole history of one thing back to "Today". Nothing is copied. What is Mini's own:
// - the ticks are the session's own rhythm: each one stands as tall as the writing in its slice of time, so a burst of
//   ideas, a quiet stretch and the last rush before the vote can be seen before a single card is read;
// - moving along them puts the board back as it was then: cards written later leave, votes and reactions count only as
//   far as that moment, and the line says where you are in plain words ("12 min in · 9 cards from 3 people");
// - the session's moments sit on the ticks as small marks (a writing round starting and ending, the first vote), so you
//   can go straight to "just before we voted";
// - Play walks the whole session again in a few seconds, card after card, and stops at now;
// - looking back is read only and only for you: nobody else's board moves, and Back to now returns you to the session.
// What is shown is when each card was written. A card edited or moved later shows its words and lane as they are now.
// Face-down cards of a writing round stay face down: Rewind is given the board this person may already see.
import type { Entry, Item } from "./model";
import { countText, type Round } from "./round";

/** Creative's own Labs switch, in its manifest (default off). */
export const REWIND_SETTING = "labsRewind";
/** The lab is on only when the setting is exactly `true`. */
export function rewindLab(settings: Readonly<Record<string, unknown>> | null | undefined): boolean {
  return settings?.[REWIND_SETTING] === true;
}

/** How many ticks the line has: fine enough to see a rhythm, few enough to read at a glance. */
export const TICKS = 48;
/** How long Play takes to walk a whole session. */
export const PLAY_MS = 6000;

/** The kinds of entry that happened at a moment and so leave the board when you look back past it. Everything else (the
 *  session itself, its voting rules, its round, a sketch from Canvas) stays as it is now: hiding the rules could show
 *  votes that are still hidden. */
const TIMED = new Set<Item["t"]>(["card", "vote", "react", "stack", "stackname", "park", "agree", "sealed"]);
const timeOf = (v: Item): number | null => (TIMED.has(v.t) ? (v as { at: number }).at : null);

/** The stretch of time a session covers: from its first card to now. Null while there are fewer than two cards, when
 *  there is nothing to look back through. */
export interface Span { from: number; to: number }
export function spanOf(entries: Iterable<Entry<Item>>, now: number): Span | null {
  let from = Infinity;
  let cards = 0;
  let last = -Infinity;
  for (const e of entries) {
    const at = timeOf(e.value);
    if (at === null) continue;
    if (e.value.t === "card") { cards++; if (at < from) from = at; }
    if (at > last) last = at;
  }
  if (cards < 2 || !Number.isFinite(from)) return null;
  const to = Math.max(now, last);
  return to > from ? { from, to } : null;
}

/** The entries as they were at `at`: anything that happened after it is left out. The same array when nothing is. */
export function asOf<T extends Entry<Item>>(entries: T[], at: number): T[] {
  let later = false;
  for (const e of entries) { const t = timeOf(e.value); if (t !== null && t > at) { later = true; break; } }
  return later ? entries.filter((e) => { const t = timeOf(e.value); return t === null || t <= at; }) : entries;
}

/** Each tick's height, from 0 to 1, by how many cards were written in its slice of the span. */
export function ticksOf(entries: Iterable<Entry<Item>>, span: Span, n = TICKS): number[] {
  const counts = new Array<number>(n).fill(0);
  const width = (span.to - span.from) / n;
  for (const e of entries) {
    if (e.value.t !== "card") continue;
    const i = Math.min(n - 1, Math.max(0, Math.floor((e.value.at - span.from) / width)));
    counts[i]++;
  }
  const most = Math.max(1, ...counts);
  return counts.map((c) => (c === 0 ? 0 : c / most));
}

/** A moment worth going back to, and where it sits on the line from 0 to 1. */
export interface Moment { at: number; where: number; text: string }
export function momentsOf(entries: Iterable<Entry<Item>>, span: Span, round: Round | null): Moment[] {
  let firstVote = Infinity;
  for (const e of entries) if (e.value.t === "vote" && e.value.at < firstVote) firstVote = e.value.at;
  const out: { at: number; text: string }[] = [];
  if (round) {
    out.push({ at: round.starts, text: "The writing round started" });
    out.push({ at: round.ends, text: "The writing round ended" });
  }
  if (Number.isFinite(firstVote)) out.push({ at: firstVote, text: "The first vote" });
  const len = span.to - span.from;
  return out
    .filter((m) => m.at >= span.from && m.at <= span.to)
    .sort((a, b) => a.at - b.at)
    .map((m) => ({ ...m, where: (m.at - span.from) / len }));
}

/** The moment nearest `at`, when it is within half a tick of it. */
export function momentNear(moments: readonly Moment[], span: Span, at: number): Moment | null {
  const reach = (span.to - span.from) / TICKS / 2;
  let best: Moment | null = null;
  for (const m of moments) if (Math.abs(m.at - at) <= reach && (!best || Math.abs(m.at - at) < Math.abs(best.at - at))) best = m;
  return best;
}

/** How many cards, from how many people, were on the board at `at`. Cards no person wrote count as cards only. */
export function tallyAt(entries: Iterable<Entry<Item>>, at: number): { cards: number; people: number } {
  let cards = 0;
  const people = new Set<string>();
  for (const e of entries) {
    if (e.value.t !== "card" || e.value.at > at) continue;
    cards++;
    if (e.value.by) people.add(e.value.by.id);
  }
  return { cards, people: people.size };
}

/** Where `at` is in the session, short: "The start", "Under a minute in", "12 min in", "1 h 5 min in", or "Now". */
export function sinceText(span: Span, at: number): string {
  if (at >= span.to) return "Now";
  const ms = Math.max(0, at - span.from);
  if (ms === 0) return "The start";
  if (ms < 60_000) return "Under a minute in";
  const min = Math.floor(ms / 60_000);
  if (min < 60) return `${min} min in`;
  const h = Math.floor(min / 60);
  const rest = min % 60;
  return rest === 0 ? `${h} h in` : `${h} h ${rest} min in`;
}

/** The same, in whole words for a screen reader, with how full the board was: "12 minutes in. 9 cards from 3 people." */
export function spokenText(span: Span, at: number, tally: { cards: number; people: number }, moment: Moment | null): string {
  const where = at >= span.to ? "Now" : wordsSince(Math.max(0, at - span.from));
  return `${where}. ${countText(tally)}.${moment ? ` ${moment.text}.` : ""}`;
}

const unit = (n: number, one: string, many: string): string => `${n} ${n === 1 ? one : many}`;
function wordsSince(ms: number): string {
  if (ms === 0) return "The start";
  if (ms < 60_000) return "Under a minute in";
  const min = Math.floor(ms / 60_000);
  if (min < 60) return `${unit(min, "minute", "minutes")} in`;
  const h = Math.floor(min / 60);
  const rest = min % 60;
  return rest === 0 ? `${unit(h, "hour", "hours")} in` : `${unit(h, "hour", "hours")} ${unit(rest, "minute", "minutes")} in`;
}

/** Where the line's thumb sits for a moment, and the moment for a place on the line, both from 0 to 1. */
export const placeOf = (span: Span, at: number): number => Math.min(1, Math.max(0, (at - span.from) / (span.to - span.from)));
export const timeAt = (span: Span, place: number): number => Math.round(span.from + Math.min(1, Math.max(0, place)) * (span.to - span.from));
