// Copy, cut and paste files with the keys every file window has: Ctrl+C or Ctrl+X on rows, Ctrl+V in the folder they go to. Nothing
// moves before the paste. Files copied in another window of the computer, and a picture, are pasted in as added files.
// Their paths go to the clipboard as text too, which also tells whether something else was copied since.
import { useEffect, useRef } from "preact/hooks";
import { mini } from "@mini/sdk";
import { formatShortcut } from "@mini/kit";
import { copyText } from "../copyText";
import { focusFell } from "../focus";
import { parentPath } from "../policy";

export interface ClipHost {
  folder: string;
  workspace: string | undefined;
  /** A folder is on screen that files can be pasted into. */
  open: boolean;
  /** Starts the job; false while Files is busy with another. */
  begin: (kind: "move" | "copy", paths: readonly string[], folder: string) => boolean;
  add: (files: readonly File[]) => void;
  focusList: () => void;
}

interface Held { cut: boolean; paths: readonly string[]; workspace: string | undefined; /** What the clipboard says while these are the last thing copied; unknown when it could not be written. */ text?: string }

const typing = (target: EventTarget | null) => target instanceof Element && !!target.closest("input, textarea, select, [contenteditable]:not([contenteditable=false])");
const things = (paths: readonly string[]) => paths.length === 1 ? `“${paths[0]?.slice((paths[0]?.lastIndexOf("/") ?? -1) + 1)}”` : `${paths.length} items`;

export function useClip(host: ClipHost): { /** Ctrl+C or Ctrl+X on the list, over `paths`. True when it was one of them. */ key: (event: KeyboardEvent, paths: () => readonly string[]) => boolean } {
  const now = useRef(host), held = useRef<Held>();
  now.current = host;
  useEffect(() => {
    const paste = (event: ClipboardEvent) => {
      const { folder, workspace, open, begin, add } = now.current, data = event.clipboardData;
      if (event.defaultPrevented || !open || !data || typing(event.target) || document.querySelector('[aria-modal="true"]')) return;
      // A text with looks (a table, a page) often comes with a picture of itself: that is no file.
      const files = [...data.files ?? []];
      if (files.length && !data.getData("text/html")) { event.preventDefault(); held.current = undefined; add(files); return; }
      const from = held.current;
      if (!from || from.workspace !== workspace || (from.text !== undefined && data.getData("text/plain").replace(/\r\n/g, "\n") !== from.text)) return;
      event.preventDefault();
      const paths = from.cut ? from.paths.filter((path) => parentPath(path) !== folder) : from.paths;
      if (!paths.length) { mini.ui.toast(`${from.paths.length === 1 ? "It is" : "They are"} already in this folder. Go to another one to paste there.`); return; }
      if (!begin(from.cut ? "move" : "copy", paths, folder)) { mini.ui.toast("Files is still busy with another change. Try again in a moment."); return; }
      if (from.cut) held.current = undefined;
    };
    document.addEventListener("paste", paste);
    return () => document.removeEventListener("paste", paste);
  }, []);
  return {
    key(event, paths) {
      const letter = event.key.toLowerCase();
      if ((letter !== "c" && letter !== "x") || !(event.metaKey || event.ctrlKey) || event.altKey || event.shiftKey || event.isComposing) return false;
      // Words that are selected on the page are what is meant.
      if (typing(event.target) || document.getSelection()?.isCollapsed === false) return false;
      const all = paths();
      if (!all.length) return false;
      event.preventDefault();
      if (event.repeat) return true;
      const cut = letter === "x", mine: Held = { cut, paths: all, workspace: now.current.workspace }, text = all.join("\n");
      held.current = mine;
      void copyText(text).then((ok) => {
        if (ok) mine.text = text;
        if (focusFell()) now.current.focusList();
      });
      mini.ui.toast(cut ? `Cut ${things(all)}. Go to a folder and press ${formatShortcut("Mod+V")} to move ${all.length === 1 ? "it" : "them"} there.` : `Copied ${things(all)}. Press ${formatShortcut("Mod+V")} in a folder to paste.`);
      return true;
    },
  };
}
