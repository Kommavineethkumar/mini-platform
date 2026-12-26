// How something that works by itself stands, as one small mark at the end of its row (state/agentRow.ts `RunPhase`): a turning ring
// while it goes, a raised hand while it waits on the person, a warning sign when it stopped before it was done. The three differ in
// shape, so they are told apart without colour and with motion turned off. It is for the eye: the row's own name says the same in words.
import { Icon, Spinner } from "@mini/kit";
import type { RunPhase } from "../../state/agentRow";

/** The phase in words, for a row's spoken name. */
export const PHASE_WORDS: Record<RunPhase, string> = { working: "working", needs: "needs you", stopped: "stopped" };

export function RunMark({ phase, agent = true }: { phase: RunPhase; /** Its ring takes the Agent's colour; else the sidebar's quiet ink. */ agent?: boolean }) {
  return (
    <span class="sb-run" data-run={phase} aria-hidden="true">
      {phase === "working" ? <Spinner size={11} label="" color={agent ? "var(--agent)" : "var(--sb-label2)"} /> : <Icon name={phase === "needs" ? "hand" : "warn"} size={13} />}
    </span>
  );
}
