// The time a person set aside on their Schedule for a Board task: Focus offers it while it is idle, and a block started for it
// ends when that time ends. Pure, and read only: NextEventView.tsx asks Schedule (`schedule.about.now.v1`, which it answers to
// Focus and the person alone) and draws the one line.
import { rec, str } from "./focusTasks";
import { localTime, lineOf, type DayEvent } from "./nextEvent";

export const PLANNED_ACTION = "schedule.about.now.v1";
const MIN = 60_000;
/** As long as Schedule keeps a task's title. */
const TITLE_MAX = 120;
/** Offered from this long before the time starts. */
const EARLY_MS = 15 * MIN;
/** The lengths a block that ends at a given time may have. */
export const UNTIL_MIN = 10, UNTIL_MAX = 180;

export interface PlannedBlock { taskId: string; title: string; start: number; end: number }

/** The blocks in Schedule's answer (`{ blocks: [{ task, title, start, end }] }`), soonest first. Anything that is not one is dropped. */
export function plannedOf(answer: unknown): PlannedBlock[] {
  const list = rec(answer)?.blocks;
  if (!Array.isArray(list)) return [];
  return list.flatMap((x): PlannedBlock[] => {
    const b = rec(x), taskId = str(b?.task), title = str(b?.title).replace(/[\p{Cc}\p{Cf}\s]+/gu, " ").trim().slice(0, TITLE_MAX), start = localTime(b?.start), end = localTime(b?.end);
    return /^tsk_[a-z0-9]{1,80}$/i.test(taskId) && title && start !== null && end !== null && end > start ? [{ taskId, title, start, end }] : [];
  }).sort((a, b) => a.start - b.start);
}

/** The whole minutes a block has until `at`, which is read to its minute; null when that is too short or too long for a block. */
export function minutesUntil(at: number, now: number): number | null {
  const n = Math.ceil((Math.floor(at / MIN) * MIN - now) / MIN);
  return n >= UNTIL_MIN && n <= UNTIL_MAX ? n : null;
}

/** When a block for this planned time ends: with it, or after the longest a block may be. */
export const endFor = (b: PlannedBlock, now: number): number => Math.min(b.end, now + UNTIL_MAX * MIN);

/** The planned time to offer: on now, or about to start, with room for a block in it. */
export const plannedToOffer = (planned: readonly PlannedBlock[], now: number): PlannedBlock | undefined =>
  planned.find((b) => b.start - now <= EARLY_MS && minutesUntil(endFor(b, now), now) !== null);

/**
 * The day's events beside the planned times. Schedule sends those as a busy block without words, since only the person sees
 * them: one that Focus was told about gets its title back, and the one for `taskId` is left out, because a block for that task
 * is what the time is for.
 */
export function besidePlanned(events: readonly DayEvent[], planned: readonly PlannedBlock[], taskId: string | undefined): DayEvent[] {
  const left = [...planned];
  return events.flatMap((e): DayEvent[] => {
    const at = left.findIndex((b) => b.start === e.start && (!e.title || e.title === lineOf(b.title)));
    const [b] = at < 0 ? [] : left.splice(at, 1);
    if (!b) return [e];
    return b.taskId === taskId ? [] : [{ ...e, title: lineOf(b.title), team: false }];
  });
}

/** "You set aside 2:00 – 3:00 PM for Write the launch post." */
export const plannedWords = (b: PlannedBlock): string => `You set aside ${rangeWords(b.start, b.end)} for ${lineOf(b.title).replace(/([^.…])$/, "$1.")}`;

function rangeWords(start: number, end: number): string {
  const f = new Intl.DateTimeFormat([], { hour: "numeric", minute: "2-digit" });
  const words = new Date(start).toDateString() === new Date(end).toDateString() ? f.formatRange(start, end) : `${f.format(start)} – ${f.format(end)}`;
  // The times stay on one line: a break after the dash is held off by a word joiner, since a hard space alone does not.
  return words.replace(/[\s\u2009\u202f]*[–-][\s\u2009\u202f]*/, "\u00a0–\u2060\u00a0").replace(/(\d)[\s\u202f](?=[AaPp])/g, "$1\u00a0");
}
