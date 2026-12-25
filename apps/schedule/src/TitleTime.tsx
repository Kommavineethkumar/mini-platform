// A day or a time typed into the title of a new event ("Lunch with Asha tomorrow 12:30"): one press moves it to the fields below, so
// it is not typed twice. Nothing changes by itself, because a title may well keep a day in it ("Friday plan"). The words are read by
// typeEvent.ts, as the typed line of an empty schedule is (StartLine.tsx), and people are left to the People field.
import { useMemo } from "preact/hooks";
import { Button } from "@mini/kit";
import type { Draft } from "./form";
import { localeDayFirst } from "./locale";
import type { WeekStart } from "./model";
import { readTyped } from "./stretch";
import { repeatSaid, typedDraft, whenOf } from "./typeEvent";

/** What the title says about when, as fields of the form and in words; null when it says nothing certain, or nothing the form does not have. */
export function titleTime(draft: Draft, now: number, weekStart: WeekStart, hour12: boolean): { fields: Partial<Draft>; said: string } | null {
  const line = draft.title.trim();
  // An all-day event has no times to fill in, and its days are often what its title is about.
  if (!line || draft.lastDay !== undefined) return null;
  const read = readTyped(line, { now, weekStart, names: [], dayFirst: localeDayFirst() });
  if (read.day === null || !read.title.trim() || read.title.trim() === line || read.notes.length) return null;
  const to = typedDraft(draft, read), often = repeatSaid(read, now);
  // "Friday plan" on a Friday that was picked already says nothing new, and the time that was picked stays.
  if (read.start === null && read.last === undefined && read.repeat === "none" && to.date === draft.date) return null;
  // "Friday plan" is "Plan" then, not "plan".
  const title = /^\p{Lu}/u.test(line) ? to.title.replace(/^\p{Ll}/u, (c) => c.toLocaleUpperCase()) : to.title;
  const fields: Partial<Draft> = { title, date: to.date, start: to.start, end: to.end, ...(to.lastDay === undefined ? {} : { lastDay: to.lastDay }),
    ...(read.repeat === "none" ? {} : { repeat: to.repeat, every: to.every, until: to.until }) };
  const said = whenOf(to, now, hour12);
  return said ? { fields, said: `${said}${often && `, ${often.charAt(0).toLowerCase()}${often.slice(1)}`}` } : null;
}

export function TitleTime({ draft, weekStart, hour12, onUse }: { draft: Draft; weekStart: WeekStart; hour12: boolean; onUse: (fields: Partial<Draft>) => void }) {
  const found = useMemo(() => titleTime(draft, Date.now(), weekStart, hour12), [draft.title, draft.date, draft.start, draft.end, draft.lastDay, weekStart, hour12]);
  // Always there, so that a screen reader hears the offer when it comes.
  return <div class="title-time" role="status">{found && <Button size="sm" icon="cal" onClick={() => {
    // "In 20 min" counts from the press.
    const at = titleTime(draft, Date.now(), weekStart, hour12);
    if (at) onUse(at.fields);
  }}>{`Set to ${found.said}`}</Button>}</div>;
}
