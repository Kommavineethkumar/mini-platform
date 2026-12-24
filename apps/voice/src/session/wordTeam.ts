// The word fixes a workspace shares: a room of Voice's own in the workspace Voice is open in. A fix goes there only when the person
// presses Share on the two words (ui/WordFixList.tsx). What may be shared, and what is believed when it comes back, is core/teamWords.ts.
import type { Mini, MiniCollab } from "@mini/sdk";
import { cleanFix, offKey, readOff, readTeamWords, readWord, teamWordKey, shareProblem, WORD_ENTRY_MOST, WORDS_MOST, type TeamWord } from "../core/teamWords";
import { wordKey, type WordFix } from "../core/wordFixes";
import { teamOf } from "./teamOf";
import { openTeamRoom, type TeamPlace } from "./teamRoom";

export interface WordTeam extends TeamPlace {
  /** Where the ones this person turned off are kept. */
  offKey: string;
  list(): TeamWord[];
  /** Rejects, with words for the person, when it may not or cannot be shared. */
  share(fix: WordFix): Promise<void>;
  /** Takes one of mine away for everyone. */
  stop(key: string): Promise<void>;
}

export const WORDS_ROOM = "words";

/** The words of the team Voice is open in, or null in a person's own workspace. */
export async function openWordTeam(collab: Pick<MiniCollab, "scope" | "room">): Promise<WordTeam | null> {
  const r = await openTeamRoom(collab, WORDS_ROOM, {
    maxEntryBytes: WORD_ENTRY_MOST, validate: (id, v) => (readWord(id, v) ? null : "not a word to share"),
    cannot: "You can use these words, but not change them.", full: "Someone has to stop sharing another word first.",
  });
  if (!r) return null;
  const { id: me, room, place, attempt } = r;
  // What a restored portal refused is still in the person's own list, so no copy of it has to stay in the room.
  const letGo = () => { if (room.unsent().length) void room.discardUnsent().catch(() => { /* asked again the next time it opens */ }); };
  room.subscribe("unsent", letGo);
  letGo();
  const list = () => readTeamWords(r.entries(), me);
  return {
    ...place,
    offKey: offKey(place.key, me),
    list,
    async share(fix) {
      const { from, to } = cleanFix(fix), key = teamWordKey(from), problem = shareProblem({ from, to });
      if (problem) throw new Error(problem);
      const now = list(), there = now.find((w) => w.key === key), cur = room.get(key);
      if (there && !there.mine) throw new Error(`A fix for “${there.from}” is already shared by ${there.by}.`);
      if (!there && now.length >= WORDS_MOST) throw new Error(`The ${place.noun} shares ${WORDS_MOST} words already. Someone has to stop sharing one first.`);
      const value = { v: 1, from, to, by: place.me };
      // Only over what was seen here: a teammate who shares the same word at the same moment keeps it.
      await attempt(() => room.update(key, value, cur?.pending ? undefined : { ifSeq: cur?.seq ?? 0 }));
    },
    async stop(key) {
      const cur = room.get(key);
      if (cur?.by === me) await attempt(() => room.remove(key, cur.pending ? undefined : { ifSeq: cur.seq }));
    },
  };
}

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
