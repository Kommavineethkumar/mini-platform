// "Add to a task…": the open note as linked work on a task of Board. One press opens Board with small view params under one key,
// `addWork`; Board shows what it got, the person picks the task there, and nothing is written until they do. Only the note's
// title and the way back to it travel: none of its text, and nobody's name. Pure but for `openBoard`; App.tsx saves the note first.
//
// A task on a team's board is read by the team, so only a note the team has too is offered (`canAddWork`). A personal
// workspace has its own Board on this device, beside the notes, and any saved note can go there.
import { isTeamWorkspace, type WorkspaceAt } from "@mini/types/workspace";
import { titleOf } from "./core";
import { BOARD_APP } from "./surface";

/** The same words, and Board's own icon, in every app that sends work to a task. */
export const ADD_WORK_LABEL = "Add to a task…";
export const ADD_WORK_ICON = "kanban";

export interface AddWork { addWork: { v: 1; id: string; at: number; from: "notes"; title: string; back: { noteId: string } } }

const NOTE_ID = /^[A-Za-z0-9][A-Za-z0-9._:-]{0,79}$/;
// biome-ignore lint/suspicious/noControlCharactersInRegex: the rule is about control characters
const UNPRINTED = /[\u0000-\u001f\u007f-\u009f\u2028\u2029\s]+/g;

/** Where the open note is. `at` is the window's own place, which is also where Board opens. */
export interface NotePlace { at: WorkspaceAt | null | undefined; saved: boolean; teamNote: boolean }

/**
 * Whether the open note can go on a task here. Not before its first save: there is nothing to open. Not from a personal copy, or
 * any note on this device alone, when Board opens on the team's board: the link would open for nobody else, and would tell
 * them the title of a note they were never shown.
 */
export const canAddWork = (n: NotePlace): boolean => n.saved && (n.teamNote || !isTeamWorkspace(n.at));

/** The note's title on one line, as Board takes it (`titleOf` cuts it to 80, Board takes 120); a cut never leaves half of an emoji. */
export const workTitle = (text: string): string =>
  titleOf(text).replace(UNPRINTED, " ").replace(/[\uD800-\uDBFF](?=…$)/, "").trim() || "Untitled";

function workId(random: () => number = Math.random): string {
  let out = "";
  for (let i = 0; i < 16; i++) out += Math.floor(random() * 36).toString(36);
  return out;
}

/** What goes to Board for this note, or null when its id is not one Board can keep. */
export function addWork(noteId: string, text: string, now: number, id: string = workId()): AddWork | null {
  return NOTE_ID.test(noteId) ? { addWork: { v: 1, id, at: now, from: "notes", title: workTitle(text), back: { noteId } } } : null;
}

export const ADD_WORK_WORDS = {
  typing: "Finish typing before adding this note to a task.",
  unsaved: "This note is not saved yet, so it was not added to a task. Save it, then try again.",
  /** Written while offline: a teammate who opened the link now would not find it, or find it as it was. */
  onItsWay: "What you wrote last has not reached your team yet, so this note was not added to a task. Try again when you are back online.",
  badId: "This note cannot be linked from a task.",
  missing: "Board is not installed here. Install it from the Library, then try again.",
  off: "Board is turned off. Turn it on in the Library, then try again.",
} as const;

/** A task's link to a team note, opened while the person works in their own copy, made before that note was. */
export const NOT_IN_COPY = "That note is in your team’s notes, not in your personal copy. Choose Back to team, then open it again.";

export interface BoardHost {
  request(method: string, path: string): Promise<unknown>;
  openView(o: { app: string; view: string; params: Record<string, unknown> }): void;
}

/**
 * Opens Board with these params. Null when it went, else why not, in words. The shell does not say whether an open worked, so
 * the installed apps are asked first; a list that cannot be read stops nothing. `still`: the same note is open, here, as when the person pressed.
 */
export async function openBoard(work: AddWork, host: BoardHost, still: () => boolean): Promise<string | null> {
  const apps = await host.request("GET", "/api/v1/apps?context=current").catch(() => null);
  if (!still()) return null;
  if (Array.isArray(apps)) {
    const board = (apps as ({ id?: unknown; enabled?: unknown } | null)[]).find((a) => a?.id === BOARD_APP);
    if (!board) return ADD_WORK_WORDS.missing;
    if (board.enabled === false) return ADD_WORK_WORDS.off;
  }
  try { host.openView({ app: BOARD_APP, view: "main", params: { ...work } }); return null; }
  catch (e) { return `Board could not be opened: ${e instanceof Error ? e.message : String(e)}`; }
}
