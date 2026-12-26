// The views a board keeps, live (savedViews.ts): their room, opened the first time the filters are on screen, and saving, changing,
// naming and removing one. Changing the list needs a connection, so nobody is told something is saved while it waits on their
// device; opening a view does not. What the person sees is SavedViewsControl.tsx's.
import { useEffect, useMemo, useRef, useState } from "preact/hooks";
import { useCollabRoom } from "@mini/kit";
import { mini, type CollabRoom } from "@mini/sdk";
import { bare, type Ctx } from "./core";
import { atOnce } from "./roomNow";
import { MAX_VIEWS, VIEWS_FULL, VIEWS_OFFLINE, VIEWS_ROOM, VIEW_CHANGED, VIEW_FAILED, VIEW_GONE, cleanName, newViewId, readViews, viewProblem, type SavedView, type Shows, type ViewEntry } from "./savedViews";

type Room = CollabRoom<ViewEntry, never>;
/** Takes a change back; false when it could not, and the person was told why. */
export type TakeBack = () => Promise<boolean>;
export interface ViewStore {
  list: readonly SavedView[];
  /** This person may save, change, name and remove views here. */
  mayWrite: boolean;
  /** Each gives null when nothing was changed; the person was told why. */
  save(name: string, shows: Shows): Promise<SavedView | null>;
  /** `was`: the view as this person opened it. A change somebody made since is not written over. */
  update(was: SavedView, shows: Shows): Promise<{ now: SavedView; back: TakeBack } | null>;
  rename(id: string, name: string): Promise<TakeBack | null>;
  remove(id: string): Promise<TakeBack | null>;
}

/** Why a change was not made, in words. */
class No { constructor(readonly why: string) {} }
const codeOf = (e: unknown): unknown => (e as { collabCode?: unknown } | null)?.collabCode;

export function useViewStore({ on, ctx, personal, canWrite }: { on: boolean; ctx: Ctx; personal: boolean; canWrite: boolean }): ViewStore {
  const [started, setStarted] = useState(false), [room, setRoom] = useState<Room | null>(null);
  useEffect(() => { if (on) setStarted(true); }, [on]);
  useEffect(() => {
    const collab = mini.collab;
    if (!started || !collab) return;
    let turn = 0, mine: Room | null = null;
    const leave = () => { mine?.close(); mine = null; setRoom(null); };
    const open = async () => {
      const now = ++turn;
      try {
        const r = await collab.room<ViewEntry, never>(VIEWS_ROOM, { presenceMs: 0, validate: viewProblem }), { scope } = r;
        // Opened for another place than the board on screen: neither read nor written.
        const here = personal ? scope.kind === "personal" : scope.kind !== "personal" && bare(scope.workspaceId) === bare(ctx.workspace) && bare(scope.projectId ?? "") === bare(ctx.project ?? "");
        if (now !== turn || !here) { r.close(); return; }
        mine = r;
        setRoom(r);
      } catch { /* the board works without its views */ }
    };
    const off = collab.onScope(() => { leave(); void open(); });
    void open();
    return () => { turn++; off(); leave(); };
  }, [started, personal, ctx.account, ctx.workspace, ctx.project]);

  const rs = useCollabRoom<ViewEntry, never>(room), known = !!room && (rs.status === "live" || rs.status === "offline");
  const list = useMemo(() => (known ? readViews(rs.entries) : []), [known, rs.entries]);
  const live = useRef(room);
  live.current = room;
  const acts = useRef<Omit<ViewStore, "list" | "mayWrite">>();
  acts.current ??= (() => {
    /** One change of the list on what the room holds this moment; null, with the reason said, when it was not made. */
    const change = async <T extends true | string | object>(what: (r: Room) => Promise<T | No>): Promise<T | null> => {
      const r = live.current;
      if (!r || r.readOnly || r.status !== "live") { mini.ui.toastError(VIEWS_OFFLINE); return null; }
      try {
        const out = await what(r);
        if (!(out instanceof No)) return out;
        mini.ui.toastError(out.why);
      } catch (e) { const code = codeOf(e); mini.ui.toastError(code === "collab_conflict" ? VIEW_CHANGED : code === "collab_offline" ? VIEWS_OFFLINE : VIEW_FAILED); }
      return null;
    };
    /** Put a new entry in, or none: one that could not be sent does not wait here to turn up later. */
    const add = async (r: Room, id: string, value: ViewEntry): Promise<true | No> => {
      if (readViews(r.entries()).length >= MAX_VIEWS) return new No(VIEWS_FULL);
      if (!(await r.update(id, value, { ifSeq: 0 })).pending) return true;
      await r.remove(id).catch(() => {});
      return new No(VIEWS_OFFLINE);
    };
    const entryOf = ({ id: _, ...value }: SavedView): ViewEntry => value;
    const by = (r: Room) => ({ id: (r.scope.self?.id ?? "me").slice(0, 200), name: (r.scope.self?.name ?? "").slice(0, 120) });
    /** Write what a view shows over the one saved at `at`. Its name may have been changed meanwhile, and that is kept. */
    const put = (id: string, at: number, make: (r: Room) => ViewEntry) => change<SavedView>(async (r) => {
      const now = r.get(id);
      if (!now) return new No(VIEW_GONE);
      if (now.value.at !== at) return new No(VIEW_CHANGED);
      const value = { ...make(r), name: now.value.name };
      await atOnce(r, { op: "set", id, value, ifSeq: now.seq }, () => live.current === r);
      return { ...value, id };
    });
    /** The name it had. Undo gives the name it was given: a teammate's newer one stays. */
    const rename = (id: string, name: string, given?: string) => change<string>(async (r) => {
      for (let again = false; ; again = true) {
        const now = r.get(id), was = now?.value, next = cleanName(name);
        if (!was) return new No(VIEW_GONE);
        if (given !== undefined && was.name !== given) return new No(VIEW_CHANGED);
        // A teammate who changes what it shows in the same moment is first: the name goes on theirs.
        try { if (next && was.name !== next) await atOnce(r, { op: "set", id, value: { ...was, name: next }, ifSeq: now.seq }, () => live.current === r); return was.name; }
        catch (e) { if (again || codeOf(e) !== "collab_conflict") throw e; }
      }
    });
    return {
      save: (name, shows) => change<SavedView>(async (r) => {
        const id = newViewId(), value: ViewEntry = { v: 1, name: cleanName(name) || "View", by: by(r), at: Date.now(), shows }, done = await add(r, id, value);
        return done === true ? { ...value, id } : done;
      }),
      update: async (was, shows) => {
        const now = await put(was.id, was.at, (r) => ({ ...entryOf(was), by: by(r), at: Math.max(Date.now(), was.at + 1), shows }));
        return now && { now, back: async () => !!(await put(was.id, now.at, () => entryOf(was))) };
      },
      rename: async (id, name) => { const old = await rename(id, name); return old === null ? null : async () => (await rename(id, old, cleanName(name) || old)) !== null; },
      remove: (id) => change<TakeBack>(async (r) => {
        const seen = r.get(id), was = seen?.value;
        if (!was) return new No(VIEW_GONE);
        await atOnce(r, { op: "del", id, ifSeq: seen.seq }, () => live.current === r);
        return async () => (await change<true>(async (to) => (to.scope.key !== r.scope.key || to.get(id) ? true : add(to, id, was)))) === true;
      }),
    };
  })();
  return { list, mayWrite: canWrite && known && !rs.readOnly, ...acts.current };
}
