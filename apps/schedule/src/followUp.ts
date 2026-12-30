// Once a time of an event is over, a follow-up with the same people is one press away, and with "After a meeting" (Labs,
// `labsAfterwards`, off by default) what came of it can be sent to another app. Pure. Nothing is made before the person presses Create
// event in the form, and nothing is sent before they pick an app.
//
// A follow-up everyone sees is one family with the meeting it follows (talk.ts, `f~`), so its next steps and the points nobody reached
// are there themselves (earlier.ts) and not copied. Only one that is just this person's has them in its notes: nothing else can show them.
import { isEmpty, stepDone, stepSaid, type Left } from "./cameOfIt";
import { copyDraft } from "./copyEvent";
import { dateInput, draftOf, type Draft, type Visibility } from "./form";
import { LIMITS, addDays, atMinute, dayOn, indexOfDay, isWeekend, minuteOfDay, startOfDay, type Person, type ScheduleEvent } from "./model";
import type { TalkPoint } from "./talk";
import { cut } from "./talk";

const FOLLOW = "Follow-up: ";
/** "Follow-up: Launch review", and still that for the follow-up of a follow-up. */
export const followTitle = (title: string): string => cut(`${FOLLOW}${title.trim().replace(/^follow-up:\s*/i, "")}`, LIMITS.title);

export interface LeftOver { left: Left; /** The points of that time. */ points: readonly Pick<TalkPoint, "id" | "text" | "done">[] }
/** The points nobody got to: not ticked off, and nothing written down about them. */
export const notReached = (o: LeftOver): string[] => { const of = new Set(o.left.outcomes.map((d) => d.point)); return o.points.filter((p) => !p.done && !of.has(p.id)).map((p) => p.text); };

/** The notes of the follow-up: which meeting it goes on from and, for one that only this person sees, what was to happen next and what was not reached. Whole lines only. */
export function followNotes(o: LeftOver & { when: string; visibility: Visibility }): string {
  if (o.visibility === "everyone") return `Follows the meeting on ${o.when}.`;
  const steps = o.left.steps.filter((s) => !stepDone(s)).map((s) => `- ${s.text} (${stepSaid(s, "")})`), open = notReached(o).map((t) => `- ${t}`);
  const lines = [`Follows the meeting on ${o.when}.`, ...(steps.length ? ["", "Next steps from it:", ...steps] : []), ...(open.length ? ["", "Not reached:", ...open] : [])];
  let text = "";
  for (const line of lines) {
    const next = text ? `${text}\n${line}` : line;
    if (next.length > LIMITS.notes) break;
    text = next;
  }
  return text.trimEnd();
}

/** A series is there again by itself, so its follow-up goes on the next day it is not on: a workday, unless it is a weekend thing. */
function besideSeries(e: ScheduleEvent, day: number, now: number): number | null {
  const from = Math.max(startOfDay(day), startOfDay(now));
  for (let i = 1; i <= 14; i++) { const at = addDays(from, i); if (indexOfDay(e, dayOn(e, atMinute(at, minuteOfDay(e.start)))) === null && (isWeekend(day) || !isWeekend(at))) return at; }
  return null;
}

/** The notes for each choice of who sees it: the form changes from one to the other as long as nobody wrote in them. */
export const followNotesFor = (o: LeftOver & { when: string }): Record<Visibility, string> => ({ everyone: followNotes({ ...o, visibility: "everyone" }), me: followNotes({ ...o, visibility: "me" }) });

/** The New event form for a follow-up: the same weekday of the next week still to come (a series: besideSeries), the same times and people. It never repeats. */
export function followDraft(o: LeftOver & { event: ScheduleEvent; day: number; when: string; now: number; me: Person; visibility: Visibility }): Draft {
  const { repeat: _repeat, every: _every, until: _until, count: _count, skipped: _skipped, zone: _zone, from: _from, about: _about, ...once } = o.event;
  const { from: _made, ...draft } = copyDraft(draftOf(once, o.visibility), { from: once, day: o.day, now: o.now, me: o.me, visibility: o.visibility });
  const beside = (o.event.repeat ?? "none") === "none" ? null : besideSeries(o.event, o.day, o.now);
  return { ...draft, ...(beside === null ? {} : { date: dateInput(beside) }), title: followTitle(o.event.title), notes: followNotes(o) };
}

/** Whether there is anything to send. */
export const hasSomething = (o: LeftOver): boolean => !isEmpty(o.left) || o.points.length > 0;
