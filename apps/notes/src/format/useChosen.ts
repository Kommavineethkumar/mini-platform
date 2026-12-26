// The words the person has chosen in the note's text, once the choosing is over: the button is up, or the keys have rested.
// Only what a person chooses counts. A cell that Tab went to or a word Find stopped at is chosen by the app, and no bar jumps
// up at it.
import { useEffect, useRef, useState } from "preact/hooks";
import type { Ref } from "../ui/types";

const REST = 220;
const MOVES = /^(?:Arrow|Home|End|Page)/;

export interface Chosen { from: number; to: number }

export function useChosen(taRef: Ref<HTMLTextAreaElement | null>, { blocked, keep }: {
  /** The text is not the person's to change now. */
  blocked: boolean;
  /** The keyboard went to something of the bar's own: the words are still chosen. */
  keep: (to: Element | null) => boolean;
}): { chosen: Chosen | null; /** Look again now, after a change of the bar's own. */ look: () => void; /** Away until something else is chosen. */ putAway: () => void } {
  const [chosen, setChosen] = useState<Chosen | null>(null);
  const live = useRef({ blocked, keep });
  live.current = { blocked, keep };
  const acts = useRef({ look: () => {}, putAway: () => {} });
  useEffect(() => {
    const ta = taRef.current;
    if (!ta) return;
    let person = false, down = false, composing = false, away = "", timer = 0;
    const touch = typeof matchMedia === "function" && matchMedia("(pointer: coarse)").matches;
    const key = () => `${ta.selectionStart}:${ta.selectionEnd}`;
    const none = () => { window.clearTimeout(timer); setChosen(null); };
    const look = () => {
      window.clearTimeout(timer);
      const { selectionStart: from, selectionEnd: to } = ta;
      if (live.current.blocked || ta.readOnly || ta.disabled || composing || down || !person || from === to || away === key() || ta.hasAttribute("aria-activedescendant")) return none();
      setChosen((was) => (was?.from === from && was.to === to ? was : { from, to }));
    };
    const rest = (ms: number) => { window.clearTimeout(timer); timer = window.setTimeout(look, ms); };
    const onSelection = () => {
      if (document.activeElement !== ta || down) return;
      if (away !== key()) away = "";
      if (ta.selectionStart === ta.selectionEnd) { person = false; none(); return; }
      if (touch) person = true;
      // Chosen by the app: not words to put a bar at, and no longer the ones it was at.
      if (person) rest(REST); else none();
    };
    const onDown = (e: PointerEvent) => { if (e.button === 0) { down = true; person = true; away = ""; none(); } };
    const onUp = () => { if (down) { down = false; rest(0); } };
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Tab") person = false;
      else if ((e.shiftKey && MOVES.test(e.key)) || ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === "a")) { person = true; away = ""; }
    };
    // "Select all" in the menu of the right button.
    const onMenu = () => { person = true; };
    const onBlur = (e: FocusEvent) => { down = false; if (document.activeElement !== ta && !live.current.keep(e.relatedTarget as Element | null)) none(); };
    const onStart = () => { composing = true; none(); };
    const onEnd = () => { composing = false; };
    acts.current = { look: () => { person = true; look(); }, putAway: () => { away = key(); none(); } };
    const on: [EventTarget, string, EventListener, boolean?][] = [
      [ta, "pointerdown", onDown as EventListener], [window, "pointerup", onUp, true], [window, "pointercancel", onUp, true], [ta, "keydown", onKey as EventListener], [ta, "contextmenu", onMenu],
      [ta, "blur", onBlur as EventListener], [ta, "compositionstart", onStart], [ta, "compositionend", onEnd], [document, "selectionchange", onSelection],
    ];
    for (const [at, name, fn, first] of on) at.addEventListener(name, fn, first);
    return () => { window.clearTimeout(timer); for (const [at, name, fn, first] of on) at.removeEventListener(name, fn, first); };
  }, [taRef]);
  return { chosen, look: () => acts.current.look(), putAway: () => acts.current.putAway() };
}
