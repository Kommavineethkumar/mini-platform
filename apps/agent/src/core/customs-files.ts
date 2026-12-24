// Customs (labs, moonshots.html#customs), round thirty-eight: walls on the workspace files a run writes.
//
// Round thirty-five walled the notes a run writes into the Notes app; the hub's "Atlas's price lands in Birch's brief" had a
// second way through: a run in Client Atlas writes the brief as a workspace file (Files' `files.write`, the Editor's
// `editor.write`), and a later run in Client Birch, in any chat, lists or searches the workspace and reads it. Files and the
// Editor carry no Room (they are not told which Room a window is in). A table made or added to in Tables is such a file too.
//
// So the Agent keeps where each file it wrote was written, in its own storage (`customs:files`: the path, the Room, the
// workspace and the checkpoints that write made; nothing is added to the file or to either app). A run in a Room that writes,
// creates, renames or restores a file records it there. A run in another Room (or the hallway, or a run no Agent window
// started):
// - never gets such a file in what Files or the Editor return (a folder list, a search with its snippets, recent files,
//   checkpoints, bookmarks): it is taken out, and the run is told how many stayed in which Room, never their names;
// - cannot read, write, create over, rename (or rename the folder holding), checkpoint or restore such a file by its path,
//   or diff or restore a checkpoint that write made: the call is not sent at all, so a run on one side cannot act on the other.
// Each such stop is a "Kept at the border" chip (kind `files`) with "Ask in <Room> instead"; nothing is brought across, since
// the file belongs to the workspace, not to the Agent, and the person can open it themselves.
//
// This only narrows what a run reads or changes; nothing here widens it. A run with no Room (the lab off) is never walled and
// records nothing. Files the person writes, and files a run writes in the hallway, carry no Room and stay shared. Paths match
// without regard to case, since a workspace on macOS or Windows treats "Atlas.md" and "atlas.md" as one file.
import { cleanRoom, isHallway, type RoomTag } from "./memory/rooms";
import type { CustomsStop } from "./memory/customs";
import { updateKv } from "./store";
import type { KvStore } from "./types";

/** The apps whose path actions these walls cover (and no other app's). */
export const FILES_APP = "dev.mini.files";
export const EDITOR_APP = "dev.mini.editor";
export const TABLES_APP = "dev.mini.tables";

/** Where the record is kept in the Agent's own storage. */
export const FILES_ROOMS_KEY = "customs:files";
/** The most files the record keeps; the oldest go first. */
export const MAX_FILE_ROOMS = 1000;
/** The most checkpoints kept per file. */
const MAX_CHECKPOINTS = 8;
/** The Room a stop names when the record could not be read; such a stop gets no chip (there is no Room to ask in). */
export const UNKNOWN_FILES_ROOM = "_unknown";

/** Where one file was written. `path` as the run named it (workspace-relative); matched by `fileKey`. */
export interface FileRoom {
  path: string;
  room: string;
  roomName?: string;
  /** The workspace the run was in, when known: a record from another workspace does not wall this one's file. */
  workspace?: string;
  /** Checkpoints made by writes in that Room (Files keeps the earlier text there), so they are walled by id too. */
  checkpoints?: string[];
  at: number;
}

export type FileRooms = ReadonlyMap<string, FileRoom>;

/** Where a run is: its Room and, when known, its workspace. */
export interface FilesHere {
  room: RoomTag;
  workspace?: string;
}

const plain = (v: unknown): v is Record<string, unknown> => !!v && typeof v === "object" && !Array.isArray(v);
const CHECKPOINT_ID = /^[A-Za-z0-9_.:-]{1,128}$/;
const MAX_PATH = 1024;
const MAX_DEPTH = 5;

/** Is this an action the walls cover? Only Files' own `files.*`, the Editor's own `editor.*` and Tables' own `tables.*` actions. */
export function isFilesAction(action: { id: string; appId?: string }): boolean {
  return (action.appId === FILES_APP && action.id.startsWith("files.")) || (action.appId === EDITOR_APP && action.id.startsWith("editor.")) || (action.appId === TABLES_APP && action.id.startsWith("tables."));
}

