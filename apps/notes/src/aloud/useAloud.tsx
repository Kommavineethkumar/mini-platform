// "Read aloud": the row, the key, and the bar while a note is being read. What speaks, marks and follows comes with the first press
// (Aloud.tsx is loaded then), so Notes opens no slower for it. Reading lasts as long as that view is up: another note, Trash, an
// earlier version or Notes going away all take it out of the page, and it goes silent as it leaves.
import { mini } from "@mini/sdk";
import type { ComponentChildren, ComponentType } from "preact";
import { useCallback, useEffect, useRef, useState } from "preact/hooks";
import { readSpotPosition } from "../placeView";
import type { Mode, Ref } from "../ui/types";
import type { AloudProps, AloudKeys } from "./Aloud";
import { isAloudKey } from "./key";

/** Where reading starts: a place in the note, the words that were chosen in it, or words chosen on the drawn page. */
export interface From { pos: number; to?: number; picked?: Range }

function startFrom(text: string, ta: HTMLTextAreaElement | null, preview: HTMLElement | null): From {
  const s = document.getSelection(), r = s?.rangeCount && !s.isCollapsed ? s.getRangeAt(0) : null;
  if (preview && r && preview.contains(r.commonAncestorContainer) && document.activeElement !== ta) return { pos: 0, picked: r.cloneRange() };
  const at = readSpotPosition(text, ta, preview);
  return { pos: at.pos, ...(at.end > at.pos && /\S/.test(text.slice(at.pos, at.end)) ? { to: at.end } : {}) };
}

export function useAloud({ can, note, text, drawn, title, mode, taRef, previewRef }: {
  /** A note with words is open. */
  can: boolean;
  /** Another note ends it. */
  note: string;
  /** The note as it is, and as the preview has it. */
  text: string; drawn: string; title: string; mode: Mode;
  taRef: Ref<HTMLTextAreaElement | null>; previewRef: Ref<HTMLElement | null>;
}): { start?: () => void; view: ComponentChildren } {
  const [open, setOpen] = useState<{ key: number; note: string; from: From; View: ComponentType<AloudProps> } | null>(null);
  const live = useRef({ note, can, text }); live.current = { note, can, text };
  const keys = useRef<AloudKeys | null>(null), count = useRef(0), opening = useRef(false);

  const start = useCallback(() => {
    if (opening.current) return;
    const asked = live.current.note, from = startFrom(live.current.text, taRef.current, previewRef.current);
    opening.current = true;
    void import("./Aloud").then((m) => { if (live.current.note === asked && live.current.can) setOpen({ key: ++count.current, note: asked, from, View: m.Aloud }); }, () => mini.ui.toastError("Reading aloud could not start. Try again."))
      .finally(() => { opening.current = false; });
  }, []);
  const close = useCallback(() => {
    setOpen(null);
    (taRef.current ?? previewRef.current)?.focus({ preventScroll: true });
  }, []);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.defaultPrevented || e.isComposing || document.querySelector('[role="dialog"]')) return;
      if (isAloudKey(e) && (keys.current || live.current.can)) { e.preventDefault(); if (!e.repeat) { if (keys.current) keys.current.toggle(); else start(); } }
      else if (e.key === "Escape" && keys.current && !e.metaKey && !e.ctrlKey && !e.altKey && !e.shiftKey && !document.querySelector(".mini-menu")) { e.preventDefault(); close(); }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, []);

  // A new note gets its id on its first save: it is the same note.
  const same = open && can && (open.note === note || open.note === "new");
  useEffect(() => { if (open && !same) setOpen(null); }, [same]);
  return {
    ...(can ? { start } : {}),
    view: open && same ? <open.View key={open.key} text={text} drawn={drawn} title={title} noteId={note === "new" ? null : note} from={open.from} mode={mode} taRef={taRef} previewRef={previewRef} keys={keys} onClose={close} /> : null,
  };
}
