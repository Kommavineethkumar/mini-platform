// "Find a file" over a list of tables: Down goes on to the list, Enter opens the first one found, and Escape empties the box before it
// closes anything.
import { Icon } from "@mini/kit";
import { useEffect, useRef } from "preact/hooks";

/** An arrow key moved the focus, so its ring is drawn, also when the last press before it was a click in the search. */
const BY_KEY = { focusVisible: true } as FocusOptions;

/** `list`: what holds both this box and the files, as a selector. */
export function FindFile({ words, onWords, list }: { words: string; onWords: (words: string) => void; list: string }) {
  const field = useRef<HTMLInputElement>(null), clear = useRef(onWords);
  clear.current = onWords;
  // Heard on the window, because an open dialog takes the key on the document before the box gets it.
  useEffect(() => {
    if (!words) return;
    const on = (e: KeyboardEvent) => {
      if (e.key !== "Escape" || e.isComposing || e.keyCode === 229 || e.target !== field.current) return;
      e.preventDefault(); e.stopImmediatePropagation(); clear.current("");
    };
    window.addEventListener("keydown", on, true);
    return () => window.removeEventListener("keydown", on, true);
  }, [!words]);
  return (
    <div class="start-find"><Icon name="search" size={14} />
      <input ref={field} class="inp" type="text" value={words} placeholder="Find a file" aria-label="Find a file" autoComplete="off" spellcheck={false} onInput={(e) => onWords(e.currentTarget.value)}
        onKeyDown={(e) => {
          if (e.isComposing || e.keyCode === 229 || e.altKey || e.ctrlKey || e.metaKey || e.shiftKey) return;
          const first = e.currentTarget.closest(list)?.querySelector<HTMLElement>(".files-open");
          if (!first) return;
          if (e.key === "ArrowDown") { e.preventDefault(); first.focus(BY_KEY); }
          else if (e.key === "Enter" && words.trim() && !e.repeat) { e.preventDefault(); first.click(); }
        }} /></div>
  );
}
