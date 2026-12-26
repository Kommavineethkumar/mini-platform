// The covers of a board, live (covers.ts): their room, opened with the board, and setting or taking off one. A change needs a
// connection, so that nobody is told that a cover is on the board while it waits on their device; seeing the covers does not.
import { useEffect, useMemo, useRef, useState } from "preact/hooks";
import { useCollabRoom } from "@mini/kit";
import { mini, type CollabRoom } from "@mini/sdk";
import { bare, type Ctx } from "./core";
import { COVERS_CLOSED, COVERS_FULL, COVERS_OFFLINE, COVERS_ROOM, COVER_CHANGED, COVER_FAILED, coverId, coverKey, coverProblem, entryOf, fits, readCovers, type Cover, type CoverEntry } from "./covers";
import { atOnce } from "./roomNow";
import { useTidyWork } from "./useTidyWork";

type Room = CollabRoom<CoverEntry, never>;
const NONE: ReadonlyMap<string, CoverEntry> = new Map();
const codeOf = (e: unknown): unknown => (e as { collabCode?: unknown } | null)?.collabCode;

export interface CoverStore {
  by: ReadonlyMap<string, CoverEntry>;
  /** This person may change covers here. */
  mayWrite: boolean;
  offline: boolean;
  /** Sets a task's cover, or takes it off with null. Null when it is done, else in words why it is not. While one is on its way only the last of what was picked meanwhile follows. */
  change: (task: string, next: Cover | null) => Promise<string | null>;
  /** Puts `to` back where `from` still stands. */
  putBack: (task: string, from: Cover | null, to: Cover | null) => Promise<string | null>;
}

export function useCovers({ on, ctx, personal, canWrite, tasks, isGone }: { on: boolean; ctx: Ctx; personal: boolean; canWrite: boolean; tasks: readonly { id: string }[]; isGone: (task: string) => Promise<boolean> }): CoverStore {
  const [room, setRoom] = useState<Room | null>(null);
  useEffect(() => {
    const collab = mini.collab;
    if (!on || !collab) return;
    let turn = 0, mine: Room | null = null;
    const leave = () => { mine?.close(); mine = null; setRoom(null); };
    const open = async () => {
      const now = ++turn;
      try {
        const r = await collab.room<CoverEntry, never>(COVERS_ROOM, { presenceMs: 0, validate: coverProblem }), { scope } = r;
        // Opened for another place than the board on screen: neither read nor written.
        const here = personal ? scope.kind === "personal" : scope.kind !== "personal" && bare(scope.workspaceId) === bare(ctx.workspace) && bare(scope.projectId ?? "") === bare(ctx.project ?? "");
        if (now !== turn || !here) { r.close(); return; }
        mine = r;
        setRoom(r);
      } catch { /* the board works without its covers */ }
    };
    const off = collab.onScope(() => { leave(); void open(); });
    void open();
    return () => { turn++; off(); leave(); };
  }, [on, personal, ctx.account, ctx.workspace, ctx.project]);

  const rs = useCollabRoom<CoverEntry, never>(room), known = !!room && (rs.status === "live" || rs.status === "offline");
  const by = useMemo(() => (known ? readCovers(rs.entries) : NONE), [known, rs.entries]);
  const live = useRef(room);
  live.current = room;

  const acts = useRef<Pick<CoverStore, "change" | "putBack">>();
  acts.current ??= (() => {
    const put = async (task: string, next: Cover | null, from?: Cover | null): Promise<string | null> => {
      const r = live.current, id = coverId(task);
      if (!r || r.status !== "live") return COVERS_OFFLINE;
      if (r.readOnly) return COVERS_CLOSED;
      for (let again = false; ; again = true) {
        const now = r.get(id);
        if (from !== undefined && coverKey(now?.value) !== coverKey(from)) return COVER_CHANGED;
        if (coverKey(now?.value) === coverKey(next)) return null;
        try {
          if (next) {
            const value = entryOf(next, Date.now());
            if (!fits(r.entries(), id, value)) return COVERS_FULL;
            if (now) await atOnce(r, { op: "set", id, value, ifSeq: now.seq }, () => live.current === r);
            // One that could not be sent does not wait here to turn up later.
            else if ((await r.update(id, value, { ifSeq: 0 })).pending) { await r.remove(id).catch(() => {}); return COVERS_OFFLINE; }
          } else if (now) await atOnce(r, { op: "del", id, ifSeq: now.seq }, () => live.current === r);
          return null;
        } catch (e) {
          const code = codeOf(e);
          // A teammate was first by a moment. What this person just picked goes on theirs, once.
          if (code === "collab_conflict" && !again && live.current === r) continue;
          return code === "collab_conflict" ? COVER_CHANGED : code === "collab_too_large" ? COVERS_FULL : code === "collab_forbidden" ? COVERS_CLOSED : code === "collab_offline" ? COVERS_OFFLINE : COVER_FAILED;
        }
      }
    };
    const wanted = new Map<string, Cover | null>(), going = new Map<string, Promise<string | null>>();
    const change = (task: string, next: Cover | null): Promise<string | null> => {
      wanted.set(task, next);
      const run = going.get(task) ?? (async () => {
        let why: string | null = null;
        for (let w = wanted.get(task); w !== undefined; w = wanted.get(task)) { wanted.delete(task); why = await put(task, w); }
        going.delete(task);
        return why;
      })();
      going.set(task, run);
      return run;
    };
    return { change, putBack: (task, from, to) => put(task, to, from) };
  })();

  useTidyWork({
    on: canWrite && known && !rs.readOnly, tasks, isGone, forget: (task) => { void live.current?.remove(coverId(task)).catch(() => {}); },
    read: () => { const r = live.current; return r && { links: [...readCovers(r.entries())].map(([task, c]) => [task, [c]] as const), same: () => live.current === r }; },
  });
  return { by, mayWrite: canWrite && known && !rs.readOnly, offline: rs.status === "offline", ...acts.current };
}
