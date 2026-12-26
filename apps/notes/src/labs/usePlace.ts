// Pins as places (place.ts): spots are kept for the notes of a personal workspace, whose pinned notes are in Mini's sidebar.
// This is the wiring: keeping where the person is in the open note, and the sidebar's place actions for a pinned note.
import { mini } from "@mini/sdk";
import { useRef } from "preact/hooks";
import { explain } from "../api";
import { sidebarEntries, titleOf, type PlaceState } from "../core";
import { gravityLab } from "../gravityFront";
import { addMorePlace, forgetMorePlace, isSpot, placeStateOf, MAX_MORE_PLACES, morePlacesIn, morePlaceStates, placesKey, resolveSpot, restoreMorePlace, sameSpot, spotAt, spotKey, spotNote, type NoteSpot } from "../place";
import { lightPlace, placeLights } from "../placeLight";
import { caretTop, readSpotPosition, showSpot } from "../placeView";
import type { Announce, NotesRefs, Ref } from "../ui/types";

/** Sets `placeActs.current` on every render, so the sidebar's listener always runs the latest. */
export function usePlace(
  { selRef, shownSel, draftRef, notesRef, taRef, previewRef, workspace }: NotesRefs,
  { placeActs, keepsSpots, openNote, announce, remarkPlaces }: {
    placeActs: Ref<(id: string, action: string) => Promise<unknown>>; keepsSpots: () => boolean;
    openNote: (id: string) => Promise<boolean>; announce: Announce; remarkPlaces: () => void;
  },
) {
  const placeRequest = useRef(0);
  /** Keep where the person is in the open note `id` as its place's spot. Answers the spot, or null when none was kept. */
  async function keepSpot(id: string): Promise<NoteSpot | null> {
    if (!keepsSpots() || selRef.current.kind !== "note" || selRef.current.id !== id) return null;
    const text = draftRef.current;
    const at = readSpotPosition(text, taRef.current, previewRef.current);
    const spot = spotAt(text, at.pos, at.end, Date.now(), at.view === true);
    try { await mini.kv.set(spotKey(id), spot, workspace.current); return spot; } catch { return null; }
  }
  /** Show the sidebar entry's new place state without waiting for the next save (the worker republishes on every change). */
  async function republishPlace(id: string, state?: PlaceState, places?: unknown) {
    remarkPlaces();
    try {
      const n = notesRef.current?.find((x) => x.id === id);
      const cur = n && (await mini.sidebar.list()).find((e) => e.id === id);
      if (!n || !cur) return;
      const text = selRef.current.kind === "note" && selRef.current.id === id ? draftRef.current : n.text;
      // The first spot's state when the caller did not say it (a change to another place in the note), and the more places
      // (place.ts) unless the caller just wrote them.
      let first: PlaceState = state ?? null;
      if (state === undefined) { try { first = keepsSpots() ? placeStateOf(text, await mini.kv.get(spotKey(id), workspace.current)) : null; } catch { first = null; } }
      const more = places !== undefined ? places : await readPlaces(id, workspace.current);
      const fresh = sidebarEntries([{ ...n, text }], () => first, () => morePlaceStates(titleOf(text), text, more))[0];
      if (!fresh) return;
      const { subtitle: _old, ...rest } = cur;
      await mini.sidebar.upsert([{ ...rest, ...(fresh.subtitle ? { subtitle: fresh.subtitle } : {}), actions: fresh.actions }]);
    } catch { /* the sidebar is a view: the next save republishes it */ }
  }
  /** The more places kept in note `id` (place.ts), as storage holds them; null when none could be read. */
  const readPlaces = async (id: string, ws: string | undefined): Promise<unknown> => {
    try { return keepsSpots() ? await mini.kv.get(placesKey(id), ws) : null; } catch { return null; }
  };
  placeActs.current = async (id, action) => {
    const ws = workspace.current;
    const moreId = /^place:/.test(action) ? action.slice("place:".length) : null;
    if (action === "place" || moreId) {
      const request = ++placeRequest.current;
      if (!(selRef.current.kind === "note" && selRef.current.id === id) && !await openNote(id)) return { done: false };
      const owner = selRef.current;
      if (owner.kind !== "note" || owner.id !== id) return { done: false };
      const stillRequested = () => request === placeRequest.current && ws === workspace.current &&
        ws === mini.context?.workspace && selRef.current === owner;
      if (!stillRequested()) return { done: false };
      let spot: unknown = null;
      try { spot = keepsSpots() ? await mini.kv.get(spotKey(id), ws) : null; } catch { spot = null; }
      // Another place in the note: its own spot, from the more places kept beside the first.
      const places = moreId ? await readPlaces(id, ws) : undefined;
      if (moreId) spot = morePlacesIn(places).find((p) => p.id === moreId)?.spot ?? null;
      // Let the opened note's text reach the text box and the preview first (a render, usually the next task).
      const drawn = () => shownSel.current === owner;
      for (let i = 0; i < 40 && stillRequested() && !drawn(); i++) await new Promise((r) => setTimeout(r, 25));
      // An older jump must not move the caret, change the light, or report a result for the new place.
      if (!stillRequested() || !drawn()) return { done: false };
      if (!isSpot(spot)) {
        if (moreId) { const gone = "This place is no longer kept in this note."; mini.ui.toast(gone); announce(gone); }
        return { done: true, found: "none" };
      }
      const text = draftRef.current;
      const r = resolveSpot(text, spot);
      showSpot(text, r.pos, r.end, taRef.current, previewRef.current);
      // Gravity (labs): "you land exactly there, with the paragraph lit" (placeLight.ts). Only shows, and only for a spot found by its words.
      const lit = gravityLab.on && placeLights(r, spot) && lightPlace(text, r.pos, r.end, taRef.current, previewRef.current, caretTop);
      const note = spotNote(r, spot);
      if (note) { mini.ui.toast(note); announce(note); }
      if (r.found === "moved") void republishPlace(id, moreId ? undefined : "moved", places);
      return lit ? { done: true, found: r.found, lit: true } : { done: true, found: r.found };
    }
    if (!keepsSpots()) throw new Error("Notes keeps places only for notes in your own workspace.");
    if (action === "addPlace") {
      if (selRef.current.kind !== "note" || selRef.current.id !== id) throw new Error("Open this note first, then keep another place in it.");
      if (!notesRef.current?.find((x) => x.id === id)?.pinned) throw new Error("Pin this note first: a pin is a place.");
      let first: unknown = null;
      try { first = await mini.kv.get(spotKey(id), ws); } catch { first = null; }
      if (!isSpot(first)) throw new Error("Remember a spot in this note first, then keep another place.");
      const had = await readPlaces(id, ws);
      const more = morePlacesIn(had);
      if (more.length >= MAX_MORE_PLACES) throw new Error(`This note already keeps ${MAX_MORE_PLACES + 1} places. Forget one to keep another.`);
      const text = draftRef.current;
      const at = readSpotPosition(text, taRef.current, previewRef.current);
      const spot = spotAt(text, at.pos, at.end, Date.now(), at.view === true);
      if (sameSpot(spot, first) || more.some((p) => sameSpot(spot, p.spot))) {
        const same = "This note already keeps a place here.";
        mini.ui.toast(same); announce(same);
        return { done: false };
      }
      const placeId = Math.random().toString(36).slice(2, 10) || "p";
      const next = addMorePlace(had, placeId, spot);
      if (morePlacesIn(next).length === more.length) throw new Error("Couldn't keep another place in this note. Try again.");
      try { await mini.kv.set(placesKey(id), next, ws); } catch (e) { throw new Error(explain(e)); }
      const name = morePlaceStates(titleOf(text), text, next).find((p) => p.id === placeId)?.name ?? titleOf(text);
      const kept = `Mini will bring you back here too, as ${name}`;
      mini.ui.toast(kept); announce(kept);
      void republishPlace(id, undefined, next);
      return { done: true, placeId };
    }
    const forget = /^(movedPlace|forgetPlace):/.exec(action);
    if (forget) {
      const placeId = action.slice(forget[0].length);
      const next = forgetMorePlace(await readPlaces(id, ws), placeId, Date.now());
      if (!next) throw new Error("This place is no longer kept in this note.");
      try { await mini.kv.set(placesKey(id), next, ws); } catch (e) { throw new Error(explain(e)); }
      void republishPlace(id, undefined, next);
      return { done: true };
    }
    if (action.startsWith("restorePlace:")) {
      const next = restoreMorePlace(await readPlaces(id, ws), action.slice("restorePlace:".length), Date.now());
      if (!next) throw new Error("That place can't be brought back now.");
      try { await mini.kv.set(placesKey(id), next, ws); } catch (e) { throw new Error(explain(e)); }
      void republishPlace(id, undefined, next);
      return { done: true };
    }
    if (action === "spot") {
      if (selRef.current.kind !== "note" || selRef.current.id !== id) throw new Error("Open this note first, then remember a spot in it.");
      if (!notesRef.current?.find((x) => x.id === id)?.pinned) throw new Error("Pin this note first: a pin is a place.");
      const spot = await keepSpot(id);
      if (!spot) throw new Error("Couldn't keep a spot in this note. Try again.");
      const title = titleOf(draftRef.current);
      mini.ui.toast(spot.sel ? `Mini will bring you back to this passage in ${title}` : `Mini will bring you back here in ${title}`);
      void republishPlace(id, "kept");
      return { done: true };
    }
    if (action !== "forgetSpot") return { done: false };
    try { await mini.kv.delete(spotKey(id), ws); } catch (e) { throw new Error(explain(e)); }
    void republishPlace(id, null);
    return { done: true };
  };
  return { keepSpot };
}
