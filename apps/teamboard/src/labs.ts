// Board's own Labs switches: boolean settings in manifest.json, all off by default and followed live (useBoardLabs.ts).

/** Walk the board: a stand-up run from the board (walk.ts, WalkBoard.tsx). */
export const WALK_LAB = "labsWalkBoard";
/** Who has room: how the board's open tasks are spread (room.ts, WhoHasRoom.tsx). */
export const ROOM_LAB = "labsWhoHasRoom";
/** Cards gone quiet: started cards that have not changed for a while (quiet.ts, QuietCards.tsx). */
export const QUIET_LAB = "labsQuietCards";
/** Since you last looked: what changed on the board between two visits (since.ts, SinceYou.tsx). */
export const SINCE_LAB = "labsSinceYou";
/** Tasks from a list: pasted lines as tasks (listTasks.ts, TasksFromList.tsx). */
export const LIST_LAB = "labsTasksFromList";
/** Room in a column: how many cards a person wants a column to hold (columnRoom.ts, ColumnLimit.tsx). */
export const COLUMN_LAB = "labsColumnRoom";
/** Change several tasks: one change for the selected tasks (severalTasks.ts, SelectBar.tsx). */
export const SEVERAL_LAB = "labsSeveralTasks";
/** Due dates ahead: open tasks by day, the next two weeks (dueAhead.ts, DueStrip.tsx). */
export const DUE_LAB = "labsDueAhead";
/** Plan today: the tasks a person picks for today, and what slipped (todayPicks.ts, useToday.tsx, PlanToday.tsx). */
export const PLAN_LAB = "labsPlanToday";

/** Your own views of the board: a name for the view, filters, search and sort that are on (savedViews.ts, SavedViews.tsx). */
export const VIEWS_LAB = "labsSavedViews";

/** Conversations as briefs: the Inbox's list, letters and answers to one line (@mini/briefs). */
export const INBOX_LAB = "labsInboxBrief";

/** Whether one Labs switch is on in Board's settings. Anything but a plain `true` reads as off. */
export function boardLab(settings: unknown, key: string): boolean {
  return typeof settings === "object" && settings !== null && (settings as Record<string, unknown>)[key] === true;
}
