// The room of a workspace that holds the commands and snippets its people shared (commandShare.ts holds the rules for them).
// Something goes there only when a person presses Share in the dialog. There is no live view of a terminal in it and no way to type
// into one: it holds texts that were finished when they were sent. The team's runbooks are in it too (runbookRoom.ts), and the commands
// people suggest for a shared one (suggest.ts). What people say about a command is in Mini's own discussion of it (teamShare.tsx).
import type { CollabRoomOptions, CollabStatus, MiniCollab } from "@mini/sdk";
import type { CollabEntry } from "@mini/types";
import { isOldReply, isShareKey, isSnippetKey, once, plainName, plainText, plainWords, readShared, readSharedSnippet, shareKey, snippetKey, stored, NOTE_MAX, type SharedCommand, type SharedSnippet } from "./commandShare";
import { readPlan } from "./plan";
import { isBookKey, looksLikeBook, markOf, readMark, readRunbook, type BookDraft } from "./runbook";
import { readNote, readRecord } from "./runThrough";
import { runbooksOf, type RunbookRoom, type Shared } from "./runbookRoom";
import { readSuggestion, readWorked, suggestionsOf, type SuggestRoom, type TeamSuggestion } from "./suggest";

export const SHARES_ROOM = "shared-commands";
/** The most that one entry of a room may hold. */
const ENTRY_MOST = 64 * 1024;
/** The room may hold 4 MB: a person's own oldest go when a new one would come close. */
export const ROOM_MOST = 3.5 * 1024 * 1024;
/** What one person keeps shared. */
export const MINE_MOST = 20;
/** Longer than an "Undo" stays on the screen. */
export const UNDO_MS = 60_000;
/** What a list shows of commands, and of runbooks. */
export const LIST_MOST = 100;
/** Those, and every one of mine: what I share I can always take back. */
export const latest = <T extends { mine: boolean }>(all: readonly T[]): T[] => all.filter((s, i) => i < LIST_MOST || s.mine);
/** Snippets one person keeps shared, and all that are shown. */
export const MY_SNIPPETS_MOST = 50;
export const SNIPPETS_MOST = 300;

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
  /** Commands to try instead: what worked first, then the oldest. */
  suggestions: readonly TeamSuggestion[];
}
/** When the newest that a teammate added to it came: the command itself, or on one of mine a suggestion. 0 for nothing. */
export const newsAt = (s: TeamShare): number => (s.mine ? Math.max(0, ...s.suggestions.filter((x) => !x.mine).map((x) => x.got)) : s.got);
/** A teammate's saved command, or mine that they see. It says nothing of running at once. */
export interface TeamSnippet { key: string; by: string; mine: boolean; name: string; text: string; /** Kept on this device until there is a connection. */ waiting: boolean }
export type Outgoing = Pick<SharedCommand, "command" | "output" | "left" | "run" | "note">;

/** Words that the workspace did not take. `key` of a runbook: it is a change to one that is still there. */
export interface Refused {
  notes: { book: string; step: string; text: string }[];
  books: BookDraft[];
  tips: { share: string; command: string; note: string }[];
  commands: Outgoing[];
}

export interface ShareRoom extends RunbookRoom, SuggestRoom {
  /** The workspace or project it belongs to (`CollabScope.key`). */
  readonly scope: string;
  readonly status: CollabStatus;
  canWrite(): boolean;
  /** Newest first, and all of them: a teammate's link may lead to an old one. */
  list(): TeamShare[];
  /** My own that sharing this much more takes off the list. */
  makesWay(bytes: number): TeamShare[];
  /** Share one, at `key`. True when it waits for a connection. */
  share(what: Outgoing, key?: string): Promise<boolean>;
  /** The oldest first: a new one comes at the end, as in a person's own list. */
  snippets(): TeamSnippet[];
  /** Share a snippet, or change the one of mine at `key`, which keeps its place. True when it waits for a connection. */
  shareSnippet(what: Pick<TeamSnippet, "name" | "text">, key?: string): Promise<boolean>;
  /** Stop sharing one of mine, a command, a suggestion, a snippet or a runbook; the answer puts it back. */
  stop(key: string): Promise<() => Promise<void>>;
  onChange(f: () => void): () => void;
  /** Something I sent while away was refused later; `f` gets the words for it, and what I had written. */
  onRefused(f: (message: string, back: Refused) => void): () => void;
  close(): void;
}

