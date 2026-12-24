// The intention, with the person's open Board tasks offered under it. A plain text field first: nothing is chosen until an
// arrow key moves to a task, so typing, Return and Tab do what they always did, and with no tasks to offer it is only the field.
// Picking a task fills in its words and nothing else: Board is not changed.
import { formatShortcut } from "@mini/kit";
import { useState } from "preact/hooks";
import { dueWords, matchTasks } from "./planning";
import type { BoardTask } from "./read";
import "./day.css";

const LIST = "intention-tasks";

export function IntentionField({ value, onInput, tasks, today }: { value: string; onInput: (value: string) => void; tasks: BoardTask[]; today: string }) {
  // The words the list is open for, so words that come from somewhere else (a chip, the Backlog) never open it.
  const [openFor, setOpenFor] = useState<string | null>(null);
  const [active, setActive] = useState(-1);
  const options = openFor === value ? matchTasks(tasks, value) : [];
  const open = options.length > 0, at = Math.min(active, options.length - 1);
  const show = (words: string | null) => { setOpenFor(words); setActive(-1); };
  const pick = (task: BoardTask) => { onInput(task.title); show(null); };
  const onKeyDown = (e: KeyboardEvent) => {
    if (e.isComposing) return;
    if (e.key === "ArrowDown" || (e.key === "ArrowUp" && open)) {
      if (!open) { if (matchTasks(tasks, value).length) { e.preventDefault(); setOpenFor(value); setActive(0); } return; }
      e.preventDefault();
      // One place past the last task is the field itself, so the arrows go round through what was typed.
      const places = options.length + 1;
      setActive(((at + 1 + (e.key === "ArrowDown" ? 1 : places - 1)) % places) - 1);
    } else if (e.key === "Enter") {
      const task = open ? options[at] : undefined;
      if (task) { e.preventDefault(); pick(task); }
    } else if (e.key === "Escape" && open) { e.preventDefault(); e.stopPropagation(); show(null); }
  };
  const combobox = tasks.length > 0 ? {
    role: "combobox" as const, autoComplete: "off", "aria-autocomplete": "list" as const, "aria-expanded": open, "aria-controls": open ? LIST : undefined,
    "aria-activedescendant": open && at >= 0 ? `${LIST}-${at}` : undefined,
  } : {};
  return <div class="intent-field">
    <label>What will you do?<input id="intention" title={`Shortcut: ${formatShortcut("Mod+Shift+K")}`} aria-keyshortcuts="Control+Shift+K Meta+Shift+K" required value={value} {...combobox}
      onInput={(e) => { const words = e.currentTarget.value; onInput(words); show(words); }}
      onFocus={() => { if (!value) show(""); }} onBlur={() => show(null)} onKeyDown={onKeyDown}/></label>
    {open && <div class="intent-tasks">
      <p class="intent-tasks-h" aria-hidden="true">Your open tasks in Board</p>
      <div id={LIST} role="listbox" aria-label="Your open tasks in Board">
        {options.map((task, i) => <div key={task.title} class="intent-task" id={`${LIST}-${i}`} role="option" tabIndex={-1} aria-selected={i === at}
          onMouseDown={(e) => { e.preventDefault(); if (e.button === 0) pick(task); }}>
          <span class="intent-task-t">{task.title}</span>{task.due && <span class="intent-task-d">{dueWords(task.due, today)}</span>}
        </div>)}
      </div>
    </div>}
  </div>;
}
