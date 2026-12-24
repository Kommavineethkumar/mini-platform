// The things that change what teammates see: share a chat, update its copy, stop sharing it, and clear up after them. Each says
// in plain words when it could not finish, and leaves nothing half done on the list.
import { clearRoom, type CopyRoom, LEFT, LOOK_ONLY, OFFLINE, type OpenRoom, sendCopy, ShareProblem } from "./copy";
import type { Device, Mine } from "./device";
import { checkChat, copyRoom, encodeCopy, MAX_COPY_BYTES, newToken, type Person, piecesFor, sha256, type SharedChat, type SharedTurn, type StandItem } from "./shared";

/** The list's room: the parts of it used here. */
export interface ListRoom extends CopyRoom {
  /** One change at its exact revision, refused rather than kept for later when it cannot go out now. */
  writeNow?(op: { op: "set"; id: string; value: unknown; ifSeq: number } | { op: "del"; id: string; ifSeq: number }, current: () => boolean): Promise<number>;
}
export interface Desk { open: OpenRoom; list: ListRoom; device: Device; scopeKey: string; me: Person; signal: AbortSignal; now?: () => number }
/** What the person agreed to on screen. `mine` stays on this device. */
export interface Parcel { title: string; note: string; turns: SharedTurn[]; stands?: StandItem[]; mine: Mine }

/** A copy that was started and never listed is cleared away after this long. */
const ABANDONED_MS = 10 * 60 * 1000;
const CHANGED = "Someone changed this a moment ago. Look at it again, then try once more.";
const UNSURE = "The connection dropped, so Mini can't tell if this went through. Check the list once you're connected.";
const GONE = "This chat is no longer shared.";
export const TOO_LONG = "This is too long to share. Untick some messages first.";

const codeOf = (e: unknown) => { const { collabCode, code } = (e ?? {}) as { collabCode?: unknown; code?: unknown }; return collabCode ?? code; };
/** Mini said no, so nothing changed. After any other failure the change may have arrived all the same. */
const refused = (e: unknown) => e instanceof ShareProblem || ["collab_conflict", "collab_forbidden", "collab_too_large", "collab_invalid"].includes(String(codeOf(e)));
/** The words for a failure of a shared room. Its own message is written for developers. */
export function shareWords(e: unknown): string {
  if (e instanceof ShareProblem) return e.message;
  const code = codeOf(e);
  if (code === "collab_too_large") return "There is no room for more shared chats here. Stop sharing one first, then try again.";
  if (code === "collab_conflict") return CHANGED;
  if (code === "collab_forbidden") return LOOK_ONLY;
  if (code === "collab_offline" || code === "network_error" || code === "timeout") return OFFLINE;
  return "Something went wrong, so nothing changed. Try again.";
}

/** One change to the list, now or not at all. */
async function change(desk: Desk, op: Parameters<NonNullable<ListRoom["writeNow"]>>[0]): Promise<void> {
  if (!desk.list.writeNow) throw new ShareProblem("This version of Mini can't change what is shared. Update Mini and try again.");
  try { await desk.list.writeNow(op, () => !desk.signal.aborted); }
  catch (e) { throw refused(e) ? e : new ShareProblem(UNSURE); }
}
const must = (desk: Desk) => {
  if (desk.signal.aborted || desk.list.scope.key !== desk.scopeKey) throw new ShareProblem(LEFT);
  if (desk.list.readOnly) throw new ShareProblem(LOOK_ONLY);
  if (desk.list.status !== "live") throw new ShareProblem(OFFLINE);
};
const nowOf = (desk: Desk) => (desk.now ?? Date.now)();
const loosen = (desk: Desk, room: string, drop?: true) => desk.device.change("loose", (all) => { all[room] = { at: nowOf(desk), ...(drop ? { drop } : {}) }; });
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
async function abandon(desk: Desk, copy: string) {
  const room = copyRoom(copy);
  // What waited on this device must not go out later, after the person was told it did not work.
  await desk.device.forget(room).catch(() => {});
  await loosen(desk, room, true).catch(() => {});
  // After a workspace change the list is closed, and this waits for the next visit.
  if (desk.list.status !== "closed") void clear(desk, [room]);
}
/** Send the words to a room of their own. The note comes first, so a copy whose app was closed half way is still cleared later. */
async function send(desk: Desk, bytes: Uint8Array): Promise<string> {
  const copy = newToken();
  await loosen(desk, copyRoom(copy));
  try { await sendCopy(desk.open, copyRoom(copy), desk.scopeKey, bytes, desk.signal); }
  catch (e) { await abandon(desk, copy); throw e; }
  return copy;
}
async function pack(parcel: Parcel) {
  const bytes = encodeCopy(parcel);
  if (!parcel.turns.length) throw new ShareProblem("Tick at least one message to share.");
  if (bytes.length > MAX_COPY_BYTES) throw new ShareProblem(TOO_LONG);
  return { bytes, facts: { turns: parcel.turns.length, size: bytes.length, pieces: piecesFor(bytes.length), sha256: await sha256(bytes) } };
}
/** It is shared from here on. What the device could not note is not worth calling it a failure. */
async function noted(desk: Desk, id: string, mine: Mine, copy: string) {
  await desk.device.change("mine", (all) => { all[id] = mine; }).catch(() => {});
  await settled(desk, [copyRoom(copy)]).catch(() => {});
  await desk.device.forget(copyRoom(copy)).catch(() => {});
}

