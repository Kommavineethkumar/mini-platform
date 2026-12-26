// The way out of Notes for a note with sources: whichever row of More it leaves by (print, a file, a copy), the same small
// window asks how the sources are written and shows the result first. A note without sources leaves as it always did. The choice
// is kept on this device, with the citation style the person uses in "Sources in this note".
import type { ComponentChildren, ComponentType } from "preact";
import { useEffect, useRef, useState } from "preact/hooks";
import { mini } from "@mini/sdk";
import { readKept, type Kept } from "./kept";
import type { LeaveWindowProps } from "./LeaveWindow";
import { hasSources } from "./turn";

/** The ways out that hold a note's text. */
export type Way = "print" | "html" | "word" | "markdown" | "copyFormatted" | "copyMarkdown";

/** `ask(way)`: true when the note has sources, and the window opens; false, and nothing happens, when it has none. */
export function useLeave({ draft, written, noteKey, ...rest }: Omit<LeaveWindowProps, "way" | "kept" | "onClose" | "text"> & { draft: string; /** The note with the parts of others it shows written out, for every way but Markdown. */ written: () => string; /** The note in the editor. Another one closes the window. */ noteKey: string }): { ask: (way: Way) => boolean; view: ComponentChildren } {
  const [open, setOpen] = useState<{ way: Way; key: string; kept: Kept; Window: ComponentType<LeaveWindowProps> } | null>(null);
  const now = useRef(noteKey);
  now.current = noteKey;
  useEffect(() => () => { now.current = ""; }, []);
  const textFor = (way: Way) => (way === "markdown" || way === "copyMarkdown" ? draft : written());
  const ask = (way: Way): boolean => {
    if (!hasSources(textFor(way))) return false;
    const key = noteKey;
    void Promise.all([import("./LeaveWindow"), readKept()]).then(([m, kept]) => { if (now.current === key) setOpen({ way, key, kept, Window: m.LeaveWindow }); })
      .catch(() => { mini.ui.toastError("The window did not open. Try again."); });
    return true;
  };
  return { ask, view: open && open.key === noteKey && <open.Window {...rest} way={open.way} kept={open.kept} text={textFor(open.way)} onClose={() => setOpen(null)} /> };
}