/**
 * A path as Files and the Editor read it: workspace-relative, `/` separators, no `.` parts, no leading or trailing `/`, and
 * the `${workspace}/` prefix the manifests' examples use dropped. Undefined for anything that is not a usable path (empty,
 * NUL, `..` that leaves the workspace). An absolute path stays absolute (with a leading `/`), and is matched by its end.
 */
export function cleanFilePath(raw: unknown): string | undefined {
  if (typeof raw !== "string" || !raw.trim() || raw.length > MAX_PATH || raw.includes("\0")) return undefined;
  let p = raw.trim().replace(/\\/g, "/");
  p = p.replace(/^\$\{workspace\}(\/|$)/, "");
  const absolute = /^(\/|[a-z]:\/)/i.test(p);
  const parts: string[] = [];
  for (const part of p.split("/")) {
    if (!part || part === ".") continue;
    if (part === "..") {
      if (!parts.length) return undefined;
      parts.pop();
      continue;
    }
    parts.push(part);
  }
  if (!parts.length) return undefined;
  return `${absolute ? "/" : ""}${parts.join("/")}`;
}

/** The key a path is matched by: its clean form, in lower case. */
export function fileKey(raw: unknown): string | undefined {
  return cleanFilePath(raw)?.toLowerCase();
}

/** The record as stored, checked: anything malformed is dropped, never a throw. One per path, the latest kept. */
export function readFileRooms(raw: unknown): FileRoom[] {
  if (!Array.isArray(raw)) return [];
  const byKey = new Map<string, FileRoom>();
  for (const v of raw) {
    if (!plain(v)) continue;
    const path = cleanFilePath(v.path);
    const key = path?.toLowerCase();
    const tag = cleanRoom({ id: v.room, name: v.roomName });
    if (!path || !key || !tag || isHallway(tag.id)) continue;
    const at = typeof v.at === "number" && Number.isFinite(v.at) ? v.at : 0;
    const prev = byKey.get(key);
    if (prev && prev.at > at) continue;
    const workspace = typeof v.workspace === "string" && v.workspace && v.workspace.length <= 200 ? v.workspace : undefined;
    const checkpoints = Array.isArray(v.checkpoints) ? v.checkpoints.filter((c): c is string => typeof c === "string" && CHECKPOINT_ID.test(c)).slice(-MAX_CHECKPOINTS) : [];
    byKey.set(key, { path, room: tag.id, ...(tag.name ? { roomName: tag.name } : {}), ...(workspace ? { workspace } : {}), ...(checkpoints.length ? { checkpoints } : {}), at });
  }
  return [...byKey.values()].sort((a, b) => a.at - b.at).slice(-MAX_FILE_ROOMS);
}

/** The record by key. */
export const roomsByFile = (list: readonly FileRoom[]): Map<string, FileRoom> => new Map(list.map((r) => [r.path.toLowerCase(), r]));

/**
 * Where a run in the hallway or a Room may not reach: the record for `raw` when it was written in another Room than `here`
 * (in the same workspace, or one not known). A record for a relative path also walls an absolute path that ends with it.
 */
export function walledFile(rooms: FileRooms, raw: unknown, here: FilesHere): FileRoom | undefined {
  const key = fileKey(raw);
  if (!key) return undefined;
  const fits = (r: FileRoom | undefined) => !!r && r.room !== here.room.id && (!r.workspace || !here.workspace || r.workspace === here.workspace);
  const exact = rooms.get(key);
  if (fits(exact)) return exact;
  if (key.startsWith("/")) {
    for (const [k, r] of rooms) if (!k.startsWith("/") && key.endsWith(`/${k}`) && fits(r)) return r;
  }
  return undefined;
}

/** The first file kept in another Room at or under `raw` (a folder a call would rename holds it). */
function walledUnder(rooms: FileRooms, raw: unknown, here: FilesHere): FileRoom | undefined {
  const direct = walledFile(rooms, raw, here);
  if (direct) return direct;
  const key = fileKey(raw);
  if (!key) return undefined;
  for (const [k, r] of rooms) {
    if (k.startsWith(`${key}/`) && r.room !== here.room.id && (!r.workspace || !here.workspace || r.workspace === here.workspace)) return r;
  }
  return undefined;
}

