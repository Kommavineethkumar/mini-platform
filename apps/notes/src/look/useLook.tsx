// "An icon and a cover for a note" (labs, `labsNoteLook`): where the panel opens from, and how a choice is saved. What a note has is
// always drawn, also with the switch off and in a note one may only read; the switch is about choosing.
import { useRef, useState } from "preact/hooks";
import type { ComponentChildren } from "preact";
import { mini } from "@mini/sdk";
import { explain } from "../api";
import type { NoteView } from "../core";
import { useLabSwitch } from "../labSwitch";
import type { Announce, NotesRefs } from "../ui/types";
import { LookPanel } from "../later";
import type { LookPage } from "./LookPanel";
import type { LookPatch } from "./model";

export interface Look {
  /** Open the panel for a note beside `from`. Absent: the switch is off, or these notes may only be read. */
  start: ((note: NoteView, from: HTMLElement | null, page?: LookPage) => void) | undefined;
  /** Save a change at once (the position of a picture, taking a cover away). */
  change: (note: NoteView, patch: LookPatch, said: string) => void;
  layer: ComponentChildren;
}

export function useLook({ workspace, store, selRef, draftRef }: Pick<NotesRefs, "workspace" | "store" | "selRef" | "draftRef">, host: {
  noteOf: (id: string) => NoteView | undefined;
  readOnly: boolean; flush: () => Promise<boolean>; upsert: (note: NoteView, keepNewer?: boolean) => void;
  setError: (e: string) => void; announce: Announce;
}): Look {
  const lab = useLabSwitch("labsNoteLook"), pictures = useLabSwitch("labsPictures");
  const [open, setOpen] = useState<{ id: string; ws: string | undefined; x: number; y: number; page: LookPage; from: HTMLElement | undefined } | null>(null);
  const now = useRef(host);
  now.current = host;
  // One after the other, so that the last press is what stays.
  const chain = useRef<Promise<void>>(Promise.resolve());
  const change = (note: NoteView, patch: LookPatch, said: string) => {
    const ws = workspace.current, source = store.current;
    const here = () => ws === workspace.current && ws === mini.context?.workspace && source === store.current;
    chain.current = chain.current.then(async () => {
      if (!here()) return;
      try {
        // As a pin: the words that are still on their way go first.
        const s = selRef.current;
        if (s.kind === "note" && s.id === note.id && !await now.current.flush()) return;
        if (!here()) return;
        const saved = await source.update(note.id, { look: patch }, ws);
        if (!here()) return;
        now.current.upsert(saved, true);
        now.current.announce(said);
      } catch (e) { if (here()) { setOpen(null); now.current.setError(explain(e)); mini.ui.toastError?.(explain(e)); } }
    });
  };
  const note = open && open.ws === workspace.current ? host.noteOf(open.id) : undefined;
  const can = lab && !host.readOnly;
  const sel = selRef.current;
  return {
    start: can ? (n, from, page = "icon") => {
      const r = from?.isConnected ? from.getBoundingClientRect() : undefined;
      setOpen({ id: n.id, ws: workspace.current, x: r ? r.left : window.innerWidth / 2 - 174, y: r ? r.bottom + 6 : 80, page, from: from ?? undefined });
    } : undefined,
    change,
    layer: can && open && note ? <LookPanel key={open.id} at={open} from={open.from} page={open.page} note={note} text={sel.kind === "note" && sel.id === note.id ? draftRef.current : note.text} pictures={pictures}
      change={(patch, said) => change(note, patch, said)} close={() => setOpen(null)} /> : null,
  };
}
