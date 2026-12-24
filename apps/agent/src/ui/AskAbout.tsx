// "Ask about this part": the words selected in the conversation go to the message box as a quote, to write under. Nothing is
// sent. ⌘⇧A (Ctrl+Shift+A) does it from the keyboard, and "Quote in reply" in a message's ⋯ menu takes the selected part too.
// There is no button of its own by the words: Mini's own menu for selected text already stands there.
import { useEffect } from "preact/hooks";
import type { Controller } from "./controller";
import { quoteText } from "./MessageMenu";
import { selectionIn } from "./notesFromChat";

/** Controls, fields and live cards (LiveCard.tsx) in a message keep what is selected in them to themselves. */
const OWN = "button, input, textarea, [contenteditable='true'], .ag-live";

/** The words selected in the conversation (`[data-item]`s under `root`), over one message or several; "" for none. */
export function pickedWords(root: Element | null | undefined): string {
  const words = selectionIn(root);
  if (!words) return "";
  const node = document.getSelection()?.anchorNode;
  const el = node instanceof Element ? node : node?.parentElement;
  return el?.closest("[data-item]") && !el.closest(OWN) ? words : "";
}

/** ⌘⇧A quotes the words selected in `target` in the message box. With none selected the key is left alone. */
export function useAskAbout(c: Controller, target: () => HTMLElement | null): void {
  useEffect(() => {
    const key = (e: KeyboardEvent) => {
      if (e.isComposing || e.altKey || !e.shiftKey || !(e.metaKey || e.ctrlKey) || e.key.toLowerCase() !== "a") return;
      const words = pickedWords(target());
      if (!words) return;
      e.preventDefault();
      c.set({ prefill: { text: quoteText(words), n: (c.state.prefill?.n ?? 0) + 1 } });
    };
    document.addEventListener("keydown", key);
    return () => document.removeEventListener("keydown", key);
  }, [c, target]);
}
