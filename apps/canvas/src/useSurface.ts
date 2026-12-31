// One surface in the board view: a sticky here that is the same object as a note in Notes. What the shell
// says about linked objects, following their text into the board and back, and putting a sticky in Notes.
import { useEffect, useRef, useState } from "preact/hooks";
import { mini } from "@mini/sdk";
import { SURFACE_MISSING_MS, afterSteps, surfaceHeard, surfaceMissing, surfaceOf, surfaceSteps, type SurfaceState, type SurfaceView } from "@mini/types/oneSurface";
import { capacity, type CanvasRoom } from "./collab";
import { COPY_PREFIX } from "./duplicate";
import { isBox, type ShapeId } from "./model";
import type { Layout } from "./spatial";
import { NOTES_APP, SURFACE_PARAM, boardWhere, deletedWords, puttingWords, separateWords, stickyHeight, stickyShape, surfaceRefusal, surfaceShapeParam, textOfShape } from "./surface";
import type { Viewport } from "./tools";
import type { EditHistoryApi } from "./useEditHistory";
import type { ViewportApi } from "./useViewport";

export interface SurfaceHost {
  /** The board this one is a copy of, when it is one: a copy holds no linked sticky. */
  copyBoard: string | null;
  room: CanvasRoom | null;
  /** The room's entries: a change in them is when the board is read again. */
  entries: readonly unknown[];
  selection: readonly ShapeId[];
  editing: ShapeId | null;
  roomRef: { current: CanvasRoom | null };
  store: { current: Layout };
  vpRef: { current: Viewport };
  client: { current: { id: string; n: number } };
  stageRef: { current: HTMLDivElement | null };
  /** What the app calls when a view asks for a shape to be shown; the hook puts its handler here. */
  surfaceShow: { current: (params: unknown) => void };
  setToast(text: string | null): void;
  say(text: string): void;
  setViewport: ViewportApi["setViewport"];
  setSelection(ids: ShapeId[]): void;
  commit: EditHistoryApi["commit"];
}

export interface SurfaceApi {
  /** The shell's surface, or undefined on a shell without one. */
  surfaceApi(): typeof mini.surface | undefined;
  surf: SurfaceState;
  selectedLink: ReturnType<typeof surfaceOf>;
  selectedSticky: ShapeId | null;
  canPutHere(): boolean;
  putInNotes(): void;
  separateSticky(): void;
  /** The person keeps one of the versions kept from two places (0 the one shown now). */
  keepVersion(pick: number): void;
}

