// The "Up next" widget: pure shaping of what Schedule keeps in `storage.kv` into `WidgetData` (CONTRACT § 3.7). No DOM, no ctx.
// Events are collab-room entries, so with the app closed they are read from the same kv keys the room writes (as Canvas does):
//   collab/v1/p/schedule/e/<id>          a personal workspace's schedule (only this person ever sees it)
//   collab/v1/p/schedule-private/e/<id>  "Only me" events kept next to a team's schedule
//   collab/v1/t/<scope key>/schedule/e/<id>   a team's read cache; the scope key says which workspace or project
// Each entry is `{value, seq, by, at}` or a tombstone. The worker never talks to the team's server.
import { collabScopeKey } from "@mini/types";
import { isTeamWorkspace } from "@mini/types/workspace";
import { KIND_ICON, KIND_LABEL, addDays, eventProblem, expandEvents, startOfDay, statusOf, upNext, type Occurrence, type ScheduleEvent, type Stored } from "./model";
import { JOIN_ACTION, pickJoinable } from "./joinAction";
import { islandsWords, nextIslands } from "./river";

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
  items?: { id: string; title: string; subtitle: string; time: number; icon: string; private: boolean; open: { app: string; view: string }; action?: { id: string; label: string; input: { id: string } } }[];
  footer?: { text: string; open: { app: string; view: string } };
  empty?: { text: string };
  glance: { text: string; icon: string };
}

/** A personal workspace (or none): its schedule is only this person's. */
export const isPersonalContext = (c: WidgetContext) => !isTeamWorkspace(c);

export interface Room { prefix: string; /** Whose eyes only: shown redacted while Mini is locked. */ private: boolean }

/**
 * The rooms to read for this context out of a list of storage keys. "Only me" events are always this person's. A personal
 * workspace's own schedule counts as theirs too. A team's cache is read only for the workspace or project the person is in.
 */
export function scheduleRooms(keys: string[], c: WidgetContext): Room[] {
  const found = new Map<string, Room>();
  const personal = isPersonalContext(c);
  const { account, org, workspace, project } = c;
  // Use the same complete identity as the room writer, not matching names or suffixes.
  const team = !personal && account ? `collab/v1/t/${collabScopeKey(project ? "project" : "workspace", {
    account, ...(org ? { orgId: org } : {}), workspaceId: workspace, ...(project ? { projectId: project } : {}),
  })}/schedule` : null;
  for (const k of keys) {
    const m = /^(collab\/v1\/(?:p\/schedule(?:-private)?|t\/[^\n]+?\/schedule))\/(?:meta|e\/[^/]+|a\/[^/]+)$/.exec(k);
    if (!m) continue;
    const prefix = m[1]!;
    if (prefix === "collab/v1/p/schedule-private") found.set(prefix, { prefix, private: true });
    else if (prefix === "collab/v1/p/schedule") { if (personal) found.set(prefix, { prefix, private: true }); }
    else if (prefix === team) found.set(prefix, { prefix, private: false });
  }
  return [...found.values()].sort((a, b) => a.prefix.localeCompare(b.prefix));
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

const WEEKDAYS = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"];
/** "Today", "Tomorrow" or the weekday: no locale is assumed, the worker may not have one. */
function dayWord(ts: number, now: number): string {
  const days = Math.round((startOfDay(ts) - startOfDay(now)) / 86_400_000);
  return days <= 0 ? "Today" : days === 1 ? "Tomorrow" : WEEKDAYS[new Date(ts).getDay()]!;
}

/** The words for when the next thing starts, shown even where the title is hidden: no title, only how soon. */
export function glanceOf(next: { start: number; end: number } | undefined, now: number): { text: string; icon: string } {
  if (!next) return { text: "Clear", icon: "cal" };
  if (statusOf(next, now) === "live") return { text: "Live now", icon: "cal" };
  const minutes = Math.max(1, Math.ceil((next.start - now) / 60_000));
  if (minutes < 60) return { text: `Next in ${minutes} min`, icon: "cal" };
  if (minutes < 24 * 60) return { text: `Next in ${Math.round(minutes / 60)} h`, icon: "cal" };
  return { text: `Next ${dayWord(next.start, now).toLowerCase()}`.slice(0, 24), icon: "cal" };
}

const JOIN_LABEL = "Join";

/**
 * The first row that can be joined now, or -1. It is the decision the join action makes (`pickJoinable`), so a button is never
 * offered that the action would refuse. Only the event's id goes into the button: no title, link or notes.
 */
const joinRow = (rows: Occurrence[], now: number): number => rows.findIndex((o) => "occ" in pickJoinable([o], o.eventId, now));
const joinAction = (o: Occurrence) => ({ id: JOIN_ACTION, label: JOIN_LABEL, input: { id: o.eventId } });

/**
 * The next few events from every room read, soonest first. An "Only me" event (or any event of a personal workspace) is
 * marked `private`, so the host draws a bar instead of its title when Mini is locked, shared or presenting. The glance
 * carries no title either.
 */
export function nextWidget(events: Stored[], now = Date.now()): ScheduleWidget {
  const occurrences = expandEvents(events, { start: now, end: addDays(startOfDay(now), LOOKAHEAD_DAYS) });
  const next = upNext(occurrences, now, MAX_ROWS);
  if (!next.length) return { kind: "empty", title: "Up next", updatedAt: now, empty: { text: "Nothing coming up. Plan something in Schedule and it shows up here." }, glance: glanceOf(undefined, now) };
  const open = { app: APP_ID, view: "main" };
  const join = joinRow(next, now);
  return {
    kind: "timeline", title: "Up next", updatedAt: now,
    items: next.map((o, i) => ({
      id: o.id, title: o.value.title,
      subtitle: [statusOf(o.value, now) === "live" ? "Live now" : null, o.value.live ? "Live in Mini" : null, KIND_LABEL[o.value.kind], o.repeating ? "Repeats" : null].filter(Boolean).join(" · "),
      time: o.value.start, icon: KIND_ICON[o.value.kind], private: o.private, open,
      ...(i === join ? { action: joinAction(o) } : {}),
    })),
    footer: { text: "Open Schedule", open },
    glance: glanceOf(next[0]!.value, now),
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
  const title = "Next two islands";
  const open = { app: APP_ID, view: "main" };
  const first = ahead.islands[0];
  if (!first) return { kind: "empty", title, updatedAt: now, empty: { text: words.now }, glance: glanceOf(undefined, now) };
  const join = joinRow(ahead.islands, now);
  return {
    kind: "timeline", title, updatedAt: now,
    items: ahead.islands.map((o, i) => ({
      id: o.id, title: o.value.title,
      subtitle: i === 0 ? words.now : words.gap ?? "",
      time: o.value.start, icon: KIND_ICON[o.value.kind], private: o.private, open,
      ...(i === join ? { action: joinAction(o) } : {}),
    })),
    footer: { text: ahead.islands.length === 1 ? words.gap ?? "Open Schedule" : "Open Schedule", open },
    glance: glanceOf(first.value, now),
  };
}
