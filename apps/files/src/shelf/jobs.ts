// The four things that change what teammates see: share, update, stop, and clearing up after them. Each says in plain words when
// it could not finish, and leaves nothing half done on the list.
import { clearRoom, type CopyRoom, OFFLINE, type OpenRoom, sendCopy, ShelfProblem } from "./copy";
import type { Device } from "./device";
import { checkFile, copyRoom, MAX_SHARED_BYTES, newToken, type Person, piecesFor, sha256, type SharedFile, talkRoom } from "./shelf";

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

/** One change to the list, now or not at all. */
async function change(desk: Desk, op: Parameters<NonNullable<ListRoom["writeNow"]>>[0]): Promise<void> {
  if (!desk.list.writeNow) throw new ShelfProblem("This version of Mini can't change what is shared. Update Mini and try again.");
  try { await desk.list.writeNow(op, () => !desk.signal.aborted); }
  catch (e) { throw refused(e) ? e : new ShelfProblem(UNSURE); }
}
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

export async function shareFile(desk: Desk, file: Bytes, why: string, onPart?: (done: number, of: number) => void): Promise<SharedFile> {
  must(desk);
  if (!file.bytes.length || file.bytes.length > MAX_SHARED_BYTES) throw new ShelfProblem("This file's size changed. Close this and share it again.");
  const print = await sha256(file.bytes), copy = await send(desk, file.bytes, onPart);
  const id = newToken(), at = (desk.now ?? Date.now)();
  const value: SharedFile = {
    v: 1, id, name: file.name, size: file.bytes.length, ...(why ? { why } : {}), by: { id: desk.me.id, name: desk.me.name },
    at, updatedAt: at, version: 1, sha256: print, pieces: piecesFor(file.bytes.length), copy,
  };
  try {
    must(desk);
    if (checkFile(id, value) !== null) throw new ShelfProblem("This file can't be shared.");
    let stored = false;
    await desk.list.batch([{ op: "set", id, value }], { onApplied: () => { stored = true; } });
    if (!stored) {
      // It only waits on this device. The person is told it did not work, so it must not go out by itself later.
      await desk.list.batch([{ op: "del", id }]).catch(() => {});
      throw new ShelfProblem(OFFLINE);
    }
  } catch (e) { await abandon(desk, copy); throw e; }
  // It is shared from here on. What the device could not note is not worth calling it a failure.
  await desk.device.change("mine", (all) => { all[id] = { path: file.path, size: file.bytes.length, mtime: file.mtime }; }).catch(() => {});
  await settled(desk, [copyRoom(copy)]).catch(() => {});
  await desk.device.forget(copyRoom(copy)).catch(() => {});
  return value;
}

/** The new version is there in full before the list points at it, and the old one goes after. Returns undefined when nothing differed. */
export async function updateCopy(desk: Desk, id: string, file: Bytes, onPart?: (done: number, of: number) => void): Promise<SharedFile | undefined> {
  must(desk);
  const row = desk.list.get(id);
  if (!row || checkFile(id, row.value) !== null) throw new ShelfProblem(GONE);
  const old = row.value as SharedFile;
  if (old.by.id !== desk.me.id) throw new ShelfProblem("Only the person who shared this can update it.");
  if (!file.bytes.length || file.bytes.length > MAX_SHARED_BYTES) throw new ShelfProblem("The file is now empty or too big to share. The shared copy stays as it was.");
  const note = () => desk.device.change("mine", (all) => { all[id] = { path: file.path, size: file.bytes.length, mtime: file.mtime }; }).catch(() => {});
  const print = await sha256(file.bytes);
  if (print === old.sha256) { await note(); return undefined; }
  const copy = await send(desk, file.bytes, onPart);
  const value: SharedFile = { ...old, size: file.bytes.length, pieces: piecesFor(file.bytes.length), sha256: print, copy, version: old.version + 1, updatedAt: Math.max(old.updatedAt, (desk.now ?? Date.now)()) };
  try {
    must(desk);
    const latest = desk.list.get(id);
    if (!latest) throw new ShelfProblem(GONE);
    if (latest.seq !== row.seq) throw new ShelfProblem(CHANGED);
    // Whichever of the two copies the list does not point at in the end is cleared away.
    await loosen(desk, [copyRoom(old.copy)], true).catch(() => {});
    await change(desk, { op: "set", id, value, ifSeq: row.seq ?? 0 });
  } catch (e) {
    if (!(e instanceof ShelfProblem && e.message === UNSURE)) await abandon(desk, copy);
    throw e;
  }
  await note();
  await settled(desk, [copyRoom(copy)]).catch(() => {});
  await desk.device.forget(copyRoom(copy)).catch(() => {});
  void clear(desk, [copyRoom(old.copy)]);
  return value;
}

/** Off the list first, so no one opens a copy that is half gone. Then its bytes and its comments. */
export async function stopSharing(desk: Desk, file: SharedFile): Promise<void> {
  must(desk);
  const row = desk.list.get(file.id);
  const copy = row && checkFile(file.id, row.value) === null ? (row.value as SharedFile).copy : file.copy, rooms = [copyRoom(copy), talkRoom(file.id)];
  await loosen(desk, rooms, true).catch(() => {});
  if (row) await change(desk, { op: "del", id: file.id, ifSeq: row.seq ?? 0 });
  await desk.device.change("mine", (all) => { delete all[file.id]; }).catch(() => {});
  void clear(desk, rooms);
}

/** Clear what earlier runs left: copies nothing on the list points at. */
export async function sweep(desk: Desk): Promise<void> {
  if (desk.signal.aborted || desk.list.status !== "live" || desk.list.readOnly) return;
  const listed = new Set(desk.list.entries().flatMap((row) => { const copy = (row.value as { copy?: unknown } | null)?.copy; return [talkRoom(row.id), ...(typeof copy === "string" ? [copyRoom(copy)] : [])]; }));
  const all = await desk.device.read("loose"), now = (desk.now ?? Date.now)();
  const due = Object.entries(all).filter(([room, note]) => !listed.has(room) && (note.drop || now - note.at > ABANDONED_MS)).map(([room]) => room);
  const kept = Object.keys(all).filter((room) => listed.has(room));
  if (kept.length) await settled(desk, kept);
  await clear(desk, due.slice(0, 20));
}
