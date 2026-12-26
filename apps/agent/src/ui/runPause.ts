// Pausing the run you are watching, from the chat itself: one row of the header's More menu and one command in the
// command bar, both driven by this answer so they always say the same thing. The pause machinery is the controller's
// (`requestPause`, `requestResume`); this only decides whether the open chat's run can be paused from here, and which
// of the three words fits right now.
import type { Controller } from "./controller";
import type { UiState } from "./uiState";

export interface RunPauseState {
  /** `pause` starts one, `cancel` takes back a pause the run has not reached yet, `resume` lets a held run go on. */
  kind: "pause" | "cancel" | "resume";
  /** The run the pick is for, read at the moment of picking so a later run is never touched by an old pick. */
  runId: string;
  /** The conversation that run belongs to. */
  conversationId: string;
}

/**
 * What pausing offers for the open chat, or undefined when it offers nothing: no run going in this view, a run still
 * waiting for a free slot (nothing to pause yet), a bot's chat (its work is steered from its own page), or a run the person
 * took over (that one is already held, and "Hand back" is its way on).
 */
export function runPauseState(s: Pick<UiState, "session" | "conv" | "runs">): RunPauseState | undefined {
  const { session: st, conv } = s;
  if (!st.running || st.waiting || !st.runId || !st.conversationId || conv?.bot) return undefined;
  const run = s.runs[st.runId];
  if (run?.takenOver) return undefined;
  const kind = run?.paused ? "resume" : st.pauseRequested ? "cancel" : "pause";
  return { kind, runId: st.runId, conversationId: st.conversationId };
}

/** The words for each state, as the row and the command show them. */
export const runPauseWords: Readonly<Record<RunPauseState["kind"], { label: string; icon: string; words: string }>> = {
  pause: { label: "Pause the run", icon: "pause", words: "hold wait break" },
  cancel: { label: "Cancel pause", icon: "play", words: "keep going continue" },
  resume: { label: "Resume the run", icon: "play", words: "continue go on" },
};

/**
 * Does what the row or command offered, for the run it was offered for. The answer is read again now: if the open chat or
 * its run changed since (another chat opened, the run ended, a pause already asked for meanwhile), the pick does nothing
 * rather than touch a run the person did not mean.
 */
export function pickRunPause(c: Controller, offered: RunPauseState): void {
  const now = runPauseState(c.state);
  if (!now || now.runId !== offered.runId || now.conversationId !== offered.conversationId) return;
  if (c.state.conv?.id !== offered.conversationId) return;
  // "Cancel pause" and "Resume the run" both let the run go on; a second press of "Pause" never turns into a resume.
  const resumes = offered.kind !== "pause";
  if (resumes !== (now.kind !== "pause")) return;
  void (resumes ? c.requestResume(now.runId) : c.requestPause(now.runId));
}
