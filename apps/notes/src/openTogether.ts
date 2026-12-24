// "Open 8 links together" in a note's More menu (Labs, Open links together; docs/design/open-links.md): the web links of the open note
// go to the Browser as one tab group named after the note, with the way back to it. Only the note's title, its links as written and
// the words on them, and its id cross, on the person's press. Offered while the shell says the lab is on and the note, kept
// already, holds two links or more.
import { openLinksLab } from "@mini/kit";
import { OPEN_LINKS_MAX, mini, openLinks, openLinksLabel, webLinksIn } from "@mini/sdk";
import { useMemo } from "preact/hooks";
import type { NoteView } from "./core";

export interface OpenTogether { label: string; run: () => void }

/** The row, or undefined when it is not offered. */
export function useOpenTogether(note: Pick<NoteView, "id"> | undefined, title: string, text: string): OpenTogether | undefined {
  const on = openLinksLab.use(), id = note?.id;
  const links = useMemo(() => (on && id ? webLinksIn(text) : []), [on, id, text]);
  if (!id || links.length < 2) return undefined;
  return {
    label: openLinksLabel(Math.min(links.length, OPEN_LINKS_MAX)),
    // A refusal is said by Mini itself; only an answer that never came is said here.
    run: () => { void openLinks(mini, { title: title.trim() || "Untitled", links, back: { view: "main", params: { noteId: id } } }).catch(() => { mini.ui.toastError("The Browser didn't answer. Try again."); }); },
  };
}
