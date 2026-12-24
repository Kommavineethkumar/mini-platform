// The room of a workspace that holds the commands its people shared (commandShare.ts holds the rules for one). Something goes there
// only when a person presses Share in the dialog, or Reply under a share. There is no live view of a terminal in it and no way to
// type into one: it holds texts that were finished when they were sent.
import type { CollabRoomOptions, CollabStatus, MiniCollab } from "@mini/sdk";
import type { CollabEntry } from "@mini/types";
import { isReplyKey, newId, plainName, plainText, plainWords, readShared, replyKey, shareIdOf, shareKey, stored, NOTE_MAX, REPLY_MAX, type Shared, type SharedCommand, type SharedReply } from "./commandShare";

export const SHARES_ROOM = "shared-commands";
/** The most that one entry of a room may hold. */
const ENTRY_MOST = 64 * 1024;
/** The room may hold 4 MB: a person's own oldest go when a new one would come close. */
export const ROOM_MOST = 3.5 * 1024 * 1024;
/** What one person keeps shared. */
export const MINE_MOST = 20;
/** What the list shows. */
export const LIST_MOST = 100;
export const REPLIES_MOST = 50;
export const MY_REPLIES_MOST = 10;
/** A reply whose share is gone goes too, once an Undo can no longer bring the share back. */
const ORPHAN_AFTER = 60 * 60_000;

export interface TeamReply { key: string; by: string; mine: boolean; at: number; text: string; waiting: boolean }
export interface TeamShare extends Pick<SharedCommand, "command" | "output" | "left" | "run" | "note"> {
  key: string; id: string;
  /** Who shared it, as they were called then; "You" for my own. */
  by: string; mine: boolean;
  at: number;
  /** When the workspace got it, for what is new since I last looked. */
  got: number;
  /** The workspace's own order, for two that came in the same moment. */
  seq: number;
  /** Kept on this device until there is a connection. */
  waiting: boolean;
  /** Oldest first. */
  replies: TeamReply[];
}
export type Outgoing = Pick<SharedCommand, "command" | "output" | "left" | "run" | "note">;

export interface ShareRoom {
  readonly status: CollabStatus;
  canWrite(): boolean;
  /** Newest first. */
  list(): TeamShare[];
  /** My own that sharing this much more takes off the list. */
  makesWay(bytes: number): TeamShare[];
  /** True when it waits for a connection. */
  share(what: Outgoing): Promise<boolean>;
  /** Stop sharing one of mine; the answer puts it back. */
  stop(key: string): Promise<() => Promise<void>>;
  reply(to: string, text: string): Promise<void>;
  unreply(key: string): Promise<void>;
  onChange(f: () => void): () => void;
  /** Something I sent while away was refused later; `f` gets the words for it. */
  onRefused(f: (message: string) => void): () => void;
  close(): void;
}

