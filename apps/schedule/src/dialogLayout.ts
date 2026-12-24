// What stands where in the event dialog, so that a person who opens an event to change its time meets the fields and nothing else.
// Pure: EventDialog.tsx draws the fields, EventKnown.tsx everything under them. The order of the window:
//
//   1  "Are you coming?", only while this person is asked and has not answered
//   2  the fields, with short lines about the time under the times and one question at most
//   3  "About this event", one group: how it stands and what it is for, one row of buttons, folded lines with what is in them,
//      and last what other apps answer later, so that nothing above it moves
//   4  the foot: Delete, More, Cancel and Save. More holds every button there is no room for
//
// To add something to the window: a button gets a name here and a place in ROW or MENU, anything longer than a line is a fold.
import { REPEAT_LABEL, REPEAT_UNIT } from "./model";
import type { Draft } from "./form";

/** Every button about the event as a whole. */
<<<<<<< HEAD
export type ActId = "notes" | "sharedNotes" | "followUp" | "makeTasks" | "sendLeft" | "focus" | "links" | "board" | "recipe" | "makeApp" | "away" | "duplicate" | "send" | "toTask" | "toProject" | QuestionId;
=======
export type ActId = "notes" | "agent" | "followUp" | "makeTasks" | "sendLeft" | "focus" | "links" | "board" | "recipe" | "makeApp" | "away" | "duplicate" | "send" | "toTask" | "toProject" | QuestionId;
>>>>>>> origin/main
/** What the form may ask, one at a time: whether a meeting is there already, whether these are several events, whether others should pick the time. */
export type QuestionId = "readyThere" | "several" | "askTimes";

/** The most buttons in the row. */
export const ROW_MAX = 3;
/** What may stand in the row, the likeliest first: a meeting that is over leads on, one to come is got ready for. */
<<<<<<< HEAD
const ROW: readonly ActId[] = ["notes", "followUp", "makeTasks", "sendLeft", "sharedNotes", "focus", "links", "board"];
/** The same list goes on in the menu, after what is done with the event itself. */
const OWN: readonly ActId[] = ["duplicate", "away", "focus", "send", "toTask", "toProject"];
const MENU: readonly ActId[] = ["readyThere", "several", "askTimes", "notes", "sharedNotes", "followUp", "makeTasks", "sendLeft", "links", "board", "recipe", "makeApp"];
=======
const ROW: readonly ActId[] = ["notes", "agent", "followUp", "makeTasks", "sendLeft", "focus", "links", "board"];
/** The same list goes on in the menu, after what is done with the event itself. */
const OWN: readonly ActId[] = ["duplicate", "away", "focus", "send", "toTask", "toProject"];
const MENU: readonly ActId[] = ["readyThere", "several", "askTimes", "notes", "agent", "followUp", "makeTasks", "sendLeft", "links", "board", "recipe", "makeApp"];
>>>>>>> origin/main
const QUESTIONS: readonly QuestionId[] = ["readyThere", "several", "askTimes"];

/** `here`: what can stand in the row right now. `shown`: what does. A button keeps its place, whatever an app answers later. */
export function rowOf(here: readonly ActId[], shown: readonly ActId[]): ActId[] {
  const kept = shown.filter((a) => here.includes(a));
  return [...kept, ...ROW.filter((a) => here.includes(a) && !kept.includes(a))].slice(0, ROW_MAX);
}
/** The rest, in two groups: what is done with the event itself, and what leads on from it. */
export function menuOf(here: readonly ActId[], elsewhere: readonly ActId[]): ActId[][] {
  const left = (of: readonly ActId[]) => of.filter((a) => here.includes(a) && !elsewhere.includes(a));
  return [left(OWN), left(MENU)].filter((g) => g.length > 0);
}
/** The one question the form asks in sight; any other is in the menu. */
export const questionOf = (here: readonly QuestionId[]): QuestionId | null => QUESTIONS.find((q) => here.includes(q)) ?? null;

/** Whether a draft has anything in the fields under "More options". */
export const hasExtras = (d: Draft, notesInSight = false): boolean =>
  d.repeat !== "none" || !!d.people.trim() || !!d.link.trim() || d.live || (!notesInSight && !!d.notes.trim());
/**
 * "More options" starts open when it holds something. For a meeting that is there already it holds something nearly always, and
 * open it would push everything about the meeting out of sight: there its closed line says what is in it (`extrasSaid`). Someone
 * who can only read finds it open.
 */
export const opensMore = (d: Draft, o: { notesInSight: boolean; meeting: boolean; readOnly: boolean }): boolean =>
  hasExtras(d, o.notesInSight) && (!o.meeting || o.readOnly);

const NAMES = 2;
/** What the closed line of "More options" says: what is filled in, or what can be. */
export function extrasSaid(d: Draft, o: { notesInSight: boolean; oneDate: boolean }): string {
  if (!hasExtras(d, o.notesInSight)) return `${o.oneDate ? "People" : "Repeat, people"}, join link, live session${o.notesInSight ? "" : ", notes"}`;
  const unit = REPEAT_UNIT[d.repeat], every = Number(d.every) || 1;
  const names = d.people.split(",").map((n) => n.trim()).filter(Boolean), more = names.length - NAMES;
  const said = [
    d.repeat !== "none" && (unit && every > 1 ? `Every ${every} ${unit}s` : REPEAT_LABEL[d.repeat]),
    names.length > 0 && `${names.slice(0, NAMES).join(", ")}${more > 0 ? ` and ${more} more` : ""}`,
    d.link.trim() && "join link", d.live && "live session", !o.notesInSight && d.notes.trim() && "notes",
  ].filter((x): x is string => typeof x === "string" && !!x).join(" · ");
  return said.slice(0, 1).toUpperCase() + said.slice(1);
}

/** The folded lines of the group, in the order they stand. */
export type FoldId = "people" | "away" | "talk" | "earlier" | "ready";
const FOLDS: readonly FoldId[] = ["people", "away", "talk", "earlier", "ready"];
export const foldsInOrder = <T extends { id: FoldId }>(folds: readonly T[]): T[] => [...folds].sort((a, b) => FOLDS.indexOf(a.id) - FOLDS.indexOf(b.id));

/** How much room is kept for what comes a moment later, so that the foot of the window stays where it is. */
export interface Room { /** The row of buttons. */ row: boolean; /** The line under it, which says who sees the notes. */ line: boolean; /** Lines at the end: last time's notes, and what is open with the people on it. */ late: number }
export const roomFor = (o: { /** A button that is there at once. */ acts: boolean; notes: boolean; repeats: boolean; people: boolean }): Room =>
  ({ row: o.acts || o.notes, line: o.notes, late: (o.notes && o.repeats ? 1 : 0) + (o.people ? 1 : 0) });
