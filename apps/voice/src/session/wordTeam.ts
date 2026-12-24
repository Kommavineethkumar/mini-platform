// The word fixes a workspace shares: a room of Voice's own in the workspace Voice is open in. A fix goes there only when the person
// presses Share on the two words (ui/WordFixList.tsx). What may be shared, and what is believed when it comes back, is core/teamWords.ts.
import type { CollabRoomOptions, Mini, MiniCollab } from "@mini/sdk";
import { isPerson, plain } from "../core/teamHandoff";
import { cleanFix, offKey, readOff, readTeamWords, readWord, teamWordKey, WORD_ENTRY_MOST, wordProblem, WORDS_MOST, type TeamWord } from "../core/teamWords";
import { wordKey, type WordFix } from "../core/wordFixes";
import type { TeamStatus } from "./handoffTeam";
import { teamOf } from "./teamOf";

export interface WordTeam {
  name: string;
  noun: "workspace" | "project";
  /** Where the ones this person turned off are kept. */
  offKey: string;
  canWrite(): boolean;
  status(): TeamStatus;
  list(): TeamWord[];
  /** Rejects, with words for the person, when it may not or cannot be shared. */
  share(fix: WordFix): Promise<void>;
  /** Takes one of mine away for everyone. */
  stop(key: string): Promise<void>;
  onChange(f: () => void): () => void;
  close(): void;
}

export const WORDS_ROOM = "words";

/** The words of the team Voice is open in, or null in a person's own workspace. */
export async function openWordTeam(collab: Pick<MiniCollab, "scope" | "room">): Promise<WordTeam | null> {
  const scope = collab.scope(), me = scope.self?.id;
  if (scope.kind === "personal" || !me || !isPerson(me)) return null;
  const options: CollabRoomOptions = { scope: "team", presenceMs: 0, notifySetConfirmation: true, maxEntryBytes: WORD_ENTRY_MOST, validate: (id, v) => (readWord(id, v) ? null : "not a word to share") };
  const room = await collab.room<unknown, never>(WORDS_ROOM, options);
  if (room.scope.key !== scope.key) { room.close(); throw new Error("Voice is in another workspace now."); }
  const noun = scope.kind === "project" ? "project" : "workspace";
  // What a restored portal refused is still in the person's own list, so no copy of it has to stay in the room.
  const letGo = () => { if (room.unsent().length) void room.discardUnsent().catch(() => { /* asked again the next time it opens */ }); };
  room.subscribe("unsent", letGo);
  letGo();
  const list = () => readTeamWords(room.status === "live" ? room.entries().map(({ pending: _, ...e }) => e) : room.entries(), me);
  return {
    name: plain(scope.label.project || scope.label.workspace, 80) || "your team",
    noun,
    offKey: offKey(scope.key, me),
    canWrite: () => room.capabilities.canWrite && room.status !== "closed" && room.status !== "access-removed",
    status: () => room.status,
    list,
    async share(fix) {
      const { from, to } = cleanFix(fix), key = teamWordKey(from), problem = wordProblem({ from, to });
      if (problem) throw new Error(problem);
      const now = list(), there = now.find((w) => w.key === key), cur = room.get(key);
      if (there && !there.mine) throw new Error(`A fix for “${there.from}” is already shared by ${there.by}.`);
      if (!there && now.length >= WORDS_MOST) throw new Error(`The ${noun} shares ${WORDS_MOST} words already. Someone has to stop sharing one first.`);
      const value = { v: 1, from, to, by: plain(scope.self?.name, 80) || "A teammate" };
      // Only over what was seen here: a teammate who shares the same word at the same moment keeps it.
      try { await room.update(key, value, cur?.pending ? undefined : { ifSeq: cur?.seq ?? 0 }); } catch (e) { throw said(e, noun); }
    },
    async stop(key) {
      const cur = room.get(key);
      if (cur?.by !== me) return;
      try { await room.remove(key, cur.pending ? undefined : { ifSeq: cur.seq }); } catch (e) { throw said(e, noun); }
    },
    onChange(f) { const off = (["change", "access", "status", "replaced"] as const).map((t) => room.subscribe(t, () => f())); return () => { for (const o of off) o(); }; },
    close: () => room.close(),
  };
}

/** Why the workspace did not take it, for the screen. */
const said = (e: unknown, noun: string): Error => {
  switch (String((e as { collabCode?: unknown } | null)?.collabCode ?? "")) {
    case "collab_forbidden": return new Error(`You can use these words, but not change them. Ask someone who manages the ${noun}.`);
    case "collab_too_large": return new Error("There is no room left for this. Stop sharing another word first.");
    case "collab_conflict": return new Error("A teammate changed this at the same moment. Look at the list and try again.");
    default: return new Error("That did not go through. Check your connection and try again.");
  }
};

/**
 * The team's fixes for the view that listens. Its room is opened when the person first talks (`warm`), not when Mini starts, and stays
 * open while Voice is in that workspace; the room itself has the last list seen when there is no connection.
 */
export function teamFixes(mini: Mini): { warm(): void; list(): Promise<WordFix[]> } {
  let at = "", opened: Promise<WordTeam | null> | null = null;
  const team = async (): Promise<WordTeam | null> => {
    const here = teamOf(mini), was = opened;
    // A room closes itself when Voice leaves its workspace, so it is opened again also when the person is straight back.
    if (was && (here !== at || (await was)?.status() === "closed")) { void was.then((t) => t?.close()); if (opened === was) opened = null; }
    if (!here) return null;
    at = here;
    opened ??= openWordTeam(mini.collab).catch(() => { opened = null; return null; });
    return opened;
  };
  return {
    warm: () => { void team(); },
    async list() {
      const t = await team();
      if (!t) return [];
      const off = new Set(readOff(await mini.kv.get(t.offKey)));
      return t.list().filter((w) => !off.has(wordKey(w.from)));
    },
  };
}
