// "Make a runbook from commands", and "Add commands you ran" to one that is being written: what this terminal ran, to tick, and then the
// dialog of the runbook with those as its steps
// (RunbookDialog.tsx), where the words are written and the check for secrets is. Nothing leaves this device here.
import { Button, Checkbox, Dialog } from "@mini/kit";
import { useState } from "preact/hooks";
import { endingLine, failed, inRunOrder, shortCommand, untoldReason, type CmdEntry } from "./cmdLog";
import { STEPS_MAX, command, likelySteps } from "./runbook";
import { useNow } from "./SharedPanel";
import { since } from "./SidePanel";
import "./teamShare.css";

export function RunbookPick(p: {
  /** Oldest first, as they were when this opened. */
  entries: readonly CmdEntry[];
  /** Steps that are written already, in the runbook these are added to. */
  steps?: number | undefined;
  /** Labs, Cover secrets on screen: how a command is shown here. */
  cover?: ((text: string) => string) | undefined;
  /** In the order they ran. */
  onPick(commands: string[]): void;
  onClose(): void;
}) {
  const now = useNow();
  const [ticked, setTicked] = useState<ReadonlySet<number>>(() => likelySteps(p.entries));
  const n = ticked.size, over = n + (p.steps ?? 0) - STEPS_MAX;
  const toggle = (e: CmdEntry) => { const next = new Set(ticked); if (!next.delete(e.n)) next.add(e.n); setTicked(next); };
  const row = (e: CmdEntry) => {
    const text = command(e.command ?? ""), shown = p.cover ? p.cover(text) : text, when = e.endedAt ?? e.startedAt;
    return (
      <Checkbox checked={ticked.has(e.n)} disabled={!text} onChange={() => toggle(e)}
        label={text ? <code title={shown}>{shown}</code> : shortCommand(e)}
        sub={text ? <><span data-failed={failed(e) ? "" : undefined}>{endingLine(e, now)}</span>{!e.running && when !== null && ` · ${since(when, now)}`}</> : untoldReason(e)} />
    );
  };
  return (
    <Dialog width={560} onClose={p.onClose} title={p.steps === undefined ? "Make a runbook from commands" : "Add commands you ran"}
      sub="Tick the ones that did the job. They become steps, in the order you ran them, without what they printed. Nothing is shared yet."
      footer={<>
        {n > 0 && over > 0 && <span class="sharehint" role="alert">A runbook holds {STEPS_MAX} steps. Take {Math.min(over, n)} out.</span>}
        <Button onClick={p.onClose}>Cancel</Button>
        <Button kind="primary" disabled={!n || over > 0} onClick={() => p.onPick(inRunOrder(p.entries, ticked))}>{n ? `Continue with ${n} ${n === 1 ? "command" : "commands"}` : "Continue"}</Button>
      </>}>
      <ul class="bookpick" aria-label="Commands, newest first">{[...p.entries].reverse().map((e) => <li key={e.n}>{row(e)}</li>)}</ul>
    </Dialog>
  );
}
