// The handoffs a workspace shares: a room of Voice's own in the workspace Voice is open in. A handoff goes there only when its
// author presses Share on the exact preview (session/debrief.ts); answers, "Take this", "Done" and "settled" are presses of their own.
// What is in an entry, and what is believed when it comes back, is core/teamHandoff.ts.
import type { CollabRoomOptions, MiniCollab } from "@mini/sdk";
import {
  ANSWER_MOST, ENTRY_MOST, answerKey, contentProblem, entryProblem, handoffKey, isPerson, markKey, parseKey, partsOf, plain, readHandoffs, takeKey, toTrim,
  readContent, type HandoffContent, type TeamHandoff,
} from "../core/teamHandoff";

export type TeamStatus = "loading" | "live" | "offline" | "access-removed" | "closed";
/** Words that waited for a connection and were then refused, so they can be put back where they were written. */
export type Returned = { content: HandoffContent } | { /** The question, as `questionPlace` names it. */ place: string; text: string };
export const questionPlace = (handoff: string, question: string) => `${handoff}~${question}`;

export interface HandoffTeam {
  /** The scope this room belongs to, so a preview made for one workspace is never sent to another. */
  key: string;
  name: string;
  noun: "workspace" | "project";
  /** What this person is called there. */
  me: string;
  canWrite(): boolean;
  status(): TeamStatus;
  list(): TeamHandoff[];
  /** Its key in the list. Without a connection it is kept on this device, marked as waiting, and goes when there is one. */
  share(id: string, content: HandoffContent): Promise<string>;
  /** Takes a handoff of mine away for everyone, with its answers and who took what. */
  stop(handoff: string): Promise<void>;
  answer(handoff: string, question: string, text: string): Promise<void>;
  removeAnswer(answer: string): Promise<void>;
  settle(handoff: string, question: string, settled: boolean): Promise<void>;
  /** The first to take a task has it; anyone after that is told through `onBeaten`. */
  take(handoff: string, task: string): Promise<void>;
  letGo(handoff: string, task: string): Promise<void>;
  /** Says that a task I took is done, or is not after all. Nothing for a task that is not mine. */
  finish(handoff: string, task: string, done: boolean): Promise<void>;
  onChange(f: () => void): () => void;
  /** A task I pressed for turned out to be somebody else's, at once or when the connection came back: who has it. */
  onBeaten(f: (at: { handoff: string; task: string; by: string }) => void): () => void;
  /** What was written without a connection and could not be shared after all, also from before this was called. */
  onReturned(f: (r: Returned) => void): () => void;
  close(): void;
}

export const HANDOFFS_ROOM = "handoffs";

