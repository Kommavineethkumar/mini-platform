// One surface (labs; src/surface.ts, CONTRACT § 5): a note can be the same object as a sticky on a Canvas board. The shell keeps
// the link on this device and sends `surface.state`; Notes follows the object's text into the note and sends its own edits back.
// With the lab off the shell sends nothing (or `{ on: false }`) and none of this shows.
import { useEffect, useRef, useState } from "preact/hooks";
import { mini } from "@mini/sdk";
import { afterSteps, surfaceOf, surfaceSteps, type SurfaceState, type SurfaceStep, type SurfaceTakeAnswer } from "@mini/types/oneSurface";
import { api, explain } from "../api";
import { titleOf, type NoteView } from "../core";
import { type BOARD_APP, CANVAS_APP, NOTES_WHERE, TOO_LONG, separateWords, surfaceRefusal, takeRefusal, takenWords, tooLongForSticky } from "../surface";
import type { Announce, NotesRefs, Sel } from "../ui/types";

export function useSurface(
  { selRef, draftRef, notesRef, workspace, store, readOnlyRef, conflictRef, deletingRef, pending, saving, navigation }: NotesRefs,
  { sel, notes, team, surfaceWs, upsert, announce, openNote, flush, setDraft, setError }: {
    sel: Sel; notes: NoteView[] | null; team: boolean; surfaceWs: string;
    upsert: (n: NoteView) => void; announce: Announce; openNote: (id: string) => Promise<boolean>; flush: () => Promise<boolean>;
    setDraft: (text: string) => void; setError: (error: string | null) => void;
  },
) {
  const surfaceApi = (): typeof mini.surface | undefined => { try { return (mini as { surface?: typeof mini.surface }).surface; } catch { return undefined; } };
  const [surf, setSurf] = useState<SurfaceState>({ on: false, objects: [] });
  const surfRef = useRef(surf); surfRef.current = surf;
  const placementEpoch = useRef(0);
  /** "Also on…": the places this note can be put, as the shell offers them, at the button that opened it. */
  const [alsoMenu, setAlsoMenu] = useState<{ x: number; y: number } | null>(null);
  /** Per object, the text Notes and the object last agreed on; per note, text being written into it now. */
  const surfSync = useRef({ base: new Map<string, string>(), applying: new Map<string, string>() });
  /** A note went to Trash by any path: its link ends, so a canvas does not keep saying "Also in Notes". Where it still is, or null if it was not linked. */
  const unlinkTrashed = (ws: string, id: string): string[] | null => {
    const link = surfaceOf(surfRef.current, ws, id);
    if (!link) return null;
    surfaceApi()?.unlink(link.id, "deleted");
    setSurf((cur) => ({ ...cur, objects: cur.objects.filter((o) => o.id !== link.id) }));
    return link.elsewhere.map((e) => e.where);
  };
  const stillOn = (stays: string[], done: string) => (stays.length ? `${done}. Still on ${stays.join(", ")}.` : done);
  /**
   * A sticky or a card the person put in Notes from its side (`surface.take`): a new note on this device with its words, the
   * same object, not a copy. Only notes on this device take one, as for "Put on …" from here; anything else is said in words.
   */
  const surfaceTake = useRef(async (_t: { id: string; text: string }): Promise<SurfaceTakeAnswer> => ({ refused: "Notes is not open yet." }));
  surfaceTake.current = async ({ id, text }) => {
    const no = takeRefusal({ onDevice: store.current === api && !team, readOnly: readOnlyRef.current, loaded: notesRef.current !== null });
    const ws = workspace.current;
    if (no || !ws || ws !== mini.context?.workspace) return { refused: no ?? "Notes is not open yet." };
    const r = await store.current.create(text, false, ws);
    if (ws === workspace.current) upsert(r.note);
    surfSync.current.base.set(id, r.note.text);
    announce(takenWords(titleOf(r.note.text)));
    if (selRef.current.kind === "none" && ws === workspace.current) void openNote(r.id);
    return { place: { scope: ws, item: r.id, where: NOTES_WHERE, params: { noteId: r.id } } };
  };
  useEffect(() => {
    const sf = surfaceApi();
    if (!sf) return;
    const off = sf.onState((st) => {
      if (!st.on) {
        placementEpoch.current++;
        setAlsoMenu(null);
      }
      setSurf(st);
    });
    const offTake = sf.onTake(async (t) => {
      // Notes that are still loading get a moment; anything else that stands in the way is said, never worked around.
      for (let i = 0; i < 20 && notesRef.current === null; i++) await new Promise((res) => setTimeout(res, 250));
      return surfaceTake.current(t);
    });
    sf.hello();
    return () => { off(); offTake(); };
  }, []);
  const surfaceNow = (): string | null => {
    const open = selRef.current;
    return surfaceRefusal({
      onDevice: store.current === api && !team, readOnly: readOnlyRef.current, conflict: !!conflictRef.current,
      trash: open.kind === "trash", locked: open.kind === "note" && deletingRef.current?.id === open.id,
    });
  };
  // Follow the object: a newer text from the canvas goes into the note (through the same update as typing would); a change made
  // here goes back. The note being typed in is left alone until it is saved.
  useEffect(() => {
    const sf = surfaceApi();
    if (!sf || !surf.on || !notes || store.current !== api || team) return;
    const ws = surfaceWs;
    const open = selRef.current;
    // In step now: that text is what both sides last agreed on.
    for (const o of surf.objects) for (const h of o.here) if (h.scope === ws && notes.find((n) => n.id === h.item)?.text === o.text) surfSync.current.base.set(o.id, o.text);
    const steps = surfaceSteps(surf.objects, ws, (id) => notes.find((n) => n.id === id)?.text, {
      ...surfSync.current,
      hold: (id) => open.kind === "note" && open.id === id && (pending.current !== null || saving.current),
    });
    if (!steps.length) return;
    const { base, applying } = surfSync.current;
    for (const st of steps) {
      if (st.kind === "push") { base.set(st.id, st.text); sf.edit(st.id, st.text); continue; }
      if (st.kind === "seen") { base.set(st.id, notes.find((n) => n.id === st.item)?.text ?? ""); sf.seen(st.id, st.rev); continue; }
      base.set(st.id, st.text); applying.set(st.item, st.text);
      void follow(st, ws);
    }
    setSurf((cur) => afterSteps(cur, steps));
  }, [surf, notes, surfaceWs, team]);
  async function follow(st: Extract<SurfaceStep, { kind: "apply" }>, ws: string) {
    const { applying } = surfSync.current;
    const owner = selRef.current, nav = navigation.current;
    const wasOpen = owner.kind === "note" && owner.id === st.item;
    const before = wasOpen ? undefined : notesRef.current?.find((note) => note.id === st.item)?.text;
    try {
      const n = await store.current.update(st.item, { text: st.text }, ws);
      if (ws !== workspace.current || ws !== mini.context?.workspace) return;
      upsert(n);
      // A confirmed Canvas update is still acknowledged, but it does not own a newer draft.
      const open = selRef.current;
      if (open.kind === "note" && open.id === st.item && pending.current === null && !saving.current &&
          (wasOpen ? open === owner && nav === navigation.current : before === draftRef.current)) setDraft(n.text);
      surfaceApi()?.seen(st.id, st.rev);
      announce(`${titleOf(n.text) || "The note"} changed elsewhere, and here too.`);
    } catch (e) { setError(explain(e)); }
    finally { if (applying.get(st.item) === st.text) applying.delete(st.item); }
  }
  const openLink = sel.kind === "note" ? surfaceOf(surf, surfaceWs, sel.id) : undefined;
  // "Put on a canvas" places it as a sticky on the canvas open beside; "Put on a board" as a card on the Team board's personal
  // board, in the column the person picks there. Either way it stays one note.
  const putOnOther = async (to: typeof CANVAS_APP | typeof BOARD_APP) => {
    const sf = surfaceApi(), open = selRef.current;
    if (!sf || open.kind !== "note") return;
    const no = surfaceNow();
    if (no) { announce(no); return; }
    const epoch = placementEpoch.current, nav = navigation.current;
    if (!await flush() || epoch !== placementEpoch.current || !surfRef.current.on ||
        nav !== navigation.current || surfaceWs !== workspace.current || surfaceWs !== mini.context?.workspace) return;
    const text = draftRef.current;
    if (tooLongForSticky(text)) { announce(TOO_LONG); mini.ui.toast(TOO_LONG); return; }
    // a note that is already linked keeps what it last agreed on with the object; only a new link starts over
    if (!surfaceOf(surfRef.current, surfaceWs, open.id)) surfSync.current.base.delete(open.id);
    if (sf.put({ scope: surfaceWs, item: open.id, where: NOTES_WHERE, params: { noteId: open.id } }, text, to)) {
      announce(to === CANVAS_APP ? "Putting this note on a canvas. It stays one note: edit it in either place." : "Putting this note on a board. Pick its column on the Team board. It stays one note: edit it in any place.");
    }
  };
  const separateCopy = () => {
    const link = openLink;
    if (!link || !surfaceApi()?.unlink(link.id, "copy")) return;
    const said = separateWords(link.elsewhere.map((e) => e.where));
    setSurf((cur) => ({ ...cur, objects: cur.objects.filter((o) => o.id !== link.id) }));
    mini.ui.toast(said); announce(said);
  };
  return { surf, surfaceApi, unlinkTrashed, stillOn, surfaceNow, openLink, putOnOther, alsoMenu, setAlsoMenu, separateCopy };
}
export type Surface = ReturnType<typeof useSurface>;
