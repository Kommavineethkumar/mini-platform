// Closing an hour with what the day already recorded: one short suggestion for "What happened". Pure.
//
// What each part rests on, so the words claim no more than the data shows:
//   Focus     `focus.digest.list.v1`: blocks linked to this hour, or finished inside it, with the minutes Focus counted.
//   Schedule  `schedule.events.list.v1`: titled events that overlap the hour and have begun. One only the person can see
//             comes without a title, so there is nothing to name and it is left out.
//   Board     `teamboard.tasks.list.v1`: tasks carry when they last changed, not when they were finished, so the words are
//             "In Done, changed in this hour" and nothing stronger (as the Dashboard's wrapup.ts says it).
import type { Row } from "../core";
import { hourStart } from "../todayGlanceModel";
import { type DayEvent, HOUR_MS, line, listed, readBoard, readEvents, rec } from "./read";

/** The three answers as they came; null for an app that is not here or did not answer. */
export interface HourAnswers { focus: unknown; schedule: unknown; board: unknown }

const unique = (titles: string[]) => [...new Set(titles)];
/** A title inside a sentence, without a full stop of its own. */
const inline = (title: string) => title.replace(/[.;,\s]+$/, "");

/** Focus blocks of the hour, one entry a title, its minutes added up. */
function focusPart(out: unknown, id: string, start: number, own: string): string {
  const digests = rec(out)?.digests;
  if (!Array.isArray(digests)) return "";
  const minutes = new Map<string, number>();
  for (const x of digests) {
    const d = rec(x), done = typeof d?.completedAt === "string" ? Date.parse(d.completedAt) : Number.NaN;
    if (!d || !Number.isFinite(done)) continue;
    const linked = typeof d.linkedHourId === "string" && d.linkedHourId ? d.linkedHourId === id : null;
    if (!(linked ?? (done > start && done <= start + HOUR_MS))) continue;
    const title = inline(line(d.title)) || "Untitled block";
    // A block of this very hour says only how long it took, and that stands in the form's own field (work/).
    if (linked && title === own) continue;
    const spent = typeof d.focusedMin === "number" && d.focusedMin > 0 ? Math.round(d.focusedMin) : 0;
    minutes.set(title, (minutes.get(title) ?? 0) + spent);
  }
  const parts = [...minutes].map(([title, n]) => (n ? `${title}, ${n} min` : title));
  return parts.length ? `Focus: ${listed(parts)}.` : "";
}

/** What is known about an hour, as one or a few short sentences; "" when nothing is. */
export function hourSuggestion(hour: Row, answers: HourAnswers, now: number): string {
  const start = hourStart(hour);
  if (start === null) return "";
  const end = start + HOUR_MS;
  // The event of the hour itself (onSchedule.ts) says nothing that the hour does not.
  const own = (e: DayEvent) => e.start === start && e.end === end && e.title === line(line(hour.intention, 120));
  const met = unique(readEvents(answers.schedule).filter((e) => e.title && !own(e) && e.start < end && e.end > start && e.start <= now).map((e) => inline(e.title)));
  const board = readBoard(answers.board);
  const done = unique((board?.tasks ?? []).filter((t) => t.done && t.changed >= start && t.changed < end).map((t) => inline(line(t.title))));
  return [
    focusPart(answers.focus, hour.id, start, inline(line(hour.intention))),
    met.length ? `${met.length === 1 ? "Meeting" : "Meetings"}: ${listed(met)}.` : "",
    done.length ? `In ${board?.doneName}, changed in this hour: ${listed(done)}.` : "",
  ].filter(Boolean).join(" ");
}

/** The person's words with the suggestion after them: theirs are kept as they are, and it is never added twice. */
export function withSuggestion(words: string, suggestion: string): string {
  const mine = words.trim();
  if (!mine) return suggestion;
  if (mine.includes(suggestion)) return words;
  return `${mine}${/[.!?…]$/.test(mine) ? "" : "."} ${suggestion}`;
}
