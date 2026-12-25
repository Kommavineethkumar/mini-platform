// The "Up next" widget: pure shaping of what Schedule keeps in `storage.kv` into `WidgetData` (CONTRACT § 3.7). No DOM, no ctx.
// Events are collab-room entries, so with the app closed they are read from the same kv keys the room writes (as Canvas does):
//   collab/v1/p/schedule/e/<id>          a personal workspace's schedule (only this person ever sees it)
//   collab/v1/p/schedule-private/e/<id>  "Only me" events kept next to a team's schedule
//   collab/v1/t/<scope key>/schedule/e/<id>   a team's read cache; the scope key says which workspace or project
// Each entry is `{value, seq, by, at}` or a tombstone. The worker never talks to the team's server.
import { collabScopeKey } from "@mini/types";
import { isTeamWorkspace } from "@mini/types/workspace";
import { KIND_ICON, KIND_LABEL, MINUTE, addDays, daysBetween, eventProblem, expandEvents, startOfDay, statusOf, upNext, type Occurrence, type ScheduleEvent, type Stored } from "./model";
import { JOIN_ACTION, pickJoinable } from "./joinAction";
import { islandsWords, nextIslands } from "./river";
import { PLACEHOLDER, TYPE_ACTION } from "./typedLine";
import { isWholeDays } from "./wholeDays";

export const APP_ID = "dev.mini.schedule";
/** Entries read per room: more than this and the rest are not looked at, so one refresh stays cheap. */
export const READ_CAP = 200;
export const MAX_ROWS = 4;
/** How far ahead a series is expanded to find what comes next. */
export const LOOKAHEAD_DAYS = 30;

export interface WidgetContext { account?: string; org?: string; workspace: string; project?: string }

export interface ScheduleWidget {
  kind: "timeline" | "empty";
  title: string;
  updatedAt: number;
  /** How long until the next one starts, or until the one that is on ends; `subtitle` has the unit ("min to go"). */
  value?: number;
  subtitle?: string;
  /** What `value` counts down to, while that is in minutes: Mini then keeps the figure right by itself. */
  endsAt?: number;
  items?: { id: string; title: string; subtitle: string; time: number; icon: string; private: boolean; open: { app: string; view: string; params?: { eventId: string; day: string } } }[];
  footer?: { text: string; open: { app: string; view: string } };
  empty?: { text: string };
  actions?: { id: string; label: string; icon: string; input: { id: string } }[];
  add: { id: string; label: string; field: string; placeholder: string };
  glance: { text: string; icon: string };
  /** What the person chose it to show ("Only me"). */
  chosen?: { text: string };
}

/** What a person chose Up next to show: whose events, and whether whole days (a trip, a day off) are among them. */
export interface NextChosen { calendar?: string; wholeDays?: boolean }
const CALENDARS = [{ value: "mine", label: "Only me" }, { value: "shared", label: "Shared with the team" }];
/** A team's workspace has two schedules, the shared one and Only me. A personal one is all this person's, so there is nothing to choose. */
export const calendarChoices = (c: WidgetContext) => (isPersonalContext(c) ? [] : CALENDARS);
const wholeDay = ({ value: e }: Stored): boolean => startOfDay(e.start) === e.start && startOfDay(e.end) === e.end;
/** The events of what was chosen. Another workspace may have no second schedule: then the choice waits, and everything shows. */
export function chosenEvents(events: Stored[], input: NextChosen | undefined, c: WidgetContext): { events: Stored[]; chosen?: { text: string } } {
  const cal = calendarChoices(c).find((x) => x.value === input?.calendar);
  const out = events.filter((e) => (!cal || e.private === (cal.value === "mine")) && (input?.wholeDays !== false || !wholeDay(e)));
  return cal ? { events: out, chosen: { text: cal.label } } : { events: out };
}

/** A personal workspace (or none): its schedule is only this person's. */
export const isPersonalContext = (c: WidgetContext) => !isTeamWorkspace(c);

export interface Room { prefix: string; /** Whose eyes only: shown redacted while Mini is locked. */ private: boolean }

