// The notes nobody has changed for a while (`notes.unchanged.v1`), to go through and clear out. Notes keeps when a note was last
// changed, not when it was last opened, so that is all this says. Pure: bundled into worker.js.
import { clampLimit, titleOf, type Note } from "./core";

const DAY = 86_400_000;
const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
export const UNCHANGED_DAYS = 90;
const LISTED = 50, LISTED_MOST = 200;

export interface UnchangedInput { olderThanDays?: number; limit?: number }
export interface UnchangedNote { id: string; title: string; updatedAt: number }
/** `count`: every one of them, also when fewer are listed. */
export interface UnchangedAnswer { notes: UnchangedNote[]; count: number; text: string }
export interface UnchangedAsk { days: number; before: number; limit: number }

export function unchangedAsk(input: UnchangedInput | undefined, now: number): UnchangedAsk {
  const days = input?.olderThanDays ?? UNCHANGED_DAYS;
  if (!Number.isInteger(days) || days < 1 || days > 36_500) throw new Error('"olderThanDays" must be a whole number of days, 1 or more');
  return { days, before: now - days * DAY, limit: clampLimit(input?.limit, LISTED, LISTED_MOST) };
}

/** Of these notes, the ones left alone that long. A pinned note is kept on purpose, so it is not one of them. */
export const unchangedIn = (notes: readonly Note[], ask: UnchangedAsk): UnchangedNote[] =>
  notes.filter((n) => n.updatedAt <= ask.before && !n.pinned).map((n) => ({ id: n.id, title: titleOf(n.text), updatedAt: n.updatedAt }));

const day = (ms: number): string => { const d = new Date(ms); return `${d.getDate()} ${MONTHS[d.getMonth()]} ${d.getFullYear()}`; };
/** The title as a link to the note, where a link can hold it. */
const linked = (title: string): string => (/[[\]|]|…$/.test(title) ? title : `[[${title}]]`);

export function unchangedAnswer(all: UnchangedNote[], ask: UnchangedAsk): UnchangedAnswer {
  const sorted = [...all].sort((a, b) => a.updatedAt - b.updatedAt || (a.id < b.id ? -1 : 1));
  const notes = sorted.slice(0, ask.limit), left = all.length - notes.length;
  const text = !all.length ? `No notes have been left alone for ${ask.days === 1 ? "a day" : `${ask.days} days`}.`
    : [...notes.map((n) => `- ${linked(n.title)}, last changed ${day(n.updatedAt)}`), ...(left ? [`\nAnd ${left} more.`] : [])].join("\n");
  return { notes, count: all.length, text };
}
