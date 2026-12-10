// Replay (labs, app setting `labsReplay`): "Take back this step". The hub's Replay is for people who look at a run
// afterwards and want to take back only what they dislike. Rewind to here works by turn and sets the later turns aside;
// this takes back one tool step's file changes and leaves the chat, and every other step, as they are.
//
// Only what the step itself changed can go back, and only where no later step of the chat changed the same file again
// (taking it back then would also undo the later change, which is what Rewind to here is for). The restore is the
// existing checked one (`restoreSnapshots` in rewind-files.ts): each file is read again first and left alone if it no
// longer holds what the step left. A step done outside Mini is never offered. Nothing here runs without the person's
// press: the check (`checkTakeBack`) only reads, and Undo (`undoTakeBack`) writes a file back only while it is still
// exactly as the take-back left it.
import { findCheckpointForItem } from "./branch";
import { reapplyScopeFiles, replayTurns, snapshotLabel, type ReapplyResult, type ReplayTurn } from "./replay";
import { assignSnapshots, worldSteps, type WorldStep } from "./replay-world";
import { restoreSnapshots } from "./rewind-files";
import type { AgentPlatform, Conversation, FileSnapshot, RewindFilesResult, Run, RunContext } from "./types";

/** A file the step changed that a later step changed again: it is left alone. */
export interface ChangedLater {
  label: string;
  /** The first later step that changed it. */
  by: string;
  turn: number;
}

/** What taking back one step covers. */
export interface StepTakeBack {
  step: WorldStep;
  /** The kept snapshots the step took for the files that can go back, oldest first. */
  files: FileSnapshot[];
  /** Those files, by label. */
  labels: string[];
  /** Files the step changed that a later step changed again. */
  changedLater: ChangedLater[];
}

export type StepTakeBackScope = { ok: true; scope: StepTakeBack } | { ok: false; reason: string };

const fileKey = (f: FileSnapshot) => `${f.app}\u0000${f.id ?? ""}\u0000${f.path ?? ""}`;
const ctxOf = (conv: Conversation): RunContext | undefined => (conv.projectId ? { workspace: conv.projectWorkspace, project: conv.projectId } : undefined);

/** A kept snapshot, placed by the step that took it: its turn (1-based), run index in the turn and step index in the run. */
export interface Placed { snap: FileSnapshot; turn: number; run: number; step: number; stepId?: string }
/** `a` comes after position `b` in the chat. */
export const after = (a: Pick<Placed, "turn" | "run" | "step">, b: Pick<Placed, "turn" | "run" | "step">) => a.turn > b.turn || (a.turn === b.turn && (a.run > b.run || (a.run === b.run && a.step > b.step)));

/**
 * Every kept snapshot of the chat, placed by the step that took it, and where each tool step stands (by
 * `<runId>:<stepId>`). Pure; reads nothing.
 */
export function placeSnapshots(conv: Conversation, runs: Readonly<Record<string, Run | undefined>>, turns: readonly ReplayTurn[]): { placed: Placed[]; where: Map<string, Pick<Placed, "turn" | "run" | "step">> } {
  const placed: Placed[] = [];
  const where = new Map<string, Pick<Placed, "turn" | "run" | "step">>();
  turns.forEach((t, ti) => {
    t.runIds.forEach((runId, ri) => {
      const files = findCheckpointForItem(conv, runId)?.files ?? [];
      const steps = (runs[runId]?.steps ?? []).filter((s) => s.kind !== "model");
      steps.forEach((s, i) => { where.set(`${runId}:${s.id}`, { turn: ti + 1, run: ri, step: i }); });
      const at = assignSnapshots(steps, files);
      files.forEach((snap, j) => {
        if (!snap.id && !snap.path) return;
        const i = at[j] ?? -1;
        const step = i >= 0 ? steps[i] : undefined;
        placed.push({ snap, turn: ti + 1, run: ri, step: i < 0 ? Number.MAX_SAFE_INTEGER : i, ...(step ? { stepId: `${runId}:${step.id}` } : {}) });
      });
    });
  });
  return { placed, where };
}

/**
 * What taking back step `stepId` (`WorldStep.id`, `<runId>:<stepId>`) would cover: the files it changed, from the kept
 * checkpoints, split into those that can go back and those a later step changed again. Pure; reads nothing.
 */
export function stepTakeBackScope(conv: Conversation, runs: Readonly<Record<string, Run | undefined>>, stepId: string, turns: readonly ReplayTurn[] = replayTurns(conv)): StepTakeBackScope {
  const step = worldSteps(conv, runs, turns).find((s) => s.id === stepId);
  if (!step) return { ok: false, reason: "That step is no longer in this chat's turns." };
  if (step.outside) return { ok: false, reason: "It was done outside Mini, so it can't be taken back." };
  if (step.simulated) return { ok: false, reason: "It was a dry run and changed nothing." };
  if (!step.files.length) return { ok: false, reason: "It changed no files this chat kept a copy of." };

  const { placed } = placeSnapshots(conv, runs, turns);
  const mine = placed.filter((p) => p.stepId === stepId).sort((a, b) => a.snap.at - b.snap.at);
  const here = mine[0];
  if (!here) return { ok: false, reason: "It changed no files this chat kept a copy of." };
  const titles = new Map(worldSteps(conv, runs, turns).map((s) => [s.id, s.title] as const));

  const files: FileSnapshot[] = [];
  const labels: string[] = [];
  const changedLater: ChangedLater[] = [];
  const seen = new Set<string>();
  for (const m of mine) {
    const key = fileKey(m.snap);
    const label = snapshotLabel(m.snap);
    const later = placed.filter((p) => fileKey(p.snap) === key && p.stepId !== stepId && after(p, here)).sort((a, b) => a.turn - b.turn || a.run - b.run || a.step - b.step || a.snap.at - b.snap.at)[0];
    if (later) {
      if (!seen.has(key)) changedLater.push({ label, by: (later.stepId && titles.get(later.stepId)) || "a later step", turn: later.turn });
      seen.add(key);
      continue;
    }
    files.push(m.snap);
    if (!labels.includes(label)) labels.push(label);
  }
  return { ok: true, scope: { step, files, labels, changedLater } };
}

const taskOf = (scope: StepTakeBack) => `replay-step:${scope.step.id}`;

/** The plan, checked without writing: each file read again and compared with what the step left. */
export function checkTakeBack(p: Pick<AgentPlatform, "invoke" | "store">, conv: Conversation, scope: StepTakeBack): Promise<RewindFilesResult> {
  return restoreSnapshots(p, taskOf(scope), scope.files, ctxOf(conv), { dryRun: true });
}

/** Put the step's files back as they were just before it; a file changed since the step is left alone and named. */
export function takeBackStep(p: Pick<AgentPlatform, "invoke" | "store">, conv: Conversation, scope: StepTakeBack): Promise<RewindFilesResult> {
  return restoreSnapshots(p, taskOf(scope), scope.files, ctxOf(conv));
}

/** Undo a take-back: write the files it put back (`changed`) again as the step left them, while they are still as it left them. */
export function undoTakeBack(p: Pick<AgentPlatform, "invoke" | "store">, conv: Conversation, scope: StepTakeBack, changed: readonly string[]): Promise<ReapplyResult> {
  return reapplyScopeFiles(p, conv, scope.files, changed, taskOf(scope));
}
