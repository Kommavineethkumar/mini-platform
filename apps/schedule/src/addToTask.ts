// "Add to a task…" (Labs, `labsEventTasks`): the open event as linked work on a task of Board. One press opens Board with small view
// params under one key, `addWork`; Board shows what it got, the person picks the task there, and nothing is written until they do.
// The team then sees the link. The row of the same name in the dialog's More menu (sendOut.ts `eventToTask`) makes a link for the person
// alone, so an Only me event can go that way; App.tsx leaves that row out while this one is there.
// Only the event's title and the way back to it travel: no notes, no link, nobody's name, and no time (Board asks for that each
// time, taskEvents.ts). Pure; OnTasks.tsx draws it.
import { isTeamWorkspace, type WorkspaceAt } from "@mini/types/workspace";
import type { CollabScope } from "@mini/types";
import { LIMITS } from "./model";
import { clean } from "./reminders";

/** The same words, and Board's own icon, in every app that sends work to a task. */
export { TASK_LINK_ICON as TASK_ICON, TASK_LINK_LABEL as ADD_TO_TASK } from "@mini/sdk/taskLink";

/** What opens the event again (openAt.ts): a repeating event is linked as a whole, `day` is only where to look first. */
export interface EventBack { eventId: string; day: string }
export interface AddWork { addWork: { v: 1; id: string; at: number; from: "schedule"; title: string; back: EventBack } }

const EVENT_ID = /^[A-Za-z0-9._:-]{1,256}$/;
const bare = (id: string | null | undefined): string => (id ?? "").slice((id ?? "").lastIndexOf("/") + 1);

/** `at` is the window's own place, which is also where Board opens; `scope` is whose schedule the event is on. */
export interface EventPlace { at: (WorkspaceAt & { project?: string | null }) | null | undefined; scope: Pick<CollabScope, "kind" | "workspaceId" | "projectId">; onlyMe: boolean }

/**
 * Whether the event can go on a task here: only when everyone on that Board sees the event too. So never an Only me event, whose
 * title would reach the team, and never one of another project's or workspace's schedule. A personal workspace has both to itself.
 */
export function canAddEvent({ at, scope, onlyMe }: EventPlace): boolean {
  if (onlyMe) return false;
  if (!isTeamWorkspace(at)) return scope.kind === "personal";
  return scope.kind !== "personal" && bare(scope.workspaceId) === bare(at.workspace) && bare(scope.projectId) === bare(at.project);
}

function workId(random: () => number = Math.random): string {
  let out = "";
  for (let i = 0; i < 16; i++) out += Math.floor(random() * 36).toString(36);
  return out;
}

/** What goes to Board for this event, or null when its id is not one Board can keep. */
export function addEvent(back: EventBack, title: string, now: number, id: string = workId()): AddWork | null {
  return EVENT_ID.test(back.eventId) ? { addWork: { v: 1, id, at: now, from: "schedule", title: clean(title, LIMITS.title) || "Event", back: { eventId: back.eventId, day: back.day } } } : null;
}

export const ADD_WORDS = {
  gone: "This event is no longer on the schedule, so it was not added to a task.",
  /** Changed while offline: a teammate who opened the link now would not find it as it is here. */
  onItsWay: "The last change to this event has not reached your team yet, so it was not added to a task. Try again when you are back online.",
  badId: "This event cannot be linked from a task.",
} as const;
