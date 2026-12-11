// Customs (labs, moonshots.html#customs), round forty-seven: walls on the Terminal.
//
// The hub names the Terminal in "the risk that could kill it": "a terminal `cat` ... never passes the host". Rounds
// thirty-five to forty-five walled Notes notes, workspace files and panes, but the Terminal was open both ways:
// - a run in Client Atlas could type `cat atlas-pricing.md` into a shell, and a later run in Client Birch, in any chat,
//   could read that shell's scrollback (`terminal.output.v1`) or type into it again;
// - a run in Client Birch could type `cat` with the name of a file a run wrote in Client Atlas, a file round thirty-eight
//   already keeps from Birch's Files and Editor calls, and read it back through the shell.
//
// So the Agent keeps which shell sessions a run in a Room started or typed into, in its own storage (`customs:terminal`:
// the session id, the Room and when; nothing is added to the session or to the Terminal app). A run in another Room (or the
// hallway, or a run no Agent window started):
// - never gets such a session in what the Terminal returns (the session list, the running sessions widget): it is taken
//   out, and the run is told how many stayed in which Room, never a title, a folder or an id;
// - cannot read such a session's output or type into it: a call that names it is not sent, and output read from the active
//   session is held back whole when that session is one of them (it is read only, so nothing was done);
// - cannot clear the screen while such a session is open, since the Terminal picks the session to clear, not the run.
// And any run in a Room or the hallway cannot type a command that names a workspace file a run wrote in another Room (by its
// path, its name, or a pattern in its folder): the call is not sent.
// Each stop is a "Kept at the border" chip with "Ask in <Room> instead"; nothing is brought across.
//
// This only narrows what a run reads or does; nothing here widens it. A run with no Room (the lab off) is never walled and
// records nothing. Sessions the person uses themselves, and sessions a run used in the hallway, stay shared. The name check
// reads the command's own words; round forty-nine (`customs-reach.ts`) adds commands that reach a file without naming it
// (`grep -r`, `find -exec`, xargs, an archive) and output lines that name one. A script that opens files itself is not caught.
import { cleanRoom, isHallway, type RoomTag } from "./memory/rooms";
import type { CustomsStop } from "./memory/customs";
import { UNKNOWN_FILES_ROOM, cleanFilePath, fileItemId, type FileRoom, type FileRooms, type FilesHere } from "./customs-files";
import { reachedWalledFile } from "./customs-reach";
import { updateKv } from "./store";
import type { KvStore } from "./types";

/** The Terminal app, whose actions these walls cover (and no other app's). */
export const TERMINAL_APP = "dev.mini.terminal";

/** Where the record is kept in the Agent's own storage. */
export const TERMINAL_ROOMS_KEY = "customs:terminal";
/** The most sessions the record keeps; the oldest go first. */
export const MAX_SESSION_ROOMS = 200;
/** The Room a stop names when the record could not be read; such a stop gets no chip (there is no Room to ask in). */
export const UNKNOWN_TERMINAL_ROOM = "_unknown";

const SESSION_ID = /^[A-Za-z0-9_.:-]{1,200}$/;
const MAX_DEPTH = 4;

/** Where one session was used: the session id, the Room the run was in, and when. */
export interface SessionRoom {
  session: string;
  room: string;
  roomName?: string;
  at: number;
}

export type SessionRooms = ReadonlyMap<string, SessionRoom>;

const plain = (v: unknown): v is Record<string, unknown> => !!v && typeof v === "object" && !Array.isArray(v);
const sessionOf = (v: unknown): string | undefined => (typeof v === "string" && SESSION_ID.test(v) ? v : undefined);

/** Is this an action the walls cover? Only the Terminal's own `terminal.*` actions. */
export function isTerminalAction(action: { id: string; appId?: string }): boolean {
  return action.appId === TERMINAL_APP && action.id.startsWith("terminal.");
}

/** The record as stored, checked: anything malformed is dropped, never a throw. One per session, the latest kept. */
export function readSessionRooms(raw: unknown): SessionRoom[] {
  if (!Array.isArray(raw)) return [];
  const by = new Map<string, SessionRoom>();
  for (const v of raw) {
    if (!plain(v)) continue;
    const session = sessionOf(v.session);
    const tag = cleanRoom({ id: v.room, name: v.roomName });
    if (!session || !tag || isHallway(tag.id)) continue;
    const at = typeof v.at === "number" && Number.isFinite(v.at) ? v.at : 0;
    const prev = by.get(session);
    if (prev && prev.at > at) continue;
    by.set(session, { session, room: tag.id, ...(tag.name ? { roomName: tag.name } : {}), at });
  }
  return [...by.values()].sort((a, b) => a.at - b.at).slice(-MAX_SESSION_ROOMS);
}

