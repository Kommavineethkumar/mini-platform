// Ctrl+Z in a box where someone types, on Linux. Every other system undoes typing by itself there; WebKitGTK leaves the key to
// the app around it, so without this nothing happens. Like the system's own undo, it comes after the page has had the key: an app
// with an Undo of its own calls preventDefault, and then this does nothing. Mini in Chrome or Firefox on Linux has the browser's own
// undo, which has been by then: doing it here too took two steps back at each press.
//
// It starts by itself in every app, which runs in a frame of Mini's window. The window's own page is left as it is.
import { inShell, platformKind } from "./platform";

/** What `e` asks of the text typed so far, or null for any other key. The letter goes by what the key writes, as on every keyboard. */
function asked(e: KeyboardEvent): "undo" | "redo" | null {
  if (!e.ctrlKey || e.metaKey || e.altKey || e.isComposing) return null;
  const key = e.key.toLowerCase();
  if (key === "z") return e.shiftKey ? "redo" : "undo";
  return key === "y" && !e.shiftKey ? "redo" : null;
}

/** The box that has the keyboard, also inside a component with a tree of its own. */
function focused(): Element | null {
  let el = document.activeElement;
  while (el?.shadowRoot?.activeElement) el = el.shadowRoot.activeElement;
  return el;
}

const isTyped = (el: EventTarget | null | undefined): boolean => {
  if (el instanceof HTMLTextAreaElement || el instanceof HTMLInputElement) return !el.readOnly && !el.disabled;
  return el instanceof HTMLElement && el.isContentEditable;
};

/** Ctrl+Z, Ctrl+Shift+Z and Ctrl+Y undo and redo typing on Linux. It answers how to stop. */
export function watchTypingUndo(on: Window = window): () => void {
  if (platformKind() !== "linux") return () => {};
  const onKey = (e: KeyboardEvent) => {
    const what = asked(e), el = e.composedPath()[0];
    if (!what || !isTyped(el)) return;
    let done = false;
    const saw = (i: Event) => { if (/^history(?:Undo|Redo)$/.test((i as InputEvent).inputType)) done = true; };
    on.addEventListener("input", saw, true);
    // Heard first, so that a field that keeps its keys to itself has undo too, and done once everyone else has seen the key.
    setTimeout(() => {
      on.removeEventListener("input", saw, true);
      if (done || e.defaultPrevented || focused() !== el) return;
      // Deprecated, and still the only way a page can reach a text box's own undo history. The box sends its usual `input` event.
      try { document.execCommand(what); } catch { /* no such command here */ }
    });
  };
  on.addEventListener("keydown", onKey, true);
  return () => on.removeEventListener("keydown", onKey, true);
}

if (typeof document !== "undefined" && inShell()) watchTypingUndo();
