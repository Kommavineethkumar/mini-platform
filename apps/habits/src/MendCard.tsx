// A run that ended on one missed day, asked about once while it is fresh: a tick that was forgotten, or a day off, brings it back.
import { Button, IconButton, KindTile } from "@mini/kit";
import { longDate, parseDate } from "./days";
import { habitPicture } from "./habitPicture";
import type { Mend } from "./worker";

export type OnMend = (m: Mend, how: "done" | "skipped" | "letgo") => void;

export function MendCard({ mends, today, onMend }: { mends: readonly Mend[]; today: number; onMend: OnMend }) {
  const [m, ...others] = mends;
  if (!m) return null;
  const at = parseDate(m.date) ?? today, day = at === today - 1 ? "yesterday" : `on ${longDate(at, today)}`;
  return (
    <section class="card mend" aria-label={`The run of ${m.name}`}>
      <KindTile {...habitPicture(m.name)} />
      <div class="mend-text">
        <p class="mend-title num">{m.name} was at {m.run.text}</p>
        <p class="muted">It was not ticked {day}. Did you do it?{others.length > 0 && ` ${others.length} more after this.`}</p>
        <span class="mend-acts">
          <Button size="sm" onClick={() => onMend(m, "done")}>I did it</Button>
          <Button size="sm" onClick={() => onMend(m, "skipped")}>It was a day off</Button>
        </span>
      </div>
      <IconButton icon="x" label={`Let the run of ${m.name} go`} onClick={() => onMend(m, "letgo")} />
    </section>
  );
}
