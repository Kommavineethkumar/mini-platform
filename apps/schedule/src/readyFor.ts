// "Have it ready there" (Labs, `labsBring`): something another app sent goes to a meeting the person already has, instead of into a
// new event. Pure: which thing it is, which meetings are offered and how they are found; ReadyForDialog.tsx draws the choice.
import { readThing, titleOf, type Thing } from "./bring";
import { DAY_MINUTES, MINUTE, addDays, expandEvents, startOfDay, type Occurrence, type Stored } from "./model";
import type { Origin } from "./origin";
import { fromTo } from "./wholeDays";

/** How far ahead a meeting is offered, and how many at once. */
export const READY_DAYS = 28;
export const READY_MOST = 30;
const BROWSER = "dev.mini.browser";

export interface ReadyThing { title: string; what: Thing }

/**
 * What a sent item opens later, or null when it leads back to nothing (plain words). A page stays a page, also when Browser says how to
 * open it again: that way names a tab, which may be closed by then.
 */
export function thingSent(from: Origin | null | undefined): ReadyThing | null {
  if (!from) return null;
  const page = from.url ? readThing({ kind: "page", url: from.url }) : null;
  const view = from.back ? readThing({ kind: "view", app: from.app, view: from.back.view, params: from.back.params }) : null;
  const what = from.app === BROWSER ? page ?? view : view ?? page;
  return what ? { title: titleOf(from.title, "Untitled"), what } : null;
}

/** Time set aside for a task, or a whole day with a name on it, is not somewhere to bring a thing. */
const isMeeting = (o: Occurrence): boolean => o.value.about === undefined && (o.value.attendees.length > 0 || o.value.end - o.value.start < DAY_MINUTES * MINUTE);

/** What is on now or still ahead, soonest first; a series once, with its next time. `mine`: the person is on it, and did not say no. */
export function readyChoices(events: readonly Stored[], now: number, mine: (o: Occurrence) => boolean, asked = ""): Occurrence[] {
  const words = asked.toLocaleLowerCase().split(/\s+/).filter(Boolean);
  const seen = new Set<string>();
  return expandEvents([...events], { start: now, end: addDays(startOfDay(now), READY_DAYS + 1) })
    .filter((o) => o.value.end > now && isMeeting(o))
    .sort((a, b) => a.value.start - b.value.start || (a.id < b.id ? -1 : a.id > b.id ? 1 : 0))
    .filter((o) => {
      const event = `${o.private} ${o.eventId}`;
      // A series is found by its next time that the person comes to.
      if (seen.has(event) || (words.length === 0 && !mine(o))) return false;
      const said = [o.value.title, o.value.host.name, ...o.value.attendees.map((p) => p.name)].join(" ").toLocaleLowerCase();
      if (!words.every((w) => said.includes(w))) return false;
      seen.add(event);
      return true;
    }).slice(0, READY_MOST);
}

/** "Now, until 11:00", "Today, 10:00 – 11:00", "Tomorrow, …", "Tue, Feb 6, …". */
export function readyWhen(o: Occurrence, now: number, hour12: boolean): string {
  const { start, end } = o.value, today = startOfDay(now), day = startOfDay(start);
  const times = fromTo(o.value, hour12);
  if (start <= now) return `On now, ${times}`;
  if (day === today) return `Today, ${times}`;
  if (day === startOfDay(addDays(today, 1))) return `Tomorrow, ${times}`;
  return `${new Date(start).toLocaleDateString(undefined, { weekday: "short", month: "short", day: "numeric" })}, ${times}`;
}
