// The line under a box for a new task that says which due date its words were read as, and the way to keep the words instead.
import { useRef, useState } from "preact/hooks";
import { IconButton } from "@mini/kit";
import { dayString, dueInfo } from "./core";
import { readDue } from "./dayWords";
import type { DayRead } from "./dayWords";
import { shortDay } from "./plan";
import "./dueRead.css";

export interface DueReading {
  /** What Enter would make of `text` now: read again when it is sent, so a day that turned meanwhile counts. */
  of: (text: string) => DayRead | null;
  keep: (words: string) => void;
  /** The next task starts afresh. */
  reset: () => void;
}
export function useDueRead(): DueReading {
  // The words the person asked to keep. Other words typed after that are read again.
  const [kept, setKept] = useState("");
  const now = useRef(kept);
  now.current = kept;
  return {
    of: (text) => { const r = readDue(text); return r && r.words.toLowerCase() !== now.current ? r : null; },
    keep: (words) => { now.current = words.toLowerCase(); setKept(now.current); },
    reset: () => { now.current = ""; setKept(""); },
  };
}

export function DueRead({ read, onKeep }: { read: DayRead | null; onKeep: (words: string) => void }) {
  if (!read) return null;
  const today = dayString(new Date()), info = dueInfo(read.due, today);
  // "Due Fri" does not say which one; the day itself does. A label that is a date already says it.
  const day = shortDay(read.due), exact = info && !info.label.includes(day) ? `${info.label}, ${day}` : info?.label;
  return (
    <div class="due-read" aria-live="polite">
      <span class={`due ${info?.tone ?? ""}`}>{exact}</span>
      <IconButton icon="x" size={12} label={`No due date, keep “${read.words}” in the title`} onClick={(e) => {
        const box = e.currentTarget instanceof Element ? e.currentTarget.closest(".quick, .panel-add")?.querySelector("input") : null;
        onKeep(read.words);
        box?.focus();
      }} />
    </div>
  );
}
