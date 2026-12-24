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
export interface Asked { query: string; insert: string; matchCase: boolean; replacing: boolean }

export interface Find {
  /** Counts up each time the bar is asked for; 0 while it is closed. */
  open: number;
  last: Asked;
  start: () => void;
  close: () => void;
}

export function useFind({ on, visit, taRef, previewRef }: {
  on: boolean;
  /** Changes when another note is shown: the bar was for the one before. */
  visit: number;
  taRef: Ref<HTMLTextAreaElement | null>; previewRef: Ref<HTMLElement | null>;
}): Find | null {
  const [open, setOpen] = useState({ visit, times: 0 });
  const last = useRef<Asked>({ query: "", insert: "", matchCase: false, replacing: false }).current;
  const start = () => {
    const ta = taRef.current, picked = window.getSelection();
    const chosen = ta ? ta.value.slice(ta.selectionStart, ta.selectionEnd)
      : picked && previewRef.current?.contains(picked.anchorNode) ? picked.toString() : "";
    last.query = seedFrom(chosen) || last.query;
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
  return on ? { open: open.visit === visit ? open.times : 0, last, start, close: () => setOpen({ visit, times: 0 }) } : null;
}
