// Board's own Labs switches: boolean settings in manifest.json, all off by default and followed live (useBoardLabs.ts).

/** Walk the board: a stand-up run from the board (walk.ts, WalkBoard.tsx). */
export const WALK_LAB = "labsWalkBoard";
/** Stand-up to check-in: the end of a walk as a check-in to post (walkPost.ts, useWalkPost.ts, WalkCheckin.tsx). Only inside Walk the board. */
export const CHECKIN_LAB = "labsWalkCheckin";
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
/** The week on the board: tasks by the day they are due (week.ts, WeekBoard.tsx). */
export const WEEK_LAB = "labsWeekBoard";
/** Is it here already?: tasks with nearly the same title, while a new one is typed (hereAlready.ts, HereAlreadyList.tsx). */
export const HERE_LAB = "labsHereAlready";
/** Tasks that come round: work that comes back every week or month (comesRound.ts, useRounds.ts, ComesRoundView.tsx). */
export const ROUND_LAB = "labsComesRound";

/** One line as a task: who, when it is due and time for it, read from the end of a new title (lineRead.ts, TaskLine.tsx). */
export const LINE_LAB = "labsTaskLine";

/** My tasks everywhere: open tasks from every workspace in one list (everywhere.ts, digest.ts, EverywhereList.tsx). */
export const EVERYWHERE_LAB = "labsEverywhere";

/** Conversations as briefs: the Inbox's list, letters and answers to one line (@mini/briefs). */
export const INBOX_LAB = "labsInboxBrief";

/** Whether one Labs switch is on in Board's settings. Anything but a plain `true` reads as off. */
export function boardLab(settings: unknown, key: string): boolean {
  return typeof settings === "object" && settings !== null && (settings as Record<string, unknown>)[key] === true;
}