/** Where "Only me" events are kept, in every workspace. */
export const ONLY_ME_ROOM = "collab/v1/p/schedule-private";

/** Where this team's schedule is kept on the device, by the same complete identity as the room writer uses, not by matching names or suffixes. */
function teamSchedule(c: WidgetContext): string | null {
  const { account, org, workspace, project } = c;
  return !isPersonalContext(c) && account ? `collab/v1/t/${collabScopeKey(project ? "project" : "workspace", {
    account, ...(org ? { orgId: org } : {}), workspaceId: workspace, ...(project ? { projectId: project } : {}),
  })}/schedule` : null;
}

/**
 * The rooms to read for this context out of a list of storage keys. "Only me" events are always this person's. A personal
 * workspace's own schedule counts as theirs too. A team's cache is read only for the workspace or project the person is in.
 */
export function scheduleRooms(keys: string[], c: WidgetContext): Room[] {
  const found = new Map<string, Room>();
  const personal = isPersonalContext(c), team = teamSchedule(c);
  for (const k of keys) {
    const m = /^(collab\/v1\/(?:p\/schedule(?:-private)?|t\/[^\n]+?\/schedule))\/(?:meta|e\/[^/]+|a\/[^/]+)$/.exec(k);
    if (!m) continue;
    const prefix = m[1];
    if (prefix === ONLY_ME_ROOM) found.set(prefix, { prefix, private: true });
    else if (prefix === "collab/v1/p/schedule") { if (personal) found.set(prefix, { prefix, private: true }); }
    else if (prefix === team) found.set(prefix, { prefix, private: false });
  }
  return [...found.values()].sort((a, b) => a.prefix.localeCompare(b.prefix));
}

/** In a team whose schedule this device has no copy of, neither its events nor the days away: Schedule was never opened here for it. */
export function neverOpened(keys: string[], c: WidgetContext): boolean {
  const team = teamSchedule(c);
  return !!team && !keys.some((k) => k === `${team}/meta` || k === `${team}-away/meta` || k.startsWith(`${team}/e/`));
}

/** The team room beside `room` that holds who is coming (replies.ts), when this device has a copy of it. */
export function repliesRoom(keys: string[], rooms: Room[]): string | null {
  const shared = rooms.find((r) => !r.private);
  const prefix = shared && `${shared.prefix}-replies`;
  return prefix && keys.includes(`${prefix}/meta`) ? prefix : null;
}

/** The team room beside it that holds when people share that they are busy (busy.ts), when this device has a copy of it. */
export function busyRoom(keys: string[], rooms: Room[]): string | null {
  const shared = rooms.find((r) => !r.private);
  const prefix = shared && `${shared.prefix}-busy`;
  return prefix && keys.includes(`${prefix}/meta`) ? prefix : null;
}

/** The team room that holds the days people say they are away (away.ts), when this device has a copy of it: also before the schedule has its first event. */
export function awayRoom(keys: string[], c: WidgetContext): string | null {
  const team = teamSchedule(c), prefix = team && `${team}-away`;
  return prefix && keys.includes(`${prefix}/meta`) ? prefix : null;
}

/** The team room that holds the times kept free of meetings (kept.ts), when this device has a copy of it: also before the schedule has its first event. */
export function keptRoom(keys: string[], c: WidgetContext): string | null {
  const team = teamSchedule(c), prefix = team && `${team}-kept`;
  return prefix && keys.includes(`${prefix}/meta`) ? prefix : null;
}

/** The team room beside it that holds what to talk about and who takes turns (talk.ts, turns.ts), when this device has a copy of it. */
export function talkRoom(keys: string[], rooms: Room[]): string | null {
  const shared = rooms.find((r) => !r.private);
  const prefix = shared && `${shared.prefix}-talk`;
  return prefix && keys.includes(`${prefix}/meta`) ? prefix : null;
}

/** The team room beside it that holds which times people said suit them (whichTime.ts), when this device has a copy of it. */
export function whichRoom(keys: string[], rooms: Room[]): string | null {
  const shared = rooms.find((r) => !r.private);
  const prefix = shared && `${shared.prefix}-which-time`;
  return prefix && keys.includes(`${prefix}/meta`) ? prefix : null;
}

