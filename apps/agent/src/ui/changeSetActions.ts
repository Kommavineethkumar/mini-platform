// Prompt 27 wired in: a finished dry run's proposed writes become one change set kept on the run record (the store the
// Agent already uses for runs), shown through the Editor's review, then approved, rejected or reverted by the person.
// The writes go through `editor.write.v1` like any other, so the host's permission checks still apply. Nothing here is
// atomic: see `../core/change-set` for what each outcome means.
import type { Mini } from "@mini/sdk";
import {
  MAX_CHANGE_SET_TEXT, changeSetText, decideChangeSet, proposeChangeSet, revertChangeSet, writesFromRun, type RunChangeSet,
} from "../core/change-set";
import type { AgentStore } from "../core/store";
import type { AgentPlatform, Run, RunContext } from "../core/types";
import { sendChangeSetToEditor } from "./common";

export interface ChangeSetDeps {
  mini: Mini;
  store: AgentStore;
  platform: AgentPlatform;
  /** Runs whose change set is being applied or reverted in this window right now. */
  busy: Set<string>;
  now?: () => number;
}

export type ChangeSetActionResult = { ok: true; run: Run; shown?: string[]; error?: string } | { ok: false; error: string; run?: Run };

const errText = (e: unknown) => (e instanceof Error ? e.message : String(e));

/** True when the run is a finished dry run with simulated writes, so a change set can be built from it. */
export function canProposeChangeSet(run: Run): boolean {
  if (!run.dryRun || run.status === "running" || run.status === "waiting") return false;
  try {
    return writesFromRun(run).length > 0;
  } catch {
    return true; // proposing will say why it cannot be rebuilt
  }
}

/** An apply or revert that was under way when this window last stopped, so which files it reached is not known. */
export function interruptedChangeSet(cs: RunChangeSet | undefined, busy: boolean): boolean {
  return !!cs?.applyingSince && !busy && (!cs.record || cs.record.at < cs.applyingSince);
}

async function contextOf(d: ChangeSetDeps, run: Run): Promise<RunContext | undefined> {
  const conv = await d.store.getConversation(run.conversationId).catch(() => undefined);
  return conv?.projectId ? { workspace: conv.projectWorkspace, project: conv.projectId } : undefined;
}

async function load(d: ChangeSetDeps, runId: string): Promise<Run | undefined> {
  return d.store.getRun(runId).catch(() => undefined);
}

async function save(d: ChangeSetDeps, run: Run, changeSet: RunChangeSet): Promise<Run> {
  const next: Run = { ...run, changeSet };
  await d.store.saveRun(next);
  return next;
}

/**
 * Build (or rebuild, while undecided) the change set of a finished dry run, keep it on the run, and show every file of
 * it in the Editor's review. Once decided it is never rebuilt: the kept record is what a revert works from.
 */
export async function proposeRunChangeSet(d: ChangeSetDeps, runId: string): Promise<ChangeSetActionResult> {
  const run = await load(d, runId);
  if (!run) return { ok: false, error: "That run is no longer kept." };
  if (!run.dryRun) return { ok: false, run, error: "Only a dry run's proposed writes can be reviewed as a change set." };
  if (run.status === "running" || run.status === "waiting") return { ok: false, run, error: "Wait for the run to finish first." };
  const ctx = await contextOf(d, run);
  let cs = run.changeSet;
  if (!cs || (!cs.record && !cs.applyingSince)) {
    try {
      const writes = writesFromRun(run);
      if (!writes.length) return { ok: false, run, error: "This run proposed no file writes." };
      const proposal = await proposeChangeSet(d.platform, `cs_${run.id}`, run.id, writes, { ctx, now: d.now });
      if (!proposal.files.length) return { ok: false, run, error: "Every proposed write matches the file as it is now." };
      if (changeSetText(proposal) > MAX_CHANGE_SET_TEXT) return { ok: false, run, error: "This change set is too large to keep for a revert." };
      cs = { proposal };
    } catch (e) {
      return { ok: false, run, error: errText(e) };
    }
  }
  let saved: Run;
  try {
    saved = await save(d, run, cs);
  } catch (e) {
    return { ok: false, run, error: `Could not keep the change set: ${errText(e)}` };
  }
  const sent = await sendChangeSetToEditor({ mini: d.mini }, cs.proposal, ctx ?? {});
  return { ok: true, run: saved, shown: sent.shown, ...(sent.ok ? {} : { error: sent.error }) };
}

/** Run an apply or revert with `applyingSince` kept first, so a window that stops halfway shows it on reopen. */
async function guarded(d: ChangeSetDeps, run: Run, cs: RunChangeSet, work: () => Promise<RunChangeSet["record"]>): Promise<ChangeSetActionResult> {
  if (d.busy.has(run.id)) return { ok: false, run, error: "This change set is already being written." };
  d.busy.add(run.id);
  let marked = run;
  try {
    marked = await save(d, run, { ...cs, applyingSince: (d.now ?? Date.now)() });
    const record = await work();
    // Kept even if this save fails: the person sees the result now and the files are what they are.
    const done: Run = { ...marked, changeSet: { proposal: cs.proposal, record } };
    try {
      await d.store.saveRun(done);
    } catch (e) {
      return { ok: true, run: done, error: `Written, but the record could not be saved: ${errText(e)}` };
    }
    return { ok: true, run: done };
  } catch (e) {
    return { ok: false, run: marked, error: errText(e) };
  } finally {
    d.busy.delete(run.id);
  }
}

/**
 * Approve (write every file, one at a time, stopping at the first conflict or failure and rolling back what this apply
 * wrote) or reject (write nothing). Allowed again after an interrupted apply: each file is checked against what the
 * proposal saw, so a file the earlier attempt already wrote is reported as a conflict and left alone, not written twice.
 */
export async function decideRunChangeSet(d: ChangeSetDeps, runId: string, decision: "approved" | "rejected"): Promise<ChangeSetActionResult> {
  const run = await load(d, runId);
  const cs = run?.changeSet;
  if (!run || !cs) return { ok: false, ...(run ? { run } : {}), error: "There is no change set to decide; review it first." };
  if (cs.record) return { ok: false, run, error: "This change set was already decided." };
  const ctx = await contextOf(d, run);
  return guarded(d, run, cs, () => decideChangeSet(d.platform, cs.proposal, decision, { ctx, now: d.now }));
}

/** Put back exactly the files this change set wrote, unless any of them changed since; then nothing is put back. */
export async function revertRunChangeSet(d: ChangeSetDeps, runId: string): Promise<ChangeSetActionResult> {
  const run = await load(d, runId);
  const rec = run?.changeSet?.record;
  if (!run || !rec) return { ok: false, ...(run ? { run } : {}), error: "There is no applied change set to revert." };
  if (!rec.written.length) return { ok: false, run, error: "Nothing this change set wrote is left to put back." };
  const ctx = await contextOf(d, run);
  return guarded(d, run, run.changeSet!, () => revertChangeSet(d.platform, rec, { ctx, now: d.now }));
}
