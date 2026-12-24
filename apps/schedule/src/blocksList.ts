// The person's own time blocks for the apps that work with them (the action schedule.blocks.list.v1): Focus, the Board and
// Check-ins. Pure: the worker reads the rooms and says who asked.
//
// An Only me event is private, so this is narrow on purpose. A block is in the answer only when Schedule itself made it for a
// Board task (it carries the task) or as "Focus time" held from an open stretch, untouched but for its time. Every other Only me
// event, whatever it is called, is not in the answer, and neither is anything from a schedule that others share.
import type { Actor } from "@mini/types";
import { FOCUS_NOTE, FOCUS_TITLE } from "./holdFocus";
import { addDays, dayFromKey, dayKey, daysBetween, expandEvents, startOfDay, taskIdOf, type ScheduleEvent, type Stored } from "./model";
import { clean } from "./reminders";

export interface ListedBlock { id: string; title: string; start: number; end: number; day: string; taskId?: string }
export interface BlockList { blocks: ListedBlock[]; now: number; /** There were more events than were read, so some blocks may be missing. */ incomplete?: true }

/** The bundled apps that need it. */
const READERS: ReadonlySet<string> = new Set(["dev.mini.focus", "dev.mini.teamboard", "dev.mini.checkin"]);
/** Entries read for it: more than for a widget, since a day's blocks must not go missing behind a year of other events. */
export const BLOCKS_READ = 1000;
const MAX_DAYS = 31;

const refuse = (code: "forbidden" | "invalid_input", message: string) => Object.assign(new Error(message), { code });

/** Throws unless one of those apps, or the person themselves, is asking. An agent's run never may, whichever app it goes through. */
export function mayReadBlocks(actor: Actor, task: string | undefined): void {
  const allowed = !task && (actor.kind === "user" || (actor.kind === "app" && READERS.has(actor.appId ?? "")));
  if (!allowed) throw refuse("forbidden", "Your time blocks are read only by Focus, the Board and Check-ins.");
}

function rangeOf(input: unknown, now: number): { first: number; last: number } {
  const given = typeof input === "object" && input !== null && !Array.isArray(input) ? input as Record<string, unknown> : {};
  const read = (v: unknown, other: number): number => {
    if (v === undefined || v === null) return other;
    const day = typeof v === "string" ? dayFromKey(v) : null;
    if (day === null) throw refuse("invalid_input", "Give “from” and “to” as YYYY-MM-DD, for example 2026-03-14.");
    return day;
  };
  const first = read(given.from, startOfDay(now));
  const last = read(given.to, first);
  if (last < first) throw refuse("invalid_input", "“to” is before “from”.");
  if (daysBetween(first, last) + 1 > MAX_DAYS) throw refuse("invalid_input", `Ask for at most ${MAX_DAYS} days at a time.`);
  return { first, last };
}

/** Focus time as it was held. One the person renamed, or wrote notes on, is an event of their own by now. */
const isHeld = (e: ScheduleEvent): boolean => e.title === FOCUS_TITLE && e.notes === FOCUS_NOTE;

/** The blocks that start on those days (today when none are given), soonest first. `stored`: only `private` ones are looked at. */
export function listBlocks(stored: Stored[], input: unknown, now: number, incomplete = false): BlockList {
  const { first, last } = rangeOf(input, now);
  const end = addDays(last, 1);
  const own = stored.filter((s) => s.private && (taskIdOf(s.value) !== null || isHeld(s.value)));
  const blocks = expandEvents(own, { start: first, end })
    .filter((o) => o.value.start >= first && o.value.start < end)
    .sort((a, b) => a.value.start - b.value.start || (a.id < b.id ? -1 : 1))
    .map((o): ListedBlock => {
      const taskId = taskIdOf(o.value);
      return {
        id: o.repeating ? `${o.eventId}@${o.day}` : o.eventId, title: clean(o.value.title, 120) || "Planned task",
        start: o.value.start, end: o.value.end, day: dayKey(o.value.start), ...(taskId !== null ? { taskId } : {}),
      };
    });
  return { blocks, now, ...(incomplete ? { incomplete: true as const } : {}) };
}
