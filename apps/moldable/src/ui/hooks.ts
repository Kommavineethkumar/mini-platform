import { useEffect, useLayoutEffect, useRef, useState } from "preact/hooks";
import { isApplePlatform } from "@mini/kit";
import { movedCaret } from "../core/teamPages";

export interface Signal { aborted: boolean }

export function useDebounced<T>(value: T, ms: number): T {
  const [v, setV] = useState(value);
  useEffect(() => {
    const t = setTimeout(() => setV(value), ms);
    return () => clearTimeout(t);
  }, [value, ms]);
  return v;
}

/** Hands out abort signals; every one still handed out is aborted when the component unmounts. */
export function useSignals(): () => Signal {
  const all = useRef<Signal[]>([]);
  useEffect(() => () => { for (const s of all.current) s.aborted = true; }, []);
  return () => { const s = { aborted: false }; all.current.push(s); return s; };
}

/**
 * Nothing the person can see has the keyboard: it is on the page, or on something that was just hidden. Not while another
 * window has it: a page opened from Mini's sidebar must not take the keyboard out of the sidebar.
 */
export function focusLost(): boolean {
  if (!document.hasFocus()) return false;
  const at = document.activeElement;
  return !at || at === document.body || !!at.closest("[hidden]");
}

interface FocusAfter { pick: () => HTMLElement | null | undefined; until: number }
let newest: FocusAfter | undefined;

/**
 * For a control that leaves with what it did (Accept, Undo, Not now): `focusAfter(pick)` gives the keyboard to what `pick`
 * finds once the change is drawn, unless the person has moved it somewhere else by then. For a moment after that it looks
 * again whenever the keyboard is lost, because a preview being built again takes its buttons away and brings them back. The
 * newest call wins, whichever part of the page made it. Call it before a save, not after: the save itself redraws.
 */
export function useFocusAfter(): (pick: () => HTMLElement | null | undefined) => void {
  const mine = useRef<FocusAfter>();
  useLayoutEffect(() => {
    const m = mine.current;
    if (m && m === newest && Date.now() < m.until && focusLost()) m.pick()?.focus();
  });
  return (pick) => { newest = mine.current = { pick, until: Date.now() + 2000 }; };
}

/**
 * Keeps the caret where the person is typing when the text of the field changes under them (a teammate's words arrive): setting a
 * field's value sends the caret to its end. For a field whose value is `value`.
 */
export function useKeptCaret(field: { current: HTMLTextAreaElement | null }, value: string): void {
  const el = field.current;
  const kept = el && el === document.activeElement && el.value !== value ? { start: movedCaret(el.value, value, el.selectionStart), end: movedCaret(el.value, value, el.selectionEnd) } : null;
  useLayoutEffect(() => { if (kept) field.current?.setSelectionRange(kept.start, kept.end); });
}

/** Ctrl alone on a Mac, where Ctrl+K and Ctrl+P belong to the text field (delete to the end of the line, the line above). */
export const macCtrl = (e: KeyboardEvent): boolean => isApplePlatform() && e.ctrlKey && !e.metaKey;
