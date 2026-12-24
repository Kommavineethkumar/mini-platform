// Files dropped on the open note out of Files (CONTRACT § 5, "Files dropped on a view"; Files' More menu has the same). They go in
// where they were let go, through the same path as typing, so the note saves as ever, with one Undo in the toast. Nothing is read:
// a picture is drawn afterwards by its path, as any other in the note is. A note others read never gets one.
import { mini } from "@mini/sdk";
import { watchFileDrag, type FilesAnswer, type FilesTaken, type MiniFiles } from "@mini/sdk/fileDrop";
import { useEffect, useRef, useState } from "preact/hooks";
import { NOTE_FULL } from "../append";
import { MAX_TEXT } from "../core";
import { labSwitchOn } from "../labSwitch";
import { blockAt, placeAt } from "../pictures/useNotePictures";
import { quoteAt, undoLanding } from "../seams";
import { afterParagraph } from "../sources/usePageDrop";
import { appState, openHost } from "../sources/open";
import type { Announce, NotesRefs, Ref } from "../ui/types";
import { addedWords, fileRefusal, placeFiles } from "./model";

const FILES_APP = "dev.mini.files";
const lab = watchFileDrag(mini);

/** Show the file in Files, on the person's press of its link. */
export async function openLinkedFile(path: string, h = openHost): Promise<void> {
  const state = await appState(FILES_APP, h);
  if (state === "yes") h.openView({ app: FILES_APP, view: "main", params: { path } });
  else h.say(state === "off" ? "Files is turned off. Turn it on in the Library, then try again." : "Files is not installed here. Install it from the Library, then try again.");
}
const openIt = (path: string) => void openLinkedFile(path);

interface FileDropOptions {
  onInput: (text: string) => void; announce: Announce; undoLabel: string;
  quoteCaret: Ref<{ noteId: string; at: number; text: string } | null>;
  /** Others read the open note, on their own computers. */
  shared: () => boolean;
  /** Any other change with an Undo in a toast is no longer the last one. */
  onAdd: () => void;
}

/** `openFile` opens a file the note links to, while the lab is on. `undo` and `forget` are as those of `usePageDrop`. */
export function useFileDrop({ selRef, draftRef, taRef, previewRef, readOnlyRef, conflictRef, deletingRef }: NotesRefs, kind: "none" | "new" | "note" | "trash", o: FileDropOptions): { undo: () => boolean; forget: () => void; openFile: ((path: string) => void) | undefined } {
  const [on, setOn] = useState(lab.on);
  useEffect(() => { setOn(lab.on()); return lab.follow(setOn); }, []);
  const landed = useRef<{ noteId: string | null; at: number; inserted: string; replaced: string } | null>(null);
  const place = (at: FilesTaken["at"]): number => {
    const draft = draftRef.current, ta = taRef.current, open = selRef.current;
    if (at) {
      // The text and the preview can stand side by side: what is under the pointer says which.
      const under = document.elementFromPoint?.(at.x, at.y);
      if (ta && (ta.contains(under ?? null) || !previewRef.current)) return Math.min(placeAt(ta, at.y), draft.length);
      return Math.min(blockAt(previewRef.current, draft, at.y), draft.length);
    }
    const caret = ta && ta.ownerDocument.activeElement === ta ? ta.selectionEnd : open.kind !== "note" ? draft.length : quoteAt(o.quoteCaret.current, open.id, draft);
    return afterParagraph(draft, caret);
  };
  const take = useRef((_taken: FilesTaken): FilesAnswer => ({ ok: false, reason: "" }));
  take.current = ({ files, at }) => {
    const open = selRef.current, draft = draftRef.current, noteId = open.kind === "note" ? open.id : null;
    const e = placeFiles(draft, place(at), files, labSwitchOn("labsPictures")), next = draft.slice(0, e.from) + e.insert + draft.slice(e.to);
    const no = fileRefusal({
      trash: open.kind === "trash", open: open.kind !== "none", shared: o.shared(), readOnly: readOnlyRef.current, conflict: !!conflictRef.current,
      locked: noteId !== null && deletingRef.current?.id === noteId, full: next.length > MAX_TEXT ? NOTE_FULL : null,
    });
    if (no) return { ok: false, reason: no };
    landed.current = { noteId, at: e.from, inserted: e.insert, replaced: draft.slice(e.from, e.to) };
    o.onInput(next);
    o.onAdd();
    mini.ui.toast(addedWords(files), o.undoLabel);
    return { ok: true };
  };
  useEffect(() => {
    if (kind === "none") return;
    return (mini as { files?: MiniFiles }).files?.take({ says: "note", onFiles: (taken) => take.current(taken) });
  }, [kind]);
  const undo = (): boolean => {
    const l = landed.current, open = selRef.current;
    landed.current = null;
    if (!l || open.kind === "none" || open.kind === "trash" || (l.noteId !== null && (open.kind !== "note" || open.id !== l.noteId))) return false;
    if (readOnlyRef.current || conflictRef.current) return false;
    const next = undoLanding(draftRef.current, l);
    if (next === null) { mini.ui.toast("The note changed since, so the file was left in it."); return true; }
    o.onInput(next);
    o.announce("Took the file back out of the note.");
    return true;
  };
  return { undo, forget: () => { landed.current = null; }, openFile: on ? openIt : undefined };
}
