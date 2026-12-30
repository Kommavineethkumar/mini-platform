// One surface (labs; src/surface.ts, CONTRACT § 5): a note can be the same object as a sticky on a Canvas board. The shell keeps
// the link on this device and sends `surface.state`; Notes follows the object's text into the note and sends its own edits back.
// With the lab off the shell sends nothing (or `{ on: false }`) and none of this shows.
import { useEffect, useRef, useState } from "preact/hooks";
import { mini } from "@mini/sdk";
import { SURFACE_MISSING_MS, afterLong, afterSteps, surfaceHeard, surfaceLong, surfaceMissing, surfaceOf, surfaceSteps, type SurfaceState, type SurfaceStep, type SurfaceTakeAnswer } from "@mini/types/oneSurface";
import { api, explain } from "../api";
import { titleOf, type NoteView } from "../core";
import { noteIn } from "../noteIn";
import { swapText } from "../placeView";
import { type BOARD_APP, CANVAS_APP, NOTES_WHERE, TOO_LONG_TO_PUT, separateWords, surfaceRefusal, takeRefusal, takenWords, tooLongForSticky } from "../surface";
import type { Announce, NotesRefs, Sel } from "../ui/types";

export function useSurface(
  { selRef, draftRef, notesRef, taRef, workspace, store, readOnlyRef, conflictRef, deletingRef, pending, saving, navigation }: NotesRefs,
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
      if (!st.on) placementEpoch.current++;
      setSurf((cur) => surfaceHeard(cur, st));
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
    const textOf = (id: string) => notes.find((n) => n.id === id)?.text;
    // A note that grew past what a sticky holds (or fits again): the other places are told, so they can say why they are behind.
    const told = surfaceLong(surf.objects, ws, textOf);
    for (const t of told) sf.long(t.id, t.long);
    const steps = surfaceSteps(surf.objects, ws, textOf, {
      ...surfSync.current,
      hold: (id) => open.kind === "note" && open.id === id && (pending.current !== null || saving.current),
    });
    if (!steps.length && !told.length) return;
    const { base, applying } = surfSync.current;
    for (const st of steps) {
      if (st.kind === "push") { base.set(st.id, st.text); sf.edit(st.id, st.text); continue; }
      if (st.kind === "seen") { base.set(st.id, notes.find((n) => n.id === st.item)?.text ?? ""); sf.seen(st.id, st.rev); continue; }
      applying.set(st.item, st.text);
      void follow(st, ws);
    }
    // The note has not seen a newer text until it is saved here; a save that fails must not send the older words back as an edit.
    setSurf((cur) => afterLong(afterSteps(cur, steps.filter((st) => st.kind !== "apply")), told));
  }, [surf, notes, surfaceWs, team]);
  // A linked note that is not among the notes any more (an agent moved it to Trash, or it went while Notes was closed): its link
  // ends, so the canvas and the board stop saying "Also on: Notes". Read again first: this window's list may be behind.
  useEffect(() => {
    if (!surf.on || !notes || store.current !== api || team) return;
    const ws = surfaceWs;
    if (!surfaceMissing(surf.objects, ws, (id) => notes.some((n) => n.id === id)).length) return;
    const timer = setTimeout(() => {
      const from = store.current, missing = surfaceMissing(surfRef.current.objects, ws, (id) => !!notesRef.current?.some((n) => n.id === id));
      const items = [...new Set(missing.flatMap((o) => o.here.filter((h) => h.scope === ws).map((h) => h.item)))];
      // By its id: the list holds the newest notes, and one that is older is still there.
      void Promise.all(items.map(async (id) => ((await noteIn(from, id, ws)) ? [] : [id]))).then((gone) => {
        if (store.current !== api || ws !== workspace.current || ws !== mini.context?.workspace) return;
        for (const id of gone.flat()) unlinkTrashed(ws, id);
      }, () => { /* not read now: nothing is taken as deleted */ });
    }, SURFACE_MISSING_MS);
    return () => clearTimeout(timer);
  }, [surf, notes, surfaceWs, team]);
  async function follow(st: Extract<SurfaceStep, { kind: "apply" }>, ws: string) {
    const { applying } = surfSync.current;
    try {
      const n = await store.current.update(st.item, { text: st.text }, ws);
      // The person began typing while it was being written: their words are saved over it next, and were written from what the
      // note read before. So the shell is not told it was seen, and joins the two (or keeps both) as for any two edits at once.
      const typed = selRef.current;
      if (typed.kind === "note" && typed.id === st.item && (pending.current !== null || saving.current)) return;
      surfSync.current.base.set(st.id, st.text);
      if (ws !== workspace.current || ws !== mini.context?.workspace) return;
      setSurf((cur) => (cur.objects.some((o) => o.id === st.id && o.rev === st.rev) ? afterSteps(cur, [st]) : cur));
      upsert(n);
      const open = selRef.current;
      if (open.kind === "note" && open.id === st.item && pending.current === null) {
        swapText(taRef.current, n.text); // the caret stays with the words it was at
        draftRef.current = n.text; setDraft(n.text);
      }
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
    if (tooLongForSticky(text)) { announce(TOO_LONG_TO_PUT); mini.ui.toastError(TOO_LONG_TO_PUT); return; }
    // a note that is already linked keeps what it last agreed on with the object; only a new link starts over
    if (!surfaceOf(surfRef.current, surfaceWs, open.id)) surfSync.current.base.delete(open.id);
    if (sf.put({ scope: surfaceWs, item: open.id, where: NOTES_WHERE, params: { noteId: open.id } }, text, to)) {
      announce(to === CANVAS_APP ? "Putting this note on a canvas. It stays one note: edit it in either place." : "Putting this note on a board. Pick its column in Board. It stays one note: edit it in any place.");
    }
  };
  /** The person keeps one of the versions kept from two places (0 the one shown now); the others go. */
  const keepVersion = (pick: number) => {
    if (openLink && surfaceApi()?.choose(openLink.id, openLink.rev, pick)) announce("Kept. The other places show it too.");
  };
  /** "Also on…": the places this note can be put, as the shell offers them, at the button that opened it. */
  const [alsoMenu, setAlsoMenu] = useState<{ x: number; y: number } | null>(null);
  const separateCopy = () => {
    const link = openLink;
    if (!link || !surfaceApi()?.unlink(link.id, "copy")) return;
    const said = separateWords(link.elsewhere.map((e) => e.where));
    setSurf((cur) => ({ ...cur, objects: cur.objects.filter((o) => o.id !== link.id) }));
    mini.ui.toast(said); announce(said);
  };
  return { surf, surfaceApi, unlinkTrashed, stillOn, surfaceNow, openLink, putOnOther, alsoMenu, setAlsoMenu, separateCopy, keepVersion, flush };
}
export type Surface = ReturnType<typeof useSurface>;
