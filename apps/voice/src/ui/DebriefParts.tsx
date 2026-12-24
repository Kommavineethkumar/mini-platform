// Parts that the draft (Debrief.tsx) and a shared handoff (Handoffs.tsx) are both drawn with.
import type { ComponentChildren } from "preact";

export function Group({ title, sub, none, children, flip }: { title: ComponentChildren; sub?: string; none?: string | false; children?: ComponentChildren; /** Its place in a list whose rows are followed (useListMotion). */ flip?: string }) {
  return <div class="deb-group" data-flip-key={flip}><h3 class="deb-h">{title}</h3>{sub && <p class="sub">{sub}</p>}{none ? <p class="sub">{none}</p> : children}</div>;
}

/** One line of text in a box that grows, so a long line is read whole. Enter does not break the line. */
export function GrowField({ label, value, onInput }: { label: string; value: string; onInput: (t: string) => void }) {
  return (
    <div class="line-grow" data-text={`${value} `}>
      <textarea class="inp" rows={1} aria-label={label} value={value}
        onKeyDown={(e) => { if (!e.isComposing && e.keyCode !== 229 && e.key === "Enter") e.preventDefault(); }}
        onInput={(e) => onInput((e.target as HTMLTextAreaElement).value.replace(/\n+/g, " "))} />
    </div>
  );
}
