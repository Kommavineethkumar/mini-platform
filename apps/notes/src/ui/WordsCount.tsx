// The count at the end of the status bar: the note's words and how long it takes to read, or, while some of the text is chosen, how
// many of them that is. It listens for itself, so choosing words draws nothing else of the editor again.
import { useEffect, useState } from "preact/hooks";
import { wordCount } from "../core";
import { wordsLine } from "../readingTime";
import type { Ref } from "./types";

/** The text chosen in the note, as it is written or as Preview draws it; "" with none. */
export function chosenIn(ta: HTMLTextAreaElement | null, preview: HTMLElement | null): string {
  // The box keeps its selection after the keyboard has left it, unseen: only one that shows is counted.
  if (ta?.isConnected && document.activeElement === ta && ta.selectionEnd > ta.selectionStart) return ta.value.slice(ta.selectionStart, ta.selectionEnd);
  const s = document.getSelection?.();
  return preview?.isConnected && s?.rangeCount && !s.isCollapsed && preview.contains(s.getRangeAt(0).commonAncestorContainer) ? s.toString() : "";
}

const EVENTS = ["selectionchange", "select", "keyup", "pointerup", "focusin", "focusout", "input"] as const;

export function WordsCount({ note, words, taRef, previewRef, still }: {
  /** Which note is shown: what was chosen in the one before is over. */
  note: string;
  words: number; taRef: Ref<HTMLTextAreaElement | null>; previewRef: Ref<HTMLElement | null>;
  /** An earlier version is shown in the note's place: nothing of it is chosen here. */
  still: boolean;
}) {
  const [chosen, setChosen] = useState(0);
  useEffect(() => {
    setChosen(0);
    if (still) return;
    let frame = 0;
    const look = () => { frame = 0; setChosen(wordCount(chosenIn(taRef.current, previewRef.current))); };
    // A drag says so many times over: one count for what is drawn.
    const soon = () => { if (!frame) frame = requestAnimationFrame(look); };
    for (const e of EVENTS) document.addEventListener(e, soon, { capture: true, passive: true });
    return () => { cancelAnimationFrame(frame); for (const e of EVENTS) document.removeEventListener(e, soon, { capture: true }); };
  }, [still, note]);
  return chosen > 0
    ? <span class="count" title="Words in the text you chose">{chosen.toLocaleString()} of {Math.max(words, chosen).toLocaleString()} words</span>
    : <span class="count" title="Reading time at about 220 words a minute">{wordsLine(words)}</span>;
}
