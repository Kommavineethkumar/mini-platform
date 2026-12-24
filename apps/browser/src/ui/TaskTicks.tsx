// What a task will hold, as the steps to tick that it will be: in "Add as a task…" of a how-to guide and of a walkthrough's pages.
import type { ComponentChildren } from "preact";
import "./TaskTicks.css";

export function TaskTicks({ id, steps, none }: { id: string; steps: readonly ComponentChildren[]; none?: string }) {
  return (
    <div>
      <span class="lbl" id={id}>{steps.length === 1 ? "1 step to tick" : `${steps.length} steps to tick`}</span>
      {steps.length > 0
        ? <ul class="task-ticks" aria-labelledby={id}>{steps.map((s, i) => <li key={i}><span dir="auto">{s}</span></li>)}</ul>
        : none && <p class="gd-ask">{none}</p>}
    </div>
  );
}
