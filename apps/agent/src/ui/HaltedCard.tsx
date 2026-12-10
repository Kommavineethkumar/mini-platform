// AGT-09 · The "Halted safely" card under a run that was stopped (by the person or a limit) or that holds paused: what it
// finished, what it left, and anything the stop may have caught half way. The words come from `haltedSummary` (halted.ts);
// the card only reports, and its buttons are the run's existing Retry, Continue, Resume, Hand back and Stop.
import { Icon } from "@mini/kit";
import type { ComponentChildren } from "preact";
import type { Run } from "../core/types";
import { haltedSummary } from "./halted";

export function HaltedCard({ run, actions }: { run: Run; actions?: ComponentChildren }) {
  const h = haltedSummary(run);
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
          {h.left.map((t) => <li key={t}>{t}</li>)}
          {h.more > 0 && <li class="muted">and {h.more} more</li>}
        </ul>
      )}
      {h.made && <p class="halted-line muted">{h.made}</p>}
      {h.unsure.map((u) => <p key={u} class="halted-line halted-unsure"><Icon name="warn" size={12} />{u}</p>)}
      {actions && <div class="halted-acts">{actions}</div>}
    </section>
  );
}
