// The reading list of the team workspace or project in front (core/teamReading.ts has the rules), and every change to it. In a
// personal workspace there is none, and nothing is opened. Nothing goes to the team but what the person sends with Share, and
// their own "I've read this".
import { type CollabScope, mini } from "@mini/sdk";
import { mineKey } from "@mini/sdk/linked";
import { useEffect, useMemo, useState } from "preact/hooks";
import { articleKey, lostMarks, mayTakeOff, READING_MAX, READING_ROOM, readingProblem, type ReadingOp, type ReadingValue, readKey, readReading, type ReadingEntry, type TeamArticle, toShare } from "../core/teamReading";
import { placeName, roomWords, useTeam, useTeamRoom } from "./useTeamRoom";

export interface TeamReading {
  /** The workspace's or project's name. */
  place: string;
  /** Null until the Portal, or what this device kept, has answered. */
  articles: readonly TeamArticle[] | null;
  mayWrite: boolean;
  unreachable: boolean;
  /** There is no connection: what the person does here goes to the team later. */
  offline: boolean;
  find: (id: string | null) => TeamArticle | undefined;
  mayTakeOff: (a: TeamArticle) => boolean;
  /** Each throws a sentence for the person when it did not get there. What the last two give back undoes them. */
  share: (what: { url: string; title: string; site: string; why: string }) => Promise<() => Promise<void>>;
  markRead: (a: TeamArticle, read: boolean) => Promise<void>;
  takeOff: (a: TeamArticle) => Promise<() => Promise<void>>;
}

/** The list itself, as Mini names it to teammates. */
export const LIST = { key: "reading", title: "Reading list" };
const workspaceNow = (): string | undefined => { try { return mini.context?.workspace || undefined; } catch { return undefined; } };

export function useTeamReading(): TeamReading | undefined {
  const team: CollabScope | undefined = useTeam(workspaceNow());
  const { room, rs, unopened } = useTeamRoom<ReadingValue>(READING_ROOM, team?.key, readingProblem);
  const entries = rs.entries as readonly ReadingEntry[], known = !!room && rs.status !== "loading", me = team?.self?.id ?? "";
  const articles = useMemo(() => (known ? readReading(entries, me) : null), [known, entries, me]);
  if (!team?.self) return undefined;
  const { role, self } = team;
  const send = async (ops: ReadingOp[]): Promise<void> => {
    if (!room) throw new Error("Mini cannot reach your team just now.");
    if (ops.length) try { await room.batch(ops); } catch (e) { throw new Error(roomWords(e)); }
  };
  const at = (key: string) => room?.get(key);
  return {
    place: placeName(team), articles, unreachable: unopened, offline: rs.status === "offline",
    mayWrite: !!room && !rs.readOnly && rs.status !== "access-removed" && rs.status !== "closed",
    find: (id) => (id ? articles?.find((a) => a.id === id) : undefined),
    mayTakeOff: (a) => mayTakeOff(a, self.id, role),
    async share(what) {
      const made = toShare(what, { id: self.id, name: self.name.trim() || "Someone" }, Date.now());
      if (!made) throw new Error("This has no web address to share.");
      const all = room?.entries() ?? [], key = articleKey(made.id);
      // Somebody was first: their line and everyone's marks stay.
      if (at(key)) throw new Error("It is on the list already.");
      if (all.filter((e) => e.id.startsWith("a:")).length >= READING_MAX) throw new Error(`The list can hold ${READING_MAX} articles. Take some off first.`);
      await send([...lostMarks(all), { op: "set", id: key, value: made.value, ifSeq: 0 }]);
      const mine = at(key)?.seq;
      mini.shared?.did?.("shared an article to read", { key, title: made.value.title });
      return async () => { if (!at(key)) return; await send([{ op: "del", id: key, ...(mine === undefined ? {} : { ifSeq: mine }) }]); mini.shared?.gone?.(key); };
    },
    markRead: ({ id }, read) => send([read ? { op: "set", id: readKey(id, self.id), value: { name: self.name.trim() || "Someone" } } : { op: "del", id: readKey(id, self.id) }]),
    async takeOff({ id }) {
      const key = articleKey(id), was = at(key);
      if (!was) throw new Error("It is not on the list any more.");
      await send([{ op: "del", id: key, ifSeq: was.seq }]);
      // Mini lets go of its title in the team's "What changed" with it, and says there that something is no longer shared.
      mini.shared?.gone?.(key);
      const title = "title" in was.value ? was.value.title : "";
      return async () => { if (at(key)) throw new Error("Somebody shared it again since."); await send([{ op: "set", id: key, value: was.value, ifSeq: 0 }]); if (title) mini.shared?.did?.("put an article back", { key, title }); };
    },
  };
}

/** Tells Mini which of the team's things is on screen, for its discussion, its link and the faces of who else has it open. */
export function useOnShow(item: { key: string; title: string } | null): void {
  const key = item?.key, title = item?.title;
  useEffect(() => { mini.shared?.show(key && title ? { key, title } : null); }, [key, title]);
  useEffect(() => () => { mini.shared?.show(null); }, []);
}

/** "Linked items" for a page the person saved. Nobody else sees them, so a page the team reads too goes by its own key. */
export function useLinkable(id: string | undefined, title: string | undefined): void {
  useEffect(() => { mini.shared?.linkable?.(id && title ? { key: mineKey(id), title } : null); }, [id, title]);
  useEffect(() => () => { mini.shared?.linkable?.(null); }, []);
}

export interface Talk { count: number; open: () => void }
/** The discussion Mini keeps for the item on screen. Undefined until Mini says there can be one. */
export function useTalk(): Talk | undefined {
  const [info, setInfo] = useState(() => mini.shared?.info?.());
  useEffect(() => mini.shared?.onInfo?.(setInfo), []);
  return info?.available ? { count: info.comments, open: () => mini.shared?.discuss() } : undefined;
}
