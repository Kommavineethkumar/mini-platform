// Point it out (Labs): small chips above the parts that say how many are picked, out of how many fit, and how many carry a note.
import "./DesignPickSummary.css";

export function DesignPickSummary(props: { count: number; noted: number; limit: number }) {
  const { count, noted, limit } = props;
  const full = count >= limit;
  return (
    <ul class="dp-summary" aria-label="Parts summary">
      <li class="dp-summary-chip" data-tone={full ? "full" : undefined}>{full ? `${count} of ${limit} parts (full)` : `${count} of ${limit} ${limit === 1 ? "part" : "parts"}`}</li>
      <li class="dp-summary-chip" data-tone={count > 0 && noted === count ? "done" : undefined}>{noted === 0 ? "No notes yet" : `${noted} with a note`}</li>
    </ul>
  );
}
