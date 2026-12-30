// "Coming up" on a project's and a workspace's Home (docs/design/portal-collaboration-and-pm.md, § 3): the target dates and open
// milestones of the next days, and the events of the team's Schedule for that same place, as one list by time; on a project's also its
// tasks that are due, and what the next meeting is to talk about. Pure: sections/ComingUp.tsx reads, draws and opens.
//
// The page reads as the team's, so an event only the reader can see is never in it, not even for its owner. What Schedule answers
// and what a milestone is called are other people's words: checked field by field, and one line of text.
import type { CoreEntry } from "@mini/types/coreRoom";
import { eventProblem, type ScheduleEvent } from "../../schedule/src/model";
import { readTalk } from "../../schedule/src/talk";
import type { Place } from "./itemDiscussions";
import { plain } from "./kept";
import { milestoneDay, targetDay } from "./projectDates";
import { addDays, isClosed, isoDay, type ProjectRow } from "./projects";
import type { ProjectHere } from "./workspaceHome";
import type { MeWorkspace, Milestone, OrgTask } from "./types";
import { bare } from "./util";

export const SCHEDULE = "dev.mini.schedule";
/** Schedule's answer for every app: what only the person can see comes as a time without words. */
export const EVENTS_LIST = "schedule.events.list.v1";
/** How far ahead the list goes, and its rows before "Show all". */
export const COMING_DAYS = 14;
export const COMING_LIMIT = 5;
const TITLE_MAX = 120;
/** The most events Schedule gives at once. */
const EVENTS_MAX = 100;

export type ComingOpens = { to: "event"; id: string; day: string } | { to: "task"; id: string } | { to: "milestone"; project: string; id: string } | { to: "target"; project: string };
export interface Coming {
  key: string;
  title: string;
  /** What it is, and whose where the list is of several projects. */
  line: string;
  day: string;
  /** When it starts; the start of the day for what has no time. */
  at: number;
  /** It has a time of its own, not only a day. */
  timed: boolean;
  opens: ComingOpens;
}
export type DatedProject = Pick<ProjectRow, "projectId" | "name" | "status" | "targetDate">;

const DAY = /^\d{4}-\d{2}-\d{2}$/, STAMP = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}$/;
const isObj = (v: unknown): v is Record<string, unknown> => !!v && typeof v === "object" && !Array.isArray(v);
const startOf = (day: string): number => new Date(`${day}T00:00:00`).getTime();

/**
 * Whether Mini knows this place for the person. An app may ask for a place by name, but a name Mini does not know is answered for the
 * workspace in front instead, and an admin sees boards here that are not in their own list.
 */
export function knowsPlace(workspaces: readonly MeWorkspace[], place: Place): boolean {
  const ws = workspaces.find((w) => bare(w.id) === bare(place.kind === "project" ? place.workspaceId : place.id));
  return !!ws && (place.kind === "workspace" || ws.projects.some((p) => bare(p.id) === bare(place.id)));
}

export const eventsAsked = (today: string) => ({ from: today, to: addDays(today, COMING_DAYS), limit: EVENTS_MAX });

/** Local wall time, as Schedule writes it, or null when it is no real one. */
function stampAt(v: unknown): number | null {
  if (typeof v !== "string" || !STAMP.test(v)) return null;
  const at = new Date(v);
  return isoDay(at) === v.slice(0, 10) ? at.getTime() : null;
}

/** The team's events that are not over, a repeating one only once, at its next time. Null when it is no answer, or Schedule could not read them. */
export function eventsIn(answer: unknown, today: string, now: number): Coming[] | null {
  if (!isObj(answer) || !Array.isArray(answer.events) || answer.problem) return null;
  const last = addDays(today, COMING_DAYS), next = new Map<string, Coming>();
  for (const e of answer.events.slice(0, EVENTS_MAX)) {
    // `busy` is an Only me event without its words, `private` one with them, which the person let other apps read.
    if (!isObj(e) || e.busy || e.private || typeof e.id !== "string" || !/^[^\s\p{Cc}]{1,256}$/u.test(e.id)) continue;
    const start = stampAt(e.start), end = stampAt(e.end);
    if (start === null || end === null || end <= Math.max(start, now)) continue;
    const day = isoDay(new Date(start)), was = next.get(e.id);
    if (day > last || (was && was.at <= start)) continue;
    // From midnight to midnight is Schedule's whole day. It is opened by the day Schedule names it by, which for an event that keeps
    // the clock of another place can be the one before or after.
    const timed = start !== startOf(day) || end !== startOf(isoDay(new Date(end)));
    next.set(e.id, { key: `event/${e.id}`, title: plain(e.title, TITLE_MAX) || "An event", line: "Schedule", day, at: start, timed, opens: { to: "event", id: e.id, day: typeof e.day === "string" && DAY.test(e.day) ? e.day : day } });
  }
  return [...next.values()];
}

