// Print a note, or save it as a PDF from the print window (labs, setting `labsPrint`). With the switch off there is no row in
// More and Ctrl or Cmd+P is left alone.
import { useEffect, useRef } from "preact/hooks";
import { mini } from "@mini/sdk";
import { useLabSwitch } from "../labSwitch";
import { paperOf } from "./paper";
import { clearPrint, printPaper } from "./print";

export const PRINT_LAB = "labsPrint";
export const NO_WINDOW = "The print window can't open here, so the note is being saved as a web page. Open it in a browser to print it.";

/** What prints the open note, or undefined where there is nothing to print or the switch is off. */
export function usePrint({ draft, open, pictures, sources, saveInstead }: {
  draft: string;
  /** A note is in the editor. */
  open: boolean;
  /** The note's pictures as `data:` addresses, or undefined when it has none to draw. */
  pictures: () => Promise<ReadonlyMap<string, string> | undefined>;
  /** A note with sources asks how they are written first, and prints from there (leave/): true when it does. */
  sources: () => boolean;
  /** Save the note as a web page, saying `words`. */
  saveInstead: (words: string) => void;
}): (() => void) | undefined {
  const on = useLabSwitch(PRINT_LAB);
  const busy = useRef(false);
  const start = async () => {
    if (busy.current || !draft.trim() || sources()) return;
    busy.current = true;
    try {
      if (await printPaper(paperOf(draft, await pictures())) === "printed") return;
      // No print window here: the same note as a web page, which any browser prints.
      saveInstead(NO_WINDOW);
    } catch { mini.ui.toastError("Could not print this note. Try again."); }
    finally { busy.current = false; }
  };
  const ready = on && open ? () => void start() : undefined;
  const now = useRef(ready);
  now.current = ready;
  useEffect(() => {
    if (!on) return;
    const key = (e: KeyboardEvent) => {
      if (!(e.metaKey || e.ctrlKey) || e.altKey || e.shiftKey || e.key.toLowerCase() !== "p" || !now.current) return;
      // Also while the key is held: the browser's own print would put the whole app on paper.
      e.preventDefault();
      if (!e.repeat && !document.querySelector('[role="dialog"]')) now.current();
    };
    window.addEventListener("keydown", key);
    return () => { window.removeEventListener("keydown", key); clearPrint(); };
  }, [on]);
  return ready;
}
