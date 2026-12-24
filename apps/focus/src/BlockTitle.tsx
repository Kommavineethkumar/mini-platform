// What the running block is about, over the dial. A block is often started in a hurry, as "Deep block": pressing its name turns
// it into a field, so it can be said, or put right, while the time goes on.
import { Icon } from "@mini/kit";
import { useLayoutEffect, useRef, useState } from "preact/hooks";
import { cleanTitle } from "./blockPlan";

export function BlockTitle(props: { title: string; disabled: boolean; /** Calls `done` once the new name is kept. */ onRename: (title: string, done: () => void) => void }) {
  const { title, disabled, onRename } = props;
  const [draft, setDraft] = useState<string>();
  const field = useRef<HTMLInputElement>(null), button = useRef<HTMLButtonElement>(null);
  const editing = draft !== undefined, was = useRef(false), toButton = useRef(false);
  useLayoutEffect(() => {
    if (was.current === editing) return;
    was.current = editing;
    if (editing) { field.current?.focus(); field.current?.select(); }
    // Enter and Escape leave the keyboard on the name; pressing something else keeps it there.
    else if (toButton.current) button.current?.focus();
  }, [editing]);
  const close = (stay: boolean) => { toButton.current = stay; setDraft(undefined); };
  const keep = (stay: boolean) => {
    const next = cleanTitle(field.current?.value ?? "");
    if (!next || next === title) { close(stay); return; }
    if (!disabled) onRename(next, () => close(stay));
  };
  if (editing) return <input ref={field} class="intent-field" aria-label="What this block is about" enterkeyhint="done" autocomplete="off" value={draft} readOnly={disabled}
    onInput={(e) => setDraft(e.currentTarget.value)}
    onFocusOut={() => keep(false)}
    onKeyDown={(e) => {
      if (e.isComposing || e.keyCode === 229) return;
      if (e.key === "Enter") { e.preventDefault(); if (!e.repeat) keep(true); }
      else if (e.key === "Escape") { e.preventDefault(); e.stopPropagation(); close(true); }
    }} />;
  const name = title || "Focus block";
  return <h2 class="intent"><button ref={button} type="button" class="intent-name" title="Change what this block is about" onClick={() => setDraft(title)}>
    <span class="intent-t">{name}<Icon name="edit" size={12} /></span>
  </button></h2>;
}
