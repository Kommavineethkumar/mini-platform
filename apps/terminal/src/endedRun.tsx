// A pane whose shell is gone says what was run in it last (lastRun.ts), and a press puts it at the prompt of a new shell there.
import { Button } from "@mini/kit";
import { mini } from "@mini/sdk";
import type { Rect } from "./layout";
import { type LastRun, runWords } from "./keptRun";
import type { LiveSession } from "./live";
import { putCommand } from "./setupsLab";

export function EndedRun({ run }: { run: LastRun }) {
  const words = runWords(run, Date.now());
  return (
    <span class="endrun" title={run.command}>
      The last command {words}{run.command && <>: <span class="endrun-cmd">{run.command}</span></>}
    </span>
  );
}

/**
 * At the foot of a pane whose shell has just ended (`exit`, or a crash): what was printed stays readable above it, and one press goes
 * on. A pane whose shell was gone when Terminal opened has a page of its own instead (App.tsx).
 */
export function EndedHere({ at, disabled, one, onStart, onClose }: { at: Rect | undefined; disabled: boolean; /** The pane is the whole tab. */ one: boolean; onStart(): void; onClose(): void }) {
  if (!at) return null;
  return (
    <section class="ended-here" aria-label="Session ended" style={{ left: `${at.x * 100}%`, width: `${at.w * 100}%`, bottom: `${(1 - at.y - at.h) * 100}%` }}>
      <div>
        <p role="status">This session has ended. Nothing typed here runs any more.</p>
        <Button size="sm" icon="refresh" disabled={disabled} onClick={onStart}>Start again here</Button>
        <Button size="sm" kind="ghost" onClick={onClose}>{one ? "Close tab" : "Close pane"}</Button>
      </div>
    </section>
  );
}

/** Never runs it: the person reads it and presses Enter. */
export async function putBack(session: () => LiveSession | undefined, command: string): Promise<void> {
  if (!(await putCommand(session, command, () => true)) && session()) mini.ui.toast(`This could not be put at the prompt: ${command.length > 120 ? `${command.slice(0, 119)}…` : command}`);
}