/** Reads the record from the Agent's storage. `undefined` when it cannot be read: the caller then holds back (reads less). */
export async function readTerminalRooms(kv: Pick<KvStore, "get">): Promise<SessionRooms | undefined> {
  try {
    return new Map(readSessionRooms(await kv.get<unknown>(TERMINAL_ROOMS_KEY)).map((r) => [r.session, r]));
  } catch {
    return undefined;
  }
}

/** The record for `session` when a run in `here` may not reach it: used in another Room. */
export function walledSession(rooms: SessionRooms, session: unknown, here: RoomTag): SessionRoom | undefined {
  const id = sessionOf(session);
  const r = id ? rooms.get(id) : undefined;
  return r && r.room !== here.id ? r : undefined;
}

/** The stop for `count` sessions kept in `room`. Never names a session. */
function terminalStop(room: string, roomName: string | undefined, count: number): CustomsStop {
  return { room, ...(roomName ? { roomName } : {}), itemId: "session", kind: "terminal", count: Math.max(1, Math.min(count, 9999)) };
}

/** The first session used in another Room than `here`, if any. */
function anyWalled(rooms: SessionRooms, here: RoomTag): SessionRoom | undefined {
  for (const r of rooms.values()) if (r.room !== here.id) return r;
  return undefined;
}

/**
 * The words of a typed command, as paths might appear in it: each quoted string whole (a name may hold spaces), then the
 * command split on spaces and shell punctuation with quotes dropped.
 */
