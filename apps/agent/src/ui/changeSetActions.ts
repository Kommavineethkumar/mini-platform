// Prompt 27 wired in: a finished dry run's proposed writes become one change set kept on the run record (the store the
// Agent already uses for runs), shown through the Editor's review, then approved, rejected or reverted by the person.
// The writes go through `editor.write.v1` like any other, so the host's permission checks still apply. Nothing here is
// atomic: see `../core/change-set` for what each outcome means.
import type { Mini } from "@mini/sdk";
import {
  CLAIM_HEARTBEAT_MS, MAX_CHANGE_SET_TEXT, changeSetClaim, changeSetText, decideChangeSet, proposeChangeSet, revertChangeSet,
  writesFromRun, type ChangeSet, type RunChangeSet,
} from "../core/change-set";
import { stableStringify } from "../core/stall";
import { K, unsupportedAtomic, type AgentStore } from "../core/store";
import type { AgentPlatform, Run, RunContext } from "../core/types";
import { sameWorkspace } from "../core/workspaceId";
import { sendChangeSetToEditor } from "./common";

export interface ChangeSetDeps {
  mini: Mini;
  store: AgentStore;
  platform: AgentPlatform;
  /** Runs whose change set is being applied or reverted in this window right now. */
  busy: Set<string>;
  /** This window (one controller): the name its claims on a change set carry, so other windows wait for it. */
  owner: string;
  now?: () => number;
  /** How often a held claim is refreshed (default `CLAIM_HEARTBEAT_MS`; tests shorten it). */
  heartbeatMs?: number;
}

/** What a window sees when another one holds the change set's claim. */
export const HELD_ELSEWHERE = "Another window is applying this change set. Wait for it to finish, then check the result.";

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

/**
 * An apply or revert that was cut off (its window stopped, or this window's own attempt failed before its record), so
 * which files it reached is not known. A claim another window still keeps fresh is not cut off: it is still writing.
 */
export function interruptedChangeSet(cs: RunChangeSet | undefined, busy: boolean, owner: string, now: number): boolean {
  if (busy) return false;
  const claim = changeSetClaim(cs, owner, now);
  return claim === "mine" || claim === "stale";
}

async function contextOf(d: ChangeSetDeps, run: Run): Promise<RunContext | undefined> {
  const conv = await d.store.getConversation(run.conversationId).catch(() => undefined);
  if (!conv) throw new Error("Mini could not confirm the chat for this change set.");
  const original = run.skillsContext;
  if (original) {
    if ((conv.projectId && conv.projectId !== original.project) ||
      (conv.projectWorkspace && original.workspace && !sameWorkspace(conv.projectWorkspace, original.workspace))) {
      throw new Error("Open this change set in its original project before checking or changing files.");
    }
    return original;
  }
  return conv.projectId ? { workspace: conv.projectWorkspace, project: conv.projectId } : undefined;
}

async function load(d: ChangeSetDeps, runId: string): Promise<Run | undefined> {
  return d.store.getRun(runId).catch(() => undefined);
}

/**
 * Compare-and-swap the run record from exactly `run` (as read) to `next`, the way the store itself writes runs: a
 * change set is only ever written over the value its writer saw, so two windows never both think they hold it. Fails
 * closed on a host without atomic storage.
 */
async function swapRun(d: ChangeSetDeps, run: Run, next: Run): Promise<boolean> {
  const cas = d.store.kv.compareExchange?.bind(d.store.kv);
  if (!cas) throw new Error("This host has no atomic storage, so Mini can't make sure only one window writes this change set.");
  try {
    return await cas(K.run(run.id), run, next);
  } catch (e) {
    if (unsupportedAtomic(e)) throw new Error("This host has no atomic storage, so Mini can't make sure only one window writes this change set.");
    throw e;
  }
}