/** The events in a room's entries: tombstones, malformed values and anything this app could not draw are not events. */
export function storedEvents(entries: { id: string; record: unknown }[], isPrivate: boolean): Stored[] {
  const out: Stored[] = [];
  for (const { id, record } of entries) {
    const r = record as { value?: unknown; tomb?: unknown } | null;
    if (!r || typeof r !== "object" || r.tomb === true || eventProblem(r.value) !== null) continue;
    out.push({ id, value: r.value as ScheduleEvent, private: isPrivate, readOnly: true });
  }
  return out;
}

const WEEKDAYS = ["Sunday", "Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday"];
const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
/** "today", "tomorrow", "on Monday", or "on 8 Jan" from a week away: no locale is assumed, the worker may not have one. */
function dayWord(ts: number, now: number): string {
  const days = Math.round((startOfDay(ts) - startOfDay(now)) / 86_400_000), day = new Date(ts);
  return days <= 0 ? "today" : days === 1 ? "tomorrow" : `on ${days < 7 ? WEEKDAYS[day.getDay()] : `${day.getDate()} ${MONTHS[day.getMonth()]}`}`;
}

/** The words for when the next thing starts, shown even where the title is hidden: no title, only how soon. */
export function glanceOf(next: { start: number; end: number } | undefined, now: number): { text: string; icon: string } {
  if (!next) return { text: "Clear", icon: "cal" };
  if (statusOf(next, now) === "live") return { text: "Live now", icon: "cal" };
  const minutes = Math.max(1, Math.ceil((next.start - now) / 60_000));
  if (minutes < 60) return { text: `Next in ${minutes} min`, icon: "cal" };
  if (minutes < 24 * 60) return { text: `Next in ${Math.round(minutes / 60)} h`, icon: "cal" };
  return { text: `Next ${dayWord(next.start, now)}`.slice(0, 24), icon: "cal" };
}

/**
 * The widget's Join button, for the first row that can be joined now. It is the decision the join action makes (`pickJoinable`),
 * so a button is never offered that the action would refuse. It is the widget's own button and not the row's, so the smallest
 * card and the menu bar have it too. Only the event's id goes into it: no title, link or notes.
 */
function joinButton(rows: Occurrence[], now: number): Pick<ScheduleWidget, "actions"> {
  const at = rows.findIndex((o) => "occ" in pickJoinable([o], o.eventId, now));
  const o = rows[at];
  return o ? { actions: [{ id: JOIN_ACTION, label: at === 0 ? "Join" : "Join next", icon: "present", input: { id: o.eventId } }] } : {};
}

/** One line becomes one of the person's own events (typedAsk.ts); what is missing is said, and the words stay in the box. */
const ADD: ScheduleWidget["add"] = { id: TYPE_ACTION, label: "Add an event", field: "line", placeholder: PLACEHOLDER };

/** "45 min", "2 h", "1 h 30 min". */
function shortFor(minutes: number): string {
  const h = Math.floor(minutes / 60), m = minutes % 60;
  return [h ? `${h} h` : "", m ? `${m} min` : ""].filter(Boolean).join(" ");
}

/** How long, in one number and its unit: minutes up to two hours, then hours, then days. */
function longIn(from: number, to: number): { value: number; unit: string } {
  const minutes = Math.max(1, Math.ceil((to - from) / MINUTE));
  if (minutes < 120) return { value: minutes, unit: "min" };
  if (minutes < 48 * 60) return { value: Math.round(minutes / 60), unit: "hours" };
  return { value: daysBetween(startOfDay(from), startOfDay(to)), unit: "days" };
}

/** The part of an hour in which something that has started still counts as the thing in front. The kit marks the same row as now. */
const JUST_STARTED = 15 * MINUTE;
/**
 * The figure over the list: how long until the next one starts ("25" "min to go"). What began a moment ago, or has nothing
 * after it, says how long it still goes on ("20" "min left").
 */
