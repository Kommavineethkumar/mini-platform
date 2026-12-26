// A command that a teammate suggests for one that was shared, and the sharer's word for the one that worked. Both are entries of the room
// of shared commands (shareRoom.ts), each under the person who wrote it: nobody writes over anyone else's. A suggestion is text. It goes
// only to the prompt of whoever presses for it, and never runs by that.
import type { CollabRoom } from "@mini/sdk";
import { NOTE_MAX, coverSnippet, coverText, isRec, isShareKey, newId, once, plainName, readAt, secretsInSnippet, wroteKey } from "./commandShare";
import { STEP_COMMAND_MAX, command, oneLine } from "./runbook";
import type { Rules, Shared } from "./runbookRoom";

/** What one person suggests for one shared command. */
export const MY_SUGGESTIONS_MOST = 3;

/** `share` is the key of the command it is for; `command` is one line. */
export interface Suggestion { v: 1; kind: "suggestion"; by: string; at: number; share: string; command: string; note: string }
/** The sharer's word that `pick` worked. It holds the command they tried, so it never vouches for another one put in its place. */
export interface Worked { v: 1; kind: "worked"; by: string; at: number; pick: string; command: string }

export interface TeamSuggestion {
  key: string; by: string; mine: boolean; at: number;
  /** When the workspace got it. */
  got: number;
  /** Kept on this device until there is a connection. */
  waiting: boolean;
  command: string; note: string;
  /** Whoever shared the command says so. */
  worked: boolean;
}

// ---- going out

export interface SuggestDraft { command: string; note: string }
/** The words as they go. */
export const tidySuggestion = (d: SuggestDraft): SuggestDraft => ({ command: command(d.command), note: oneLine(d.note, NOTE_MAX) });
/** Why this command cannot go, or null. */
export const suggestProblem = (c: string): string | null =>
  command(c).includes("\n") ? "Keep it to one line." : command(c).length > STEP_COMMAND_MAX ? `Keep it under ${STEP_COMMAND_MAX.toLocaleString("en-US")} characters.` : null;
/** How many values in it, as it goes, look like a secret. */
export const secretsInSuggestion = (d: SuggestDraft): number => { const { note, command } = tidySuggestion(d); return secretsInSnippet(note, command); };
/** With those values covered: in the command each becomes a part that everyone puts their own in. */
export const coverSuggestion = (d: SuggestDraft): SuggestDraft => { const { note, command } = tidySuggestion(d); return { command: coverSnippet(command).text, note: coverText(note).text }; };

// ---- coming in

export function readSuggestion(v: unknown): Suggestion | null {
  if (!isRec(v) || v.v !== 1 || v.kind !== "suggestion" || typeof v.share !== "string" || typeof v.command !== "string") return null;
  const c = command(v.command);
  // Half a command is not one to run: too long is none at all.
  if (!c || suggestProblem(c)) return null;
  return { v: 1, kind: "suggestion", by: plainName(v.by), at: readAt(v.at), share: v.share, command: c, note: typeof v.note === "string" ? oneLine(v.note.slice(0, NOTE_MAX * 4), NOTE_MAX) : "" };
}

export function readWorked(v: unknown): Worked | null {
  if (!isRec(v) || v.v !== 1 || v.kind !== "worked" || typeof v.pick !== "string" || typeof v.command !== "string") return null;
  return { v: 1, kind: "worked", by: plainName(v.by), at: readAt(v.at), pick: v.pick, command: command(v.command) };
}

// ---- keys, with who wrote it last (commandShare.ts). The mark has the key of its share but for the letter, so there is one for each.

export const suggestKey = (me: string) => `g~${newId()}~${me}`;
export const isSuggestKey = (key: string, by: string): boolean => key.startsWith("g~") && wroteKey(key, by);
const workedKey = (share: string) => `w${share.slice(1)}`;
/** The share a mark is for, when the sharer wrote it. */
const markedShare = (key: string, by: string): string | null => (key.startsWith("w~") && wroteKey(key, by) ? `s${key.slice(1)}` : null);

// ---- in the room

