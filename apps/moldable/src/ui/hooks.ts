import { useEffect, useLayoutEffect, useRef, useState } from "preact/hooks";
import { isApplePlatform } from "@mini/kit";
import { movedCaret } from "../core/teamPages";

const texts = new WeakMap<object, Map<string, string>>();
/** Text that waits to be sent, kept for as long as `owner` lives: the screen it is on goes when another one is opened from outside. */
export function useKeptText(owner: object, key: string): [string, (text: string) => void] {
  const kept = texts.get(owner) ?? new Map<string, string>();
  texts.set(owner, kept);
  const [text, setText] = useState(kept.get(key) ?? "");
  return [text, (now) => { if (now) kept.set(key, now); else kept.delete(key); setText(now); }];
}

export interface Signal { aborted: boolean }

export function useDebounced<T>(value: T, ms: number): T {
  const [v, setV] = useState(value);
  useEffect(() => {
    const t = setTimeout(() => setV(value), ms);
    return () => clearTimeout(t);
  }, [value, ms]);
  return v;
}

/** Hands out abort signals; every one is aborted when the component unmounts, and one handed out later starts aborted. */
export function useSignals(): () => Signal {
  const all = useRef<Signal[]>([]), left = useRef(false);
  useEffect(() => () => { left.current = true; for (const s of all.current) s.aborted = true; }, []);
  return () => { const s = { aborted: left.current }; all.current.push(s); return s; };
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
 * The text of a field that a teammate may be changing too. Their words are drawn around the caret, not over it, and not at all
 * while a word is being composed (an input method, a phone's keyboard), which setting the field would break off: they show once
 * it is done. `onChange` gets what the field read before the change as well, so nothing that was held back is lost.
 */
export function useFieldText(field: { current: HTMLTextAreaElement | null }, text: string, onChange: (text: string, from: string) => void) {
  const [composing, setComposing] = useState(false);
  const shown = useRef(text);
  if (!composing) shown.current = text;
  const value = shown.current, el = field.current;
  const kept = el && el === document.activeElement && el.value !== value ? { start: movedCaret(el.value, value, el.selectionStart), end: movedCaret(el.value, value, el.selectionEnd) } : null;
  useLayoutEffect(() => { if (kept) field.current?.setSelectionRange(kept.start, kept.end); });
  const read = () => { const now = field.current?.value ?? "", from = shown.current; shown.current = now; onChange(now, from); };
  return {
    read,
    // Lower case: the DOM has no property for these two events, so Preact takes the name as it is written.
    props: { value, onInput: read, oncompositionstart: () => setComposing(true), oncompositionend: () => setComposing(false), onfocusout: () => setComposing(false) },
  };
}

/** Moving a part of the page takes the keyboard out of it, also when it was a teammate who moved it: it goes back in. */
export function useKeptFocus(list: { current: HTMLElement | null }): void {
  const at = document.activeElement, held = at instanceof HTMLElement && list.current?.contains(at) ? at : null;
  useLayoutEffect(() => { if (held?.isConnected && focusLost()) held.focus({ preventScroll: true }); });
}

/** Ctrl alone on a Mac, where Ctrl+K and Ctrl+P belong to the text field (delete to the end of the line, the line above). */
export const macCtrl = (e: KeyboardEvent): boolean => isApplePlatform() && e.ctrlKey && !e.metaKey;