/** A short id for the chip (a stop's `itemId` is an id, never a path): a hash of the path's key. */
export function fileItemId(path: string): string {
  let h = 0x811c9dc5;
  const key = path.toLowerCase();
  for (let i = 0; i < key.length; i++) {
    h ^= key.charCodeAt(i);
    h = Math.imul(h, 0x01000193) >>> 0;
  }
  return `f_${h.toString(16).padStart(8, "0")}`;
}

/** The stop for `count` files kept in `room`, named by the first of them (as a hash, never its path). */
function filesStop(room: string, roomName: string | undefined, path: string, count: number): CustomsStop {
  return { room, ...(roomName ? { roomName } : {}), itemId: fileItemId(path), kind: "files", count: Math.max(1, Math.min(count, 9999)) };
}

/** The paths a call names directly: its `path` (a read, write, create, rename, checkpoint, bookmark), a list of files to read, and a review's. */
function namedPaths(input: unknown): unknown[] {
  if (!plain(input)) return [];
  const out: unknown[] = [];
  if (input.path !== undefined) out.push(input.path);
  if (Array.isArray(input.files)) out.push(...input.files.filter((f) => typeof f === "string"));
  if (plain(input.review) && input.review.path !== undefined) out.push(input.review.path);
  return out;
}

/** A checkpoint a by-id call names (`files.checkpoint.diff`, `.restore`). */
function checkpointOf(actionId: string, input: unknown): string | undefined {
  if (!/^files\.checkpoint\.(diff|restore)\.v\d+$/.test(actionId) || !plain(input)) return undefined;
  return typeof input.id === "string" && CHECKPOINT_ID.test(input.id) ? input.id : undefined;
}

/**
 * Before a Files or Editor call is sent: the stop when it names a file (or a folder holding one) written in another Room
 * than `here`, or a checkpoint such a write made. The call must then not be sent. `rooms` undefined (the record could not
 * be read) stops every call that names a path or a checkpoint, with no Room named: a run that cannot tell reads less.
 */
export function filesCallStop(rooms: FileRooms | undefined, actionId: string, input: unknown, here: FilesHere | undefined): CustomsStop | undefined {
  if (!here) return undefined;
  const paths = namedPaths(input).filter((p) => !!fileKey(p));
  const cp = checkpointOf(actionId, input);
  if (!rooms) {
    const first = paths[0] ?? cp;
    return first === undefined ? undefined : filesStop(UNKNOWN_FILES_ROOM, undefined, String(first), 1);
  }
  for (const p of paths) {
    const r = actionId.startsWith("files.rename.") ? walledUnder(rooms, p, here) : walledFile(rooms, p, here);
    if (r) return filesStop(r.room, r.roomName, r.path, 1);
  }
  if (cp) {
    for (const r of rooms.values()) {
      if (r.checkpoints?.includes(cp) && r.room !== here.room.id && (!r.workspace || !here.workspace || r.workspace === here.workspace)) return filesStop(r.room, r.roomName, r.path, 1);
    }
  }
  return undefined;
}

/** What a Files or Editor result held back, per other Room. */
export interface FilesKept {
  output: unknown;
  stops: CustomsStop[];
}

/** The path an output item names: its own `path`, or where its `open` would take the person (a widget's item). */
function itemPath(v: Record<string, unknown>): unknown {
  if (typeof v.path === "string") return v.path;
  if (plain(v.open) && plain(v.open.params) && typeof v.open.params.path === "string") return v.open.params.path;
  return undefined;
}

/**
 * After a Files or Editor call returns: the output with every file written in another Room than `here` taken out. In a list
 * (folder entries, search results with their snippets, recent files, checkpoints, bookmarks as plain paths) the item goes;
 * an object that is not in a list and names such a file (a checkpoint's diff, a read) takes the object holding it with it,
 * up to the whole result, which then becomes `{ customs }`. One stop per Room it kept. With no Room nothing changes; with
 * `rooms` undefined every item that names a path is held back.
 */
