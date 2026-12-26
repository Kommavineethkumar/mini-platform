// AGT-09 · The card under a run that was stopped (by the person or a limit) or that holds paused: one head line, the one
// thing that may still go through, and one next step; what it finished, what it left and the sentence for each step the stop
// may have caught half way wait behind "More" (or "Details", on an older card). The words come from `haltedSummary`
// (halted.ts); the card only reports, and its buttons are the run's existing Retry, Continue, Resume, Hand back and Stop.
// Round two hundred and forty-five: in the thread (`masked`) and the run inspector (`NumbersMasked`), the step titles, the
// items and sub-tasks left and a stop's reason show a card or routing number masked (`shownMasked`); the run is unchanged.
import { Icon } from "@mini/kit";
import type { ComponentChildren } from "preact";
import { useContext } from "preact/hooks";
import type { Run } from "../core/types";
import { haltedSummary } from "./halted";
import { NumbersMasked, shownMasked } from "./numbersShown";

/**
 * How much of the card shows. `latest`: the chat's last run while nothing runs, with its one next step (`primary`) and the
 * rest behind "More". `older`: head line and lead, and the rest behind "Details". `full`: everything, as the run page shows it.
 */
export type HaltedView = "latest" | "older" | "full";

export function HaltedCard({ run, masked, view = "full", primary, actions }: {
  run: Run;
  masked?: boolean;
  view?: HaltedView;
  /** The card's one next step (Continue, Retry, Resume or Hand back). Only the `latest` view shows it outside the disclosure. */
  primary?: ComponentChildren;
  /** The other buttons: behind "More" on the `latest` card, behind "Details" on an `older` one. */
  actions?: ComponentChildren;
}) {
  const inMasked = useContext(NumbersMasked);
  const h = haltedSummary(run, 3, masked || inMasked ? shownMasked : undefined);
  if (!h) return null;
  const label = `halted-${run.id}`;
  const warning = h.warning && <p class="halted-line halted-warning"><span class="halted-warn-icon"><Icon name="warn" size={12} /></span>{h.warning}</p>;
  const buttons = (primary || actions) && <div class="halted-acts">{primary}{actions}</div>;
  const facts = (
    <>
      {run.status === "stopped" && h.why !== h.lead && <p class="halted-line muted halted-why">{h.why}</p>}
      <p class="halted-line">{h.where}{h.counts ? ` ${h.counts}` : ""}</p>
      {h.left.length > 0 && (
        <ul class="halted-left" aria-label="Left to do">
          {h.left.map((t, i) => <li key={i}>{t}</li>)}
          {h.more > 0 && <li class="muted">and {h.more} more</li>}
        </ul>
      )}
      {h.made && <p class="halted-line muted">{h.made}</p>}
      {h.unsure.map((u, i) => <p key={i} class="halted-line halted-unsure"><span class="halted-warn-icon"><Icon name="warn" size={12} /></span>{u}</p>)}
      {h.notRun.map((u, i) => <p key={i} class="halted-line muted halted-not-run">{u}</p>)}
    </>
  );
  return (
    <section class={`halted-card${h.unsure.length ? " unsure" : ""}${view === "older" ? " older" : ""}`} aria-labelledby={label}>
      <div class="halted-head">
        <span class="halted-icon"><Icon name={run.status === "stopped" ? "stop" : "pause"} size={14} /></span>
        <b id={label}>{h.title}</b>
        <span class="muted halted-lead">{h.lead}</span>
      </div>
      {warning}
      {view === "full" ? <>{facts}{buttons}</> : (
        <div class="halted-acts">
          {view === "latest" && primary}
          <details class="halted-more">
            <summary class="halted-toggle"><span class="halted-chev" aria-hidden="true"><Icon name="right" size={12} /></span>{view === "latest" ? "More" : "Details"}</summary>
            <div class="halted-more-body">
              {(actions || (view === "older" && primary)) && <div class="halted-acts">{view === "older" && primary}{actions}</div>}
              {facts}
            </div>
          </details>
        </div>
      )}
    </section>
  );
}
