// What a screen reader is told when a list changes under a search field or a filter: once, after the person has stopped
// typing, instead of a new count for every letter.
import { useEffect, useState } from "preact/hooks";

/** How long the words must stay the same before they are said. */
export const SAID_AFTER_MS = 600;

/** `text` once it has stopped changing for `after` ms. An emptied text goes at once, so an old line is never read later. */
export function useSettledText(text: string, after = SAID_AFTER_MS): string {
  const [said, setSaid] = useState("");
  useEffect(() => {
    if (!text) { setSaid(""); return; }
    const t = setTimeout(() => setSaid(text), after);
    return () => clearTimeout(t);
  }, [text, after]);
  return text ? said : "";
}

/** The polite live region for such a line. Keep it mounted and change `text` ("" says nothing). */
export function SaidWhenSettled({ text }: { text: string }) {
  return <span class="sr-only" role="status" aria-live="polite" aria-atomic="true">{useSettledText(text)}</span>;
}
