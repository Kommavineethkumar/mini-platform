// The four things that change what teammates see: share, update, stop, and clearing up after them. Each says in plain words when
// it could not finish, and leaves nothing half done on the list.
import { clearRoom, type CopyRoom, OFFLINE, type OpenRoom, sendCopy, settle, ShelfProblem, withRoom } from "./copy";
import type { Device } from "./device";
import { type Opening, openedRoom } from "./opened";
import { checkFile, copyRoom, MAX_SHARED_BYTES, newToken, type Person, piecesFor, sha256, type SharedFile, shelfRows, talkRoom } from "./shelf";
import { checkStory, cleanNote, type Story, tidyOf, type Version, VERSIONS_ROOM, versionsIn, withNext } from "./versions";

/** The list's room: the parts of it used here. */
export interface ListRoom extends CopyRoom {
  /** One change at its exact revision, refused rather than kept for later when it cannot go out now. */
  writeNow?(op: { op: "set"; id: string; value: unknown; ifSeq: number } | { op: "del"; id: string; ifSeq: number }, current: () => boolean): Promise<number>;
}
export interface Desk { open: OpenRoom; list: ListRoom; device: Device; scopeKey: string; me: Person; signal: AbortSignal; now?: () => number }
export interface Bytes { path: string; name: string; bytes: Uint8Array<ArrayBuffer>; mtime: number | null }

/** A copy that was started and never listed is cleared away after this long. */
const ABANDONED_MS = 10 * 60 * 1000;
export const FULL = "Shared files is full. Stop sharing something first, then try again.";
const CHANGED = "Someone changed this a moment ago. Look at it again, then try once more.";
const UNSURE = "The connection dropped, so Files can't tell if this went through. Check the list once you're connected.";
const GONE = "This file is no longer shared.";
const OLD_MINI = "This version of Mini can't change what is shared. Update Mini and try again.";

const codeOf = (e: unknown) => { const { collabCode, code } = (e ?? {}) as { collabCode?: unknown; code?: unknown }; return collabCode ?? code; };
/** Mini said no, so nothing changed. After any other failure the change may have arrived all the same. */
const refused = (e: unknown) => e instanceof ShelfProblem || ["collab_conflict", "collab_forbidden", "collab_too_large", "collab_invalid"].includes(String(codeOf(e)));
/** The words for a failure of a shared room. Its own message is written for developers. */
export function shelfWords(e: unknown): string {
  if (e instanceof ShelfProblem) return e.message;
  const code = codeOf(e);
  if (code === "collab_too_large") return FULL;
  if (code === "collab_conflict") return CHANGED;
  if (code === "collab_forbidden") return "You can look here, but not change what is shared.";
  if (code === "collab_offline" || code === "network_error" || code === "timeout") return OFFLINE;
  return "Something went wrong, so nothing changed. Try again.";
}

type Op = Parameters<NonNullable<ListRoom["writeNow"]>>[0];
/** One change at its exact revision. "Offline" is only said when nothing was sent: once it was, a missing answer proves nothing. */
async function sendNow(room: ListRoom, op: Op, current: () => boolean): Promise<void> {
  if (!room.writeNow) throw new ShelfProblem(OLD_MINI);
  if (room.status !== "live") throw new ShelfProblem(OFFLINE);
  try { await room.writeNow(op, current); }
  catch (e) { throw refused(e) ? e : new ShelfProblem(UNSURE); }
}
const unsure = (e: unknown) => e instanceof ShelfProblem && e.message === UNSURE;
/** One change to the list, now or not at all. */
const change = (desk: Desk, op: Op): Promise<void> => sendNow(desk.list, op, () => !desk.signal.aborted);
const must = (desk: Desk) => {
  if (desk.signal.aborted || desk.list.scope.key !== desk.scopeKey) throw new ShelfProblem("The workspace changed, so this stopped.");
  if (desk.list.readOnly) throw new ShelfProblem("You can look here, but not change what is shared.");
  if (desk.list.status !== "live") throw new ShelfProblem(OFFLINE);
};
const loosen = (desk: Desk, rooms: string[], drop?: true) => desk.device.change("loose", (all) => { for (const room of rooms) all[room] = { at: (desk.now ?? Date.now)(), ...(drop ? { drop } : {}) }; });
const settled = (desk: Desk, rooms: string[]) => desk.device.change("loose", (all) => { for (const room of rooms) delete all[room]; });