export function wallFilesOutput(rooms: FileRooms | undefined, output: unknown, here: FilesHere | undefined): FilesKept {
  if (!here) return { output, stops: [] };
  const kept = new Map<string, { roomName?: string; first: string; count: number }>();
  const keep = (r: FileRoom | undefined, path: string) => {
    const key = r?.room ?? UNKNOWN_FILES_ROOM;
    const k = kept.get(key);
    if (k) k.count++;
    else kept.set(key, { ...(r?.roomName ? { roomName: r.roomName } : {}), first: r?.path ?? path, count: 1 });
  };
  const hit = (raw: unknown): boolean => {
    if (typeof raw !== "string" || !fileKey(raw)) return false;
    if (!rooms) {
      keep(undefined, raw);
      return true;
    }
    const r = walledFile(rooms, raw, here);
    if (!r) return false;
    keep(r, raw);
    return true;
  };
  // `walled` true: this value names a walled file, so whatever holds it must go (from a list) or go with it.
  const WALLED = Symbol("walled");
  const walk = (v: unknown, depth: number): unknown => {
    if (depth > MAX_DEPTH) return v;
    if (typeof v === "string") return depth > 0 && hit(v) ? WALLED : v;
    if (Array.isArray(v)) return v.map((x) => walk(x, depth + 1)).filter((x) => x !== WALLED);
    if (!plain(v)) return v;
    if (hit(itemPath(v))) return WALLED;
    const out: Record<string, unknown> = {};
    for (const [k, x] of Object.entries(v)) {
      // A plain string field is only a path when it is the item's own path (handled above), never free text.
      if (typeof x === "string") {
        out[k] = x;
        continue;
      }
      const w = walk(x, depth + 1);
      if (w === WALLED) return WALLED;
      out[k] = w;
    }
    return out;
  };
  const next = walk(output, 0);
  const stops = [...kept.entries()].map(([room, k]) => filesStop(room, k.roomName, k.first, k.count));
  if (!stops.length) return { output, stops };
  return { output: next === WALLED ? { customs: "This file is kept in another room." } : next, stops };
}

/**
 * What the run reads in place of what stayed out. Names the Room (the person's own) and how many, never a file's name. The
 * same in a Room and in the hallway: a file is never brought across, so the one way is to ask in that Room.
 */
export function filesCustomsNote(stop: Pick<CustomsStop, "room" | "roomName" | "count">, o: { refused?: boolean } = {}): string {
  if (stop.room === UNKNOWN_FILES_ROOM) {
    return o.refused
      ? "Mini could not tell which room this file was written in, so the call was not made."
      : "Mini could not tell which room these files were written in, so they were held back.";
  }
  const where = stop.roomName ? `another room (${stop.roomName})` : "another room";
  const n = Math.max(1, stop.count ?? 1);
  const what = o.refused
    ? `This file was written in ${where} and stays there, so the call was not made.`
    : `${n === 1 ? "1 file" : `${n} files`} written in ${where} ${n === 1 ? "was" : "were"} left out of this result.`;
  return `${what} Do not try to reach it another way; suggest the person ask in that room.`;
}

/** Reads the record from the Agent's storage. `undefined` when it cannot be read: the caller then holds back (reads less). */
export async function readFilesRooms(kv: Pick<KvStore, "get">): Promise<FileRooms | undefined> {
  try {
    return roomsByFile(readFileRooms(await kv.get<unknown>(FILES_ROOMS_KEY)));
  } catch {
    return undefined;
  }
}

/** Actions that write a file's text at a path: the file is then kept in the Room of the run that wrote it. */
const WRITES = /^(files\.(write|create|checkpoint\.restore)|editor\.write|tables\.(create|rows\.add))\.v\d+$/;
const RENAME = /^files\.rename\.v\d+$/;
const CHECKPOINT = /^files\.checkpoint\.create\.v\d+$/;

