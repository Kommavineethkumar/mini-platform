// The parts of a place, live (parts.ts): their room, opened the first time they are wanted, and writing, naming and deleting one.
import { useCollabRoom } from "@mini/kit";
import type { CollabRoom, CollabScope, MiniCollab } from "@mini/sdk";
import { useEffect, useMemo, useRef, useState } from "preact/hooks";
import { cleanTitle } from "./boards";
import { MAX_PARTS, PARTS_FULL, PARTS_OFFLINE, PARTS_ROOM, PART_GONE, partProblem, readParts, type Part, type PartDrawing, type PartEntry, type PartHome } from "./parts";

type PartsRoom = CollabRoom<PartEntry, never>;
export interface PartWrite { title: string; drawing: PartDrawing; home: PartHome | null; uses: readonly string[] }
export interface PartsStore {
  team: boolean;
  /** What the place is called. */
  where: string;
  me: string | undefined;
  mayWrite: boolean;
  /** The room is connected: a part can be written now. */
  live: boolean;
  /** "ready" too while offline, with what was read last. */
  state: "waiting" | "ready" | "failed";
  list: readonly Part[];
  /** A new part under this key. False when it was not kept; the person was told why. */
  add(key: string, part: PartWrite): Promise<boolean>;
  /** The original changed: what the copies follow from now on. Quiet, and false when somebody else wrote first. */
  follow(key: string, part: PartWrite): Promise<boolean>;
  rename(key: string, title: string): Promise<void>;
  /** Off the list for everyone. What puts it back, or null when it could not be deleted. */
  remove(key: string): Promise<(() => Promise<void>) | null>;
  retry(): void;
}

const scopeNow = (c: MiniCollab | undefined): CollabScope | null => { try { return c?.scope() ?? null; } catch { return null; /* not hosted yet */ } };
const placeOf = (s: CollabScope | null): string | null => s && JSON.stringify([s.key, s.self?.id, s.role]);

export function usePartsRoom(o: { collab: MiniCollab | undefined; wanted: boolean; tell(text: string): void }): PartsStore {
  const { collab } = o;
  const [scope, setScope] = useState(() => scopeNow(collab));
  useEffect(() => { setScope(scopeNow(collab)); return collab?.onScope(() => setScope(scopeNow(collab))); }, [collab]);
  const place = placeOf(scope);
  const [started, setStarted] = useState(false), [again, setAgain] = useState(0);
  useEffect(() => { if (o.wanted) setStarted(true); }, [o.wanted]);
  const [opened, setOpened] = useState<{ place: string; room: PartsRoom | null } | null>(null);
  useEffect(() => {
    if (!collab || !place || !started) return;
    let here = true, mine: PartsRoom | null = null;
    collab.room<PartEntry, never>(PARTS_ROOM, { validate: partProblem, presenceMs: 0 }).then(
      (room) => { if (here && placeOf(scopeNow(collab)) === place) { mine = room; setOpened({ place, room }); } else room.close(); },
      () => { if (here) setOpened({ place, room: null }); },
    );
    return () => { here = false; mine?.close(); };
  }, [collab, place, started, again]);

  const here = opened?.place === place ? opened : null, room = here?.room ?? null;
  const rs = useCollabRoom<PartEntry, never>(room);
  const known = !!room && (rs.status === "live" || rs.status === "offline");
  const list = useMemo(() => (known ? readParts(rs.entries) : []), [known, rs.entries]);
  const now = useRef({ room, tell: o.tell });
  now.current = { room, tell: o.tell };

  const acts = useRef<Pick<PartsStore, "add" | "follow" | "rename" | "remove">>();
  acts.current ??= (() => {
    const open = (quiet = false): PartsRoom | null => {
      const r = now.current.room;
      if (!r || r.readOnly || r.status !== "live") { if (!quiet) now.current.tell(PARTS_OFFLINE); return null; }
      return r;
    };
    const entry = (r: PartsRoom, p: PartWrite, by?: PartEntry["by"]): PartEntry => ({
      v: 1, title: cleanTitle(p.title) || "Part", by: by ?? { id: r.scope.self?.id ?? "me", name: (r.scope.self?.name ?? "").slice(0, 120) }, at: Date.now(),
      home: p.home, ...(p.uses.length ? { uses: [...p.uses] } : {}), top: p.drawing.top, shapes: p.drawing.shapes,
    });
    /** Write a new entry, or nothing: one that waits for the connection is taken back. */
    const put = async (r: PartsRoom, key: string, value: PartEntry): Promise<boolean> => {
      const saved = await r.update(key, value, { ifSeq: 0 });
      if (saved.pending) { await r.remove(key, { ifSeq: 0 }).catch(() => {}); now.current.tell(PARTS_OFFLINE); return false; }
      return true;
    };
    return {
      async add(key, part) {
        const r = open();
        if (!r) return false;
        if (readParts(r.entries()).length >= MAX_PARTS) { now.current.tell(PARTS_FULL); return false; }
        return put(r, key, entry(r, part));
      },
      async follow(key, part) {
        const r = open(true), was = r?.get(key);
        if (!r || !was || was.pending) return false;
        // Over exactly what was read: when somebody else wrote it at the same moment, theirs is read first and this is looked at again.
        try { await r.update(key, entry(r, part, was.value.by), { ifSeq: was.seq }); return true; } catch { return false; }
      },
      async rename(key, title) {
        const t = cleanTitle(title), r = open(), was = r?.get(key)?.value;
        if (!r || !t) return;
        if (!was) { now.current.tell(PART_GONE); return; }
        if (was.title !== t) await r.patch(key, { title: t }, was);
      },
      async remove(key) {
        const r = open(), was = r?.get(key)?.value;
        if (!r) return null;
        if (!was) { now.current.tell(PART_GONE); return null; }
        await r.remove(key);
        return async () => { const to = open(); if (to && to.scope.key === r.scope.key && !to.get(key)) await put(to, key, was); };
      },
    };
  })();

  return {
    team: !!scope && scope.kind !== "personal", where: scope?.label.project ?? scope?.label.workspace ?? "your team", me: scope?.self?.id,
    mayWrite: !!scope?.capabilities.canWrite && !(known && rs.readOnly), live: known && rs.status === "live",
    state: known ? "ready" : here && (!room || rs.status === "access-removed" || rs.status === "closed") ? "failed" : "waiting", list, ...acts.current,
    retry: () => { setOpened(null); setAgain((n) => n + 1); },
  };
}
