// "Open 3 things" on the reminder at the top of Mini (Labs, `labsBring`): the button for what the person wanted ready for an event
// (bring.ts). Pure, for the worker, which counts and puts the button there, and the app, which answers the press (readyPress.ts). The
// card says a number and nothing else: it can be in sight of others.
import { collabScopeKey } from "@mini/types";
import { notesActionId, notesOfAction, type NotesPress } from "./aroundMeeting";
import { bringKey } from "./bring";
import type { Occurrence } from "./model";

const PREFIX = "ready.", NOTES = "notes.";
const ID_MAX = 64;

/** The button's id: the event and its day, as the Notes button names them. */
export function readyActionId(o: Occurrence, onlyMe: boolean): string | null {
  const id = notesActionId(o, onlyMe)?.replace(NOTES, PREFIX) ?? null;
  return id && id.length <= ID_MAX ? id : null;
}
export const readyOfAction = (action: unknown): NotesPress | null =>
  typeof action === "string" && action.startsWith(PREFIX) ? notesOfAction(`${NOTES}${action.slice(PREFIX.length)}`) : null;
export const readyLabel = (count: number): string => `Open ${count} ${count === 1 ? "thing" : "things"}`;

/** The key of the schedule the worker runs for, as the screen's room has it (`room.scope.key`). A wrong one finds nothing. */
export function scheduleKey(c: { account?: string | undefined; org?: string | undefined; workspace: string; project?: string | undefined }): string {
  if (!c.account && !c.org) return collabScopeKey("personal", { workspaceId: c.workspace });
  return collabScopeKey(c.project ? "project" : "workspace", { ...(c.account ? { account: c.account } : {}), ...(c.org ? { orgId: c.org } : {}), workspaceId: c.workspace, ...(c.project ? { projectId: c.project } : {}) });
}

/** Where the list of an occurrence is kept. */
export const readyKey = (scope: string, o: Pick<Occurrence, "eventId">, onlyMe: boolean): string => bringKey(scope, `${onlyMe ? "me:" : ""}${o.eventId}`);
/** How many things are kept for that day. Only counted: the worker cannot read an address where the host gives it no `URL`, and the app reads each one again. */
export function countReady(kept: unknown, o: Pick<Occurrence, "repeating" | "day">): number {
  const items = typeof kept === "object" && kept !== null ? (kept as { items?: unknown }).items : null;
  if (!Array.isArray(items)) return 0;
  return items.filter((i: { id?: unknown; what?: unknown; day?: unknown } | null) =>
    typeof i?.id === "string" && typeof i.what === "object" && i.what !== null && (i.day === undefined || (o.repeating && i.day === o.day))).length;
}
/** The switch, as the worker reads the settings. */
export const opensReady = (settings: unknown): boolean => typeof settings === "object" && settings !== null && (settings as Record<string, unknown>).labsBring === true;
