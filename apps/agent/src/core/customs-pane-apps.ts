// Customs (labs, moonshots.html#customs), round fifty-one: walls on Terminal and Editor panes.
//
// The hub: "A wall hangs on Rooms, not panes: move a pane into the other Room and it moves behind the wall." Round forty-two
// built that for the Browser's tabs and Notes' notes, from what the shell tells the Agent each Room holds (`room.panes`,
// `customs:panes`, by app and sidebar entry id). Two more apps put rows in those Rooms and were left open:
// - a Terminal session the person opened in Client Atlas's pane (its sidebar row is the session id). Round forty-seven only
//   walled shells a run had used in a Room, so a run in Client Birch could read that shell's scrollback, type into it, or
//   clear its screen;
// - a file the person pinned in the Editor and put in Client Atlas (its sidebar row is the file's workspace path). Round
//   thirty-eight only walled files a run had written in a Room, so a run in Birch could read it through Files, the Editor
//   or a typed `cat`.
//
// So the same record now also walls those two: a run in another Room, the hallway or the background gets the same walls as
// rounds thirty-eight, forty-seven and forty-nine give a run-written file or a run-used shell (the call is not sent, the
// item is taken out of what comes back, output lines that name the file are left out), worked out by the same code from the
// panes record. Each stop is a panes stop ("1 workspace file you put in Client Atlas stays there."), with Ask in that Room
// instead and never a bring, since the shell or file is the person's, in the Room they put it in.
//
// This only narrows what a run reads or does: it adds walls beside the existing ones and takes none away. A run with no Room
// (the lab off) is never walled, and what sits in the run's own Room or in no Room stays as it was. Only what the shell lists
// is walled: a Terminal session or a pinned Editor file that is a row in a Room; a file open in an Editor pane but not pinned
// has no row, so it is not.
import type { CustomsStop } from "./memory/customs";
import { EDITOR_APP, UNKNOWN_FILES_ROOM, filesCallStop, isFilesAction, readFileRooms, roomsByFile, wallFilesOutput, type FileRooms, type FilesHere } from "./customs-files";
import { UNKNOWN_PANES_ROOM, type PaneRooms } from "./customs-panes";
import { wallOutputLines } from "./customs-reach";
import { TERMINAL_APP, UNKNOWN_TERMINAL_ROOM, isTerminalAction, readSessionRooms, terminalCallStop, wallTerminalOutput, type SessionRooms } from "./customs-terminal";

/** The panes stop's `itemId` for a workspace file and for a Terminal session the person put in a Room. */
export const PANE_FILE = "file";
export const PANE_SESSION = "session";

/** What a pane item's key (`app\u0000id`) holds for `app`, or undefined. */
const idOf = (key: string, app: string): string | undefined => (key.startsWith(`${app}\u0000`) ? key.slice(app.length + 1) : undefined);

/**
 * The Editor files the person put in each Room, as the files walls read them (path, Room). No workspace is named: the shell
 * lists the window's own workspace's Rooms, and a record with no workspace walls that path in any workspace (reads less).
 * `undefined` when the panes record could not be read, so the files walls hold back what names a path.
 */
export function paneFileRooms(panes: PaneRooms | undefined): FileRooms | undefined {
  if (!panes) return undefined;
  const list: unknown[] = [];
  for (const [key, room] of panes) {
    const path = idOf(key, EDITOR_APP);
    if (path) list.push({ path, room: room.id, ...(room.name ? { roomName: room.name } : {}), at: 0 });
  }
  return roomsByFile(readFileRooms(list));
}

/** The Terminal sessions the person put in each Room, as the Terminal walls read them. `undefined` as above. */
export function paneSessionRooms(panes: PaneRooms | undefined): SessionRooms | undefined {
  if (!panes) return undefined;
  const list: unknown[] = [];
  for (const [key, room] of panes) {
    const session = idOf(key, TERMINAL_APP);
    if (session) list.push({ session, room: room.id, ...(room.name ? { roomName: room.name } : {}), at: 0 });
  }
  return new Map(readSessionRooms(list).map((r) => [r.session, r]));
}

