// The line under a box for a new task that says which due date its words were read as, and the way to keep the words instead.
import { useState } from "preact/hooks";
import { IconButton } from "@mini/kit";
import { dayString, dueInfo } from "./core";
import { readDue } from "./dayWords";
import type { DayRead } from "./dayWords";
import { shortDay } from "./plan";
import "./dueRead.css";

export interface DueReading {
  /** What Enter would make of `text` now: read again when it is sent, so a day that turned meanwhile counts. */
  of: (text: string) => DayRead | null;
  /** The words stay in this task's title. */
  keep: () => void;
  /** The next task starts afresh. */
  reset: () => void;
}
export function useDueRead(): DueReading {
  const [kept, setKept] = useState(false);
  return { of: (text) => (kept ? null : readDue(text)), keep: () => setKept(true), reset: () => setKept(false) };
}

export function DueRead({ read, onKeep }: { read: DayRead | null; onKeep: () => void }) {
  if (!read) return null;
  const today = dayString(new Date()), info = dueInfo(read.due, today);
  // "Due Fri" does not say which one; the day itself does. A label that is a date already says it.
  const day = shortDay(read.due), exact = info && !info.label.includes(day) ? `${info.label}, ${day}` : info?.label;
  return (
    <div class="due-read" aria-live="polite">
      <span class={`due ${info?.tone ?? ""}`}>{exact}</span>
      <IconButton icon="x" size={12} label="No due date, keep the words in the title" onClick={(e) => {
        const box = e.currentTarget instanceof Element ? e.currentTarget.closest(".quick, .panel-add")?.querySelector("input") : null;
        onKeep();
        box?.focus();
      }} />
    </div>
  );
}
