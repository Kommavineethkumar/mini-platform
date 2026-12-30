// What the strip of "Take notes beside this" (BesideView.tsx) needs of the Notes under it: open a note, list them, and write in
// one the way typing does. The room of a team's notes is the one Notes has open already: a second one in the same view would
// not hear the first. Only the view `beside` has the strip, so only there is anything offered.
import { useEffect, useLayoutEffect, useRef, useState } from "preact/hooks";
import { mini } from "@mini/sdk";
import { api } from "../api";
import type { NotesStore } from "../collab";
import { noteIn } from "../noteIn";
import type { NotesRefs } from "../ui/types";
import type { Home } from "./model";

export const BESIDE_VIEW = "beside";

export interface NotesPort {
  home: Home & { /** Whose notes these are, when other people read them. */ team?: string; readOnly: boolean };
  /** The note on screen. */
  openId: string | null;
  open(id: string): Promise<boolean>;
  store(): NotesStore;
  workspace(): string | undefined;
  /** Change a note's text: through its text box when it is the open one, else in the store. `change` answers null for no change. */
  change(id: string, change: (text: string) => string | null): Promise<boolean>;
}

let now: NotesPort | null = null;
const heard = new Set<() => void>();
export function setPort(p: NotesPort | null): void { now = p; for (const fn of [...heard]) fn(); }
/** The Notes under the strip, once its list is read. */
export function usePort(): NotesPort | null {
  const [, draw] = useState(0);
  useEffect(() => { const fn = () => draw((n) => n + 1); heard.add(fn); fn(); return () => { heard.delete(fn); }; }, []);
  return now;
}

interface Offer { ready: boolean; home: NotesPort["home"]; openId: string | null; openNote(id: string): Promise<boolean>; onInput(text: string): void }

/** In Notes itself: offer what the strip needs, while this is the view beside a page or PDF. */
export function useBesidePort(refs: NotesRefs, o: Offer): void {
  const last = useRef(o); last.current = o;
  const on = mini.view?.id === BESIDE_VIEW && o.ready, key = JSON.stringify([on, o.home, o.openId]);
  // `key` is everything in the offer that is read as it is drawn
  useLayoutEffect(() => {
    if (!on) return;
    const { selRef, draftRef, readOnlyRef, conflictRef, deletingRef, store, workspace } = refs;
    setPort({
      home: last.current.home, openId: last.current.openId,
      open: async (id) => (selRef.current.kind === "note" && selRef.current.id === id) || last.current.openNote(id),
      store: () => store.current, workspace: () => workspace.current,
      async change(id, change) {
        if (readOnlyRef.current) throw new Error("You can only view this note, so nothing was added.");
        const open = selRef.current;
        if (open.kind === "note" && open.id === id) {
          if (conflictRef.current) throw new Error("This note has two versions. Choose one, then add the words again.");
          if (deletingRef.current?.id === id) throw new Error("This note is being deleted, so nothing was added.");
          const next = change(draftRef.current);
          if (next === null) return false;
          last.current.onInput(next);
          return true;
        }
        const from = store.current, ws = workspace.current;
        for (let tries = 1; ; tries++) {
          const note = await noteIn(from, id, ws);
          if (!note) throw new Error("That note no longer exists. Choose another one.");
          const next = change(note.text);
          if (next === null) return false;
          // Someone who wrote in it since it was read keeps their words: the change is made again on what it says now.
          try { await from.update(id, { text: next }, ws, note.updatedAt); return true; } catch (e) { if (from !== api || (e as { code?: unknown })?.code !== "conflict" || tries === 5) throw e; }
        }
      },
    });
  }, [key]);
  useEffect(() => () => setPort(null), []);
}
