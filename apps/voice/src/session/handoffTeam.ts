// The handoffs a workspace shares: a room of Voice's own in the workspace Voice is open in. A handoff goes there only when its
// author presses Share on the exact preview (session/debrief.ts); answers, "Take this", "Done" and "settled" are presses of their own.
// What is in an entry, and what is believed when it comes back, is core/teamHandoff.ts.
import type { MiniCollab } from "@mini/sdk";
import { wordsProblem } from "../core/debrief";
import {
  ANSWER_MOST, ENTRY_MOST, answerKey, contentProblem, entryProblem, handoffKey, markKey, parseKey, partsOf, plain, readHandoffs, takeKey, toTrim,
  boardIn, boardTask, readContent, type HandoffContent, type HandoffTask, type TeamHandoff,
} from "../core/teamHandoff";
import { putOnBoard, type Board, type Put } from "./handoffBoard";
import { codeOf, openTeamRoom, type TeamPlace } from "./teamRoom";

/** Words that waited for a connection and were then refused, so they can be put back where they were written. */
export type Returned = { content: HandoffContent } | { /** The question, as `questionPlace` names it. */ place: string; text: string };
export const questionPlace = (handoff: string, question: string) => `${handoff}~${question}`;

/** `key`: a preview made for one workspace is never sent to another. */
export interface HandoffTeam extends TeamPlace {
  list(): TeamHandoff[];
  /** Its key in the list. Without a connection it is kept on this device, marked as waiting, and goes when there is one. */
  share(id: string, content: HandoffContent): Promise<string>;
  /** Takes a handoff of mine away for everyone, with its answers and who took what. */
  stop(handoff: string): Promise<void>;
  answer(handoff: string, question: string, text: string): Promise<void>;
  removeAnswer(answer: string): Promise<void>;
  settle(handoff: string, question: string, settled: boolean): Promise<void>;
  /** The first to take a task has it; anyone after that is told through `onBeaten`. */
  take(handoff: string, task: string): Promise</** I have it now, or will once there is a connection. */ boolean>;
  letGo(handoff: string, task: string): Promise<void>;
  /** Says that a task I took is done, or is not after all. Nothing for a task that is not mine. */
  finish(handoff: string, task: string, done: boolean): Promise<void>;
  /** Puts a task that nobody has, or that is mine, on the team's Board, once, whoever else presses. It needs a connection. */
  toBoard(h: TeamHandoff, task: HandoffTask, board: Board): Promise<Put>;
  /** A task that is gone from the Board is open again here. */
  offBoard(handoff: string, task: string): Promise<void>;
  /** A task I pressed for turned out to be somebody else's, at once or when the connection came back: who has it. */
  onBeaten(f: (at: { handoff: string; task: string; by: string; /** They put it on the Board. */ onBoard: boolean }) => void): () => void;
  /** What was written without a connection and could not be shared after all, also from before this was called. */
  onReturned(f: (r: Returned) => void): () => void;
}

export const HANDOFFS_ROOM = "handoffs";

/** The handoffs of the team Voice is open in, or null in a person's own workspace. */
export async function openHandoffTeam(collab: Pick<MiniCollab, "scope" | "room">, now: () => number = Date.now): Promise<HandoffTeam | null> {
  const r = await openTeamRoom(collab, HANDOFFS_ROOM, {
    maxEntryBytes: ENTRY_MOST, validate: entryProblem,
    cannot: "You can read these handoffs, but not change them.", full: "Someone has to stop sharing an older handoff first.",
  });
  if (!r) return null;
  const { id: me, room, place, attempt, drop, entries } = r, by = place.me;
  const onReturned = r.givenBack((id, value): Returned | null => {
    const k = parseKey(id);
    if (k?.writer !== me || entryProblem(id, value)) return null;
    const content = k.kind === "h" ? readContent(value) : null;
    return content ? { content } : k.kind === "a" ? { place: questionPlace(k.handoff, k.part), text: plain((value as { text: string }).text, ANSWER_MOST) } : null;
  });
  return {
    ...place,
    onReturned,
    list: () => readHandoffs(entries(), me, now(), by),
    async share(id, content) {
      const problem = contentProblem(content);
      if (problem) throw new Error(problem);
      const key = handoffKey(me, id);
      await attempt(() => room.update(key, { v: 1, by, ...content }));
      // Room for the next one. It was shared either way, so a clean-up that fails waits for the next share.
      if (room.status === "live") await drop(toTrim(room.entries(), me)).catch(() => {});
      return key;
    },
    async stop(handoff) {
      if (parseKey(handoff)?.author !== me) return;
      await attempt(() => drop([handoff, ...partsOf(room.entries().map((e) => e.id), handoff)]));
    },
    async answer(handoff, question, text) {
      const problem = wordsProblem([text.trim()], ANSWER_MOST), words = plain(text, ANSWER_MOST);
      if (problem) throw new Error(problem);
      if (words) await attempt(() => room.update(answerKey(handoff, question, me), { v: 1, by, text: words }));
    },
    async removeAnswer(answer) { if (parseKey(answer)?.writer === me) await attempt(() => room.remove(answer)); },
    async settle(handoff, question, settled) { if (parseKey(handoff)?.author === me) await attempt(() => room.update(markKey(handoff, question), { v: 1, settled })); },
    async take(handoff, task) {
      // Nobody has it yet, or the portal refuses this: two people who press at once cannot both get it.
      try { await room.update(takeKey(handoff, task), { v: 1, by }, { ifSeq: 0 }); return true; }
      catch (e) { if (codeOf(e) !== "collab_conflict") throw r.said(e); return false; }
    },
    async letGo(handoff, task) {
      const e = room.get(takeKey(handoff, task));
      if (e?.by === me && boardIn(e.value) === null) await attempt(() => room.remove(e.id, e.pending ? undefined : { ifSeq: e.seq }));
    },
    async finish(handoff, task, done) {
      const e = room.get(takeKey(handoff, task));
      // Over my own entry as it is now: once somebody else has the task, the portal refuses this.
      if (e?.by === me && boardIn(e.value) === null) await attempt(() => room.update(e.id, { v: 1, by, ...(done ? { done: true } : {}) }));
    },
    toBoard: (h, task, board) => {
      const back = board.link(h.key);
      return putOnBoard({ room, board, key: takeKey(h.key, task.id), me: { id: me, name: by }, task: boardTask(h, task, me, back), back, now });
    },
    async offBoard(handoff, task) {
      const e = room.get(takeKey(handoff, task));
      if (e && boardIn(e.value) !== null) await attempt(() => room.remove(e.id, { ifSeq: e.seq }));
    },
    onBeaten(f) {
      return room.subscribe("conflict", ({ id, theirs }) => {
        const k = parseKey(id), v = theirs.value as { by?: unknown } | undefined;
        if (k?.kind === "c" && v && theirs.by !== me) f({ handoff: k.handoff, task: k.part, by: plain(v.by, 80) || "A teammate", onBoard: boardIn(v) !== null });
      });
    },
  };
}