export interface ComingInput {
  place: Place;
  projects: readonly DatedProject[];
  /** Null: not known. */
  milestones: readonly Milestone[] | null;
  events: readonly Coming[] | null;
  /** A project's own tasks, without those the page lists already. */
  tasks?: readonly OrgTask[] | undefined;
  /** `saidKey` of the dates another part of the screen says already. */
  said?: ReadonlySet<string>;
  today: string;
}
const saidKey = (project: string, day: string) => `${project} ${day}`;

/** What is ahead, the soonest first. */
export function comingUp({ place, projects, milestones, events, tasks, said, today }: ComingInput): Coming[] {
  const last = addDays(today, COMING_DAYS), many = place.kind === "workspace";
  const open = new Map(projects.filter((p) => p.projectId && !isClosed(p)).map((p) => [bare(p.projectId), p]));
  const dates: (Coming & { project: string; name: string })[] = [];
  const add = (day: string | undefined, project: string, name: string, title: string, kind: string, opens: ComingOpens) => {
    if (!day || day > last) return;
    dates.push({ key: `${opens.to}/${"id" in opens ? opens.id : project}`, title, line: [kind, many && name].filter(Boolean).join(" · "), day, at: startOf(day), timed: false, opens, project, name });
  };
  for (const [id, p] of open) {
    add(targetDay(p, today), id, plain(p.name, 80), "Target date", "", { to: "target", project: id });
  }
  for (const m of milestones ?? []) {
    // One of no project has no page to open on, and one of a finished project is history.
    const id = bare(m.projectId), p = open.get(id);
    if (p && m.id) add(milestoneDay(m, today), id, plain(p.name, 80), plain(m.title, TITLE_MAX) || "Milestone", "Milestone", { to: "milestone", project: id, id: m.id });
  }
  // "Add to Schedule" (projectDates.ts) makes an event of a date: the two are one thing, said once.
  const made = new Set(dates.map((d) => `${d.day} ${[d.title, d.name].filter(Boolean).join(" · ")}`));
  const rows: Coming[] = [
    ...dates.filter((d) => !said?.has(saidKey(d.project, d.day))).map(({ project: _p, name: _n, ...row }) => row),
    ...(events ?? []).filter((e) => !made.has(`${e.day} ${e.title}`)),
    // What is late already is said where the project stands, not among what is ahead.
    ...(tasks ?? []).flatMap((t): Coming[] => (t.done || !t.due || t.due < today || t.due > last ? [] : [{
      key: `task/${t.id}`, title: plain(t.title, TITLE_MAX) || "A task", line: ["Task due", plain(t.assigneeLabel, 80) || "nobody has it"].join(" · "), day: t.due, at: startOf(t.due), timed: false, opens: { to: "task", id: t.id },
    }])),
  ];
  return rows.sort((a, b) => a.at - b.at || Number(a.timed) - Number(b.timed) || a.title.localeCompare(b.title));
}

/** Points shown under the next meeting; the rest are in the meeting. */
export const POINTS_SHOWN = 3;
/**
 * What one time of a team event is to talk about and has not been yet, by Schedule's own rules (apps/schedule/src/talk.ts): each point
 * in the hand of whoever added it. An Only me event is in no room of the team, so it has none.
 */
export function pointsOf(events: readonly CoreEntry[], talk: readonly CoreEntry[], at: { id: string; day: string }): string[] {
  const known = new Map(events.flatMap((e) => (eventProblem(e.value) === null ? [[e.id, e.value as ScheduleEvent] as const] : [])));
  return known.has(at.id) ? readTalk(talk, known).of(at.id, at.day).flatMap((p) => (p.done ? [] : [plain(p.text, TITLE_MAX)])).filter(Boolean) : [];
}

/** The dates that these projects' own lines say ("Due in 3 days"). A line about something else, like what is overdue, says none. */
export const datesSaid = (rows: readonly ProjectHere[]): ReadonlySet<string> =>
  new Set(rows.flatMap(({ row, fact }) => (row.projectId && fact.day && /\bdue\b/i.test(fact.text ?? "") ? [saidKey(bare(row.projectId), fact.day)] : [])));

/** "Now", "Today", "Tomorrow, 10:00" or "Mon 28 Dec, 10:00", in the reader's own way of writing a date and a time. */
export function whenWords(c: Pick<Coming, "day" | "at" | "timed">, now: number): string {
  if (c.timed && c.at <= now) return "Now";
  const today = isoDay(new Date(now));
  const day = c.day <= today ? "Today" : c.day === addDays(today, 1) ? "Tomorrow"
    : new Date(startOf(c.day)).toLocaleDateString(undefined, { weekday: "short", day: "numeric", month: "short" });
  return c.timed ? `${day}, ${new Date(c.at).toLocaleTimeString(undefined, { hour: "numeric", minute: "2-digit" })}` : day;
}