async function save(d: ChangeSetDeps, run: Run, changeSet: RunChangeSet): Promise<Run> {
  const next: Run = { ...run, changeSet };
  if (!await swapRun(d, run, next)) throw new Error("The change set changed in another window; open it again.");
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
  let ctx: RunContext | undefined;
  try { ctx = await contextOf(d, run); }
  catch (e) { return { ok: false, run, error: errText(e) }; }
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

type Claimed = { ok: true; run: Run; cs: RunChangeSet; ctx?: RunContext } | { ok: false; run?: Run; error: string };

/**
 * Claim the change set of run `runId` for this window: re-read the run, check `check` against what is stored now (so a
 * window that lost the race sees the winner's result), and set `applyingSince` naming this window by compare-and-swap.
 * Refused while another window's claim is fresh; a stale one (its window is gone) is taken over.
 */
async function claim(d: ChangeSetDeps, runId: string, check: (run: Run) => string | undefined, files: boolean): Promise<Claimed> {
  const now = d.now ?? Date.now;
  for (let tries = 0; tries < 20; tries++) {
    const run = await load(d, runId);
    if (!run) return { ok: false, error: "That run is no longer kept." };
    const why = check(run);
    if (why) return { ok: false, run, error: why };
    const cs = run.changeSet!;
    if (changeSetClaim(cs, d.owner, now()) === "other") return { ok: false, run, error: HELD_ELSEWHERE };
    const ctx = files ? await contextOf(d, run) : undefined;
    const t = now();
    const next: Run = { ...run, changeSet: { ...cs, applyingSince: t, applyingOwner: d.owner, applyingHeartbeat: t } };
    if (await swapRun(d, run, next)) return { ok: true, run: next, cs: next.changeSet!, ctx };
  }
  return { ok: false, error: "The run record changed too often to claim its change set; try again." };
}

/**
 * Apply or revert under this window's claim: the claim is taken first (so a window that stops halfway shows it on
 * reopen), refreshed while the work runs, and released with the work's record, both by compare-and-swap. If another
 * window took the claim over meanwhile (this one stopped refreshing it), the record is not written over theirs.
 */
async function guarded(
  d: ChangeSetDeps, runId: string, check: (run: Run) => string | undefined,
  work: (cs: RunChangeSet, ctx: RunContext | undefined) => Promise<NonNullable<RunChangeSet["record"]>>, files: boolean,
): Promise<ChangeSetActionResult> {
  if (d.busy.has(runId)) return { ok: false, ...(await load(d, runId).then((run) => (run ? { run } : {}))), error: "This change set is already being written." };
  d.busy.add(runId);
  let timer: ReturnType<typeof setInterval> | undefined;
  try {
    let claimed: Claimed;
    try {
      claimed = await claim(d, runId, check, files);
    } catch (e) {
      return { ok: false, error: errText(e) };
    }
    if (!claimed.ok) return claimed;
    const since = claimed.cs.applyingSince;
    const ours = (r: Run | undefined) => r?.changeSet?.applyingOwner === d.owner && r.changeSet.applyingSince === since;
    let held = claimed.run;
    let beat = Promise.resolve();
    timer = setInterval(() => {
      beat = beat.then(async () => {
        const fresh = await load(d, runId);
        if (!ours(fresh)) return;
        const next: Run = { ...fresh!, changeSet: { ...fresh!.changeSet!, applyingHeartbeat: (d.now ?? Date.now)() } };
        if (await swapRun(d, fresh!, next)) held = next;
      }).catch(() => undefined);
    }, d.heartbeatMs ?? CLAIM_HEARTBEAT_MS);
    let record: NonNullable<RunChangeSet["record"]>;
    try {
      record = await work(claimed.cs, claimed.ctx);
    } catch (e) {
      return { ok: false, run: held, error: errText(e) };
    }
    clearInterval(timer);
    timer = undefined;
    await beat;
    const finished = (r: Run): Run => ({ ...r, changeSet: { proposal: claimed.cs.proposal, record } });
    // Kept even if this save fails: the person sees the result now and the files are what they are.
    try {
      for (let tries = 0; tries < 20; tries++) {
        const fresh = await load(d, runId);
        if (!fresh) return { ok: true, run: finished(held), error: "Written, but the run is no longer kept, so the record was not saved." };
        if (!ours(fresh)) {
          return {
            ok: true, run: fresh,
            error: "Written, but another window took this change set over before the record was saved; check the files.",
          };
        }
        if (await swapRun(d, fresh, finished(fresh))) return { ok: true, run: finished(fresh) };
      }
      throw new Error("the run record changed too often");
    } catch (e) {
      return { ok: true, run: finished(held), error: `Written, but the record could not be saved: ${errText(e)}` };
    }
  } finally {
    if (timer) clearInterval(timer);
    d.busy.delete(runId);
  }
}

/**
 * Approve (write every file, one at a time, stopping at the first conflict or failure and rolling back what this apply
 * wrote) or reject (write nothing). Allowed again after an interrupted apply: each file is checked against what the
 * proposal saw, so a file the earlier attempt already wrote is reported as a conflict and left alone, not written twice.
 */
export async function decideRunChangeSet(d: ChangeSetDeps, runId: string, decision: "approved" | "rejected", reviewed: ChangeSet | undefined): Promise<ChangeSetActionResult> {
  const shown = reviewed && stableStringify(reviewed);
  // The same run id (even the same proposal timestamp) can carry a rebuilt diff from another window.
  // Compare inside the claim so a rebuild that wins its CAS cannot inherit the old decision.
  const check = (run: Run) => !run.changeSet ? "There is no change set to decide; review it first."
    : run.changeSet.record ? "This change set was already decided."
    : !shown || stableStringify(run.changeSet.proposal) !== shown ? "The change set changed. Review the current files before deciding." : undefined;
  return guarded(d, runId, check, (cs, ctx) =>
    decideChangeSet(d.platform, cs.proposal, decision, { ctx, now: d.now }), decision === "approved");
}

/** Put back exactly the files this change set wrote, unless any of them changed since; then nothing is put back. */
export async function revertRunChangeSet(d: ChangeSetDeps, runId: string): Promise<ChangeSetActionResult> {
  const check = (run: Run) => !run.changeSet?.record ? "There is no applied change set to revert."
    : !run.changeSet.record.written.length ? "Nothing this change set wrote is left to put back." : undefined;
  return guarded(d, runId, check, (cs, ctx) =>
    revertChangeSet(d.platform, cs.record!, { ctx, now: d.now }), true);
}