/** A files or terminal stop worked out from the panes record, as the panes stop it is (never a path or a session id). */
export function asPaneStop(stop: CustomsStop): CustomsStop {
  const unknown = stop.room === UNKNOWN_FILES_ROOM || stop.room === UNKNOWN_TERMINAL_ROOM;
  return {
    room: unknown ? UNKNOWN_PANES_ROOM : stop.room,
    ...(stop.roomName && !unknown ? { roomName: stop.roomName } : {}),
    itemId: stop.kind === "terminal" ? PANE_SESSION : PANE_FILE,
    kind: "panes",
    count: Math.max(1, Math.min(stop.count ?? 1, 9999)),
  };
}

/** What the pre-send check decided: stop the call at the border, or refuse a clear (no session to check). */
export type PaneAppsCheck = { stop: CustomsStop; reached?: true } | { noSession: true } | undefined;

/**
 * Before a Files, Editor or Terminal call is sent: the stop when it names (or, for a typed command, reaches) a file or a
 * shell the person put in another Room than `here`, or clears a screen while such a shell is open. The call must then not
 * be sent. With no Room, or any other app, nothing changes.
 */
export function paneAppsCallStop(panes: PaneRooms | undefined, action: { id: string; appId?: string }, input: unknown, here: FilesHere | undefined): PaneAppsCheck {
  if (!here) return undefined;
  if (isFilesAction(action)) {
    const s = filesCallStop(paneFileRooms(panes), action.id, input, here);
    return s ? { stop: asPaneStop(s) } : undefined;
  }
  if (isTerminalAction(action)) {
    const t = terminalCallStop(paneSessionRooms(panes), paneFileRooms(panes), action.id, input, here);
    if (!t) return undefined;
    return "stop" in t ? { stop: asPaneStop(t.stop), ...(t.reached ? { reached: true as const } : {}) } : { noSession: true };
  }
  return undefined;
}

/** What the run reads when a typed command would read files it does not name, in folders that hold such a file. */
export function reachedPaneFileNote(stop: Pick<CustomsStop, "room" | "roomName">): string {
  if (stop.room === UNKNOWN_PANES_ROOM) return "Mini could not tell which room the workspace files are in, so the command was not typed.";
  const where = stop.roomName ? `another room (${stop.roomName})` : "another room";
  return `This command would read files it does not name, in folders that hold a workspace file the person put in ${where}, so it was not typed. Name the files this task needs instead. Do not try to reach that file another way; suggest the person ask in that room.`;
}

/** What a Files, Editor or Terminal result held back, per other Room. */
export interface PaneAppsKept {
  output: unknown;
  stops: CustomsStop[];
}

const PANE_SESSION_WHOLE = { customs: "This terminal session is one the person put in another room." };
const PANE_FILE_WHOLE = { customs: "This file is one the person put in another room." };

/**
 * After a Files, Editor or Terminal call returns: the output with every file or shell the person put in another Room than
 * `here` taken out (from a list, or the whole result when it is one), and Terminal output lines that name such a file left
 * out. One stop per Room and kind it kept. With no Room, or any other app, nothing changes.
 */
export function wallPaneAppsOutput(panes: PaneRooms | undefined, action: { id: string; appId?: string }, output: unknown, here: FilesHere | undefined): PaneAppsKept {
  if (!here) return { output, stops: [] };
  const whole = (v: unknown) => !!v && typeof v === "object" && !Array.isArray(v) && Object.keys(v).length === 1 && typeof (v as { customs?: unknown }).customs === "string";
  if (isFilesAction(action)) {
    const w = wallFilesOutput(paneFileRooms(panes), output, here);
    if (!w.stops.length) return { output, stops: [] };
    return { output: whole(w.output) ? PANE_FILE_WHOLE : w.output, stops: w.stops.map(asPaneStop) };
  }
  if (isTerminalAction(action)) {
    const t = wallTerminalOutput(paneSessionRooms(panes), action.id, output, here.room);
    let next = t.stops.length ? (whole(t.output) ? PANE_SESSION_WHOLE : t.output) : output;
    const lines = wallOutputLines(paneFileRooms(panes), action.id, next, here);
    if (lines.stops.length) next = lines.output;
    const stops = [...t.stops, ...lines.stops].map(asPaneStop);
    return stops.length ? { output: next, stops } : { output, stops: [] };
  }
  return { output, stops: [] };
}
