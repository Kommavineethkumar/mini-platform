// "Show what's next" in Mini's launcher (`launcher.commands` in the manifest, CONTRACT § 5 "Launcher screens"): the coming
// events as rows under their days, with Join on the one that can be joined now. Data only: Mini draws it. Pure.
import type { LauncherAction, LauncherAnswer, LauncherItem, LauncherSection } from "@mini/types";
import { PRIVATE_TITLE, clean } from "./reminders";
import { localStamp } from "./agentEvents";
import { JOIN_ACTION, pickJoinable } from "./joinAction";
import { KIND_ICON, KIND_LABEL, MINUTE, addDays, daysBetween, expandEvents, isJoinLink, repeatSaid, startOfDay, statusOf, upNext, type Occurrence, type Stored } from "./model";

/** How far ahead the screen looks, and how many events it shows. */
export const LAUNCHER_DAYS = 14;
export const LAUNCHER_EVENTS = 60;
const NOTES_MAX = 600;
/** "In 5 min" and Join are right to the minute while the screen is open. */
const SOON_EVERY = 60;

// No locale is assumed: the worker may not have one.
const WEEKDAYS = ["Sunday", "Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday"];
const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
function dayName(ts: number, now: number): string {
  const days = daysBetween(startOfDay(now), startOfDay(ts));
  const d = new Date(ts);
  return days <= 0 ? "Today" : days === 1 ? "Tomorrow" : `${WEEKDAYS[d.getDay()]} ${d.getDate()} ${MONTHS[d.getMonth()]}`;
}
const clock = (ts: number): string => localStamp(ts).slice(11);

function eventItem(o: Occurrence, now: number, reveal: boolean): LauncherItem {
  const e = o.value, status = statusOf(e, now);
  const time = `${clock(e.start)} to ${clock(e.end)}`;
  const open: LauncherAction = { do: "open", title: "Open Schedule", icon: "cal", view: "main" };
  const soon = status === "live" ? [{ text: "Now", tone: "ok" as const }] : status === "soon" ? [{ text: `In ${Math.max(1, Math.ceil((e.start - now) / MINUTE))} min`, tone: "warn" as const }] : [];
  // A busy block for anyone but the person: when, and nothing else.
  if (o.private && !reveal) return { id: o.id, title: PRIVATE_TITLE, subtitle: time, icon: "lock", tags: soon, actions: [open] };
  const title = clean(e.title, 120) || "An event";
  const people = clean(e.attendees.map((p) => p.name).join(", "), 280), host = clean(e.host.name, 80), repeats = repeatSaid(e);
  const joinable = "occ" in pickJoinable([o], o.eventId, now);
  return {
    id: o.id, title, subtitle: time, icon: KIND_ICON[e.kind],
    tags: [...soon, ...(o.private ? [{ text: "Only me" }] : [])],
    detail: {
      text: clean(e.notes, NOTES_MAX),
      facts: [{ label: "When", value: `${dayName(e.start, now)}, ${time}` }, { label: "Kind", value: KIND_LABEL[e.kind] }, ...(host && !o.private ? [{ label: "Host", value: host }] : []), ...(people ? [{ label: "People", value: people }] : []), ...(repeats ? [{ label: "Repeats", value: repeats.replace("Repeats ", "") }] : [])],
    },
    actions: [
      ...(joinable ? [{ do: "run" as const, title: "Join meeting", icon: "present", action: JOIN_ACTION, input: { id: o.eventId } }] : []),
      open,
      ...(isJoinLink(e.link) ? [{ do: "copy" as const, title: "Copy meeting link", icon: "link", key: "Mod+Shift+L", text: e.link }] : []),
      { do: "copy", title: "Copy event", icon: "copy", key: "Mod+Shift+C", text: `${title}\n${localStamp(e.start).slice(0, 10)}, ${time}` },
    ],
  };
}

/** `reveal`: whether events only the person can see show in full (the person is looking, or let Chat read them). */
export function nextScreen(events: Stored[], reveal: boolean, now = Date.now()): LauncherAnswer {
  const coming = upNext(expandEvents(events, { start: now, end: addDays(startOfDay(now), LAUNCHER_DAYS) }), now, LAUNCHER_EVENTS);
  const sections: LauncherSection[] = [];
  for (const o of coming) {
    const title = dayName(o.value.start, now), item = eventItem(o, now, reveal), last = sections.at(-1);
    if (last?.title === title) last.items.push(item); else sections.push({ title, items: [item] });
  }
  return {
    screen: "list", placeholder: "Search what's next", sections, refreshEvery: SOON_EVERY,
    empty: { title: "Nothing coming up", text: "The next two weeks are clear.", icon: "cal", action: { do: "form", title: "Add an event", icon: "plus", action: "schedule.event.type.v1", after: "refresh" } },
  };
}
