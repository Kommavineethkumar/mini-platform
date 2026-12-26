// The line of one day (dayLines.ts), where the day is headed: a press turns it into a field in place, Enter or leaving it keeps what is
// there, and Escape puts back what was.
import { Icon } from "@mini/kit";
import { useEffect, useRef, useState } from "preact/hooks";
import { LINE_MAX } from "./dayLines";

const LONG: Intl.DateTimeFormatOptions = { weekday: "long", month: "long", day: "numeric" };

export function DayLine({ day, words, tabIndex, late = false, onKeep }: {
  day: number;
  /** Empty when the day has none. */
  words: string;
  tabIndex?: number | undefined;
  /** In the second half of the row: the field grows back over the days before it, not out of the window. */
  late?: boolean;
  onKeep: (words: string) => void;
}) {
  const [draft, setDraft] = useState<string | null>(null);
  const field = useRef<HTMLInputElement>(null), button = useRef<HTMLButtonElement>(null), back = useRef(false), closed = useRef(true);
  const open = draft !== null, said = new Date(day).toLocaleDateString(undefined, LONG);
  useEffect(() => {
    if (open) { field.current?.focus(); field.current?.select(); } else if (back.current) { back.current = false; button.current?.focus(); }
  }, [open]);
  /** `keys`: it was closed from the keyboard, which goes on from the day it was at. */
  const close = (keep: boolean, keys: boolean): void => {
    // A field that goes away can say that it lost the focus, after Escape as well.
    if (draft === null || closed.current) return;
    closed.current = true;
    back.current = keys;
    setDraft(null);
    if (keep && draft.trim() !== words) onKeep(draft);
  };
  if (open) return (
    <span class={`day-line-edit${late ? " late" : ""}`}>
      <input ref={field} type="text" value={draft} maxLength={LINE_MAX} aria-label={`Line for ${said}`} placeholder="What is this day for?" autocomplete="off" enterkeyhint="done"
        onInput={(e) => setDraft(e.currentTarget.value)} onBlur={() => close(true, false)}
        onKeyDown={(e) => {
          // The arrows and the letters belong to the field while it is open, not to the days.
          e.stopPropagation();
          if (e.isComposing || (e.key !== "Enter" && e.key !== "Escape")) return;
          e.preventDefault();
          close(e.key === "Enter", true);
        }} />
    </span>
  );
  return (
    <button type="button" ref={button} class={`day-line${words ? "" : " none"}`} tabIndex={tabIndex} title={words || `Add a line for ${said}`}
      aria-label={words ? `Line for ${said}: ${words}. Change it` : `Add a line for ${said}`} onClick={() => { closed.current = false; setDraft(words); }}>
      {words ? <span class="t">{words}</span> : <><Icon name="plus" size={12} /><span class="t">Add a line</span></>}
    </button>
  );
}
