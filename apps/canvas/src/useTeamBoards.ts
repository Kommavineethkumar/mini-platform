// The list of the team's boards, live (teamBoards.ts): the room it lives in, opened where this view is, and making, naming, removing
// and putting back a board. What the sidebar and the header show of it is useBoards.ts's.
import { useCollabRoom } from "@mini/kit";
import { CollabConflictError, type CollabRoom, type MiniCollab } from "@mini/sdk";
import { useEffect, useMemo, useRef, useState } from "preact/hooks";
import { cleanTitle, nextTitle } from "./boards";
import type { CanvasOp, Coords } from "./collab";
import { validShape, type Shape } from "./model";
import { MAX_TEAM_BOARDS, TEAM_FULL, TEAM_LIST_ROOM, TEAM_OFFLINE, newTeamBoard, offList, onList, readTeamBoards, teamBoardProblem, type TeamBoard, type TeamBoardEntry } from "./teamBoards";

type ListRoom = CollabRoom<TeamBoardEntry, never>;
/** A press on a board's row can come before the list is read: it waits this long. */
const WAIT_MS = 5_000;

export interface TeamBoards {
  /** This view is in a workspace or project with other people. */
  team: boolean;
  /** The list has been read (or kept from last time, while offline). */
  known: boolean;
  /** What the list says is what the team has now. */
  live: boolean;
  /** This person may make, name and remove the team's boards. */
  canWrite: boolean;
  /** The boards on the list, the oldest first. */
  boards: readonly TeamBoard[];
  /** Those taken off it that can be put back, the last one first. */
  removed: readonly TeamBoard[];
  me: string | undefined;
  /** What the project or workspace is called. */
  where: string;
  /** A board the list knows, also one taken off it. */
  find(id: string): TeamBoard | undefined;
  /** Waits for the list, a little while. */
  ready(): Promise<boolean>;
  /** A new board, with `ops` on it when it starts as a copy. Its room, or null when it was not made (the person was told why). */
  make(title: string, ops?: CanvasOp[]): Promise<string | null>;
  rename(id: string, title: string): Promise<void>;
  /** Off the list; false when it was not on it. Its shapes stay where they are. */
  remove(id: string): Promise<boolean>;
  /** On the list again; also true when somebody else was first. */
  putBack(id: string): Promise<boolean>;
}

const placeNow = (c: MiniCollab | undefined): string | null => {
  try { const s = c?.scope(); return s && s.kind !== "personal" ? JSON.stringify([s.key, s.self?.id, s.role]) : null; } catch { return null; /* not hosted yet */ }
};

