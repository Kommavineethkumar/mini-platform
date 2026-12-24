// Parts that the draft (Debrief.tsx) and a shared handoff (Handoffs.tsx) are both drawn with.
import type { ComponentChildren, Ref } from "preact";

export function Group({ title, sub, none, children, flip }: { title: ComponentChildren; sub?: string; none?: string | false; children?: ComponentChildren; /** Its place in a list whose rows are followed (useListMotion). */ flip?: string }) {
  return <div class="deb-group" data-flip-key={flip}><h3 class="deb-h">{title}</h3>{sub && <p class="sub">{sub}</p>}{none ? <p class="sub">{none}</p> : children}</div>;
}

/** One line of text in a box that grows, so a long line is read whole. Enter does not break the line. */
export function GrowField({ label, value, onInput, onEnter, onEscape, placeholder, max, fieldRef, describedBy }: { label: string; value: string; onInput: (t: string) => void; onEnter?: () => void; onEscape?: () => void; placeholder?: string; max?: number; fieldRef?: Ref<HTMLTextAreaElement>; describedBy?: string }) {
  return (
    <div class="line-grow" data-text={`${value} `}>
      <textarea ref={fieldRef} class="inp" rows={1} aria-label={label} aria-describedby={describedBy} value={value} placeholder={placeholder} maxLength={max}
        onKeyDown={(e) => {
          if (e.isComposing || e.keyCode === 229) return;
          if (e.key === "Enter") { e.preventDefault(); if (!e.repeat) onEnter?.(); }
          if (e.key === "Escape" && onEscape) { e.preventDefault(); e.stopPropagation(); onEscape(); }
        }}
        onInput={(e) => onInput((e.target as HTMLTextAreaElement).value.replace(/\n+/g, " "))} />
    </div>
  );
}
