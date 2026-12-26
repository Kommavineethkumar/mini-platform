// The room behind "Ask for a file": what is needed, and asking, taking back and answering. Opened with the list, for a team only.
import { useCollabRoom } from "@mini/kit";
import { useEffect, useMemo } from "preact/hooks";
import { type Answer, type Ask, ASKS_ROOM, checkAsk, cleanAsk, type Draft, isDay, knownPeople, looseAnswers, type Need, needRows } from "./asks";
import { OFFLINE, ShelfProblem } from "./copy";
import { shelfWords } from "./jobs";
import { useRoom } from "./rooms";
import { newToken, type Person, type SharedFile } from "./shelf";

export interface Asks {
  needs: Need[];
  /** Who can be asked by name. */
  people: Person[];
  state: "loading" | "failed" | "ready";
  /** The room can take a change now. */
  online: boolean;
  retry: () => void;
  ask: (draft: Draft) => Promise<void>;
  takeBack: (ask: Ask) => Promise<void>;
  /** Only what this person asked: nobody writes in someone else's name. */
  putBack: (ask: Ask) => Promise<void>;
  /** Say that a file on the list is for a request. False when the request is no longer there. */
  answer: (ask: string, file: SharedFile) => Promise<boolean>;
  /** The file is no longer shared, so it answers nothing. */
  forget: (file: string) => void;
}

const FULL = "There are too many requests already. Take one back first, then try again.";
/** The words for a request that did not go through. */
export const askWords = (e: unknown): string => (e as { collabCode?: unknown } | null)?.collabCode === "collab_too_large" ? FULL : shelfWords(e);

export function useAsks({ scopeKey, files, me, live: filesLive, readOnly }: { scopeKey: string | undefined; files: SharedFile[]; me: Person | undefined; /** The list of files is complete. */ live: boolean; readOnly: boolean }): Asks {
  const { room, failed, retry } = useRoom(scopeKey === undefined ? null : ASKS_ROOM, scopeKey, checkAsk);
  const { entries, status } = useCollabRoom(room);
  const online = !!room && status === "live";
  const hour = Math.floor(Date.now() / 3_600_000); // An answered request goes after a day, also from an open list.
  const needs = useMemo(() => needRows(entries, files, me?.id, Date.now()), [entries, files, me?.id, hour]);
  const people = useMemo(() => knownPeople(entries, files, me?.id), [entries, files, me?.id]);

  useEffect(() => {
    if (!room || !me || !online || !filesLive || readOnly) return;
    for (const id of looseAnswers(room.entries(), files, me.id, Date.now()).slice(0, 40)) void room.remove(id).catch(() => {});
  }, [room, me?.id, online, filesLive, readOnly]);

  const must = () => {
    if (!room || !me || room.status !== "live") throw new ShelfProblem(OFFLINE);
    return { room, by: { id: me.id, name: me.name } };
  };
  return {
    needs, people, online, retry,
    state: failed ? "failed" : !room || status === "loading" ? "loading" : "ready",
    async ask({ what, due, to }) {
      const { room: into, by } = must(), id = newToken();
      const value: Ask = { v: 1, kind: "ask", id, what: cleanAsk(what), by, at: Date.now(), ...(due && isDay(due) ? { due } : {}), ...(to ? { to: { id: to.id, name: to.name } } : {}) };
      await into.update(id, value);
    },
    async takeBack(ask) { await must().room.remove(ask.id); },
    async putBack(ask) { await must().room.update(ask.id, ask); },
    async answer(ask, file) {
      if (!room || !me) throw new ShelfProblem(OFFLINE);
      if (!room.get(ask)) return false;
      const value: Answer = { v: 1, kind: "answer", id: file.id, ask, by: { id: me.id, name: me.name }, at: Date.now() };
      await room.update(file.id, value);
      return true;
    },
    forget(file) { if (room?.get(file)) void room.remove(file).catch(() => {}); },
  };
}
