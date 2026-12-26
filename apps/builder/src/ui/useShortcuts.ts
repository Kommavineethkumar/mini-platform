import { useEffect, useRef } from "preact/hooks";

/** What a working-screen shortcut does (build plan §2 Shortcuts). */
export type Shortcut = "save" | "undo" | "redo" | "focus" | "help" | "history";

export interface ShortcutHandlers {
  save: () => void;
  undo: () => void;
  redo: () => void;
  /** `/`: put the cursor in the chat box. */
  focus?: () => void;
  /** `?`: show the keyboard shortcuts. */
  help?: () => void;
  /** `h`: open History. */
  history?: () => void;
}

/**
 * ⌘S saves, ⌘Z undoes a turn and ⇧⌘Z redoes (Ctrl on Windows and Linux); `/` goes to the chat box, H opens History and `?` lists the shortcuts.
 * Anything else, Alt combinations and keys typed while an input method is composing are not shortcuts.
 */
export function shortcutOf(e: KeyboardEvent): Shortcut | null {
  if (e.altKey || e.isComposing) return null;
  if (!(e.metaKey || e.ctrlKey)) return e.key === "/" ? "focus" : e.key === "?" ? "help" : e.key === "h" || e.key === "H" ? "history" : null;
  const key = e.key.toLowerCase();
  if (key === "s" && !e.shiftKey) return "save";
  if (key === "z") return e.shiftKey ? "redo" : "undo";
  return null;
}

/**
 * True when the key belongs to whatever has the focus: a text field (its own undo and typing win), anything editable, or the
 * code editor (its `onCodeKey` owns ⌘S there).
 */
export function ownedByField(target: EventTarget | null): boolean {
  if (!(target instanceof Element)) return false;
  if (target.closest(".editor")) return true;
  if (target instanceof HTMLElement && target.isContentEditable) return true;
  return target.matches("input, textarea, select");
}

/**
 * Window-level shortcuts for the working screen, on while `enabled`. Handlers may change every render; the latest run.
 * ⌘Enter is not here: it sends from the composer, whose own key handler (`useEnterSend`) takes Enter with or without ⌘,
 * and everywhere else it does nothing.
 */
export function useShortcuts(enabled: boolean, handlers: ShortcutHandlers): void {
  const latest = useRef(handlers);
  latest.current = handlers;
  useEffect(() => {
    if (!enabled) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.defaultPrevented || ownedByField(e.target)) return;
      const shortcut = shortcutOf(e);
      const run = shortcut ? latest.current[shortcut] : undefined;
      if (!run) return;
      e.preventDefault();
      run();
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [enabled]);
}
