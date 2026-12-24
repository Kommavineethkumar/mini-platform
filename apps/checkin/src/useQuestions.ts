// A shared project's own questions, kept open while Check-ins shows it. See questions.ts for the room.
import { useMemo } from "preact/hooks";
import { useCollabRoom } from "@mini/kit";
import type { Context, Update } from "./core";
import { KEY, questionsProblem, ROOM, sameList, type Question, type QuestionsEntry, type QuestionsValue } from "./questions";
import { nameToKeep } from "./replies";
import type { Client } from "./service";
import { useNames, useRoom, whyNot, type Room, type RoomSpec } from "./useRoom";

const QUESTIONS: RoomSpec = { name: ROOM, validate: questionsProblem, failed: "Your team’s own questions could not be opened." };
const FULL = "This project cannot keep any more about its questions right now.";
const NOT_SAVED = "The questions were not saved.";
const codeOf = (e: unknown): string => String((e as { collabCode?: unknown } | null)?.collabCode ?? "");

/** How a change went: saved, first somebody else's (nothing was written), or why not in a sentence. */
export type Saved = "saved" | "changed" | { problem: string };
export interface Questions {
  /** The room can be read, so it is known what the project asks. */
  ready: boolean; canWrite: boolean; offline: boolean;
  /** What everyone who sees them is in: "Launch", or "this project". */
  place: string; me: string;
  problem: string | null; retry(): void;
  /** Empty when the project has none. Null while that is not known. */
  list: Question[] | null;
  /** Who changed them last, and when. Null when there are none. */
  last: { by: string; at: number } | null;
  /** Which list this is, 0 when there is none: a change is made to exactly this one. */
  seq: number;
  /** Puts `list` in the place of the list that was `over`. An empty one takes the questions away. */
  save(list: Question[], over: number): Promise<Saved>;
}

export function useQuestions({ on, ctx, client, feed }: { on: boolean; ctx: Context; client: Client; feed: Update[] | null }): Questions {
  const { room, problem, retry } = useRoom<QuestionsValue>(on, ctx, QUESTIONS);
  const state = useCollabRoom<QuestionsValue, never>(room);
  const same = !!room && state.room === room, entries = same ? state.entries as QuestionsEntry[] : [];
  const self = room?.scope.self, me = self?.id ?? "me";
  const ready = same && state.status !== "loading" && state.status !== "access-removed" && room.capabilities.canRead;
  const canWrite = !!room && !state.readOnly && state.status !== "access-removed" && state.status !== "closed";
  const found = entries.find(e => e.id === KEY), names = useNames(ctx, client, feed, found ? [found.by] : [], self);
  const list = useMemo(() => (ready ? found?.value.list ?? [] : null), [ready, found?.value]);

  const put = async (r: Room<QuestionsValue>, next: Question[], over: number) => {
    if (!next.length) { if (r.get(KEY)) await r.remove(KEY, { ifSeq: over }); return; }
    const value: QuestionsValue = { kind: "questions", list: next, name: nameToKeep(self?.name) };
    try { await r.update(KEY, value, { ifSeq: over }); }
    catch (e) {
      // What is there cannot be read here (another version of this app wrote it): it is written over.
      const there = (e as { current?: { seq?: unknown; value?: unknown } }).current;
      if (codeOf(e) !== "collab_conflict" || over || r.get(KEY) || typeof there?.seq !== "number" || there.value === undefined || !questionsProblem(KEY, there.value)) throw e;
      await r.update(KEY, value, { ifSeq: there.seq });
    }
  };
  return {
    ready, canWrite, offline: state.status === "offline", place: room?.scope.label.project || "this project", me, problem, retry, list,
    last: found ? { by: found.by === me ? "You" : names.get(found.by) || found.value.name || "Someone", at: found.at } : null,
    seq: found?.seq ?? 0,
    save: async (next, over) => {
      if (!room) return { problem: `${NOT_SAVED} They are not open.` };
      if (room.status !== "live") return { problem: `${NOT_SAVED} You are offline. Try again when you are back online.` };
      const there = () => room.get(KEY)?.value.list ?? [];
      if ((room.get(KEY)?.seq ?? 0) !== over) return sameList(there(), next) ? "saved" : "changed";
      try { await put(room, next, over); return "saved"; }
      catch (e) {
        if (codeOf(e) === "collab_conflict") return sameList(there(), next) ? "saved" : "changed";
        return { problem: whyNot(e, NOT_SAVED, FULL) };
      }
    },
  };
}
