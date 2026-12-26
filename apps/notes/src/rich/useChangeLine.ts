// One line of the open note written anew from the page (a box's kind, whether it starts closed), as one step the toast's Undo,
// and the text box's own where it is there, take back. The line is looked for in the text as it is now: where it has changed
// since the page was drawn, nothing is written.
import { useCallback, useRef } from "preact/hooks";
import { mini } from "@mini/sdk";
import { applyEditInPlace } from "../insert/textEdit";
import type { useListAgain } from "../todos/TickedMenu";
import type { Ref } from "../ui/types";
import type { ChangeLine } from "./RichViews";

/** Where line `line` starts, if it still reads `was`; else the nearest line that does, or -1. */
export function placeOfLine(text: string, line: number, was: string): number {
  let at = 0, best = -1, far = Infinity;
  text.split("\n").forEach((l, n) => { if (l.replace(/\r$/, "") === was && Math.abs(n - line) < far) { far = Math.abs(n - line); best = at; } at += l.length + 1; });
  return best;
}

export function useChangeLine(props: { noteId: string | null; draft: string; taRef: Ref<HTMLTextAreaElement | null>; change: ReturnType<typeof useListAgain>["change"] }): ChangeLine {
  const live = useRef(props);
  live.current = props;
  return useCallback((line, was, now, said) => {
    const { noteId, draft, taRef, change } = live.current, ta = taRef.current, before = ta?.value ?? draft, from = placeOfLine(before, line, was);
    const edit = { from, to: from + was.length, insert: now, selFrom: from, selTo: from };
    if (from < 0 || !change(noteId, before, before.slice(0, from) + now + before.slice(edit.to), said, { back: "It is back as it was", write: ta ? () => applyEditInPlace(ta, edit) : undefined }))
      mini.ui.toastError("The note was not changed. Finish typing, then try again.");
  }, []);
}
