// Replay (labs, app setting `labsReplay`): "Rewind to here" on a message, through the apps too. Rewind to here sets the
// message and every later turn aside and puts back the files their runs changed; until now a step with no kept copy
// (a note made, moved to Trash, taken out) stayed as it was and was listed as "Can't be taken back", even when its app
// had named its own way back. Rewind files to here at a step already takes such steps back (core/replay-to-step-apps.ts);
// this offers the same for the turns a rewind sets aside, so the hub's "watch your files, notes, mail and calendar
// return" holds for the turn-level rewind as well.
//
// The same limits apply: the check only reads, each step is taken back once through its app's own action (checked against
// the catalog, nothing that sends data out of Mini), through the host's usual path so a rule that asks still asks, newest
// first, stopping at the first one refused or waiting for an OK. What was taken back is kept with the chat's rewind
// record (`ReplayUndoRecord.apps`), so "Undo rewind" puts it back through each app's own way back, also after a reload.
import { replayTurns, type ReplayTurn } from "./replay";
import { checkAppTakeBacks, type AppTakeBackCheck } from "./replay-to-step-apps";
import { worldSteps, type WorldStep } from "./replay-world";
import type { AgentPlatform, Conversation, Run } from "./types";

/** A step its app may take back: changed something in Mini with no kept copy, and its app named a way back. */
export const appTakeBackable = (s: WorldStep) => s.undo === "uncopied" && !!s.inverse && !s.outside && !s.simulated && !s.files.length;

/**
 * The steps of the turns a rewind to just before message `itemId` sets aside (that message's turn and every later one)
 * whose app named its own way back, in chat order (`WorldStep.id`). Pure.
 */
export function turnInverseIds(conv: Conversation, runs: Readonly<Record<string, Run | undefined>>, itemId: string, turns: readonly ReplayTurn[] = replayTurns(conv)): string[] {
  const ti = turns.findIndex((t) => t.itemId === itemId);
  if (ti < 0) return [];
  return worldSteps(conv, runs, turns).filter((s) => s.turn >= ti + 1 && appTakeBackable(s)).map((s) => s.id);
}

/**
 * Check every step of the set-aside turns whose app named its own way back: ready newest first (the order they run), and
 * what the check refused with why. Reads the kept answers and the action list only; changes nothing.
 */
export async function checkTurnApps(
  p: Pick<AgentPlatform, "store" | "listTools">,
  conv: Conversation,
  runs: Readonly<Record<string, Run | undefined>>,
  itemId: string,
): Promise<AppTakeBackCheck> {
  const turns = replayTurns(conv);
  const inverseIds = turnInverseIds(conv, runs, itemId, turns);
  if (!inverseIds.length) return { ready: [], refused: [] };
  return checkAppTakeBacks(p, conv, runs, { inverseIds }, turns);
}
