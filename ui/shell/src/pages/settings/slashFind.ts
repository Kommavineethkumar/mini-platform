// "/" jumps to a page's search box, as on most sites with one search. A key press in something that takes text keeps its "/".
import { useEffect, useRef, type MutableRef } from "preact/hooks";

/** True when a key press lands in something that takes text, so "/" types there instead of jumping to the search. */
export function isTyping(t: EventTarget | null): boolean {
  if (!(t instanceof HTMLElement)) return false;
  if (t.isContentEditable || t.closest("[contenteditable=''], [contenteditable='true']")) return true;
  const tag = t.tagName;
  if (tag === "TEXTAREA" || tag === "SELECT") return true;
  if (tag !== "INPUT") return t.getAttribute("role") === "textbox";
  const type = (t as HTMLInputElement).type;
  return !["checkbox", "radio", "button", "submit", "reset", "range", "color", "file"].includes(type);
}

/** Focus the input inside `box` when "/" is pressed outside a text field, unless `paused()` says not to. */
export function useSlashFind(box: MutableRef<HTMLElement | null>, paused: () => boolean = () => false): void {
  const latest = useRef(paused);
  latest.current = paused; // the newest render's answer, so a dialog opened since still pauses it
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== "/" || e.defaultPrevented || e.ctrlKey || e.metaKey || e.altKey || latest.current() || isTyping(e.target)) return;
      const input = box.current?.querySelector("input");
      // A field inside a closed fold cannot be seen: the key is then left for the search the page does show.
      if (!input || !input.isConnected || input.closest("details:not([open])")) return;
      e.preventDefault();
      // A search inside a closed disclosure (About's licences) opens it, as a jump to a row does.
      for (let d = input.closest("details"); d; d = d.parentElement?.closest("details") ?? null) d.open = true;
      input.focus(); input.select();
    };
    document.addEventListener("keydown", onKey);
    return () => document.removeEventListener("keydown", onKey);
  }, []);
}
