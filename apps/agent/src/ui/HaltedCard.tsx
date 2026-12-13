// AGT-09 · The "Halted safely" card under a run that was stopped (by the person or a limit) or that holds paused: what it
// finished, what it left, and anything the stop may have caught half way. The words come from `haltedSummary` (halted.ts);
// the card only reports, and its buttons are the run's existing Retry, Continue, Resume, Hand back and Stop.
// Round two hundred and forty-five: in the thread (`masked`) and the run inspector (`NumbersMasked`), the step titles, the
// items and sub-tasks left and a stop's reason show a card or routing number masked (`shownMasked`); the run is unchanged.
import { Icon } from "@mini/kit";
import type { ComponentChildren } from "preact";
import { useContext } from "preact/hooks";
import type { Run } from "../core/types";
import { haltedSummary } from "./halted";
import { NumbersMasked, shownMasked } from "./numbersShown";

export function HaltedCard({ run, actions, masked }: { run: Run; actions?: ComponentChildren; masked?: boolean }) {
  const inMasked = useContext(NumbersMasked);
  const h = haltedSummary(run, 3, masked || inMasked ? shownMasked : undefined);
  if (!h) return null;
  const label = `halted-${run.id}`;
  return (
    <section class={`halted-card${h.unsure.length ? " unsure" : ""}`} aria-labelledby={label}>
      <div class="halted-head">
        <Icon name={run.status === "stopped" ? "stop" : "pause"} size={13} />
        <b id={label}>{h.title}</b>
        <span class="muted halted-why">{h.why}</span>
      </div>
      <p class="halted-line">{h.where}{h.counts ? ` ${h.counts}` : ""}</p>
      {h.left.length > 0 && (
        <ul class="halted-left" aria-label="Left to do">
          {h.left.map((t, i) => <li key={i}>{t}</li>)}
          {h.more > 0 && <li class="muted">and {h.more} more</li>}
        </ul>
      )}
      {h.made && <p class="halted-line muted">{h.made}</p>}
      {h.unsure.map((u, i) => <p key={i} class="halted-line halted-unsure"><Icon name="warn" size={12} />{u}</p>)}
      {actions && <div class="halted-acts">{actions}</div>}
    </section>
  );
}