/** The room of the workspace or project Terminal is open in, or null in a person's own workspace. */
export async function openShareRoom(collab: Pick<MiniCollab, "scope" | "room">): Promise<ShareRoom | null> {
  const scope = collab.scope(), me = scope.self?.id;
  if (scope.kind === "personal" || !me) return null;
  const options: CollabRoomOptions<Shared> = { scope: "team", presenceMs: 0, maxEntryBytes: ENTRY_MOST, notifySetConfirmation: true /* "waits for a connection" ends then */, validate: (id, v) => (readShared(v) || readSharedSnippet(v) || readRunbook(v) || readMark(v) || readNote(v) || readRecord(v) || readPlan(v) || readSuggestion(v) || readWorked(v) || isOldReply(id) ? null : "not a shared command") };
  const room = await collab.room<Shared, never>(SHARES_ROOM, options);
  const name = plainName(scope.self?.name) || "A teammate";
  const readCommand = once(readShared), readSnippet = once(readSharedSnippet);

  /** Whose an entry is comes from the workspace (`by`), never from what stands in it. The name in it is only what to call them. */
  const called = (id: string, name: string) => (id === me ? "You" : /^you$/i.test(name) || !name ? "A teammate" : name);

  /** The room says when it came; a sender's own word for it may only be earlier (one that was put back or changed keeps its place). */
  const since = (s: { at: number }, e: { at: number }) => Math.min(s.at || e.at, e.at || s.at);
  /** Terminal keeps no more than `most` for one person, so anything past them is not from Terminal and crowds nobody out. */
  const fair = <T extends { writer: string }>(all: T[], most: number): T[] => {
    const kept = new Map<string, number>();
    return all.filter((s) => { const n = (kept.get(s.writer) ?? 0) + 1; kept.set(s.writer, n); return n <= most; });
  };

  const does = async <T>(f: () => Promise<T>): Promise<T> => { try { return await f(); } catch (e) { throw said(e); } };
  const rules = { me, name, called, since, fair, does };
  const { leftovers, goesWith, hangsOn, ...books } = runbooksOf(room, rules);
  const { leftovers: oldTips, suggestions, mineUnder, under, ...tipping } = suggestionsOf(room, rules);

  /** Bytes a value takes: counted once, not for every key that is pressed while a share is written. */
  const bytes = once(stored);
  const size = (e: CollabEntry<Shared> | undefined) => (e ? bytes(e.value) + 200 /* its key, who and when */ : 0);

  const allShares = () => {
    const shares: (TeamShare & { writer: string })[] = [], tips = suggestions();
    for (const e of room.entries()) {
      const s = isShareKey(e.id, e.by) ? readCommand(e.value) : null;
      if (!s) continue;
      shares.push({ key: e.id, writer: e.by, by: called(e.by, s.by), mine: e.by === me, at: since(s, e), got: e.at, seq: e.seq, waiting: !!e.pending, command: s.command, output: s.output, left: s.left, run: s.run, note: s.note, suggestions: tips.get(e.id) ?? [] });
    }
    return shares.sort((a, b) => b.at - a.at || b.seq - a.seq);
  };

  const snippets = (): TeamSnippet[] => {
    const all: (TeamSnippet & { writer: string; at: number; seq: number })[] = [];
    for (const e of room.entries()) {
      const s = isSnippetKey(e.id, e.by) ? readSnippet(e.value) : null;
      if (s) all.push({ key: e.id, writer: e.by, by: called(e.by, s.by), mine: e.by === me, at: since(s, e), seq: e.seq, waiting: !!e.pending, name: s.name, text: s.text });
    }
    return fair(all.sort((a, b) => a.at - b.at || a.seq - b.seq), MY_SNIPPETS_MOST).filter((s, i, { length }) => s.mine || i >= length - SNIPPETS_MOST);
  };

  const makesWay = (more: number): TeamShare[] => {
    const mine = allShares().filter((s) => s.mine).reverse();
    let all = room.entries().reduce((sum, e) => sum + size(e), more);
    const go: TeamShare[] = [];
    for (const s of mine) {
      if (mine.length - go.length < MINE_MOST && all <= ROOM_MOST) break;
      go.push(s);
      all -= size(room.get(s.key));
    }
    return go;
  };

  /** Replies I wrote in an older Terminal. A teammate's are theirs to remove. */
  const oldReplies = () => (room.status === "live" ? room.entries().filter((e) => e.by === me && isOldReply(e.id)).map((e) => e.id) : []);

  /** Something of mine that was taken back: what teammates wrote on it shows nowhere, and goes once nobody can press Undo any more. */
  const gone = new Map<string, ReturnType<typeof setTimeout>>();
  const sweep = (keys: string[]): Promise<unknown> | null => {
    const ids: string[] = [];
    for (const key of keys) {
      clearTimeout(gone.get(key));
      gone.delete(key);
      if (!room.get(key)) ids.push(...(looksLikeBook(key) ? hangsOn(key) : under(key)));
    }
    return ids.length ? room.batch(ids.map((id) => ({ op: "del" as const, id }))).catch(() => { /* each writer's own app clears it too */ }) : null;
  };

  return {
    scope: scope.key,
    get status() { return room.status; },
    canWrite: () => room.capabilities.canWrite && room.status !== "closed" && room.status !== "access-removed",
    list: () => fair(allShares(), MINE_MOST),
    makesWay,
    share: (what, key = shareKey(me)) => does(async () => {
      const value: SharedCommand = { v: 1, kind: "command", by: name, at: Date.now(), command: plainText(what.command).trim(), output: plainText(what.output), left: what.left, run: what.run, note: plainWords(what.note, NOTE_MAX) };
      const go = [...makesWay(stored(value)).map((s) => s.key), ...oldReplies(), ...leftovers(), ...oldTips()];
      // In one piece: when the new one is refused, the old ones stay.
      await room.batch([...go.map((id) => ({ op: "del" as const, id })), { op: "set", id: key, value }]);
      return !!room.get(key)?.pending;
    }),
    ...books,
    ...tipping,
    snippets,
    async shareSnippet(what, key = snippetKey(me)) {
      const was = readSharedSnippet(room.get(key)?.value);
      if (!was && snippets().filter((s) => s.mine).length >= MY_SNIPPETS_MOST) throw new Error(`You share ${MY_SNIPPETS_MOST} snippets, the most one person can. Stop sharing one first.`);
      const value: SharedSnippet = { v: 1, kind: "snippet", by: name, at: was?.at || Date.now(), name: plainName(what.name), text: plainText(what.text).trim() };
      return does(async () => !!(await room.update(key, value)).pending);
    },
    stop: (key) => does(async () => {
      // What I wrote under it goes with it now, so that Undo can put it back. What teammates wrote I could not put back as theirs.
      const was = [key, ...mineUnder(key)].flatMap((id) => { const e = room.get(id); return e ? [{ op: "set" as const, id, value: e.value }] : []; });
      const along = looksLikeBook(key) && was.length ? goesWith(key) : { ids: [], back: [] };
      if (was.length) await room.batch([...was.map(({ id }) => id), ...along.ids].map((id) => ({ op: "del" as const, id })));
      if (was.length && (isBookKey(key, me) || isShareKey(key, me))) { clearTimeout(gone.get(key)); gone.set(key, setTimeout(() => void sweep([key]), UNDO_MS)); }
      return () => does(async () => { if (was.length) await room.batch([...was, ...along.back]); clearTimeout(gone.get(key)); gone.delete(key); });
    }),
    onChange(f) { const off = (["change", "access", "status", "replaced"] as const).map((t) => room.subscribe(t, () => f())); return () => { for (const o of off) o(); }; },
    onRefused(f) {
      const none: Refused = { notes: [], books: [], tips: [], commands: [] };
      const offs = [room.subscribe("unsent", (e) => f(e.message, none)), room.subscribe("refused", (e) => {
        const back: Refused = { notes: [], books: [], tips: [], commands: [] };
        for (const { op, id, value } of e.writes) {
          if (op !== "set") continue;
          const at = markOf(id, me), n = readNote(value), b = readRunbook(value), t = readSuggestion(value), c = readShared(value);
          if (at?.step && n) back.notes.push({ book: at.book, step: at.step, text: n.text });
          if (b) back.books.push({ ...(room.get(id) ? { key: id } : {}), title: b.title, steps: b.steps });
          if (t) back.tips.push({ share: t.share, command: t.command, note: t.note });
          if (c) back.commands.push({ command: c.command, output: c.output, left: c.left, run: c.run, note: c.note });
        }
        f(e.message, back);
      })];
      return () => { for (const o of offs) o(); };
    },
    close: () => { const going = sweep([...gone.keys()]); if (going) void going.then(() => room.close()); else room.close(); },
  };
}

/** Why the workspace did not take it, for the screen. */
const said = (e: unknown): Error => {
  const code = String((e as { collabCode?: unknown } | null)?.collabCode ?? "");
  if (code === "collab_forbidden") return new Error("You can read what is shared here, but not add to it. Ask someone who manages the workspace.");
  if (code === "collab_too_large") return new Error("There is no room left for this. Stop sharing something first, or make it shorter.");
  return new Error("It was not sent. Check your connection and try again.");
};
