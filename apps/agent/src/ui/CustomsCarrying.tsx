// Customs (labs, moonshots.html#customs): the run page's "It carries" panel, the hub's "This run is carrying". For a run
// that started in a Room, it says what the run was given by where each thing is kept (that Room, no room, brought in by
// the person from another Room) and what stayed at the border, from the counts the loop kept (`Run.carrying`,
// core/customs-carried.ts) and the run's own stops. Counts only, never content. It only shows: no press, nothing changes.
// A run with no Room (the lab off) has no record and shows nothing.
import { carryingLines, cleanCarrying } from "../core/customs-carried";
import type { Run } from "../core/types";

export function CustomsCarrying({ run }: { run: Pick<Run, "carrying" | "steps"> }) {
  const carrying = cleanCarrying(run.carrying);
  if (!carrying) return null;
  const { lead, lines } = carryingLines(carrying, run.steps.flatMap((s) => (s.customs ? [s.customs] : [])));
  return (
    <section class="customs-carrying" aria-label="It carries" style={{ display: "flex", flexDirection: "column", gap: "var(--sp-15)" }}>
      <div class="cap">It carries</div>
      <div class="muted" style={{ fontSize: "var(--fs-sm)", lineHeight: 1.5 }}>{lead}</div>
      <ul style={{ margin: 0, padding: 0, listStyle: "none", display: "flex", flexDirection: "column", gap: "var(--sp-1)", fontSize: "var(--fs-sm)", lineHeight: 1.45 }}>
        {lines.map((l) => <li data-kind={l.kind} class={l.kind === "kept" || l.kind === "brought" ? undefined : "muted"}>{l.text}</li>)}
      </ul>
      <div class="muted" style={{ fontSize: "var(--fs-meta)" }}>What it read is counted as the run started. Only counts are shown, never what another room keeps.</div>
    </section>
  );
}
