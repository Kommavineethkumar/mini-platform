// Customs (labs, moonshots.html#customs): the run page's "It carries" panel, the hub's "This run is carrying". For a run
// that started in a Room, it says what the run was given by where each thing is kept (that Room, no room, brought in by
// the person from another Room) and what stayed at the border, from the counts the loop kept (`Run.carrying`,
// core/customs-carried.ts) and the run's own stops. Counts only, never content. It only shows: no press, nothing changes.
// A run with no Room (the lab off) has no record and shows nothing.
import { LinkButton } from "@mini/kit";
import { arrivalLine, type Arrival } from "../core/customs-arrival";
import { carryingLines, carryingNotice, cleanCarrying } from "../core/customs-carried";
import type { Run } from "../core/types";

const stopsOf = (run: Pick<Run, "steps">): unknown[] => run.steps.flatMap((s) => (s.customs ? [s.customs] : []));

export function CustomsCarrying({ run }: { run: Pick<Run, "carrying" | "steps"> }) {
  const carrying = cleanCarrying(run.carrying);
  if (!carrying) return null;
  const { lead, lines } = carryingLines(carrying, stopsOf(run));
  return (
    <section class="customs-carrying" aria-label="It carries" style={{ display: "flex", flexDirection: "column", gap: "var(--sp-15)" }}>
      <div class="cap">It carries</div>
      <div class="muted" style={{ fontSize: "var(--fs-sm)", lineHeight: "var(--lh)" }}>{lead}</div>
      <ul style={{ margin: 0, padding: 0, listStyle: "none", display: "flex", flexDirection: "column", gap: "var(--sp-1)", fontSize: "var(--fs-sm)", lineHeight: "var(--lh)" }}>
        {lines.map((l) => <li data-kind={l.kind} class={l.kind === "kept" || l.kind === "brought" || l.kind === "crossed" ? undefined : "muted"}>{l.text}</li>)}
      </ul>
      <div class="muted" style={{ fontSize: "var(--fs-meta)" }}>What it was given is counted as the run started, and what its tools return as it works. Only counts are shown, never what another room keeps.</div>
    </section>
  );
}

/**
 * Round thirty-two: the same record as one notice in the chat, beside the composer, for the chat's latest run. It grows as
 * the run's tools return, and shows only when it matters (`carryingNotice`: a real Room, something kept out, a crossing or
 * something brought in); the run page's panel always has the full record. Its one press, "Details", opens that page.
 */
export function CustomsCarryingLine({ run, onOpen }: { run: Pick<Run, "carrying" | "steps" | "status">; onOpen?: () => void }) {
  const carrying = cleanCarrying(run.carrying);
  if (!carrying) return null;
  const line = carryingNotice(carrying, stopsOf(run), run.status !== "running");
  if (!line) return null;
  return (
    <div class="customs-carrying-line muted" data-customs-carrying="" style={{ display: "flex", flexWrap: "wrap", alignItems: "baseline", gap: "var(--sp-2)", padding: "var(--sp-1) var(--sp-3)", fontSize: "var(--fs-meta)", lineHeight: "var(--lh)" }}>
      <span>{line}</span>
      {onOpen && <LinkButton tone="muted" label="Details of what this run used" onClick={onOpen}>Details</LinkButton>}
    </div>
  );
}

/**
 * Round fifty-nine: over a new chat that came across the wall, where it came from and that only the question crossed (or,
 * started fresh, nothing at all). It only shows; the question is in the message box, unsent, for the person to read.
 */
export function CustomsArrivalLine({ arrival }: { arrival: Arrival }) {
  return (
    <div class="customs-arrival-line muted" role="status" data-customs-arrival="" style={{ padding: "var(--sp-1) var(--sp-3)", fontSize: "var(--fs-meta)", lineHeight: "var(--lh)" }}>
      {arrivalLine(arrival)}
    </div>
  );
}
