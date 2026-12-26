// Parts that the draft (Debrief.tsx) and a shared handoff (Handoffs.tsx) are both drawn with.
import type { ComponentChildren } from "preact";
import { useRef, useState } from "preact/hooks";
import { Button } from "@mini/kit";

export function Group({ title, sub, none, children, flip, foot }: { /** Under the lines, also when there is none. */ foot?: ComponentChildren; title: ComponentChildren; sub?: string; none?: string | false; children?: ComponentChildren; /** Its place in a list whose rows are followed (useListMotion). */ flip?: string }) {
  return <div class="deb-group" data-flip-key={flip}><h3 class="deb-h">{title}</h3>{sub && <p class="sub">{sub}</p>}{none ? <p class="sub">{none}</p> : children}{foot}</div>;
}

/** One line of text in a box that grows, so a long line is read whole. Enter does not break the line. */
export function GrowField({ label, value, onInput, placeholder, onEnter, onEscape, onBlur }: { label: string; value: string; onInput: (t: string) => void; placeholder?: string; onEnter?: () => void; onEscape?: () => void; onBlur?: () => void }) {
  return (
    <div class="line-grow" data-text={`${value} `}>
      <textarea class="inp" rows={1} aria-label={label} value={value} placeholder={placeholder} onBlur={onBlur}
        onKeyDown={(e) => {
          if (e.isComposing || e.keyCode === 229) return;
          if (e.key === "Enter") { e.preventDefault(); if (!e.repeat) onEnter?.(); }
          if (e.key === "Escape" && onEscape) { e.preventDefault(); e.stopPropagation(); onEscape(); }
        }}
        onInput={(e) => onInput((e.target as HTMLTextAreaElement).value.replace(/\n+/g, " "))} />
    </div>
  );
}

const NEW = { summary: { add: "Add a line", placeholder: "What else happened?" }, questions: { add: "Add a question", placeholder: "What is still open?" }, tasks: { add: "Add a task", placeholder: "What is to be done?" } } as const;
/** Something the debrief did not say, written under its heading by hand. Enter adds it and is ready for the next; words left in the box are added too. */
export function AddLine({ group, onAdd }: { group: keyof typeof NEW; onAdd: (text: string) => void }) {
  const [text, setText] = useState<string | null>(null);
  const box = useRef<HTMLDivElement>(null), dropped = useRef(false);
  const { add, placeholder } = NEW[group];
  const open = () => { dropped.current = false; setText(""); requestAnimationFrame(() => box.current?.querySelector("textarea")?.focus()); };
  const keep = (): boolean => { if (!text?.trim()) return false; onAdd(text); return true; };
  return (
    <div ref={box} class="line-new">
      {text !== null && <div class="line-body"><GrowField label={add} placeholder={placeholder} value={text} onInput={setText}
        onEnter={() => { if (keep()) setText(""); }}
        onEscape={() => { dropped.current = true; setText(null); box.current?.querySelector("button")?.focus(); }}
        // The box goes and its line stands there instead, so a press on what is under it still lands.
        onBlur={() => { if (!dropped.current && keep()) setText(null); }} /></div>}
      <Button size="sm" kind="ghost" icon="plus" onClick={open}>{add}</Button>
    </div>
  );
}
