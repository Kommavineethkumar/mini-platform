// The events of `schedule.events.list.v1` in words, ready to show or save: `count` and `text` beside the list. Pure.
// It is made from the answer itself, so it never says more than the list does (a private event stays "A private event"), and
// from its local wall times, so it is in the person's own time zone. Titles are already one clean, short line there.
import type { AgentEvent, EventList } from "./agentEvents";

const WEEKDAYS = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"];
const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
/** "Thu 24 Dec" of `YYYY-MM-DD…`, by hand: the worker's runtime ignores the options of `toLocaleDateString`. */
export function dayWords(stamp: string): string {
  const [y = 0, m = 1, d = 1] = stamp.slice(0, 10).split("-").map(Number);
  return `${WEEKDAYS[new Date(Date.UTC(y, m - 1, d)).getUTCDay()]} ${d} ${MONTHS[m - 1]}`;
}
const time = (stamp: string) => stamp.slice(11, 16);
const line = (e: AgentEvent) => `- ${time(e.start)}–${e.end.slice(0, 10) === e.start.slice(0, 10) ? "" : `${dayWords(e.end)} `}${time(e.end)} ${e.title}`;

/** Said when this computer has no copy of the team's schedule, so that an empty list is not read as a free week. */
const NOT_OPENED = "This team's schedule has not been opened on this computer yet, so what the team shares is not in this list. Open Schedule once to get it.";

export function withText(list: EventList): EventList & { count: number; text: string } {
  const days: string[] = [];
  let day = "";
  for (const e of list.events) {
    if (e.day !== day) { days.push(dayWords(e.day)); day = e.day; }
    days[days.length - 1] += `\n${line(e)}`;
  }
  const { from, to } = list;
  const span = !from || !to ? "" : from === to ? ` on ${dayWords(from)}` : ` from ${dayWords(from)} to ${dayWords(to)}`;
  const text = list.problem ?? (days.length ? days.join("\n\n") : `Nothing on your schedule${span}.`);
  const more = list.truncated || list.incomplete ? "\n\nThere is more on your schedule than is listed here." : "";
  return { ...list, count: list.events.length, text: `${text}${more}${list.unopened ? `\n\n${NOT_OPENED}` : list.asOf ? `\n\nWhat the team shares is from ${dayWords(list.asOf)}, when Schedule was last open on this computer.` : ""}` };
}