function countdown(rows: Occurrence[], now: number): Pick<ScheduleWidget, "value" | "subtitle" | "endsAt"> {
  const front = rows.find((o) => o.value.start >= now - JUST_STARTED) ?? rows[rows.length - 1];
  if (!front) return {};
  const on = front.value.start <= now;
  const at = on ? front.value.end : front.value.start;
  const { value, unit } = longIn(now, at);
  return { value, subtitle: `${unit} ${on ? "left" : "to go"}`, ...(unit === "min" ? { endsAt: at } : {}) };
}

/** What lies between a row and the ones above it on the same day: "45 min gap", "Right after", "Overlaps". */
function gapBefore(rows: Occurrence[], i: number): string | null {
  const row = rows[i];
  if (!row || i === 0) return null;
  const free = Math.max(...rows.slice(0, i).map((o) => o.value.end));
  if (startOfDay(free) !== startOfDay(row.value.start)) return null;
  const minutes = Math.floor((row.value.start - free) / MINUTE);
  return minutes < 0 ? "Overlaps" : minutes < 5 ? "Right after" : `${shortFor(minutes)} gap`;
}

/** Where a row opens: that event on that day (openAt.ts reads it). Ids only. */
const openEvent = (o: Occurrence) => ({ app: APP_ID, view: "main", params: { eventId: o.eventId, day: o.day } });

/**
 * The next few events from every room read, soonest first. An "Only me" event (or any event of a personal workspace) is
 * marked `private`, so the host draws a bar instead of its title when Mini is locked, shared or presenting. The glance
 * carries no title either.
 */
export function nextWidget(events: Stored[], now = Date.now()): ScheduleWidget {
  // Whole days have a card of their own (daysUntil.ts); here one would stand at midnight and read "Live now" all day.
  const occurrences = expandEvents(events, { start: now, end: addDays(startOfDay(now), LOOKAHEAD_DAYS) }).filter((o) => !isWholeDays(o.value));
  const next = upNext(occurrences, now, MAX_ROWS);
  if (!next.length) return { kind: "empty", title: "Up next", updatedAt: now, empty: { text: "Nothing coming up." }, add: ADD, glance: glanceOf(undefined, now) };
  return {
    kind: "timeline", title: "Up next", updatedAt: now, ...countdown(next, now),
    items: next.map((o, i) => {
      const gap = gapBefore(next, i);
      const what = [statusOf(o.value, now) === "live" ? "Live now" : null, gap, o.value.live ? "Live in Mini" : null, ...(gap ? [] : [KIND_LABEL[o.value.kind], o.repeating ? "Repeats" : null])];
      return { id: o.id, title: o.value.title, subtitle: what.filter(Boolean).join(" · "), time: o.value.start, icon: KIND_ICON[o.value.kind], private: o.private, open: openEvent(o) };
    }),
    ...joinButton(next, now), add: ADD,
    glance: glanceOf(next[0].value, now),
  };
}

/**
 * The River's compact form as the widget, while Schedule's River lab is on: the next two islands of today (events that are
 * not check-ins), and the water before and between them in words. The words name no event, so they can show when Mini is
 * locked or shared; the rows carry the titles and are marked private like those of "Up next".
 */
export function islandsWidget(events: Stored[], now = Date.now()): ScheduleWidget {
  const today = startOfDay(now);
  const ahead = nextIslands(expandEvents(events, { start: today, end: addDays(today, 1) }), now);
  const words = islandsWords(ahead, false);
  const title = "Next two events";
  const open = { app: APP_ID, view: "main" };
  const first = ahead.islands[0];
  if (!first) return { kind: "empty", title, updatedAt: now, empty: { text: words.now }, add: ADD, glance: glanceOf(undefined, now) };
  return {
    kind: "timeline", title, updatedAt: now, ...countdown(ahead.islands, now),
    items: ahead.islands.map((o, i) => ({
      id: o.id, title: o.value.title,
      subtitle: i === 0 ? words.now : words.gap ?? "",
      time: o.value.start, icon: KIND_ICON[o.value.kind], private: o.private, open: openEvent(o),
    })),
    ...(ahead.islands.length === 1 && words.gap ? { footer: { text: words.gap, open } } : {}),
    ...joinButton(ahead.islands, now), add: ADD,
    glance: glanceOf(first.value, now),
  };
}
