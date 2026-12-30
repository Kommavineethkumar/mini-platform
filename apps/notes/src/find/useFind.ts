// "Find and replace in a note" (labs, `labsFindInNote`): opening the bar, from ⌘F (Ctrl+F elsewhere) or the note's More menu.
// With the switch off, or with no note's own text on show, it listens to nothing and the keys do what they always did.
import { useEffect, useRef, useState } from "preact/hooks";
import { isApplePlatform } from "@mini/kit";
import type { Ref } from "../ui/types";
import { seedFrom } from "./matches";

/** The platform's own find keys: on a Mac Ctrl+F moves the caret, and still does. */
export const findKey = (e: KeyboardEvent, key: "f" | "g"): boolean =>
  (isApplePlatform() ? e.metaKey && !e.ctrlKey : e.ctrlKey && !e.metaKey) && !e.altKey && (key === "g" || !e.shiftKey) && e.key.toLowerCase() === key;

/** What was looked for last, kept while the app is open. */
export interface Asked { query: string; insert: string; matchCase: boolean; replacing: boolean;
  /** `query` was typed before the bar was there to take it: the caret goes after it, and the next letter goes on from it. */
  early?: boolean;
  /** Enter pressed that early: how many matches to go on, back for Shift+Enter. */
  steps?: number }

export interface Find {
  /** Counts up each time the bar is asked for; 0 while it is closed. */
  open: number;
  last: Asked;
  start: () => void;
  close: () => void;
  /** The bar is there and has the keyboard. */
  arrived: () => void;
}

/** The bar's code is read when it is first asked for. If it has not come by then, typing goes into the note again. */
const COMES_MS = 3000;

export function useFind({ on, visit, taRef, previewRef }: {
  on: boolean;
  /** Changes when another note is shown: the bar was for the one before. */
  visit: number;
  taRef: Ref<HTMLTextAreaElement | null>; previewRef: Ref<HTMLElement | null>;
}): Find | null {
  const [open, setOpen] = useState({ visit, times: 0 });
  const last = useRef<Asked>({ query: "", insert: "", matchCase: false, replacing: false }).current;
  // What is typed between the key and the bar is meant for the bar. It went into the note, over the words that were chosen.
  const waits = useRef<(() => void) | null>(null);
  const arrived = () => { waits.current?.(); waits.current = null; };
  const hold = () => {
    if (waits.current || document.querySelector(".find-bar")) return;
    last.early = false; last.steps = 0;
    const take = (e: KeyboardEvent) => {
      if (e.isComposing || e.metaKey || e.ctrlKey || e.altKey) return;
      if (e.key.length === 1) { last.query = (last.early ? last.query : "") + e.key; last.early = true; }
      else if (e.key === "Backspace" && last.early) last.query = last.query.slice(0, -1);
      else if (e.key === "Escape") { arrived(); setOpen((o) => ({ ...o, times: 0 })); }
      else if (e.key === "Enter") last.steps = (last.steps ?? 0) + (e.shiftKey ? -1 : 1);
      else return;
      e.preventDefault(); e.stopPropagation();
    };
    const timer = setTimeout(arrived, COMES_MS);
    window.addEventListener("keydown", take, true);
    waits.current = () => { clearTimeout(timer); window.removeEventListener("keydown", take, true); };
  };
  useEffect(() => arrived, []);
  const start = () => {
    const ta = taRef.current, picked = window.getSelection();
    const chosen = ta ? ta.value.slice(ta.selectionStart, ta.selectionEnd)
      : picked && previewRef.current?.contains(picked.anchorNode) ? picked.toString() : "";
    last.query = seedFrom(chosen) || last.query;
    hold();
    setOpen((o) => ({ visit, times: o.times + 1 }));
  };
  const live = useRef(start); live.current = start;
  useEffect(() => {
    if (!on) { setOpen((o) => (o.times ? { ...o, times: 0 } : o)); return; }
    const onKey = (e: KeyboardEvent) => {
      if (e.defaultPrevented || !findKey(e, "f") || document.querySelector('[role="dialog"],[role="alertdialog"]')) return;
      e.preventDefault();
      live.current();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [on]);
  return on ? { open: open.visit === visit ? open.times : 0, last, start, arrived, close: () => setOpen({ visit, times: 0 }) } : null;
}
