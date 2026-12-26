// A task renamed where it stands: F2 on the card that has the keyboard, or "Rename" in its menu. Enter or a press elsewhere keeps
// the new name, Escape leaves the old one, and Undo takes it back. The box lies over the title, so the board does not move.
import { createContext } from "preact";
import { useContext, useLayoutEffect, useRef, useState } from "preact/hooks";
import type { Task } from "./core";
import "./renameCard.css";

export interface Renaming { id: string | null; keep: (t: Task, title: string) => void; close: (t: Task, byKey: boolean) => void }
export const RenameBy = createContext<Renaming>({ id: null, keep: () => {}, close: () => {} });

/** Pasted line breaks become spaces: a title is one line of text, however many it is drawn on. */
const oneLine = (text: string): string => text.replace(/\s*[\r\n]+\s*/g, " ");

export function RenameBox({ task }: { task: Task }) {
  const by = useContext(RenameBy);
  return by.id === task.id ? <Box task={task} by={by} /> : null;
}

function Box({ task, by }: { task: Task; by: Renaming }) {
  const [text, setText] = useState(task.title);
  const box = useRef<HTMLTextAreaElement>(null), over = useRef(false);
  // At the end, not all of it selected: most new names are the old one with a word changed, and Mini offers its tools beside selected words.
  useLayoutEffect(() => { const el = box.current; el?.focus({ preventScroll: true }); el?.setSelectionRange(el.value.length, el.value.length); }, []);
  useLayoutEffect(() => { const el = box.current; if (el) { el.style.height = "auto"; el.style.height = `${el.scrollHeight + 2}px`; } }, [text]);
  const end = (keep: boolean, byKey: boolean) => {
    if (over.current) return;
    over.current = true;
    const title = text.trim();
    by.close(task, byKey);
    if (keep && title && title !== task.title) by.keep(task, title);
  };
  return (
    <textarea ref={box} class="t-rename" aria-label={`New name for ${task.title}`} rows={1} maxLength={200} value={text}
      onInput={(e) => setText(oneLine(e.currentTarget.value))} onBlur={() => end(true, false)}
      onKeyDown={(e) => {
        if (e.isComposing) return;
        if (e.key === "Enter") { e.preventDefault(); end(true, true); }
        else if (e.key === "Escape") { e.preventDefault(); e.stopPropagation(); end(false, true); }
      }} />
  );
}
