// A pane whose shell is gone says what was run in it last (lastRun.ts), and a press puts it at the prompt of a new shell there.
import { mini } from "@mini/sdk";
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

/** Never runs it: the person reads it and presses Enter. */
export async function putBack(session: () => LiveSession | undefined, command: string): Promise<void> {
  if (!(await putCommand(session, command, () => true)) && session()) mini.ui.toast(`This could not be put at the prompt: ${command.length > 120 ? `${command.slice(0, 119)}…` : command}`);
}
