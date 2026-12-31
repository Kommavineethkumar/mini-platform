// The key that ends a word written with an input method (Japanese, Chinese, Korean) belongs to that word. Chrome and Firefox say so:
// it comes with `isComposing`. WebKit, which Mini draws with on a Mac and on Linux, ends the composition first and sends the key after
// it with `isComposing` false and only the old key code 229 to tell. Every listener that asks `isComposing` alone then took the Return
// that chose the word for a Return: a half-written name was saved, a menu row was picked, Escape closed the dialog.
//
// So the key is marked here, once, before anything else in the window hears it. Only the keys an input method uses for itself: a dead
// key (Option+E) also has code 229, and may be somebody's shortcut.
const OF_THE_WORD = /^(?:Enter|Escape|Tab|Backspace|Delete|Home|End|PageUp|PageDown|Arrow(?:Up|Down|Left|Right)| )$/;

/** Marks such a key in `win`. Returns the function that stops. */
export function markComposingKeys(win: Window = window): () => void {
  const mark = (e: KeyboardEvent) => {
    name(e);
    // Escape takes back the half-written word in a box, and nothing else in the window: no panel around the box hears it and closes.
    if (e.key === "Escape" && e.isComposing && (e.target instanceof HTMLInputElement || e.target instanceof HTMLTextAreaElement)) e.stopImmediatePropagation();
  };
  const name = (e: KeyboardEvent) => {
    if (e.isComposing || e.keyCode !== 229 || e.ctrlKey || e.metaKey || e.altKey || !OF_THE_WORD.test(e.key)) return;
    Object.defineProperty(e, "isComposing", { value: true, configurable: true });
  };
  win.addEventListener("keydown", mark, true);
  return () => win.removeEventListener("keydown", mark, true);
}

if (typeof window !== "undefined" && typeof window.addEventListener === "function") markComposingKeys();