export function useTeamBoards(o: { collab: MiniCollab | undefined; /** The first board has opened: until then nothing competes with it. */ start: boolean; tell(text: string): void }): TeamBoards {
  const { collab } = o;
  const [place, setPlace] = useState(() => placeNow(collab));
  useEffect(() => { setPlace(placeNow(collab)); return collab?.onScope(() => setPlace(placeNow(collab))); }, [collab]);
  const [started, setStarted] = useState(false);
  useEffect(() => { if (o.start) setStarted(true); }, [o.start]);
  const [opened, setOpened] = useState<{ place: string; room: ListRoom } | null>(null);
  useEffect(() => {
    if (!collab || !place || !started) return;
    let here = true, mine: ListRoom | null = null;
    collab.room<TeamBoardEntry, never>(TEAM_LIST_ROOM, { validate: teamBoardProblem, presenceMs: 0 }).then(
      (room) => { if (here && placeNow(collab) === place) { mine = room; setOpened({ place, room }); } else room.close(); },
      () => { /* without its list the team has its first board, as in an older Canvas */ },
    );
    return () => { here = false; mine?.close(); };
  }, [collab, place, started]);

  const room = place && opened?.place === place ? opened.room : null;
  const rs = useCollabRoom<TeamBoardEntry, never>(room);
  const known = !!room && (rs.status === "live" || rs.status === "offline");
  const all = useMemo(() => (known ? readTeamBoards(rs.entries) : []), [known, rs.entries]);
  const boards = useMemo(() => onList(all), [all]), removed = useMemo(() => offList(all), [all]);
  const now = useRef({ room, tell: o.tell });
  now.current = { room, tell: o.tell };

  const acts = useRef<Pick<TeamBoards, "find" | "ready" | "make" | "rename" | "remove" | "putBack">>();
  acts.current ??= (() => {
    const read = (): TeamBoard[] => { const r = now.current.room; return r && (r.status === "live" || r.status === "offline") ? readTeamBoards(r.entries()) : []; };
    const find = (id: string) => read().find((b) => b.id === id);
    /** Change these fields of a board's entry as it is now. Someone else's change of the same field at the same moment is read, then tried on again. */
    const change = async (id: string, fields: (b: TeamBoardEntry) => Partial<TeamBoardEntry> | null): Promise<boolean> => {
      for (let tries = 0; ; tries++) {
        const r = now.current.room, was = r?.get(id)?.value, next = was && fields(was);
        if (!r || !was || !next) return false;
        try { await r.patch(id, next, was); return true; } catch (e) { if (!(e instanceof CollabConflictError) || tries > 2) throw e; }
      }
    };
    const self = (r: ListRoom) => ({ id: r.scope.self?.id ?? "me", name: (r.scope.self?.name ?? "").slice(0, 120) });
    return {
      find,
      async ready() {
        for (const end = Date.now() + WAIT_MS; Date.now() < end; await new Promise((ok) => setTimeout(ok, 30))) {
          const s = now.current.room?.status;
          if (s === "live" || s === "offline") return true;
        }
        return false;
      },
      async make(title, ops) {
        const r = now.current.room, { tell } = now.current;
        if (!r || r.readOnly) return null;
        if (r.status !== "live") { tell(TEAM_OFFLINE); return null; }
        if (onList(read()).length >= MAX_TEAM_BOARDS) { tell(TEAM_FULL); return null; }
        const id = newTeamBoard();
        if (ops && collab) {
          // The shapes first: a board is on the list only once everything is on it.
          const board = await collab.room<Shape, Coords>(id, { validate: validShape, presenceMs: 0 });
          try {
            if (board.scope.key !== r.scope.key || board.status !== "live") throw new Error("The board could not be shared. Try again.");
            let written = 0;
            await board.batch(ops, { onApplied: () => { written++; } });
            if (written < ops.length) throw new Error("The connection was lost, so the board was not shared. Try again.");
          } finally { board.close(); }
          if (now.current.room !== r) return null;
        }
        const saved = await r.update(id, { title: cleanTitle(title) || nextTitle({ boards: read() }), by: self(r), at: Date.now() }, { ifSeq: 0 });
        if (saved.pending) { await r.remove(id).catch(() => {}); tell(TEAM_OFFLINE); return null; }
        return id;
      },
      async rename(id, title) { const t = cleanTitle(title); if (t) await change(id, (b) => (b.title === t ? null : { title: t })); },
      remove: (id) => change(id, (b) => { const r = now.current.room; return b.gone || !r ? null : { gone: { ...self(r), at: Date.now() } }; }),
      async putBack(id) {
        if (find(id)?.gone && onList(read()).length >= MAX_TEAM_BOARDS) throw new Error(TEAM_FULL);
        if (await change(id, (b) => (b.gone ? { gone: null } : null))) return true;
        const now = find(id);
        return !!now && !now.gone;
      },
    };
  })();
  const { find, ready, make, rename, remove, putBack } = acts.current;
  return { team: place !== null, known, live: rs.status === "live" && !!room, canWrite: known && !rs.readOnly, boards, removed, me: room?.scope.self?.id, where: room?.scope.label.project ?? room?.scope.label.workspace ?? "your team", find, ready, make, rename, remove, putBack };
}