export async function shareChat(desk: Desk, parcel: Parcel): Promise<SharedChat> {
  must(desk);
  const { bytes, facts } = await pack(parcel), copy = await send(desk, bytes);
  const id = newToken(), at = nowOf(desk);
  const value: SharedChat = { v: 1, id, title: parcel.title, ...(parcel.note ? { note: parcel.note } : {}), by: { id: desk.me.id, name: desk.me.name }, at, updatedAt: at, version: 1, ...facts, copy };
  try {
    must(desk);
    if (checkChat(id, value) !== null) throw new ShareProblem("This chat can't be shared.");
    let stored = false;
    await desk.list.batch([{ op: "set", id, value }], { onApplied: () => { stored = true; } });
    if (!stored) {
      // It only waits on this device. The person is told it did not work, so it must not go out by itself later.
      await desk.list.batch([{ op: "del", id }]).catch(() => {});
      throw new ShareProblem(OFFLINE);
    }
  } catch (e) { await abandon(desk, copy); throw e; }
  await noted(desk, id, parcel.mine, copy);
  return value;
}

/** The new version is there in full before the list points at it, and the old one goes after. Undefined when nothing differed. */
export async function updateChat(desk: Desk, id: string, parcel: Parcel): Promise<SharedChat | undefined> {
  must(desk);
  const row = desk.list.get(id);
  if (!row || checkChat(id, row.value) !== null) throw new ShareProblem(GONE);
  const old = row.value as SharedChat;
  if (old.by.id !== desk.me.id) throw new ShareProblem("Only the person who shared this can update it.");
  const { bytes, facts } = await pack(parcel);
  const same = facts.sha256 === old.sha256;
  if (same && parcel.title === old.title && parcel.note === (old.note ?? "")) {
    await desk.device.change("mine", (all) => { all[id] = parcel.mine; }).catch(() => {});
    return undefined;
  }
  const copy = same ? old.copy : await send(desk, bytes);
  const { note: _old, ...rest } = old;
  const value: SharedChat = { ...rest, title: parcel.title, ...(parcel.note ? { note: parcel.note } : {}), ...facts, copy, version: old.version + 1, updatedAt: Math.max(old.updatedAt, nowOf(desk)) };
  try {
    must(desk);
    if (checkChat(id, value) !== null) throw new ShareProblem("This chat can't be shared.");
    const latest = desk.list.get(id);
    if (!latest) throw new ShareProblem(GONE);
    if (latest.seq !== row.seq) throw new ShareProblem(CHANGED);
    // Whichever of the two copies the list does not point at in the end is cleared away.
    if (!same) await loosen(desk, copyRoom(old.copy), true).catch(() => {});
    await change(desk, { op: "set", id, value, ifSeq: row.seq ?? 0 });
  } catch (e) {
    if (!same && !(e instanceof ShareProblem && e.message === UNSURE)) await abandon(desk, copy);
    throw e;
  }
  await noted(desk, id, parcel.mine, copy);
  if (!same) void clear(desk, [copyRoom(old.copy)]);
  return value;
}

/** Off the list first, so no one opens a copy that is half gone. Then its words. */
export async function stopSharing(desk: Desk, chat: SharedChat): Promise<void> {
  must(desk);
  const row = desk.list.get(chat.id);
  const room = copyRoom(row && checkChat(chat.id, row.value) === null ? (row.value as SharedChat).copy : chat.copy);
  await loosen(desk, room, true).catch(() => {});
  if (row) await change(desk, { op: "del", id: chat.id, ifSeq: row.seq ?? 0 });
  await desk.device.change("mine", (all) => { delete all[chat.id]; }).catch(() => {});
  void clear(desk, [room]);
}

/** Clear what earlier visits left: copies nothing on the list points at, and notes on chats that are no longer shared. */
export async function sweep(desk: Desk): Promise<void> {
  if (desk.signal.aborted || desk.list.status !== "live") return;
  const rows = desk.list.entries(), ids = new Set(rows.map((r) => r.id));
  await desk.device.change("mine", (all) => { for (const id of Object.keys(all)) if (!ids.has(id)) delete all[id]; });
  if (desk.list.readOnly) return;
  const listed = new Set(rows.flatMap((row) => { const copy = (row.value as { copy?: unknown } | null)?.copy; return typeof copy === "string" ? [copyRoom(copy)] : []; }));
  const all = await desk.device.read("loose"), now = nowOf(desk);
  const kept = Object.keys(all).filter((room) => listed.has(room));
  if (kept.length) await settled(desk, kept);
  await clear(desk, Object.entries(all).filter(([room, note]) => !listed.has(room) && (note.drop || now - note.at > ABANDONED_MS)).map(([room]) => room).slice(0, 20));
}