export function useSurface(host: SurfaceHost): SurfaceApi {
  const { copyBoard, room, selection, editing, roomRef, store, vpRef, client, stageRef, surfaceShow, setToast, say, setViewport, setSelection, commit } = host;
  const rs = { entries: host.entries };
  // The shell handler outlives navigation. Check both the next board and the room still open during the switch.
  const requestedCopy = useRef(copyBoard);
  requestedCopy.current = copyBoard;
  const isCopy = (r: CanvasRoom | null) => !!requestedCopy.current || !!r?.name.startsWith(COPY_PREFIX);
  // One surface (labs; src/surface.ts, CONTRACT § 5): a sticky here can be the same object as a note in Notes. The shell keeps the
  // link on this device; the canvas takes a note the person puts here as a sticky, follows the object's text into it and sends
  // its own edits back. With the lab off the shell sends nothing (or `{ on: false }`) and none of this shows.
  const surfaceApi = (): typeof mini.surface | undefined => { try { return (mini as { surface?: typeof mini.surface }).surface; } catch { return undefined; } };
  const [surf, setSurf] = useState<SurfaceState>({ on: false, objects: [] });
  const surfRef = useRef(surf); surfRef.current = surf;
  /** Per object, the text last agreed on; per sticky, text being written into it now; stickies seen on this board (to tell a delete). */
  const surfSync = useRef({ base: new Map<string, string>(), applying: new Map<string, string>(), present: new Set<string>(), board: "", undoable: new Map<string, string>() });
  /** A sticky a view param asked to show before the board had it. */
  const wantShape = useRef<ShapeId | null>(null);
  const surfaceNow = (): string | null => {
    const r = roomRef.current;
    return surfaceRefusal({ team: !!r && r.scope.kind !== "personal", copy: isCopy(r), readOnly: !r || r.readOnly, status: r?.status ?? "loading", full: capacity(store.current.doc.size).state === "full" });
  };
  const showShape = (id: ShapeId): boolean => {
    // A linked-open delivery must not move the visible text editor off the board.
    if (editing) {
      wantShape.current = null;
      if (editing !== id) {
        const words = "Finish editing this text, then open the linked sticky again.";
        setToast(words); say(words);
      }
      return false;
    }
    const b = store.current.bounds(id), st = stageRef.current;
    if (!b) { wantShape.current = id; return false; }
    wantShape.current = null;
    const zoom = vpRef.current.zoom, w = st?.clientWidth ?? 0, h = st?.clientHeight ?? 0;
    setViewport({ zoom, x: b.x + b.w / 2 - w / 2 / zoom, y: b.y + b.h / 2 - h / 2 / zoom }, true);
    setSelection([id]);
    return true;
  };
  useEffect(() => {
    const first = (() => { try { return surfaceShapeParam(mini.view.params); } catch { return null; } })();
    if (first) wantShape.current = first;
  }, []);
  surfaceShow.current = (params: unknown) => {
    const id = surfaceShapeParam(params);
    if (id) showShape(id);
  };
  useEffect(() => { if (wantShape.current && room) showShape(wantShape.current); }, [rs.entries, room]);
  useEffect(() => {
    const sf = surfaceApi();
    if (!sf) return;
    const offState = sf.onState((st) => setSurf((cur) => surfaceHeard(cur, st)));
    const offTake = sf.onTake(async ({ text }) => {
      // A board that is still opening gets a moment; anything else that stands in the way is said, never worked around.
      for (let i = 0; i < 20 && (roomRef.current?.status ?? "loading") === "loading"; i++) await new Promise((res) => setTimeout(res, 250));
      const no = surfaceNow();
      const r = roomRef.current;
      if (no || !r) return { refused: no ?? "The board is not open yet." };
      const st = stageRef.current, v = vpRef.current;
      const at = { x: v.x + (st?.clientWidth ?? 0) / 2 / v.zoom, y: v.y + (st?.clientHeight ?? 0) / 2 / v.zoom };
      const { doc, tree } = store.current;
      const id = `${client.current.id}:${++client.current.n}` as ShapeId;
      if (!commit([{ op: "create", id, shape: stickyShape(doc, tree, at, text) }])) return { refused: "The board did not take it." };
      surfSync.current.present.add(id);
      setSelection([id]);
      say("A note from Notes is on the board as a sticky. Edit it here or there: it is one note.");
      return { place: { scope: r.scope.key, item: id, where: boardWhere(r.scope.label.project ?? r.scope.label.workspace), params: { [SURFACE_PARAM]: id } } };
    });
    return () => { offState(); offTake(); };
  }, []);
  // Ready for linked stickies once a board is open (and again for another board).
  useEffect(() => { if (room) surfaceApi()?.hello(); }, [room]);
  // Follow the object: a newer text from Notes goes into the sticky; an edit here goes back; a linked sticky deleted here leaves
  // the object (the note stays, and the person is told so). The sticky being typed in is left alone until it is done.
  useEffect(() => {
    const sf = surfaceApi(), r = roomRef.current;
    const sync = surfSync.current;
    if (!r || sync.board !== r.scope.key) { sync.present.clear(); sync.undoable.clear(); sync.board = r?.scope.key ?? ""; }
    if (!sf || !surf.on || !r || copyBoard || r.scope.kind !== "personal" || r.status === "loading" || r.status === "closed") return;
    const key = r.scope.key, doc = store.current.doc;
    // A linked sticky deleted here and back (Undo, or Redo of its making): it rejoins its object, if the shell still holds it.
    for (const [item, oid] of [...sync.undoable]) {
      if (textOfShape(doc, item) === undefined) continue;
      sync.undoable.delete(item);
      sync.present.add(item);
      sf.restore(oid, { scope: key, item, where: boardWhere(r.scope.label.project ?? r.scope.label.workspace), params: { [SURFACE_PARAM]: item } });
    }
    const gone: SurfaceView[] = [];
    for (const o of surf.objects) for (const h of o.here) {
      if (h.scope !== key) continue;
      const t = textOfShape(doc, h.item);
      if (t === undefined) { if (sync.present.has(h.item)) { sync.present.delete(h.item); sync.undoable.set(h.item, o.id); gone.push(o); } continue; }
      sync.present.add(h.item);
      if (t === o.text) sync.base.set(o.id, o.text);
    }
    for (const o of gone) sf.unlink(o.id, "deleted");
    if (gone.length) {
      const where = [...new Set(gone.flatMap((o) => o.elsewhere.map((e) => e.where)))];
      setToast(deletedWords(where)); say(deletedWords(where));
      setSurf((cur) => ({ ...cur, objects: cur.objects.filter((o) => !gone.includes(o)) }));
      return;
    }
    if (r.readOnly) return;
    const steps = surfaceSteps(surf.objects, key, (id) => textOfShape(doc, id), { ...sync, hold: (id) => editing === id });
    if (!steps.length) return;
    for (const st of steps) {
      if (st.kind === "push") { sync.base.set(st.id, st.text); sf.edit(st.id, st.text); continue; }
      if (st.kind === "seen") { sync.base.set(st.id, textOfShape(doc, st.item) ?? ""); sf.seen(st.id, st.rev); continue; }
      const cur = doc.get(st.item as ShapeId);
      sync.base.set(st.id, st.text); sync.applying.set(st.item, st.text);
      if (cur && commit([{ op: "update", id: st.item as ShapeId, patch: { text: st.text, h: isBox(cur) ? stickyHeight(st.text, cur.h, cur.w) : stickyHeight(st.text) } }])) {
        sf.seen(st.id, st.rev);
        say("A linked sticky changed in Notes, and here too.");
      } else sync.applying.delete(st.item);
    }
    setSurf((cur) => afterSteps(cur, steps));
  }, [surf, rs.entries, room, editing]);
  // A linked sticky that was already gone when this board opened (deleted while no view of it was open): its link ends too. The
  // wait lets a sticky another window has just made arrive first.
  useEffect(() => {
    const r = roomRef.current;
    if (!surf.on || !r || copyBoard || r.scope.kind !== "personal" || r.status === "loading" || r.status === "closed") return;
    const key = r.scope.key, missing = () => surfaceMissing(surfRef.current.objects, key, (id) => textOfShape(store.current.doc, id) !== undefined);
    if (!missing().length) return;
    const timer = setTimeout(() => {
      if (roomRef.current !== r || r.status === "loading" || r.status === "closed") return;
      const gone = missing();
      for (const o of gone) surfaceApi()?.unlink(o.id, "deleted");
      if (gone.length) setSurf((cur) => ({ ...cur, objects: cur.objects.filter((o) => !gone.some((g) => g.id === o.id)) }));
    }, SURFACE_MISSING_MS);
    return () => clearTimeout(timer);
  }, [surf, rs.entries, room]);
  // The sticky the person is typing in has the last word: once they are done, the entries change and the effect above sends it.
  useEffect(() => { const a = surfSync.current.applying; for (const [id, t] of a) if (textOfShape(store.current.doc, id) === t) a.delete(id); }, [rs.entries]);
  const selectedLink = room && selection.length === 1 && selection[0] ? surfaceOf(surf, room.scope.key, selection[0]) : undefined;
  /** The selected text shape, when it is one sticky on a board that can hold a linked one: it can be put in Notes from here. */
  const selectedSticky = room && selection.length === 1 && selection[0] && textOfShape(store.current.doc, selection[0]) !== undefined ? selection[0] : null;
  const canPutHere = (): boolean => {
    const r = roomRef.current;
    return !surfaceRefusal({ team: !!r && r.scope.kind !== "personal", copy: isCopy(r), readOnly: !r || r.readOnly, status: r?.status ?? "loading", full: false });
  };
  // "Put in Notes": the selected sticky becomes a note on this device too, the same object, not a copy (the shell asks Notes to
  // take it, opening Notes beside when it is not open). Only from a board on this device, as for a note put on a canvas.
  const putInNotes = () => {
    const sf = surfaceApi(), r = roomRef.current, id = selectedSticky;
    if (!sf || !r || !id) return;
    if (!canPutHere()) { const no = surfaceNow(); if (no) { setToast(no); say(no); } return; }
    const text = textOfShape(store.current.doc, id);
    if (text === undefined) return;
    if (sf.put({ scope: r.scope.key, item: id, where: boardWhere(r.scope.label.project ?? r.scope.label.workspace), params: { [SURFACE_PARAM]: id } }, text, NOTES_APP)) say(puttingWords);
  };
  const separateSticky = () => {
    const link = selectedLink;
    if (!link || !surfaceApi()?.unlink(link.id, "copy")) return;
    const words = separateWords(link.elsewhere.map((e) => e.where));
    setSurf((cur) => ({ ...cur, objects: cur.objects.filter((o) => o.id !== link.id) }));
    setToast(words); say(words);
  };
  const keepVersion = (pick: number) => {
    if (selectedLink && surfaceApi()?.choose(selectedLink.id, selectedLink.rev, pick)) say("Kept. The other places show it too.");
  };
  return { keepVersion, surfaceApi, surf, selectedLink, selectedSticky, canPutHere, putInNotes, separateSticky };
}
