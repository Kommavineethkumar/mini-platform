// "Add to Schedule" on a milestone or a project's target date: when it is offered, and the New event form Schedule is given
// (`create.event`, CONTRACT § 3.8). Nothing is saved by sending it: the person creates the event there.
//
// Pure, unit-tested in projectDates.test.ts. Names and descriptions are a teammate's words, and go along as text only.
import type { IntentDataMap } from "@mini/types";
import { plain } from "./kept";
import { isClosed, type ProjectRow } from "./projects";
import type { Milestone } from "./types";
import { cutLines, head, holdsSecret, TITLE_BYTES } from "./useShared";
import { bare } from "./util";

type Project = Pick<ProjectRow, "name" | "projectId">;
export interface EventRequest { intent: "create.event"; data: IntentDataMap["create.event"] }

const NOTES_MAX = 4_000;
/** What `placeOf` (place.ts) takes for an id: a way back that would open nothing is left out. */
const ID = /^[A-Za-z0-9_-]{1,100}$/;

/** A real calendar day that is today or later, or undefined. */
function dayAhead(date: unknown, today: string): string | undefined {
  if (typeof date !== "string" || !/^\d{4}-\d{2}-\d{2}$/.test(date) || date < today) return undefined;
  const at = new Date(`${date}T00:00:00Z`);
  return !Number.isNaN(at.getTime()) && at.toISOString().startsWith(date) ? date : undefined;
}

/** The day a milestone can go into Schedule on: open, with a due date that has not passed. */
export const milestoneDay = (m: Pick<Milestone, "status" | "dueDate">, today: string): string | undefined =>
  m.status === "closed" ? undefined : dayAhead(m.dueDate, today);

/** The same for the project's own target date. */
export const targetDay = (row: Pick<ProjectRow, "status" | "targetDate" | "projectId">, today: string): string | undefined =>
  row.projectId && !isClosed(row) ? dayAhead(row.targetDate, today) : undefined;

/** null when the words seem to hold a password or a key: they are not handed on. */
function eventOf(what: string, notes: unknown, start: string, row: Project, milestone?: string): EventRequest | null {
  const said = typeof notes === "string" ? notes.trim() : "";
  if ([what, row.name, said].some(holdsSecret)) return null;
  const project = bare(row.projectId), name = plain(row.name, 80);
  const back = ID.test(project) ? { view: "main", params: { section: "projects", project, ...(milestone && ID.test(milestone) ? { milestone } : {}) } } : undefined;
  return { intent: "create.event", data: {
    title: head([plain(what, 120), name].filter(Boolean).join(" · "), TITLE_BYTES) || "Milestone",
    ...(said ? { notes: cutLines(said, NOTES_MAX) } : {}), start, ...(back ? { back } : {}),
  } };
}

/** "Public launch · Spring launch" on its due date, with what the milestone says about itself as the notes. */
export const milestoneEvent = (m: Pick<Milestone, "id" | "title" | "description">, day: string, row: Project): EventRequest | null =>
  eventOf(m.title, m.description, day, row, m.id);

/** "Target date · Spring launch". What a project says about itself is not about that day, so it stays here. */
export const targetEvent = (row: Project, day: string): EventRequest | null => eventOf("Target date", undefined, day, row);