/** The room of the workspace or project Terminal is open in, or null in a person's own workspace. */
export async function openShareRoom(collab: Pick<MiniCollab, "scope" | "room">): Promise<ShareRoom | null> {
  const scope = collab.scope(), me = scope.self?.id;
  if (scope.kind === "personal" || !me) return null;
  const options: CollabRoomOptions<Shared> = { scope: "team", presenceMs: 0, maxEntryBytes: ENTRY_MOST, notifySetConfirmation: true /* "waits for a connection" ends then */, validate: (_id, v) => (readShared(v) ? null : "not a shared command") };
  const room = await collab.room<Shared, never>(SHARES_ROOM, options);
  const name = plainName(scope.self?.name) || "A teammate";
  // A value stays the same object until it changes: reading 100 outputs again for every press of a key would be felt.
  const known = new WeakMap<object, Shared | null>();
  const read = (e: CollabEntry<Shared>) => {
    let s = known.get(e.value);
    if (s === undefined) { s = readShared(e.value); known.set(e.value, s); }
    return s;
  };

  const list = (most = LIST_MOST): TeamShare[] => {
    const shares: TeamShare[] = [], replies: (SharedReply & { key: string; seq: number; writer: string; waiting: boolean })[] = [];
    for (const e of room.entries()) {
      // The room says when it came; a sender's own word for it may only be earlier (a share that was put back keeps its place).
      const s = read(e), at = s ? Math.min(s.at || e.at, e.at || s.at) : 0;
      if (s?.kind === "reply") replies.push({ ...s, at, key: e.id, seq: e.seq, writer: e.by, waiting: !!e.pending });
      const id = s?.kind === "command" ? shareIdOf(e.id, e.by) : null;
      if (s?.kind !== "command" || !id) continue;
      const mine = e.by === me;
      shares.push({ key: e.id, id, by: mine ? "You" : s.by || "A teammate", mine, at, got: e.at, seq: e.seq, waiting: !!e.pending, command: s.command, output: s.output, left: s.left, run: s.run, note: s.note, replies: [] });
    }
    shares.sort((a, b) => b.at - a.at || b.seq - a.seq);
    shares.length = Math.min(shares.length, most);
    const byId = new Map(shares.map((s) => [s.id, s]));
    for (const r of replies.sort((a, b) => a.at - b.at || a.seq - b.seq)) {
      const s = byId.get(r.to);
      if (!s || s.replies.length >= REPLIES_MOST || !isReplyKey(r.key, s.id, r.writer)) continue;
      s.replies.push({ key: r.key, by: r.writer === me ? "You" : r.by || "A teammate", mine: r.writer === me, at: r.at, text: r.text, waiting: r.waiting });
    }
    return shares;
  };

  const makesWay = (bytes: number): TeamShare[] => {
    const mine = list(Number.POSITIVE_INFINITY).filter((s) => s.mine).reverse();
    let size = bytes + stored(room.entries());
    const go: TeamShare[] = [];
    for (const s of mine) {
      if (mine.length - go.length < MINE_MOST && size <= ROOM_MOST) break;
      go.push(s);
      size -= stored(room.get(s.key)?.value ?? null);
    }
    return go;
  };

  /** My own replies under shares that are gone. A teammate's are theirs to remove. */
  const orphans = (now: number): string[] => {
    if (room.status !== "live") return [];
    const ids = new Set(list(Number.POSITIVE_INFINITY).map((s) => s.id));
    return room.entries().filter((e) => { const s = read(e); return e.by === me && s?.kind === "reply" && !ids.has(s.to) && now - e.at > ORPHAN_AFTER; }).map((e) => e.id);
  };

  const does = async <T>(f: () => Promise<T>): Promise<T> => { try { return await f(); } catch (e) { throw said(e); } };
  return {
    get status() { return room.status; },
    canWrite: () => room.capabilities.canWrite && room.status !== "closed" && room.status !== "access-removed",
    list: () => list(),
    makesWay,
    share: (what) => does(async () => {
      const now = Date.now();
      const value: SharedCommand = { v: 1, kind: "command", by: name, at: now, command: plainText(what.command).trim(), output: plainText(what.output), left: what.left, run: what.run, note: plainWords(what.note, NOTE_MAX) };
      const go = [...makesWay(stored(value)).map((s) => s.key), ...orphans(now)];
      // The old ones go first, so the room has the space when the new one comes.
      if (go.length) await room.batch(go.map((id) => ({ op: "del" as const, id })));
      return !!(await room.update(shareKey(newId(), me), value)).pending;
    }),
    stop: (key) => does(async () => {
      const was = room.get(key)?.value;
      await room.remove(key);
      return () => does(async () => { if (was) await room.update(key, was); });
    }),
    reply: (to, text) => does(async () => { await room.update(replyKey(to, me), { v: 1, kind: "reply", by: name, at: Date.now(), to, text: plainWords(text, REPLY_MAX) }); }),
    unreply: (key) => does(() => room.remove(key)),
    onChange(f) { const off = (["change", "access", "status", "replaced"] as const).map((t) => room.subscribe(t, () => f())); return () => { for (const o of off) o(); }; },
    onRefused: (f) => room.subscribe("unsent", (e) => f(e.message)),
    close: () => room.close(),
  };
}

/** Why the workspace did not take it, for the screen. */
const said = (e: unknown): Error => {
  const code = String((e as { collabCode?: unknown } | null)?.collabCode ?? "");
  if (code === "collab_forbidden") return new Error("You can read what is shared here, but not add to it. Ask someone who manages the workspace.");
  if (code === "collab_too_large") return new Error("There is no room for this one. Take out some lines, or stop sharing something first.");
  return new Error("It was not sent. Check your connection and try again.");
};
