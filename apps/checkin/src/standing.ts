// "Blockers that stay" (Labs, this app's `labsBlockersStay` setting, off by default). The blockers in each person's latest
// check-in, and for how many of their check-ins in a row the same words have been there. Pure: BlockersStay.tsx draws it.
//
// It only knows what was written in the check-ins the app already loads: a blocker is "the same" when its words are the same
// (bullets, case and punctuation aside), and one reworded counts as new. The view says both.
import type { Update } from "./core";
import { authorId, isCapped, newestFirst, parseCheckin, sameWords } from "./checkinBody";
import { dateWords, dayWords, localDay, onDay } from "./days";

export interface Standing {
  key: string; text: string; who: string;
  /** The check-in it was last written in, and when that was. */
  update: string; last: number;
  /** Check-ins in a row with it, and when the first of them was. `more`: earlier ones may not be loaded. */
  times: number; since: number; more: boolean;
}

/** What is still in the way, the longest standing first. In a shared list people are told apart by id; an update without one is left out. */
export function standingBlockers(feed: readonly Update[], shared: boolean): Standing[] {
  const people = new Map<string, { update: Update; blockers: Map<string, string> }[]>();
  for (const update of newestFirst(feed)) {
    const who = shared ? authorId(update) : "only-me", parts = parseCheckin(update.body);
    if (!who || !parts) continue;
    const blockers = new Map(parts.blockers.map(b => [sameWords(b.text), b.text]));
    people.set(who, [...(people.get(who) ?? []), { update, blockers }]);
  }
  const capped = isCapped(feed, shared), out: Standing[] = [];
  for (const [person, checkins] of people) {
    const [latest] = checkins;
    if (!latest) continue;
    for (const [words, text] of latest.blockers) {
      const gone = checkins.findIndex(c => !c.blockers.has(words)), times = gone < 0 ? checkins.length : gone;
      const { id, createdAt, author } = latest.update;
      out.push({ key: `${person}:${words}`, text, who: author?.name || "Someone", update: id, last: createdAt, times,
        since: checkins[times - 1]?.update.createdAt ?? createdAt, more: capped && gone < 0 });
    }
  }
  return out.sort((a, b) => a.since - b.since || a.text.localeCompare(b.text));
}

/** "In 3 check-ins, since Monday" */
export function howLong(s: Standing, now: number): string {
  if (s.more) return `In at least ${s.times} ${s.times === 1 ? "check-in" : "check-ins"}, since ${dayWords(s.since, now)} or before`;
  if (s.times === 1) return `Written once, ${onDay(s.since, now)}`;
  const day = localDay(s.since) === localDay(s.last) ? onDay(s.since, now) : `since ${dayWords(s.since, now)}`;
  return `In ${s.times} check-ins, ${day}`;
}

/** A person who has not checked in for a week may no longer be blocked: say when they last wrote. */
export const quietSince = (s: Standing, now: number): string => localDay(now) - localDay(s.last) >= 7 ? `last check-in ${onDay(s.last, now)}` : "";

/** The list as plain text, with whole dates so it still reads right later. */
export function asText(list: readonly Standing[], now: number): string {
  const rows = list.map(s => {
    const since = dateWords(s.since, now, true);
    const long = s.times === 1 && !s.more ? `written once, on ${since}` : `in ${s.more ? "at least " : ""}${s.times} ${s.times === 1 ? "check-in" : "check-ins"}, since ${since}${s.more ? " or before" : ""}`;
    const quiet = localDay(now) - localDay(s.last) >= 7 ? `, last check-in on ${dateWords(s.last, now, true)}` : "";
    return `- ${s.text} (${s.who}, ${long}${quiet})`;
  });
  return ["Still in the way", ...rows].join("\n");
}