/** Clear rooms no one can reach any more. One that could not be cleared stays on the note and is tried again later. */
async function clear(desk: Desk, rooms: string[]): Promise<void> {
  for (const room of rooms) {
    try {
      if (!await clearRoom(desk.open, room, desk.scopeKey)) continue;
      await desk.device.forget(room);
      await settled(desk, [room]);
    } catch { /* `sweep` tries again. */ }
  }
}

/** Send the bytes to a room of their own. The note comes first, so a copy whose app was closed half way is still cleared later. */
async function send(desk: Desk, bytes: Uint8Array, onPart?: (done: number, of: number) => void): Promise<string> {
  const copy = newToken(), room = copyRoom(copy);
  await loosen(desk, [room]);
  try { await sendCopy(desk.open, room, desk.scopeKey, bytes, { signal: desk.signal, onPart }); }
  catch (e) { await abandon(desk, copy); throw e; }
  return copy;
}
async function abandon(desk: Desk, copy: string) {
  const room = copyRoom(copy);
  // What waited on this device must not go out later, after the person was told it did not work.
  await desk.device.forget(room).catch(() => {});
  await loosen(desk, [room], true).catch(() => {});
  // After a workspace change the list is closed, and this waits for the next visit.
  if (desk.list.status !== "closed") void clear(desk, [room]);
}

/** Another window of this person shared this very file since the dialog here opened, which then says nothing of it. */
async function notYet(desk: Desk, path: string): Promise<void> {
  const mine = await desk.device.read("mine").catch((): Record<string, { path: string }> => ({}));
  if (desk.list.entries().some((row) => checkFile(row.id, row.value) === null && (row.value as SharedFile).by.id === desk.me.id && mine[row.id]?.path === path))
    throw new ShelfProblem("You share this file already. Close this and open it again to update what is shared.");
}

/** `again`: the person was told that they share this file already, and shares another copy. */
export async function shareFile(desk: Desk, file: Bytes, why: string, onPart?: (done: number, of: number) => void, again = false): Promise<SharedFile> {
  must(desk);
  const twice = !!file.path && !again;
  if (twice) await notYet(desk, file.path);
  if (!file.bytes.length || file.bytes.length > MAX_SHARED_BYTES) throw new ShelfProblem("This file's size changed. Close this and share it again.");
  const print = await sha256(file.bytes), copy = await send(desk, file.bytes, onPart);
  const id = newToken(), at = (desk.now ?? Date.now)();
  const value: SharedFile = {
    v: 1, id, name: file.name, size: file.bytes.length, ...(why ? { why } : {}), by: { id: desk.me.id, name: desk.me.name },
    at, updatedAt: at, version: 1, sha256: print, pieces: piecesFor(file.bytes.length), copy,
  };
  try {
    if (twice) await notYet(desk, file.path);
    must(desk);
    if (checkFile(id, value) !== null) throw new ShelfProblem("This file can't be shared.");
    // Noted first: once it is on the list Files may be closed at any moment, and without this it could never be updated from here.
    // What the device could not note is not worth calling it a failure.
    // Words sent from another app have no file of the person's own behind them.
    if (file.path) await desk.device.change("mine", (all) => { all[id] = { path: file.path, size: file.bytes.length, mtime: file.mtime }; }).catch(() => {});
    let stored = false;
    await desk.list.batch([{ op: "set", id, value }], { onApplied: () => { stored = true; } });
    if (!stored) {
      // It only waits on this device. The person is told it did not work, so it must not go out by itself later.
      await desk.list.batch([{ op: "del", id }]).catch(() => {});
      throw new ShelfProblem(OFFLINE);
    }
  } catch (e) {
    // A list that closed meanwhile can't say whether it arrived. A note about nothing does no harm.
    if (file.path && desk.list.status !== "closed") await desk.device.change("mine", (all) => { delete all[id]; }).catch(() => {});
    await abandon(desk, copy);
    throw e;
  }
  // It is shared from here on.
  await settled(desk, [copyRoom(copy)]).catch(() => {});
  await desk.device.forget(copyRoom(copy)).catch(() => {});
  return value;
}

/** Work with the room that says what changed (versions.ts). It is this job's own, so closing Shared files does not stop an update half way. */
const withVersions = <T>(desk: Desk, work: (room: ListRoom) => Promise<T>): Promise<T> => withRoom(desk.open, VERSIONS_ROOM, desk.scopeKey, async (room) => {
  if (!await settle(room, () => room.status === "live", 5000, desk.signal)) throw new ShelfProblem(OFFLINE);
  return await work(room);
}, checkStory);

