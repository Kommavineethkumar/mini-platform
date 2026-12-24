// The note open here follows a file the person renamed or moved in Files (docs/design/file-uses.md). The worker has already
// changed the stored notes (serve.ts), but the text in the editor is this view's own: what is typed and not saved yet is known
// nowhere else, and the next save would write the old path back. So the view makes the same moves in its own text, wherever
// the person is in it, and saves it only when it holds more than what is stored. Nothing typed is ever replaced.
//
// It listens for one key (`MOVES_KEY`), which is written only when Files says that something moved: with Files' switch off,
// nothing here runs.
import { useEffect, useRef } from "preact/hooks";
import { mini } from "@mini/sdk";
import { api } from "../api";
import { APP_ID, type NoteView } from "../core";
import { swapText } from "../placeView";
import type { NotesRefs } from "../ui/types";
import { followMoves } from "./refs";
import { MOVES_KEY, readKeptMoves } from "./serve";

/** While a word is being composed, or a save is on its way, the text is left alone and looked at again after this long. */
const AGAIN_MS = 400;
/** How long after the moves a changed text is saved, as after typing. */
const SAVE_MS = 700;

export function useMovedFiles(
  refs: Pick<NotesRefs, "selRef" | "draftRef" | "taRef" | "workspace" | "store" | "readOnlyRef" | "pending" | "saving" | "timer">,
  { composing, setDraft, upsert, runSave, saved }: {
    composing: () => boolean; setDraft: (text: string) => void; upsert: (note: NoteView) => void; runSave: () => Promise<boolean>;
    /** The editor shows what is stored, as after a save. */
    saved: (id: string, text: string) => void;
  },
): void {
  const { selRef, draftRef, taRef, workspace, store, readOnlyRef, pending, saving, timer } = refs;
  const hooks = useRef({ composing, setDraft, upsert, runSave, saved });
  hooks.current = { composing, setDraft, upsert, runSave, saved };
  /** When the last moves made in this view's text were made. The ones from before it was here are in the notes it reads. */
  const last = useRef(Date.now());
  const check = useRef<() => Promise<void>>(async () => {});
  const later = useRef<number>();

  check.current = async () => {
    window.clearTimeout(later.current);
    // A team's notes are never changed by a move on one person's computer (serve.ts).
    if (store.current !== api || readOnlyRef.current) return;
    const ws = workspace.current, open = selRef.current;
    if (open.kind !== "note" && open.kind !== "new") return;
    const same = () => ws === workspace.current && store.current === api && selRef.current === open;
    const kept = readKeptMoves(await mini.kv.get(MOVES_KEY, ws).catch(() => null)).filter((k) => k.at > last.current);
    const stored = open.kind === "note" ? await api.get(open.id, ws).catch(() => null) : null;
    if (!same() || !kept.length) return;
    if (hooks.current.composing() || saving.current) { later.current = window.setTimeout(() => void check.current(), AGAIN_MS); return; }
    last.current = Math.max(last.current, ...kept.map((k) => k.at));
    const shown = pending.current ?? draftRef.current;
    const next = kept.reduce((text, k) => followMoves(text, k.moves), shown);
    if (next !== shown) { swapText(taRef.current, next); draftRef.current = next; hooks.current.setDraft(next); }
    if (stored && stored.text === next) {
      // The worker's change is all there was: the note is as it is stored.
      if (pending.current !== null) { pending.current = null; window.clearTimeout(timer.current); }
      hooks.current.upsert(stored);
      hooks.current.saved(stored.id, next);
    } else if (next !== shown && (pending.current !== null || stored?.text === shown)) {
      // Something here is not stored: typed since, or saved over the worker's change with the old path still in it.
      pending.current = next;
      window.clearTimeout(timer.current);
      timer.current = window.setTimeout(() => void hooks.current.runSave(), SAVE_MS);
    }
  };

  useEffect(() => {
    const off = mini.on("storage.changed", (e) => {
      if (e.key !== MOVES_KEY || (e.appId !== undefined && e.appId !== APP_ID) || (e.workspace !== undefined && e.workspace !== workspace.current)) return;
      void check.current();
    });
    return () => { off(); window.clearTimeout(later.current); };
  }, []);
}
