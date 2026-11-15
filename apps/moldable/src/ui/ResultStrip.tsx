// What a finished run leaves under the script: how long it took, anything it printed, and its value.
import { Icon } from "@mini/kit";
import type { Outcome } from "../core/session";
import { preview } from "../core/views";

interface Props { outcome: Outcome; value: unknown; /** Print: show the whole value, not one line. */ full: boolean; onInspect(value: unknown): void }

export function ResultStrip({ outcome, value, full, onInspect }: Props) {
  return (
    <div class="mo-result">
      <p role="status" class="mo-done"><Icon name="check" size={14} /> Done in {Math.round(outcome.ms)} ms.</p>
      {outcome.printed.length > 0 && <pre class="mo-printed" aria-label="Printed">{outcome.printed.join("\n")}</pre>}
      {value !== undefined && (full
        ? <pre class="mo-printed" aria-label="Result">{preview(value, 2000)}</pre>
        : <button type="button" class="mo-value" onClick={() => onInspect(value)}>{preview(value, 100)}</button>)}
    </div>
  );
}
