// What a finished run leaves under the script: how long it took, anything it printed, and its value.
import { Icon } from "@mini/kit";
import type { Outcome, Session } from "../core/session";
import { preview } from "../core/views";
import type { Inspect } from "./BasicViews";
import { ValuePeek } from "./ValuePeek";

interface Props { outcome: Outcome; value: unknown; /** Print: show the whole value, not one line. */ full: boolean; session: Session; onInspect: Inspect; /** A result like it was here a moment ago (useResultRoom). */ again?: boolean }

export function ResultStrip({ outcome, value, full, session, onInspect, again }: Props) {
  return (
    <div class="mo-result">
      <p role="status" class="mo-done"><Icon name="check" size={14} /> Done in {Math.round(outcome.ms)} ms.</p>
      {outcome.printed.length > 0 && <pre class="mo-printed" aria-label="Printed">{outcome.printed.join("\n")}</pre>}
      {value !== undefined && (full
        ? <pre class="mo-printed" aria-label="Result">{preview(value, 2000)}</pre>
        : <ValuePeek value={value} session={session} onInspect={onInspect} again={again} />)}
    </div>
  );
}
