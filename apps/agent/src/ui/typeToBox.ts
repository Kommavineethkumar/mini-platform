// Typing with the keyboard on nothing goes to the message box. After a press on the thread, or on words just copied from it, the
// keyboard is on the page: what was typed next went nowhere, and a picture pasted there was lost without a word.
import { useEffect } from "preact/hooks";
import { typingIn } from "./FindInChat";
import { messageBox } from "./keyFocus";

/** What is open over the page has the keys to itself. */
const LAYER = '[aria-modal="true"],[role="menu"],[role="listbox"],[role="dialog"],dialog[open]';

type Key = Pick<KeyboardEvent, "key" | "metaKey" | "ctrlKey" | "altKey" | "isComposing" | "defaultPrevented">;

/** Whether this key starts writing: a letter or a sign, or Paste. "/" opens Find here, and the space bar scrolls. */
export function startsWriting(e: Key): boolean {
  if (e.defaultPrevented || e.isComposing) return false;
  if (e.metaKey || e.ctrlKey) return !e.altKey && e.key.toLowerCase() === "v";
  return !e.altKey && [...e.key].length === 1 && e.key !== "/" && e.key.trim() !== "";
}

/** The key itself is left alone: the box has the keyboard by the time the letter, or what is pasted, arrives. */
export function useTypeToBox(on: boolean): void {
  useEffect(() => {
    if (!on) return;
    const key = (e: KeyboardEvent) => {
      const at = document.activeElement;
      // On a button, a row or a code block the key may mean something: only with the keyboard on the page, or on the thread itself.
      if (!startsWriting(e) || typingIn(at) || (at && at !== document.body && !at.matches(".ag-scroll, .ag-main"))) return;
      if (document.querySelector(LAYER)) return;
      messageBox()?.focus({ preventScroll: true });
    };
    window.addEventListener("keydown", key);
    return () => window.removeEventListener("keydown", key);
  }, [on]);
}
