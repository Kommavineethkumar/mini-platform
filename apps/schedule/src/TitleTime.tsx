// A day, a time or a teammate typed into the title of a new event ("Plan the week with Cara tomorrow 10:45"): one press moves them to
// the fields below, so nothing is typed twice. Nothing changes by itself, because a title may well keep a day in it ("Friday plan").
// Enter in the title is that press while a day or a time stands there, so a line typed in one go does not end up at another time than it says.
// The words are read by typeEvent.ts, as the typed line of an empty schedule is (StartLine.tsx). A name stays in the title too.
import { useMemo, useRef, type MutableRef } from "preact/hooks";
import { addName, Button, Kbd } from "@mini/kit";
import { parsePeople, type Draft } from "./form";
import { localeDayFirst } from "./locale";
import { dayFromKey, startOfDay, type Person, type WeekStart } from "./model";
import { readTyped } from "./stretch";
import { repeatSaid, typedDraft, whenOf } from "./typeEvent";

/** What the title says, as fields of the form, and the words of the button that puts them there. */
export interface FromTitle { fields: Partial<Draft>; label: string }

/** What the title says about when; null when it says nothing certain, or nothing the form does not have. */
function timeIn(draft: Draft, line: string, now: number, weekStart: WeekStart, hour12: boolean): { fields: Partial<Draft>; said: string } | null {
  // An all-day event has no times to fill in, and its days are often what its title is about.
  if (draft.lastDay !== undefined) return null;
  const found = readTyped(line, { now, weekStart, names: [], dayFirst: localeDayFirst(), several: true }), on = dayFromKey(draft.date);
  // A time alone is on the day the form is for, which was pressed in the week. Only from today does it go on to the next time it comes round.
  const read = found.day !== null && !found.dayNamed && found.repeat === "none" && on !== null && on !== startOfDay(now) ? { ...found, day: on, ...(found.last === undefined ? {} : { last: on }) } : found;
  if (read.day === null || !read.title.trim() || read.title.trim() === line || read.notes.length) return null;
  const to = typedDraft(draft, read), often = repeatSaid(read, now);
  // "Friday plan" on a Friday that was picked already says nothing new, and the time that was picked stays.
  if (read.start === null && read.last === undefined && read.repeat === "none" && to.date === draft.date) return null;
  // "Friday plan" is "Plan" then, not "plan".
  const title = /^\p{Lu}/u.test(line) ? to.title.replace(/^\p{Ll}/u, (c) => c.toLocaleUpperCase()) : to.title;
  const fields: Partial<Draft> = { title, date: to.date, start: to.start, end: to.end, ...(to.lastDay === undefined ? {} : { lastDay: to.lastDay }),
    ...(read.repeat === "none" ? {} : { repeat: to.repeat, on: to.on, every: to.every, until: to.until }) };
  const said = whenOf(to, now, hour12);
  return said ? { fields, said: `${said}${often && `, ${often.charAt(0).toLowerCase()}${often.slice(1)}`}` } : null;
}

const together = (names: string[]): string => (names.length < 2 ? names.join("") : `${names.slice(0, -1).join(", ")} and ${names[names.length - 1]}`);

/** `known`: who a "with" may mean. Somebody who is only a name on another event is not offered. */
export function fromTitle(draft: Draft, known: Person[], now: number, weekStart: WeekStart, hour12: boolean): FromTitle | null {
  const line = draft.title.trim(), team = known.filter((p) => !p.id.startsWith("name:"));
  if (!line) return null;
  const time = timeIn(draft, line, now, weekStart, hour12), on = new Set(parsePeople(draft.people, known).map((p) => p.id));
  const who = team.length ? parsePeople(readTyped(line, { now, weekStart, names: team.map((p) => p.name) }).people.join(","), team).filter((p) => !on.has(p.id)).map((p) => p.name) : [];
  if (!time && !who.length) return null;
  const fields: Partial<Draft> = { ...time?.fields, ...(who.length ? { people: who.reduce(addName, draft.people) } : {}) };
  return { fields, label: time ? `Set to ${time.said}${who.length ? `, with ${together(who)}` : ""}` : `Add ${together(who)}` };
}

export function TitleTime({ draft, known, weekStart, hour12, onUse, enter }: { draft: Draft; known: Person[]; weekStart: WeekStart; hour12: boolean; onUse: (fields: Partial<Draft>) => void;
  /** What Enter in the title asks first: true when it moved a day or a time to the fields, once for each title. */ enter: MutableRef<(() => boolean) | undefined> }) {
  const read = () => fromTitle(draft, known, Date.now(), weekStart, hour12);
  const found = useMemo(read, [draft.title, draft.date, draft.start, draft.end, draft.lastDay, draft.people, known.map((p) => p.id).join(), weekStart, hour12]);
  const timed = found?.fields.date !== undefined, taken = useRef("");
  enter.current = () => {
    const at = taken.current === draft.title ? null : read();
    if (at?.fields.date === undefined) return false;
    taken.current = at.fields.title ?? draft.title;
    onUse(at.fields);
    return true;
  };
  // Always there, so that a screen reader hears the offer when it comes. "In 20 min" counts from the press.
  return <div class="title-time" role="status">{found && <Button size="sm" label={found.label} icon={timed ? "cal" : "users"} onClick={() => { const at = read(); if (at) onUse(at.fields); }}>{found.label}{timed && <Kbd>↵</Kbd>}</Button>}</div>;
}
