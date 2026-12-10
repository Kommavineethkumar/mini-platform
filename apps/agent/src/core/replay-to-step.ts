// Replay (labs, app setting `labsReplay`): "Rewind files to here" at a step. The hub's Replay scrubs the run step by step
// and rewinds to after any step ("Rewinding to after step 4 undoes 3 changes"). Rewind to here works by turn and sets
// the later turns aside; Take back this step takes back one step. This puts every file a later step of the chat changed
// back as it was right after the picked step, and leaves the chat as it is.
//
// The kept snapshots are "before" copies, so for each file the first snapshot a later step took holds the file as it
// was right after the picked step; the checked restore (`restoreSnapshots` in rewind-files.ts) puts that back, and only
// while the file still holds what the chat's last change to it left. Snapshots are placed by step as the world view
// places them (`assignSnapshots`). What later steps did outside Mini, and changes with no kept copy, are listed and never rewound. Nothing here runs
// without the person's press: the check only reads, and Undo writes a file back only while it is still exactly as the
// rewind left it.
import { reapplyScopeFiles, replayTurns, snapshotLabel, type ReapplyResult, type ReplayTurn } from "./replay";
import { after, placeSnapshots } from "./replay-step";
import { worldSteps, type WorldStep } from "./replay-world";
import { restoreSnapshots } from "./rewind-files";
import type { AgentPlatform, Conversation, FileSnapshot, RewindFilesResult, Run, RunContext } from "./types";

/** A later step whose change stays as it is, by title. */
export interface StaysLater {
  title: string;
  turn: number;
  /** Its app named its own way back: it can be taken back on its own from its row. */
  inverse?: boolean;
}

/** What rewinding the files to right after one step covers. */
export interface RewindToStep {
  step: WorldStep;
  /** Tool steps after it in the chat. */
  later: number;
  /** The kept snapshots later steps took, oldest first: what goes back. */
  files: FileSnapshot[];
  /** Those files, by label. */
  labels: string[];
  /** Later steps done outside Mini (sent, published, changed elsewhere): no rewind takes them back. */
  outside: StaysLater[];
  /** Later steps that changed something in Mini with no kept copy: they stay as they are. */
  uncopied: StaysLater[];
  /** Of those, the ones whose app named its own way back (`WorldStep.id`, chat order): core/replay-to-step-apps.ts. */
  inverseIds: string[];
}

export type RewindToStepScope = { ok: true; scope: RewindToStep } | { ok: false; reason: string };

const ctxOf = (conv: Conversation): RunContext | undefined => (conv.projectId ? { workspace: conv.projectWorkspace, project: conv.projectId } : undefined);

/**
 * What rewinding the chat's files to right after step `stepId` (`WorldStep.id`) would cover: every file a later step
 * changed, from the kept checkpoints, and what stays (outside Mini, no kept copy). Pure.
 */
export function rewindToStepScope(conv: Conversation, runs: Readonly<Record<string, Run | undefined>>, stepId: string, turns: readonly ReplayTurn[] = replayTurns(conv)): RewindToStepScope {
  const all = worldSteps(conv, runs, turns);
  const idx = all.findIndex((s) => s.id === stepId);
  const step = all[idx];
  if (idx < 0 || !step) return { ok: false, reason: "That step is no longer in this chat's turns." };
  const laterSteps = all.slice(idx + 1);
  if (!laterSteps.length) return { ok: false, reason: "Nothing happened after this step, so there is nothing to rewind." };

  const { placed, where } = placeSnapshots(conv, runs, turns);
  const here = where.get(stepId);
  if (!here) return { ok: false, reason: "That step is no longer in this chat's turns." };
  const files: FileSnapshot[] = [];
  const labels: string[] = [];
  for (const p of placed.filter((x) => after(x, here)).sort((a, b) => a.snap.at - b.snap.at)) {
    files.push(p.snap);
    const label = snapshotLabel(p.snap);
    if (!labels.includes(label)) labels.push(label);
  }
  const stays = (s: WorldStep): StaysLater => ({ title: s.title, turn: s.turn, ...(s.inverse ? { inverse: true } : {}) });
  return {
    ok: true,
    scope: {
      step, later: laterSteps.length, files, labels,
      outside: laterSteps.filter((s) => s.outside).map(stays),
      uncopied: laterSteps.filter((s) => s.undo === "uncopied").map(stays),
      inverseIds: laterSteps.filter((s) => s.undo === "uncopied" && s.inverse && !s.outside && !s.simulated && !s.files.length).map((s) => s.id),
    },
  };
}

const taskOf = (scope: RewindToStep) => `replay-to-step:${scope.step.id}`;

/** The plan, checked without writing: each file read again and compared with how the chat left it. */
export function checkRewindToStep(p: Pick<AgentPlatform, "invoke" | "store">, conv: Conversation, scope: RewindToStep): Promise<RewindFilesResult> {
  return restoreSnapshots(p, taskOf(scope), scope.files, ctxOf(conv), { dryRun: true });
}

/** Put every file a later step changed back as it was right after the step; a file changed since is left alone and named. */
export function rewindToStep(p: Pick<AgentPlatform, "invoke" | "store">, conv: Conversation, scope: RewindToStep): Promise<RewindFilesResult> {
  return restoreSnapshots(p, taskOf(scope), scope.files, ctxOf(conv));
}

/** Undo: write the files the rewind put back (`changed`) again as the chat left them, while they are still as it left them. */
export function undoRewindToStep(p: Pick<AgentPlatform, "invoke" | "store">, conv: Conversation, scope: RewindToStep, changed: readonly string[]): Promise<ReapplyResult> {
  return reapplyScopeFiles(p, conv, scope.files, changed, taskOf(scope));
}
