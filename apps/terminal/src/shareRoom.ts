// The room of a workspace that holds the commands its people shared (commandShare.ts holds the rules for one). Something goes there
// only when a person presses Share in the dialog. There is no live view of a terminal in it and no way to type into one: it holds
// texts that were finished when they were sent. What people say about one is in Mini's own discussion of it (teamShare.tsx).
import type { CollabRoomOptions, CollabStatus, MiniCollab } from "@mini/sdk";
import type { CollabEntry } from "@mini/types";
import { isOldReply, isShareKey, plainName, plainText, plainWords, readShared, shareKey, stored, NOTE_MAX, type SharedCommand } from "./commandShare";

export const SHARES_ROOM = "shared-commands";
/** The most that one entry of a room may hold. */
const ENTRY_MOST = 64 * 1024;
/** The room may hold 4 MB: a person's own oldest go when a new one would come close. */
export const ROOM_MOST = 3.5 * 1024 * 1024;
/** What one person keeps shared. */
export const MINE_MOST = 20;
/** What the list shows. */
export const LIST_MOST = 100;

export interface TeamShare extends Pick<SharedCommand, "command" | "output" | "left" | "run" | "note"> {
  key: string;
  /** Who shared it, as they were called then; "You" for my own. */
  by: string; mine: boolean;
  at: number;
  /** When the workspace got it, for what is new since I last looked. */
  got: number;
  /** The workspace's own order, for two that came in the same moment. */
  seq: number;
  /** Kept on this device until there is a connection. */
  waiting: boolean;
}
export type Outgoing = Pick<SharedCommand, "command" | "output" | "left" | "run" | "note">;

export interface ShareRoom {
  /** The workspace or project it belongs to (`CollabScope.key`). */
  readonly scope: string;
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
  onChange(f: () => void): () => void;
  /** Something I sent while away was refused later; `f` gets the words for it. */
  onRefused(f: (message: string) => void): () => void;
  close(): void;
}

/** The room of the workspace or project Terminal is open in, or null in a person's own workspace. */
export async function openShareRoom(collab: Pick<MiniCollab, "scope" | "room">): Promise<ShareRoom | null> {
  const scope = collab.scope(), me = scope.self?.id;
  if (scope.kind === "personal" || !me) return null;
  const options: CollabRoomOptions<SharedCommand> = { scope: "team", presenceMs: 0, maxEntryBytes: ENTRY_MOST, notifySetConfirmation: true /* "waits for a connection" ends then */, validate: (id, v) => (readShared(v) || isOldReply(id) ? null : "not a shared command") };
  const room = await collab.room<SharedCommand, never>(SHARES_ROOM, options);
  const name = plainName(scope.self?.name) || "A teammate";
  // A value stays the same object until it changes: reading 100 outputs again for every press of a key would be felt.
  const known = new WeakMap<object, SharedCommand | null>();
  const read = (e: CollabEntry<SharedCommand>) => {
    let s = known.get(e.value);
    if (s === undefined) { s = readShared(e.value); known.set(e.value, s); }
    return s;
  };

  /** Whose an entry is comes from the workspace (`by`), never from what stands in it. The name in it is only what to call them. */
  const called = (id: string, name: string) => (id === me ? "You" : /^you$/i.test(name) || !name ? "A teammate" : name);

  const list = (most = LIST_MOST): TeamShare[] => {
    const shares: (TeamShare & { writer: string })[] = [];
    for (const e of room.entries()) {
      const s = isShareKey(e.id, e.by) ? read(e) : null;
      if (!s) continue;
      // The room says when it came; a sender's own word for it may only be earlier (a share that was put back keeps its place).
      const at = Math.min(s.at || e.at, e.at || s.at);
      shares.push({ key: e.id, writer: e.by, by: called(e.by, s.by), mine: e.by === me, at, got: e.at, seq: e.seq, waiting: !!e.pending, command: s.command, output: s.output, left: s.left, run: s.run, note: s.note });
    }
    shares.sort((a, b) => b.at - a.at || b.seq - a.seq);
    if (most === Number.POSITIVE_INFINITY) return shares;
    // Terminal keeps no more than these for one person, so anything past them is not from Terminal and crowds nobody out.
    const kept = new Map<string, number>();
    return shares.filter((s) => { const n = (kept.get(s.writer) ?? 0) + 1; kept.set(s.writer, n); return n <= MINE_MOST; }).slice(0, most);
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

  /** Replies I wrote in an older Terminal. A teammate's are theirs to remove. */
  const oldReplies = () => (room.status === "live" ? room.entries().filter((e) => e.by === me && isOldReply(e.id)).map((e) => e.id) : []);

  const does = async <T>(f: () => Promise<T>): Promise<T> => { try { return await f(); } catch (e) { throw said(e); } };
  return {
    scope: scope.key,
    get status() { return room.status; },
    canWrite: () => room.capabilities.canWrite && room.status !== "closed" && room.status !== "access-removed",
    list: () => list(),
    makesWay,
    share: (what) => does(async () => {
      const value: SharedCommand = { v: 1, kind: "command", by: name, at: Date.now(), command: plainText(what.command).trim(), output: plainText(what.output), left: what.left, run: what.run, note: plainWords(what.note, NOTE_MAX) };
      const go = [...makesWay(stored(value)).map((s) => s.key), ...oldReplies()];
      // The old ones go first, so the room has the space when the new one comes.
      if (go.length) await room.batch(go.map((id) => ({ op: "del" as const, id })));
      return !!(await room.update(shareKey(me), value)).pending;
    }),
    stop: (key) => does(async () => {
      const was = room.get(key)?.value;
      await room.remove(key);
      return () => does(async () => { if (was) await room.update(key, was); });
    }),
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
