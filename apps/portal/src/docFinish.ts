// The end of a document's review (docRound.ts): who has not looked although they were asked a few working days ago, and, once it is
// finished, what came of it: the revision, who said what and when, the notes and the tasks. Pure; sections/DocumentFinish.tsx draws.
import type { ReviewDetail } from "./docReview";
import { answerId, noteState, readLooks, sameDay, type Reviewer, type Room, type Says, type Standing } from "./docRound";
import { taskState, type NoteTask } from "./docTasks";
import { plural } from "./util";

const DAY = 86_400_000;
const noon = (at: number) => new Date(at).setHours(12, 0, 0, 0);

/** Working days, Monday to Friday, that began after `at`, today included. */
export function workDaysSince(at: number, now: number): number {
  const days = Math.min(Math.round((noon(now) - noon(at)) / DAY), 400);
  let n = 0;
  for (let i = 1; i <= days; i++) { const d = new Date(noon(at)); d.setDate(d.getDate() + i); if (d.getDay() % 6) n++; }
  return n;
}
/** "today", "yesterday", "on Monday" within a week, "on December 12" before that. */
export function onDay(at: number, now: number, locale?: string): string {
  const back = Math.round((noon(now) - noon(at)) / DAY);
  if (back <= 0) return "today";
  if (back === 1) return "yesterday";
  if (back < 7) return `on ${new Date(at).toLocaleDateString(locale, { weekday: "long" })}`;
  return `on ${new Date(at).toLocaleDateString(locale, { month: "long", day: "numeric", ...(new Date(at).getFullYear() === new Date(now).getFullYear() ? {} : { year: "numeric" }) })}`;
}

/** Working days before the person who asked hears that somebody has not looked. */
export const LATE_DAYS = 3;
/** Who was asked by `me` and has not looked in that time. Nobody while a new revision has not been told of: that comes first. */
export const lateOf = (st: Standing, me: string, now: number): Reviewer[] =>
  st.closed || !st.told || st.ask?.by.id !== me ? []
    : st.reviewers.filter((r) => r.id !== me && r.asked && !r.look && r.seen < st.latest && workDaysSince(r.since ?? now, now) >= LATE_DAYS);
/** A person is reminded at most once a day. */
export const mayRemind = (r: Pick<Reviewer, "reminded">, now: number): boolean => !r.reminded || !sameDay(r.reminded, now);
/** "Asked on Monday, reminded today" */
export const askedLine = (r: Reviewer, now: number): string => `Asked ${onDay(r.since ?? now, now)}${r.reminded ? `, reminded ${onDay(r.reminded, now)}` : ""}`;
/** "Ben has not looked yet. Asked on Monday, reminded today." */
export const lateWords = (r: Reviewer, now: number): string => `${r.name} has not looked yet. ${askedLine(r, now)}.`;

export interface Said { name: string; /** Left out: they did not answer for this revision. */ says?: Says; line?: string; at?: number }
export interface Outcome {
  /** The revision it was finished at, and the newest one when that came later. */
  revision: number; newer?: number;
  by: string; at: number;
  /** Everybody asked said that it looks good. */
  agreed: boolean;
  said: Said[];
  notes: { all: number; open: number };
}

/** What a finished review came to, for the revision it was finished at; null while it is going on. */
export function outcomeOf(d: ReviewDetail, room: Room | undefined, st: Standing): Outcome | null {
  const { ask } = st;
  if (!ask?.closed || !room) return null;
  const revision = Math.min(ask.closed, st.latest), hash = d.revisions?.find((r) => r.revision === revision)?.sha256;
  const said = st.reviewers.flatMap((r): (Said & { asked: boolean })[] => {
    const entry = room.entries.find((e) => e.by === r.id && e.id === answerId(r.id, d.review.id));
    const look = entry && readLooks(entry).find((l) => l.rev === revision && l.hash === hash);
    if (!look) return r.asked ? [{ name: r.name, asked: true }] : [];
    return [{ name: r.name, asked: r.asked, says: look.says, at: look.at, ...(look.line ? { line: look.line } : {}) }];
  });
  const notes = d.comments.filter((n) => n.revision <= revision);
  return {
    revision, ...(st.latest > revision ? { newer: st.latest } : {}), by: ask.by.name, at: ask.at,
    agreed: said.some((x) => x.asked) && said.every((x) => x.says === "good" || (!x.asked && !x.says)),
    said: said.map(({ asked: _, ...x }) => x), notes: { all: notes.length, open: notes.filter((n) => noteState(n).open).length },
  };
}

const dateOf = (at: number, locale?: string) => new Date(at).toLocaleDateString(locale, { month: "long", day: "numeric", year: "numeric" });
export const agreedWords = (o: Outcome): string => (o.agreed
  ? (o.said.length === 1 ? `${o.said[0]?.name} agreed on revision ${o.revision}.` : `Everyone who was asked agreed on revision ${o.revision}.`)
  : `Finished at revision ${o.revision}. Not everyone said that it looks good.`);
export const saidWords = (s: Said): string => (s.says === "good" ? "said it looks good" : s.says === "changes" ? `wanted changes${s.line ? `: “${s.line}”` : ""}` : "did not answer");
export const notesWords = (o: Outcome): string => (!o.notes.all ? "" : o.notes.open ? `${plural(o.notes.all, "note")}, ${o.notes.open} still open.` : o.notes.all === 1 ? "1 note, dealt with." : `${o.notes.all} notes, all dealt with.`);

/** The outcome as plain text, to paste where it is needed. `tasks` is left out when they could not be read. */
export function outcomeText(title: string, o: Outcome, tasks: readonly NoteTask[] | undefined, locale?: string): string {
  return [
    `${title}: review finished`,
    `${agreedWords(o)} Finished by ${o.by}, ${dateOf(o.at, locale)}.`,
    "",
    ...o.said.map((s) => `${s.name} ${saidWords(s)}${s.at ? ` (${dateOf(s.at, locale)})` : ""}`),
    ...(o.notes.all ? ["", notesWords(o)] : []),
    ...(tasks?.length ? ["", "Tasks that came of it:", ...tasks.map((t) => `${t.title} (${taskState(t)})`)] : []),
  ].join("\n");
}