/** The handoffs of the team Voice is open in, or null in a person's own workspace. */
export async function openHandoffTeam(collab: Pick<MiniCollab, "scope" | "room">, now: () => number = Date.now): Promise<HandoffTeam | null> {
  const scope = collab.scope(), me = scope.self?.id;
  if (scope.kind === "personal" || !me || !isPerson(me)) return null;
  const options: CollabRoomOptions = { scope: "team", presenceMs: 0, notifySetConfirmation: true, maxEntryBytes: ENTRY_MOST, validate: entryProblem };
  const room = await collab.room<unknown, never>(HANDOFFS_ROOM, options);
  if (room.scope.key !== scope.key) { room.close(); throw new Error("Voice is in another workspace now."); }
  const by = plain(scope.self?.name, 80) || "A teammate";
  const noun = scope.kind === "project" ? "project" : "workspace";
  const attempt = async <T>(write: () => Promise<T>): Promise<T> => { try { return await write(); } catch (e) { throw said(e, noun); } };

  // A press that still waits for its answer says itself what went wrong. Any other write of mine that is refused had waited for a
  // connection: its words are kept for the view, which may not be listening yet.
  const awaited = new Set<string>(), dealt = new Set<string>(), kept: Returned[] = [], listeners = new Set<(r: Returned) => void>();
  const write = async (id: string, value: unknown) => { awaited.add(id); try { await attempt(() => room.update(id, value)); } finally { awaited.delete(id); } };
  const refused = (id: string, value: unknown) => {
    const k = parseKey(id), once = `${id} ${JSON.stringify(value)}`;
    if (k?.writer !== me || dealt.has(once) || entryProblem(id, value)) return;
    dealt.add(once);
    if (awaited.has(id)) return;
    const content = k.kind === "h" && readContent(value);
    const r: Returned | null = content ? { content } : k.kind === "a" ? { place: questionPlace(k.handoff, k.part), text: plain((value as { text: string }).text, ANSWER_MOST) } : null;
    if (!r) return;
    if (listeners.size) for (const f of listeners) f(r); else kept.push(r);
  };
  room.subscribe("conflict", (e) => refused(e.id, e.mine));
  // The room keeps what a deleted or restored portal refused. Its words go back to the person, so no second copy stays here.
  const takeUnsent = () => {
    const writes = room.unsent();
    for (const w of writes) if (w.op === "set") refused(w.id, w.value);
    if (writes.length) void room.discardUnsent(writes).catch(() => { /* asked again the next time it opens */ });
  };
  room.subscribe("unsent", takeUnsent);
  takeUnsent();
  const drop = (ids: string[]) => (ids.length ? room.batch(ids.map((id) => ({ op: "del" as const, id }))) : Promise.resolve());
  return {
    key: scope.key,
    name: plain(scope.label.project || scope.label.workspace, 80) || "your team",
    noun,
    me: by,
    canWrite: () => room.capabilities.canWrite && room.status !== "closed" && room.status !== "access-removed",
    status: () => room.status,
    // A write on its way while there is a connection is not "waiting": it is there a moment later.
    list: () => readHandoffs(room.status === "live" ? room.entries().map(({ pending: _, ...e }) => e) : room.entries(), me, now()),
    async share(id, content) {
      const problem = contentProblem(content);
      if (problem) throw new Error(problem);
      const key = handoffKey(me, id);
      await write(key, { v: 1, by, ...content });
      // Room for the next one. It was shared either way, so a clean-up that fails waits for the next share.
      if (room.status === "live") await drop(toTrim(room.entries(), me)).catch(() => {});
      return key;
    },
    async stop(handoff) {
      if (parseKey(handoff)?.author !== me) return;
      await attempt(() => drop([handoff, ...partsOf(room.entries().map((e) => e.id), handoff)]));
    },
    async answer(handoff, question, text) {
      const words = plain(text, ANSWER_MOST);
      if (words) await write(answerKey(handoff, question, me), { v: 1, by, text: words });
    },
    async removeAnswer(answer) { if (parseKey(answer)?.writer === me) await attempt(() => room.remove(answer)); },
    async settle(handoff, question, settled) { if (parseKey(handoff)?.author === me) await attempt(() => room.update(markKey(handoff, question), { v: 1, settled })); },
    async take(handoff, task) {
      // Nobody has it yet, or the portal refuses this: two people who press at once cannot both get it.
      try { await room.update(takeKey(handoff, task), { v: 1, by }, { ifSeq: 0 }); }
      catch (e) { if (codeOf(e) !== "collab_conflict") throw said(e, noun); }
    },
    async letGo(handoff, task) {
      const e = room.get(takeKey(handoff, task));
      if (e?.by === me) await attempt(() => room.remove(e.id, e.pending ? undefined : { ifSeq: e.seq }));
    },
    async finish(handoff, task, done) {
      const e = room.get(takeKey(handoff, task));
      // Over my own entry as it is now: once somebody else has the task, the portal refuses this.
      if (e?.by === me) await attempt(() => room.update(e.id, { v: 1, by, ...(done ? { done: true } : {}) }));
    },
    onChange(f) { const off = (["change", "access", "status", "replaced"] as const).map((t) => room.subscribe(t, () => f())); return () => { for (const o of off) o(); }; },
    onBeaten(f) {
      return room.subscribe("conflict", ({ id, theirs }) => {
        const k = parseKey(id), v = theirs.value as { by?: unknown } | undefined;
        if (k?.kind === "c" && v && theirs.by !== me) f({ handoff: k.handoff, task: k.part, by: plain(v.by, 80) || "A teammate" });
      });
    },
    onReturned(f) { listeners.add(f); for (const r of kept.splice(0)) f(r); return () => { listeners.delete(f); }; },
    close: () => room.close(),
  };
}

const codeOf = (e: unknown) => String((e as { collabCode?: unknown } | null)?.collabCode ?? "");
/** Why the workspace did not take it, for the screen. */
const said = (e: unknown, noun: string): Error => {
  const code = codeOf(e);
  if (code === "collab_forbidden") return new Error(`You can read these handoffs, but not change them. Ask someone who manages the ${noun}.`);
  if (code === "collab_too_large") return new Error("There is no room left for this. Stop sharing an older handoff first.");
  if (code === "collab_conflict") return new Error("Someone changed this at the same moment. Look at it and try again.");
  if (code === "collab_offline") return new Error("That did not go through. Check your connection and try again.");
  return new Error("That did not go through. Try again.");
};
