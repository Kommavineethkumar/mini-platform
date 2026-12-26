// "Present as slides": the row, the key, and the slides while they are up. The slides come with the first press (Present.tsx is loaded
// then), so Notes opens no slower for them.
import { mini } from "@mini/sdk";
import type { ComponentChildren, ComponentType } from "preact";
import { useCallback, useEffect, useMemo, useRef, useState } from "preact/hooks";
import type { PictureDraw } from "../markdown";
import { PictureBlock, PictureInLine } from "../pictures/PictureViews";
import { pictureRow, picturePath } from "../pictures/model";
import { isPresentKey } from "./key";
import type { Drawing } from "./SlideView";

/** Pictures to look at: on a slide none opens on a press, which goes on to the next. */
const LOOKED_AT: PictureDraw = {
  row: pictureRow,
  block: (all, line) => <PictureBlock pictures={all} line={line} />,
  inline: (label, url) => { const path = picturePath(url); return path ? <PictureInLine picture={{ label: label.trim(), path }} /> : null; },
};

export function usePresent({ can, note, text, pictures, hasNote, onLink }: {
  /** A note with words is open, and nothing else has the screen. */
  can: boolean;
  /** Another note ends it. */
  note: string;
  text: string; pictures: boolean; hasNote: (title: string) => boolean; onLink: (url: string) => boolean;
}): { start?: () => void; close: () => void; view: ComponentChildren } {
  const [open, setOpen] = useState<{ note: string; View: ComponentType<{ text: string; draw: Drawing; onClose: () => void }> } | null>(null);
  const live = useRef({ note, can }); live.current = { note, can };
  const start = useCallback(() => {
    const asked = live.current.note;
    void import("./Present").then((m) => { if (live.current.note === asked && live.current.can) setOpen({ note: asked, View: m.Present }); }, () => mini.ui.toastError("The slides could not be opened. Try again."));
  }, []);
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (!isPresentKey(e) || e.defaultPrevented || e.isComposing || !live.current.can || document.querySelector('[role="dialog"]')) return;
      e.preventDefault();
      if (!e.repeat) start();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, []);
  // A new note gets its id on its first save: it is the same note.
  const same = open && (open.note === note || open.note === "new");
  useEffect(() => { if (open && !same) setOpen(null); }, [same]);
  const draw = useMemo((): Drawing => ({ pictures: pictures ? LOOKED_AT : undefined, hasNote, onLink }), [pictures, hasNote, onLink]);
  return { ...(can ? { start } : {}), close: () => { if (open) setOpen(null); }, view: open && same ? <open.View text={text} draw={draw} onClose={() => setOpen(null)} /> : null };
}