export function commandWords(data: string): string[] {
  const plainText = data.replace(/\\(.)/g, "$1");
  const quoted = [...plainText.matchAll(/"([^"]*)"|'([^']*)'/g)].map((m) => m[1] ?? m[2] ?? "");
  return [...quoted, ...plainText.split(/[\s"'`;|&<>()=,{}$]+/)].filter((w) => w && w.length <= 1024);
}

const baseName = (p: string) => p.slice(p.lastIndexOf("/") + 1);

/** A shell pattern as a regular expression: `**` any path, `*` and `?` within one name, `[...]` a class. */
function globRegex(word: string): RegExp | undefined {
  let src = "";
  for (let i = 0; i < word.length; i++) {
    const ch = word.charAt(i);
    if (ch === "*") {
      if (word[i + 1] === "*") {
        src += ".*";
        i++;
      } else src += "[^/]*";
    } else if (ch === "?") src += "[^/]";
    else if (ch === "[") {
      const end = word.indexOf("]", i + 2);
      if (end < 0) src += "\\[";
      else {
        const body = word.slice(i + 1, end).replace(/^!/, "^").replace(/\\/g, "\\\\");
        src += `[${body}]`;
        i = end;
      }
    } else src += ch.replace(/[.+^${}()|\\]/g, "\\$&");
  }
  try {
    return new RegExp(`^${src}$`, "i");
  } catch {
    return undefined;
  }
}

/**
 * Does `word`, a pattern with `*`, `?` or `[`, reach `path`? A pattern with no folder matches the file's name in any folder
 * (the shell's folder is not known); one with a folder matches the path, or its end.
 */
function patternReaches(word: string, path: string): boolean {
  if (!/[*?[]/.test(word)) return false;
  const clean = cleanFilePath(word);
  if (!clean) return false;
  const re = globRegex(clean.replace(/^\//, ""));
  if (!re) return true; // a pattern Mini cannot read could reach it: hold back
  const p = path.replace(/^\//, "");
  if (!clean.includes("/")) return re.test(baseName(p));
  const parts = p.split("/");
  for (let i = 0; i < parts.length; i++) if (re.test(parts.slice(i).join("/"))) return true;
  return false;
}

/**
 * The workspace file, written in another Room than `here`, that a typed command names: by its path (relative, or absolute
 * by its end), by its name alone, or by a pattern in its folder. Names match without regard to case, as the walls on files do.
 */
export function namedWalledFile(files: FileRooms, data: string, here: FilesHere): FileRoom | undefined {
  const walled = [...files.values()].filter((r) => r.room !== here.room.id && (!r.workspace || !here.workspace || r.workspace === here.workspace));
  if (!walled.length) return undefined;
  const words = commandWords(data);
  for (const r of walled) {
    const key = r.path.toLowerCase();
    const name = baseName(key);
    for (const w of words) {
      const clean = cleanFilePath(w)?.toLowerCase();
      if (clean && (clean === key || clean.endsWith(`/${key}`) || key.endsWith(`/${clean}`) || baseName(clean) === name)) return r;
      if (patternReaches(w, r.path)) return r;
    }
  }
  return undefined;
}

/**
 * Before a Terminal call is sent: the stop when it would read or type into a session used in another Room than `here`, type
 * a command that names a workspace file written in another Room (or reads one without naming it: `reached`), or clear a
 * screen while such a session is open (`noSession`:
 * the call has no session to check, so it is not sent). `rooms` undefined (the record could not be read) stops every call
 * that names a session or would clear, with no Room named; `files` undefined stops a typed command, the same way.
 */
export function terminalCallStop(rooms: SessionRooms | undefined, files: FileRooms | undefined, actionId: string, input: unknown, here: FilesHere | undefined): { stop: CustomsStop; reached?: true } | { noSession: true } | undefined {
  if (!here) return undefined;
  const inp = plain(input) ? input : {};
  if (/^terminal\.clear\.v\d+$/.test(actionId)) {
    if (!rooms) return { noSession: true };
    return anyWalled(rooms, here.room) ? { noSession: true } : undefined;
  }
  const named = /^terminal\.(input|output)\.v\d+$/.test(actionId) ? sessionOf(inp.sessionId) : undefined;
  if (named) {
    if (!rooms) return { stop: terminalStop(UNKNOWN_TERMINAL_ROOM, undefined, 1) };
    const r = walledSession(rooms, named, here.room);
    if (r) return { stop: terminalStop(r.room, r.roomName, 1) };
  }
  if (/^terminal\.input\.v\d+$/.test(actionId) && typeof inp.data === "string") {
    if (!files) return { stop: { room: UNKNOWN_FILES_ROOM, itemId: "file", kind: "files", count: 1 } };
    const f = namedWalledFile(files, inp.data, here);
    if (f) return { stop: { room: f.room, ...(f.roomName ? { roomName: f.roomName } : {}), itemId: fileItemId(f.path), kind: "files", count: 1 } };
    // Round forty-nine: a command that reads such a file without naming it (a recursive search, an archive, xargs).
    const g = reachedWalledFile(files, inp.data, here);
    if (g) return { stop: { room: g.room, ...(g.roomName ? { roomName: g.roomName } : {}), itemId: fileItemId(g.path), kind: "files", count: 1 }, reached: true };
  }
  return undefined;
}

/** What a Terminal result held back, per other Room. */
export interface TerminalKept {
  output: unknown;
  stops: CustomsStop[];
}

/**
 * After a Terminal call returns: the output with every session used in another Room than `here` taken out. In a list (the
 * session list, the widget's items) the item goes; a session's output read from the active one (`sessionId` on the result)
 * goes whole, and so does output that names no session while such a session is open. One stop per Room it kept. With no Room
 * nothing changes; with `rooms` undefined every session is held back.
 */
export function wallTerminalOutput(rooms: SessionRooms | undefined, actionId: string, output: unknown, here: RoomTag | undefined): TerminalKept {
  if (!here) return { output, stops: [] };
  const kept = new Map<string, { roomName?: string; count: number }>();
  const keep = (r: SessionRoom | undefined) => {
    const key = r?.room ?? UNKNOWN_TERMINAL_ROOM;
    const k = kept.get(key);
    if (k) k.count++;
    else kept.set(key, { ...(r?.roomName ? { roomName: r.roomName } : {}), count: 1 });
  };
  const stopsOf = () => [...kept.entries()].map(([room, k]) => terminalStop(room, k.roomName, k.count));
  const whole = { customs: "This terminal session was used in another room." };
  if (/^terminal\.output\.v\d+$/.test(actionId)) {
    const sid = plain(output) ? sessionOf(output.sessionId) : undefined;
    if (!rooms) {
      keep(undefined);
      return { output: whole, stops: stopsOf() };
    }
    const r = sid ? walledSession(rooms, sid, here) : anyWalled(rooms, here);
    if (!r) return { output, stops: [] };
    // With no session named on the result, Mini cannot tell which shell it read, so a walled one being open holds it back.
    keep(sid ? r : undefined);
    return { output: whole, stops: stopsOf() };
  }
  const WALLED = Symbol("walled");
  const hit = (v: Record<string, unknown>): boolean => {
    const sid = sessionOf(v.sessionId) ?? sessionOf(v.id);
    if (!sid) return false;
    if (!rooms) {
      keep(undefined);
      return true;
    }
    const r = walledSession(rooms, sid, here);
    if (!r) return false;
    keep(r);
    return true;
  };
  const walk = (v: unknown, depth: number): unknown => {
    if (depth > MAX_DEPTH) return v;
    if (Array.isArray(v)) return v.map((x) => walk(x, depth + 1)).filter((x) => x !== WALLED);
    if (!plain(v)) return v;
    // Only an item in a list is a session (the top-level object's own `id` is not).
    if (depth > 0 && hit(v)) return WALLED;
    const out: Record<string, unknown> = {};
    for (const [k, x] of Object.entries(v)) out[k] = typeof x === "object" ? walk(x, depth + 1) : x;
    return out;
  };
  const next = walk(output, 0);
  const stops = stopsOf();
  if (!stops.length) return { output, stops };
  // A widget's running count would still say how many there are; it says what is left.
  if (plain(next) && Array.isArray(next.items) && typeof next.subtitle === "string") next.subtitle = `${next.items.length} running`;
  return { output: next, stops };
}

/**
 * What the run reads in place of what stayed out. Names the Room (the person's own) and how many, never a session.
 */
export function terminalCustomsNote(stop: Pick<CustomsStop, "room" | "roomName" | "count">, o: { refused?: boolean } = {}): string {
  if (stop.room === UNKNOWN_TERMINAL_ROOM) {
    return o.refused
      ? "Mini could not tell which room this terminal session was used in, so the call was not made."
      : "Mini could not tell which room these terminal sessions were used in, so they were held back.";
  }
  const where = stop.roomName ? `another room (${stop.roomName})` : "another room";
  const n = Math.max(1, stop.count ?? 1);
  const what = o.refused
    ? `This terminal session was used in ${where} and stays there, so the call was not made.`
    : `${n === 1 ? "1 terminal session" : `${n} terminal sessions`} used in ${where} ${n === 1 ? "was" : "were"} left out of this result.`;
  return `${what} Do not try to reach it another way; suggest the person ask in that room, or start a session of your own.`;
}

/** What the run reads when a typed command named a file written in another Room. */
export function typedFileCustomsNote(stop: Pick<CustomsStop, "room" | "roomName">): string {
  if (stop.room === UNKNOWN_FILES_ROOM) return "Mini could not tell which room the workspace files were written in, so the command was not typed.";
  const where = stop.roomName ? `another room (${stop.roomName})` : "another room";
  return `This command names a workspace file written in ${where}, which stays there, so it was not typed. Do not try to reach it another way; suggest the person ask in that room.`;
}

/** What the run reads when it would clear a screen while a session used in another Room is open. */
export function noSessionCustomsNote(): string {
  return "A terminal session used in another room is open, and this call acts on whichever session is active, so it was not made. Start a session of your own with terminal.start.v1 and work there.";
}

/** The record with one session kept in `here`, within `max`. */
export function addSessionRoom(list: readonly SessionRoom[], session: string, here: RoomTag, at: number, max = MAX_SESSION_ROOMS): SessionRoom[] {
  const id = sessionOf(session);
  const tag = cleanRoom(here);
  if (!id || !tag || isHallway(tag.id)) return [...list];
  const next = list.filter((r) => r.session !== id);
  next.push({ session: id, room: tag.id, ...(tag.name ? { roomName: tag.name } : {}), at });
  return next.slice(-max);
}

/**
 * After a Terminal call succeeds in a Room: a session it started or typed into is kept there, so other Rooms are walled from
 * it. Not in the hallway (what it does stays shared) and not with no Room. Returns the session recorded, if any. Never throws.
 */
export async function recordSessionUse(kv: KvStore, actionId: string, input: unknown, output: unknown, here: RoomTag | undefined, at: number): Promise<string | undefined> {
  if (!here || isHallway(here.id)) return undefined;
  if (!/^terminal\.(start|input)\.v\d+$/.test(actionId)) return undefined;
  const session = (plain(output) ? sessionOf(output.sessionId) : undefined) ?? (plain(input) ? sessionOf(input.sessionId) : undefined);
  if (!session) return undefined;
  try {
    await updateKv<unknown>(kv, TERMINAL_ROOMS_KEY, (cur) => addSessionRoom(readSessionRooms(cur), session, here, at));
    return session;
  } catch {
    return undefined;
  }
}