/** Say which versions there are: now, or not at all. Without an answer the list is still as it was, and that is what teammates see. */
const tell = (desk: Desk, room: ListRoom, id: string, versions: Version[]): Promise<void> =>
  putNow(room, id, { v: 1, id, by: { id: desk.me.id, name: desk.me.name }, at: (desk.now ?? Date.now)(), versions } satisfies Story, () => !desk.signal.aborted)
    .catch((e) => { throw unsure(e) ? new ShelfProblem(OFFLINE) : e; });

/** One entry of a room, new or in place of the one that is there: now, or not at all. */
export async function putNow(room: ListRoom, id: string, value: unknown, current: () => boolean = () => true): Promise<void> {
  const row = room.get(id);
  if (row?.seq && !row.pending) {
    await sendNow(room, { op: "set", id, value, ifSeq: row.seq }, current);
    return;
  }
  let stored = false;
  await room.batch([{ op: "set", id, value }], { onApplied: () => { stored = true; } });
  if (stored) return;
  // Only what was seen here is taken back: what a teammate put there meanwhile is theirs.
  await room.batch([{ op: "del", id, ifSeq: row?.seq ?? 0 }]).catch(() => {});
  throw new ShelfProblem(OFFLINE);
}

/** Take one entry out: now, or not at all. One that is not there is fine. */
export async function dropNow(room: ListRoom, id: string, seq = room.get(id)?.seq): Promise<void> {
  if (seq) await sendNow(room, { op: "del", id, ifSeq: seq }, () => true);
}

export interface UpdateOptions {
  onPart?: (done: number, of: number) => void;
  /** What changed, in one line. */
  note?: string;
  /** These bytes are an earlier version, not the person's own file, which differs from the shared copy after this. */
  back?: true;
}
/**
 * The new version is there in full before the list points at it. The one it replaces stays, and the one before that goes, last.
 * Whatever fails on the way, the list names a copy that is whole. Returns undefined when nothing differed.
 */
export async function updateCopy(desk: Desk, id: string, file: Pick<Bytes, "bytes" | "path" | "mtime">, options: UpdateOptions = {}): Promise<SharedFile | undefined> {
  must(desk);
  return await withVersions(desk, (told) => update(desk, told, id, file, options));
}
async function update(desk: Desk, told: ListRoom, id: string, file: Pick<Bytes, "bytes" | "path" | "mtime">, { onPart, note: said, back }: UpdateOptions): Promise<SharedFile | undefined> {
  must(desk);
  const row = desk.list.get(id);
  if (!row || checkFile(id, row.value) !== null) throw new ShelfProblem(GONE);
  const old = row.value as SharedFile;
  if (old.by.id !== desk.me.id) throw new ShelfProblem("Only the person who shared this can update it.");
  if (!file.bytes.length || file.bytes.length > MAX_SHARED_BYTES) throw new ShelfProblem("The file is now empty or too big to share. The shared copy stays as it was.");
  const note = () => desk.device.change("mine", (all) => {
    if (!back) all[id] = { path: file.path, size: file.bytes.length, mtime: file.mtime };
    // A time no file has: the next look compares what is in the file.
    else if (all[id]) all[id] = { ...all[id], mtime: -1 };
  }).catch(() => {});
  const print = await sha256(file.bytes);
  if (print === old.sha256) { await note(); return undefined; }
  const copy = await send(desk, file.bytes, onPart), at = Math.max(old.updatedAt, (desk.now ?? Date.now)()), line = cleanNote(said ?? "");
  const value: SharedFile = { ...old, size: file.bytes.length, pieces: piecesFor(file.bytes.length), sha256: print, copy, version: old.version + 1, updatedAt: at };
  const before = versionsIn(told.get(id), desk.me.id);
  const { going, after } = withNext(old, before, { version: value.version, copy, sha256: print, size: value.size, pieces: value.pieces, at, ...(line ? { note: line } : {}) });
  let spoke = false;
  try {
    must(desk);
    const latest = desk.list.get(id);
    if (!latest) throw new ShelfProblem(GONE);
    if (latest.seq !== row.seq) throw new ShelfProblem(CHANGED);
    await tell(desk, told, id, going);
    spoke = true;
    await change(desk, { op: "set", id, value, ifSeq: row.seq ?? 0 });
  } catch (e) {
    if (!unsure(e)) {
      if (spoke) await (before.length ? tell(desk, told, id, before) : told.batch([{ op: "del", id }])).catch(() => {});
      await abandon(desk, copy);
    }
    throw e;
  }
  // It is updated from here on. What is left to clear and could not be is found again later.
  await note();
  await settled(desk, [copyRoom(copy), copyRoom(old.copy)]).catch(() => {});
  await desk.device.forget(copyRoom(copy)).catch(() => {});
  const kept = new Set(after.map((v) => v.copy)), out = before.filter((v) => !kept.has(v.copy)).map((v) => copyRoom(v.copy));
  if (out.length) {
    await loosen(desk, out, true).catch(() => {});
    await tell(desk, told, id, after).catch(() => {});
    void clear(desk, out);
  }
  return value;
}