/** The record with one file's Room set (a write in that Room), keeping its checkpoints, within `max`. */
export function addFileRoom(list: readonly FileRoom[], path: string, here: FilesHere, at: number, checkpoint?: string, max = MAX_FILE_ROOMS): FileRoom[] {
  const clean = cleanFilePath(path);
  const tag = cleanRoom(here.room);
  if (!clean || !tag || isHallway(tag.id)) return [...list];
  const key = clean.toLowerCase();
  const prev = list.find((r) => r.path.toLowerCase() === key);
  const cps = [...(prev && prev.room === tag.id ? (prev.checkpoints ?? []) : []), ...(checkpoint && CHECKPOINT_ID.test(checkpoint) ? [checkpoint] : [])].slice(-MAX_CHECKPOINTS);
  const next = list.filter((r) => r.path.toLowerCase() !== key);
  next.push({ path: clean, room: tag.id, ...(tag.name ? { roomName: tag.name } : {}), ...(here.workspace ? { workspace: here.workspace } : {}), ...(cps.length ? { checkpoints: cps } : {}), at });
  return next.slice(-max);
}

/** The record after a rename of `from` (a file or a folder) to `to`: every file at or under `from` moves with its Room. */
export function moveFileRooms(list: readonly FileRoom[], from: string, to: string, at: number): FileRoom[] {
  const f = cleanFilePath(from)?.toLowerCase();
  const t = cleanFilePath(to);
  if (!f || !t) return [...list];
  return list.map((r) => {
    const k = r.path.toLowerCase();
    if (k === f) return { ...r, path: t, at };
    if (k.startsWith(`${f}/`)) return { ...r, path: `${t}${r.path.slice(f.length)}`, at };
    return r;
  });
}

const str = (v: unknown): string | undefined => (typeof v === "string" && v ? v : undefined);

/**
 * After a Files or Editor call succeeds in a Room: record what it wrote as kept there, so other Rooms are walled from it. A
 * rename moves what the record holds (in any Room, the hallway too, so a walled file keeps its wall under its new name) and,
 * in a Room, the new name is kept there as well (the name was chosen there). A checkpoint a Room's write made is kept with
 * the file. Not in the hallway (what it writes stays shared) and not with no Room. Returns the path recorded, if any. Never throws.
 */
export async function recordFileWrite(kv: KvStore, actionId: string, input: unknown, output: unknown, here: FilesHere | undefined, at: number): Promise<string | undefined> {
  if (!here) return undefined;
  const room = !isHallway(here.room.id);
  const inp = plain(input) ? input : {};
  const out = plain(output) ? output : {};
  try {
    if (RENAME.test(actionId)) {
      const from = str(out.from) ?? str(inp.path);
      const to = str(out.path);
      if (!from || !to) return undefined;
      let recorded: string | undefined;
      await updateKv<unknown>(kv, FILES_ROOMS_KEY, (cur) => {
        const list = readFileRooms(cur);
        const moved = moveFileRooms(list, from, to, at);
        const changed = moved.some((r, i) => r !== list[i]);
        if (!room && !changed) return undefined;
        recorded = cleanFilePath(to);
        return room ? addFileRoom(moved, to, here, at) : moved;
      });
      return recorded;
    }
    if (!room) return undefined;
    if (CHECKPOINT.test(actionId)) {
      // A checkpoint of a file this Room keeps is walled with it; a checkpoint of a shared file stays shared.
      const cp = plain(out.checkpoint) ? str(out.checkpoint.id) : undefined;
      const path = plain(out.checkpoint) ? str(out.checkpoint.path) ?? str(inp.path) : str(inp.path);
      if (!cp || !path) return undefined;
      let recorded: string | undefined;
      await updateKv<unknown>(kv, FILES_ROOMS_KEY, (cur) => {
        const list = readFileRooms(cur);
        const r = list.find((x) => x.path.toLowerCase() === cleanFilePath(path)?.toLowerCase());
        if (!r || r.room !== here.room.id) return undefined;
        recorded = r.path;
        return addFileRoom(list, r.path, here, at, cp);
      });
      return recorded;
    }
    if (!WRITES.test(actionId)) return undefined;
    const path = str(out.path) ?? str(inp.path);
    if (!path || !cleanFilePath(path)) return undefined;
    const cp = str(out.checkpointId);
    await updateKv<unknown>(kv, FILES_ROOMS_KEY, (cur) => addFileRoom(readFileRooms(cur), path, here, at, cp));
    return cleanFilePath(path);
  } catch {
    return undefined;
  }
}
