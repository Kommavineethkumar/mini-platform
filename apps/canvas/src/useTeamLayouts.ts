// The layouts a place keeps, live (teamLayouts.ts): their room, opened the first time they are wanted, and saving, naming, removing
// and putting back one. What the person sees of it is KeptLayouts.tsx's.
import { useCollabRoom } from "@mini/kit";
import { CollabConflictError, type CollabRoom, type CollabScope, type MiniCollab } from "@mini/sdk";
import { useEffect, useMemo, useRef, useState } from "preact/hooks";
import { cleanTitle } from "./boards";
import { LAYOUTS_FULL, LAYOUTS_OFFLINE, LAYOUTS_ROOM, LAYOUT_GONE, MAX_LAYOUTS, layoutProblem, newLayoutId, readLayouts, type Drawing, type LayoutEntry, type TeamLayout } from "./teamLayouts";

type LayoutsRoom = CollabRoom<LayoutEntry, never>;

export interface LayoutsStore {
  /** The workspace or project is shared with other people. */
  team: boolean;
  /** What it is called. */
  where: string;
  me: string | undefined;
  /** This person may save, name and remove layouts here. */
  mayWrite: boolean;
  /** "ready" too while offline, with what was read last. */
  state: "waiting" | "ready" | "failed";
  list: readonly TeamLayout[];
  /** False when it was not saved; the person was told why. */
  save(title: string, drawing: Drawing): Promise<boolean>;
  rename(id: string, title: string): Promise<void>;
  /** Off the list for everyone. What puts it back, or null when it was not there or could not be removed. */
  remove(id: string): Promise<(() => Promise<void>) | null>;
}

const scopeNow = (c: MiniCollab | undefined): CollabScope | null => { try { return c?.scope() ?? null; } catch { return null; /* not hosted yet */ } };
const placeOf = (s: CollabScope | null): string | null => s && JSON.stringify([s.key, s.self?.id, s.role]);

export function useTeamLayouts(o: { collab: MiniCollab | undefined; /** Somebody wants them: until then no room is opened. */ wanted: boolean; tell(text: string): void }): LayoutsStore {
  const { collab } = o;
  const [scope, setScope] = useState(() => scopeNow(collab));
  const visit = useRef({ collab, place: placeOf(scope), epoch: 0 });
  useEffect(() => {
    const change = () => {
      const next = scopeNow(collab), place = placeOf(next);
      if (visit.current.collab !== collab || visit.current.place !== place)
        visit.current = { collab, place, epoch: visit.current.epoch + 1 };
      setScope(next);
    };
    change();
    return collab?.onScope(change);
  }, [collab]);
  const place = placeOf(scope);
  const [started, setStarted] = useState(false);
  useEffect(() => { if (o.wanted) setStarted(true); }, [o.wanted]);
  const [opened, setOpened] = useState<{ place: string; room: LayoutsRoom | null } | null>(null);
  useEffect(() => {
    if (!collab || !place || !started) return;
    let here = true, mine: LayoutsRoom | null = null;
    collab.room<LayoutEntry, never>(LAYOUTS_ROOM, { validate: layoutProblem, presenceMs: 0 }).then(
      (room) => { if (here && placeOf(scopeNow(collab)) === place) { mine = room; setOpened({ place, room }); } else room.close(); },
      () => { if (here) setOpened({ place, room: null }); },
    );
    return () => { here = false; mine?.close(); };
  }, [collab, place, started]);

  const here = opened?.place === place ? opened : null, room = here?.room ?? null;
  const rs = useCollabRoom<LayoutEntry, never>(room);
  const known = !!room && (rs.status === "live" || rs.status === "offline");
  const list = useMemo(() => (known ? readLayouts(rs.entries) : []), [known, rs.entries]);
  const now = useRef({ room, collab, tell: o.tell });
  now.current = { room, collab, tell: o.tell };

  const acts = useRef<Pick<LayoutsStore, "save" | "rename" | "remove">>();
  acts.current ??= (() => {
    /** The room when it can be written to now; says so when it cannot. */
    const open = (): LayoutsRoom | null => {
      const r = now.current.room;
      if (!r || r.readOnly || r.status !== "live") { now.current.tell(LAYOUTS_OFFLINE); return null; }
      return r;
    };
    /** Write a new entry, or nothing: one that waits for the connection is taken back. */
    const put = async (r: LayoutsRoom, id: string, value: LayoutEntry): Promise<boolean> => {
      const saved = await r.update(id, value, { ifSeq: 0 });
      if (saved.pending) { await r.remove(id, { ifSeq: 0 }).catch(() => {}); now.current.tell(LAYOUTS_OFFLINE); return false; }
      return true;
    };
    return {
      async save(title, drawing) {
        const r = open();
        if (!r) return false;
        if (readLayouts(r.entries()).length >= MAX_LAYOUTS) { now.current.tell(LAYOUTS_FULL); return false; }
        const by = { id: r.scope.self?.id ?? "me", name: (r.scope.self?.name ?? "").slice(0, 120) };
        return put(r, newLayoutId(), { v: 1, title: cleanTitle(title) || "Layout", by, at: Date.now(), ...drawing });
      },
      async rename(id, title) {
        const t = cleanTitle(title);
        // A conflict can be retried only in the very same room and visit that was originally reviewed.
        const r = open(), owner = visit.current;
        if (!r || !t) return;
        const current = () => visit.current === owner && now.current.room === r && now.current.collab === owner.collab &&
          placeOf(scopeNow(now.current.collab)) === owner.place && placeOf(r.scope) === owner.place &&
          r.status === "live" && !r.readOnly;
        for (let tries = 0; current(); tries++) {
          const was = r.get(id)?.value;
          if (!was) { now.current.tell(LAYOUT_GONE); return; }
          if (was.title === t) return;
          try { await r.patch(id, { title: t }, was); return; } catch (e) { if (!(e instanceof CollabConflictError) || tries > 2) throw e; }
        }
      },
      async remove(id) {
        const r = open(), was = r?.get(id)?.value;
        if (!r) return null;
        if (!was) { now.current.tell(LAYOUT_GONE); return null; }
        await r.remove(id);
        return async () => { const to = open(); if (to && to.scope.key === r.scope.key && !to.get(id)) await put(to, id, was); };
      },
    };
  })();

  return {
    team: !!scope && scope.kind !== "personal", where: scope?.label.project ?? scope?.label.workspace ?? "your team", me: scope?.self?.id,
    mayWrite: !!scope?.capabilities.canWrite && !(known && rs.readOnly),
    state: known ? "ready" : here && (!room || rs.status === "access-removed" || rs.status === "closed") ? "failed" : "waiting", list, ...acts.current,
  };
}
