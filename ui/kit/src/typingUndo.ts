// Ctrl+Z in a box where someone types, on Linux. Every other system undoes typing by itself there; WebKitGTK leaves the key to
// the app around it, so without this nothing happens. An app that handles the key itself (its own Undo) goes first: it calls
// preventDefault, and then this does nothing.
import { platformKind } from "./platform";

/** What `e` asks of the text typed so far, or null for any other key. The letter goes by what the key writes, as on every keyboard. */
function asked(e: KeyboardEvent): "undo" | "redo" | null {
  if (!e.ctrlKey || e.metaKey || e.altKey || e.isComposing) return null;
  const key = e.key.toLowerCase();
  if (key === "z") return e.shiftKey ? "redo" : "undo";
  return key === "y" && !e.shiftKey ? "redo" : null;
}

const isTyped = (el: EventTarget | null): boolean => {
  if (el instanceof HTMLTextAreaElement || el instanceof HTMLInputElement) return !el.readOnly && !el.disabled;
  return el instanceof HTMLElement && el.isContentEditable;
};

/** Ctrl+Z, Ctrl+Shift+Z and Ctrl+Y undo and redo typing on Linux. Call it once, before the first render; it answers how to stop. */
export function watchTypingUndo(on: Window = window): () => void {
  if (platformKind() !== "linux") return () => {};
  const onKey = (e: KeyboardEvent) => {
    const what = asked(e);
    if (!what || e.defaultPrevented || !isTyped(e.target)) return;
    e.preventDefault();
    // Deprecated, and still the only way a page can reach a text box's own undo history. The box sends its usual `input` event.
    try { document.execCommand(what); } catch { /* no such command here */ }
  };
  on.addEventListener("keydown", onKey);
  return () => on.removeEventListener("keydown", onKey);
}