/**
 * Say that this person opened the version in use. The room is noted on this device first and stays noted while the file is shared:
 * an older Files that stops sharing it knows nothing of this room, and then `sweep` clears it here.
 */
export async function sayOpened(device: Device, room: ListRoom, file: SharedFile, me: Person, now: number): Promise<void> {
  const name = openedRoom(file.id);
  await device.change("loose", (all) => { all[name] ??= { at: now }; });
  await putNow(room, me.id, { v: 1, by: { id: me.id, name: me.name }, version: file.version, at: now } satisfies Opening);
}

/** Off the list first, so no one opens a copy that is half gone. Then its bytes, the version before, its comments and who opened it. */
export async function stopSharing(desk: Desk, file: SharedFile): Promise<void> {
  must(desk);
  const row = desk.list.get(file.id);
  const copy = row && checkFile(file.id, row.value) === null ? (row.value as SharedFile).copy : file.copy;
  // What is said about versions is a teammate's word: a copy that another file on the list uses stays.
  // When they can't be read, the file still goes, and `tidyVersions` clears the rest later.
  const used = usedCopies(desk, file.id), kept = await withVersions(desk, async (told) => versionsIn(told.get(file.id), file.by.id)).catch(() => []);
  must(desk);
  const rooms = [...new Set([copy, ...kept.map((v) => v.copy).filter((c) => !used.has(c))].map(copyRoom)), talkRoom(file.id), openedRoom(file.id)];
  await loosen(desk, rooms, true).catch(() => {});
  if (row) await change(desk, { op: "del", id: file.id, ifSeq: row.seq ?? 0 });
  await desk.device.change("mine", (all) => { delete all[file.id]; }).catch(() => {});
  if (kept.length) await withVersions(desk, (told) => told.batch([{ op: "del", id: file.id }])).catch(() => {});
  void clear(desk, rooms);
}

/** The copies the list uses, but for one share. */
const usedCopies = (desk: Desk, but?: string) => new Set(desk.list.entries().flatMap((row) => { const copy = (row.value as { copy?: unknown } | null)?.copy; return row.id !== but && typeof copy === "string" ? [copy] : []; }));

/** Clear what unfinished updates, an older Files and stopped shares left among the versions. The entry goes first, at its exact revision, so an update that is on its way wins. */
export async function tidyVersions(desk: Desk): Promise<void> {
  const { list } = desk, idle = () => desk.signal.aborted || list.status !== "live" || list.readOnly;
  if (idle()) return;
  await withVersions(desk, async (told) => {
    if (!told.writeNow) return;
    for (const { id, seq, keep, drop } of tidyOf(told.entries(), shelfRows(list.entries()), desk.me.id, (desk.now ?? Date.now)()).slice(0, 20)) {
      if (!seq || idle()) continue;
      const rooms = drop.map(copyRoom);
      // Noted first, so what this leaves half way is found by `sweep`.
      await loosen(desk, rooms);
      try {
        if (keep) await tell(desk, told, id, keep);
        else await told.writeNow({ op: "del", id, ifSeq: seq }, () => !desk.signal.aborted);
      } catch { await settled(desk, rooms); continue; }
      await clear(desk, rooms);
    }
  });
}

/** Clear what earlier runs left: copies nothing on the list points at. */
export async function sweep(desk: Desk): Promise<void> {
  if (desk.signal.aborted || desk.list.status !== "live" || desk.list.readOnly) return;
  const opened = new Set(desk.list.entries().map((row) => openedRoom(row.id)));
  const listed = new Set([...opened, ...desk.list.entries().map((row) => talkRoom(row.id)), ...[...usedCopies(desk)].map(copyRoom)]);
  const all = await desk.device.read("loose"), now = (desk.now ?? Date.now)();
  const due = Object.entries(all).filter(([room, note]) => !listed.has(room) && (note.drop || now - note.at > ABANDONED_MS)).map(([room]) => room);
  // A room that says who opened a file stays noted for as long as the file is shared.
  const kept = Object.keys(all).filter((room) => listed.has(room) && !opened.has(room));
  if (kept.length) await settled(desk, kept);
  await clear(desk, due.slice(0, 20));
}