export interface SuggestRoom {
  /** Suggest a command for the one shared at `share`. True when it waits for a connection. */
  suggest(share: string, what: SuggestDraft): Promise<boolean>;
  /** For a command of mine: this suggestion worked, or none did. */
  setWorked(share: string, pick: TeamSuggestion | null): Promise<void>;
}

export function suggestionsOf(room: CollabRoom<Shared, never>, { me, name, called, since, fair, does }: Rules) {
  const readTip = once(readSuggestion), readPick = once(readWorked);
  /** By the key of the share: what worked first, then the oldest. */
  const suggestions = (): Map<string, TeamSuggestion[]> => {
    const of = new Map<string, (TeamSuggestion & { writer: string; seq: number })[]>(), worked = new Map<string, Worked>();
    for (const e of room.entries()) {
      const share = markedShare(e.id, e.by), w = share ? readPick(e.value) : null;
      if (share && w) worked.set(share, w);
      const s = isSuggestKey(e.id, e.by) ? readTip(e.value) : null;
      if (s) of.set(s.share, [...of.get(s.share) ?? [], { key: e.id, writer: e.by, by: called(e.by, s.by), mine: e.by === me, at: since(s, e), got: e.at, seq: e.seq, waiting: !!e.pending, command: s.command, note: s.note, worked: false }]);
    }
    return new Map([...of].map(([share, list]) => {
      const w = worked.get(share), shown = fair(list.sort((a, b) => a.at - b.at || a.seq - b.seq), MY_SUGGESTIONS_MOST).map((s) => ({ ...s, worked: w?.pick === s.key && w.command === s.command }));
      return [share, [...shown.filter((s) => s.worked), ...shown.filter((s) => !s.worked)]];
    }));
  };

  /** All that stands under one shared command, and my own of it. */
  const allUnder = (share: string) => room.entries().filter((e) => e.id === workedKey(share) || (isSuggestKey(e.id, e.by) && readTip(e.value)?.share === share));
  const under = (share: string): string[] => allUnder(share).map((e) => e.id);
  const mineUnder = (share: string): string[] => allUnder(share).filter((e) => e.by === me).map((e) => e.id);
  /** My suggestions for what is shared no more, and my marks for a suggestion that is gone. A teammate's are theirs to remove. */
  const leftovers = (): string[] => {
    if (room.status !== "live") return [];
    const all = room.entries(), shares = new Set(all.filter((e) => isShareKey(e.id, e.by)).map((e) => e.id)), picks = new Set(all.filter((e) => isSuggestKey(e.id, e.by)).map((e) => e.id));
    return all.filter((e) => {
      if (e.by !== me) return false;
      if (isSuggestKey(e.id, me)) return !shares.has(readSuggestion(e.value)?.share ?? "");
      const share = markedShare(e.id, me);
      return !!share && !(shares.has(share) && picks.has(readWorked(e.value)?.pick ?? ""));
    }).map((e) => e.id);
  };

  const actions: SuggestRoom = {
    async suggest(share, what) {
      if (!room.get(share)) throw new Error("This is no longer shared.");
      if (mineUnder(share).filter((id) => isSuggestKey(id, me)).length >= MY_SUGGESTIONS_MOST) throw new Error(`You suggested ${MY_SUGGESTIONS_MOST} commands here, the most one person can. Stop sharing one first.`);
      const value: Suggestion = { v: 1, kind: "suggestion", by: name, at: Date.now(), share, ...tidySuggestion(what) };
      return does(async () => {
        const old = leftovers(), waits = !!(await room.update(suggestKey(me), value)).pending;
        // Housekeeping: the suggestion stands without it.
        if (old.length) await room.batch(old.map((id) => ({ op: "del" as const, id }))).catch(() => {});
        return waits;
      });
    },
    setWorked: (share, pick) => does(async () => {
      if (!isShareKey(share, me)) return; // the word of whoever shared it, and nobody else's
      if (pick) await room.update(workedKey(share), { v: 1, kind: "worked", by: name, at: Date.now(), pick: pick.key, command: pick.command });
      else await room.remove(workedKey(share));
    }),
  };
  return { ...actions, suggestions, mineUnder, under, leftovers };
}
