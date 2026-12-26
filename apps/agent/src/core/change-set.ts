// Agent file edits as one change set (Prompt 27): the whole write set of a proposal is shown and decided once, applied
// one file at a time through the Editor's own write action, and recorded as `FileSnapshot`s so that `restoreSnapshots`
// (the checkpoint rewind path) can put back exactly what was written and nothing else.
//
// What this does NOT give: atomicity. Mini has no multi-file transaction (docs/design/files-and-checkpoints.md), and
// `editor.write.v1` has no compare-and-swap, so each file is checked (re-read and hashed) just before it is written and
// a write that fails part way leaves earlier files written until the rollback puts them back. Every record says so
// (`atomic: false`) and lists each file's outcome: applied, reverted, failed, conflict, left or untouched.
import { pathName } from "@mini/kit/src/nativePath";
import { computeUnifiedDiff } from "./diff";
import { PATH_WRITERS } from "./files";
import { OWNER_TIMEOUT_MS as CLAIM_TIMEOUT_MS } from "./resume";
import { restoreSnapshots } from "./rewind-files";
import { contentHash, contentOf } from "./snapshots";
import type { AgentPlatform, FileSnapshot, RewindFilesResult, Run, RunContext, StepDiff } from "./types";

const READ = "editor.read.v1";
const WRITE = "editor.write.v1";
const DIFF_CHARS = 200_000;

type Platform = Pick<AgentPlatform, "invoke" | "store"> & Partial<Pick<AgentPlatform, "listTools" | "waitRequest">>;

const MAX_WAIT_ROUNDS = 1000;

/**
 * The platform with each call the host holds for a person's OK (`pending`) waited out, the way the run loop does
 * (`core/loop.ts`): an approval with its result is that result; an approval the host says has not run (`not_run`) is
 * used by invoking it once more; an approval that may already have run is never invoked again (it throws, so the caller
 * re-reads the file rather than assume); a denial or expiry comes back as `denied`. Without `waitRequest`, unchanged.
 * `onAsk` hears of each call that waits.
 */
export function waiting(p: Platform, onAsk?: () => void): Platform {
  if (!p.waitRequest) return p;
  const wait = p.waitRequest.bind(p);
  const call = p.invoke.bind(p);
  const invoke: AgentPlatform["invoke"] = async (action, input, task, mode, ctx) => {
    const res = await call(action, input, task, mode, ctx);
    if (res.status === "pending") onAsk?.();
    for (let round = 0; res.status === "pending" && round < MAX_WAIT_ROUNDS; round++) {
      const w = await wait(res.request);
      if (w.status === "pending") continue; // long-poll timed out; keep waiting
      if (w.status === "allowed") {
        if (w.result) return w.result;
        if (w.execution === "not_run") return call(action, w.input ?? input, task, mode, ctx);
        throw new Error("It was approved, but Mini could not tell whether it ran, so it did not run it again.");
      }
      const expired = w.status === "expired";
      return {
        status: "denied", invocation: "",
        error: { code: expired ? "request_expired" : "request_denied", message: expired ? "The request expired before anyone answered." : w.note ? `Not allowed: ${w.note}` : "Not allowed in Requests." },
      };
    }
    return res;
  };
  return { store: p.store, invoke, listTools: p.listTools?.bind(p) };
}

/** One write the Agent proposes: the full new text of a workspace file (or text to add to its end). */
export interface ProposedWrite {
  path: string;
  content: string;
  append?: boolean;
}

/** One file of a change set, as it was when the proposal was made and as the proposal would leave it. */
export interface ChangeSetFile {
  path: string;
  /** False: the file did not exist; applying creates it. */
  existed: boolean;
  before: string;
  /** Hash of `before`; undefined when the file did not exist. */
  beforeSha?: string;
  after: string;
  afterSha: string;
  diff: StepDiff;
}

/** The exact write set of a proposal: every file it would write, in the order it would write them. */
export interface ChangeSet {
  id: string;
  runId: string;
  createdAt: number;
  files: ChangeSetFile[];
}

/**
 * - `applied`: written by this change set and still recorded as its write.
 * - `reverted`: written, then put back as it was before (rollback after a failure, or a revert).
 * - `failed`: the write was refused or raised; the file was re-read and is as it was (or `reason` says it may not be).
 * - `conflict`: someone else changed the file; it was left alone.
 * - `left`: written by this change set but not put back (a file it created: the Editor has no delete action).
 * - `untouched`: never attempted.
 */
export type ChangeSetOutcome = "applied" | "reverted" | "failed" | "conflict" | "left" | "untouched";

export interface ChangeSetFileState {
  path: string;
  outcome: ChangeSetOutcome;
  reason?: string;
}

export interface ChangeSetRecord {
  id: string;
  runId: string;
  status: "rejected" | "applied" | "partial" | "reverted" | "revert_blocked" | "revert_partial";
  /** Always false: files are written one at a time, never as one transaction. */
  atomic: false;
  files: ChangeSetFileState[];
  /** What was written and is still owned by this change set: the only files a revert may touch. */
  written: FileSnapshot[];
  summary: string;
  at: number;
}

/**
 * What a run keeps of its change set (on the run record, so it survives a reload): the proposal the person reviewed, the
 * latest record of what was written, and `applyingSince` while an apply or revert is under way. If that is still set
 * with no newer record, the work was cut off and which files it reached is not known: the person must check the files.
 *
 * `applyingSince` is also the claim that lets only one window write at a time: it is set by compare-and-swap on the
 * run record (`ui/changeSetActions`), names the window holding it (`applyingOwner`) and is kept fresh while the work
 * runs (`applyingHeartbeat`). Another window refuses to write while the heartbeat is recent, and treats a claim whose
 * heartbeat stopped (its window closed or crashed) as cut off, as above.
 */
export interface RunChangeSet {
  proposal: ChangeSet;
  record?: ChangeSetRecord;
  applyingSince?: number;
  /** The window (one controller) holding the claim. Absent on claims kept before claims named their window. */
  applyingOwner?: string;
  /** When the holder last showed it is still writing; past `CLAIM_TIMEOUT_MS` the claim is stale. */
  applyingHeartbeat?: number;
}

/**
 * How often a window holding a change set's claim refreshes it, and how long without one before the claim is stale: the
 * same timings as a run owner's heartbeat (`core/resume`).
 */
export { HEARTBEAT_MS as CLAIM_HEARTBEAT_MS, OWNER_TIMEOUT_MS as CLAIM_TIMEOUT_MS } from "./resume";

/**
 * Who holds the claim on this change set, as seen by window `owner` at `now`. A finished apply or revert saves its record
 * and drops the claim in one compare-and-swap, so a claim still present is never older news than the record (a revert's
 * claim can carry the same millisecond as the apply's record).
 */
export function changeSetClaim(cs: RunChangeSet | undefined, owner: string, now: number): "none" | "mine" | "other" | "stale" {
  if (!cs?.applyingSince) return "none";
  if (cs.applyingOwner === owner) return "mine";
  const beat = cs.applyingHeartbeat ?? cs.applyingSince;
  return cs.applyingOwner !== undefined && now - beat <= CLAIM_TIMEOUT_MS ? "other" : "stale";
}

/** The most text a run keeps for its change set (before + after of every file); larger proposals are refused. */
export const MAX_CHANGE_SET_TEXT = 2_000_000;

export function changeSetText(cs: Pick<ChangeSet, "files">): number {
  return cs.files.reduce((n, f) => n + f.before.length + f.after.length, 0);
}

export interface ChangeSetOptions {
  /** Task id for the host invocations (default `changeset:<id>`). */
  task?: string;
  ctx?: RunContext;
  now?: () => number;
}

const NOT_ATOMIC = "Applied one file at a time, not as one transaction.";

type Current = { state: "text"; text: string } | { state: "missing" } | { state: "unknown"; reason: string };

const errorCode = (e: unknown): string | undefined => {
  const o = e as { code?: unknown; error?: { code?: unknown } } | undefined;
  return typeof o?.code === "string" ? o.code : typeof o?.error?.code === "string" ? o.error.code : undefined;
};
const errMessage = (e: unknown): string => {
  if (typeof e === "string") return e;
  const o = e as { message?: string; error?: { message?: string } } | undefined;
  return o?.error?.message ?? o?.message ?? String(e);
};

async function readFile(p: Platform, path: string, task: string, ctx: RunContext | undefined): Promise<Current> {
  try {
    const r = await p.invoke(READ, { path }, task, "read", ctx);
    if (r.status === "ok") {
      const text = contentOf(r.output);
      return text === undefined ? { state: "unknown", reason: "The Editor returned no text." } : { state: "text", text };
    }
    if (r.status === "denied" && errorCode(r.error) === "not_found") return { state: "missing" };
    return { state: "unknown", reason: r.status === "pending" ? "Reading it is waiting for your OK." : r.error?.message ?? "Not allowed to read it." };
  } catch (e) {
    return errorCode(e) === "not_found" ? { state: "missing" } : { state: "unknown", reason: errMessage(e) };
  }
}

/** Is the file now exactly `text` (or absent, for `undefined`)? Unknown reads never match. */
async function matches(current: Current, sha: string | undefined): Promise<boolean> {
  if (current.state === "missing") return sha === undefined;
  if (current.state !== "text" || sha === undefined) return false;
  return (await contentHash(current.text)) === sha;
}

/**
 * Build the change set for a list of writes: read every file as it is now, so the reviewer sees the full diff of each and
 * the record knows what to check before writing. Several writes to one path become one file (the last write wins, an
 * append adds to what the earlier ones left). Throws when a file cannot be read: a change set is never built on a guess.
 */
export async function proposeChangeSet(host: Platform, id: string, runId: string, writes: readonly ProposedWrite[], opts: ChangeSetOptions = {}): Promise<ChangeSet> {
  const p = waiting(host);
  const task = opts.task ?? `changeset:${id}`;
  const order: string[] = [];
  const byPath = new Map<string, { existed: boolean; before: string; after: string }>();
  for (const w of writes) {
    let f = byPath.get(w.path);
    if (!f) {
      const current = await readFile(p, w.path, task, opts.ctx);
      if (current.state === "unknown") throw new Error(`${w.path}: cannot read it to build the change set (${current.reason})`);
      const before = current.state === "text" ? current.text : "";
      f = { existed: current.state === "text", before, after: before };
      byPath.set(w.path, f);
      order.push(w.path);
    }
    f.after = w.append ? f.after + w.content : w.content;
  }
  const files: ChangeSetFile[] = [];
  for (const path of order) {
    const f = byPath.get(path)!;
    if (f.existed && f.after === f.before) continue; // nothing to write
    files.push({
      path,
      existed: f.existed,
      before: f.before,
      ...(f.existed ? { beforeSha: await contentHash(f.before) } : {}),
      after: f.after,
      afterSha: await contentHash(f.after),
      diff: computeUnifiedDiff(path, f.before, f.after, { isNew: !f.existed, maxChars: DIFF_CHARS }),
    });
  }
  return { id, runId, createdAt: (opts.now ?? Date.now)(), files };
}

/**
 * The writes a dry run proposed: its simulated path writes, in order. Refuses a step whose input was shortened for
 * storage, because the change set would not be what the model wrote.
 */
export function writesFromRun(run: Pick<Run, "steps">): ProposedWrite[] {
  const out: ProposedWrite[] = [];
  for (const s of run.steps) {
    if (!s.simulated || !s.action || !PATH_WRITERS.has(s.action) || s.status !== "ok") continue;
    const input = s.input as Record<string, unknown> | undefined;
    if (!input || typeof input !== "object" || input._truncated) throw new Error(`Step ${s.id} (${s.title}) was stored shortened; its write cannot be rebuilt.`);
    if (typeof input.path !== "string" || typeof input.content !== "string") continue;
    out.push({ path: input.path, content: input.content, ...(input.append === true || input.mode === "append" ? { append: true } : {}) });
  }
  return out;
}

const snapshotOf = (f: ChangeSetFile, at: number): FileSnapshot => ({
  action: WRITE,
  app: "editor",
  path: f.path,
  title: pathName(f.path) || f.path,
  existed: f.existed,
  beforeContent: f.before,
  afterContent: f.after,
  ...(f.beforeSha ? { sha256: f.beforeSha } : {}),
  afterSha256: f.afterSha,
  at,
});

function summarize(status: ChangeSetRecord["status"], files: ChangeSetFileState[]): string {
  const count = (o: ChangeSetOutcome) => files.filter((f) => f.outcome === o).length;
  const parts = (["applied", "reverted", "failed", "conflict", "left", "untouched"] as const).filter((o) => count(o)).map((o) => `${count(o)} ${o}`);
  const head: Record<ChangeSetRecord["status"], string> = {
    rejected: "Rejected: nothing was written.",
    applied: `Applied all ${files.length} file${files.length === 1 ? "" : "s"}.`,
    partial: "Not fully applied.",
    reverted: count("left") ? "Reverted, except the files it created (the Editor cannot delete them)." : "Reverted.",
    revert_blocked: "Revert stopped: nothing was put back.",
    revert_partial: "Partly reverted.",
  };
  return [head[status], parts.length ? `${parts.join(", ")}.` : "", NOT_ATOMIC].filter(Boolean).join(" ");
}

/** Put back the files of `written` through the checkpoint restore path; returns the outcome per path. */
async function putBack(p: Platform, id: string, written: readonly FileSnapshot[], task: string, ctx: RunContext | undefined, dryRun = false) {
  const r: RewindFilesResult = await restoreSnapshots(p, id, written, ctx, { task, dryRun });
  const changed = new Set(r.changed);
  const state = new Map<string, ChangeSetFileState>();
  for (const step of r.plan) {
    const conflict = r.conflicts.find((c) => c.path === step.path);
    if (conflict?.reason === "missing_restore_action") state.set(step.path, { path: step.path, outcome: "left", reason: "Created by this change set; the Editor cannot delete files, so it stays." });
    else if (conflict) state.set(step.path, { path: step.path, outcome: "conflict", reason: step.reason ?? "It was changed by someone else." });
    else if (step.op === "skip") state.set(step.path, { path: step.path, outcome: "applied", reason: step.reason ?? "Not put back." });
    else if (dryRun || changed.has(step.path)) state.set(step.path, { path: step.path, outcome: "reverted" });
    else state.set(step.path, { path: step.path, outcome: "applied", reason: r.errors.find((e) => e.startsWith(`${step.path}:`))?.slice(step.path.length + 2) ?? "Not put back." });
  }
  return { result: r, state };
}

/**
 * Decide a change set. Rejecting writes nothing. Approving writes each file in order; before each write the file is read
 * again and must still be what the proposal saw, or the apply stops with a conflict. On the first conflict or failure the
 * files already written are put back (each only if still exactly as written), the rest are left untouched, and the record
 * lists every file's outcome.
 */
export async function decideChangeSet(host: Platform, cs: ChangeSet, decision: "approved" | "rejected", opts: ChangeSetOptions = {}): Promise<ChangeSetRecord> {
  const p = waiting(host);
  const now = opts.now ?? Date.now;
  const task = opts.task ?? `changeset:${cs.id}`;
  const record = (status: ChangeSetRecord["status"], files: ChangeSetFileState[], written: FileSnapshot[]): ChangeSetRecord => ({
    id: cs.id, runId: cs.runId, status, atomic: false, files, written, summary: summarize(status, files), at: now(),
  });
  if (decision === "rejected") return record("rejected", cs.files.map((f) => ({ path: f.path, outcome: "untouched" })), []);

  const states: ChangeSetFileState[] = cs.files.map((f) => ({ path: f.path, outcome: "untouched" }));
  const written: FileSnapshot[] = [];
  let stopped = false;
  for (let i = 0; i < cs.files.length && !stopped; i++) {
    const f = cs.files[i];
    const current = await readFile(p, f.path, task, opts.ctx);
    if (!(await matches(current, f.beforeSha))) {
      states[i] = { path: f.path, outcome: "conflict", reason: current.state === "unknown" ? `Cannot check it before writing: ${current.reason}` : "It changed after the proposal was made; not overwritten." };
      stopped = true;
      break;
    }
    let failure: string | undefined;
    try {
      const res = await p.invoke(WRITE, { path: f.path, content: f.after, createDirs: true }, task, undefined, opts.ctx);
      if (res.status === "pending") failure = "Still waiting for your OK in Requests; not written.";
      else if (res.status !== "ok") failure = res.error?.message ?? "Not allowed.";
    } catch (e) {
      failure = errMessage(e);
    }
    if (failure === undefined) {
      written.push(snapshotOf(f, i + 1));
      states[i] = { path: f.path, outcome: "applied" };
      continue;
    }
    // Did the failed write land anyway? Look, rather than assume.
    const after = await readFile(p, f.path, task, opts.ctx);
    if (await matches(after, f.afterSha)) {
      written.push(snapshotOf(f, i + 1));
      states[i] = { path: f.path, outcome: "applied", reason: `Reported a failure but was written: ${failure}` };
    } else if (await matches(after, f.beforeSha)) states[i] = { path: f.path, outcome: "failed", reason: failure };
    else states[i] = { path: f.path, outcome: "failed", reason: `${failure} It is neither as before nor as proposed now; left as it is.` };
    stopped = true;
  }
  if (!stopped) return record("applied", states, written);

  // Roll back what this apply wrote, only where the file is still exactly what it wrote.
  const { state } = await putBack(p, cs.id, written, task, opts.ctx);
  const kept: FileSnapshot[] = [];
  for (let i = 0; i < states.length; i++) {
    const s = state.get(states[i].path);
    if (!s) continue;
    const reason = states[i].reason;
    states[i] = { ...s, ...(s.outcome === "reverted" && reason ? { reason } : {}) };
    if (s.outcome !== "reverted") kept.push(written.find((w) => w.path === s.path)!);
  }
  return record("partial", states, kept);
}

/**
 * Revert an applied change set: put back exactly the files it wrote. First every file is checked; if any was changed by
 * someone else since, nothing is written and the conflicts come back. Files it created stay (`left`): the Editor cannot
 * delete. Each restore re-checks its file just before writing, so a change made during the revert is still not overwritten.
 */
export async function revertChangeSet(host: Platform, rec: ChangeSetRecord, opts: ChangeSetOptions = {}): Promise<ChangeSetRecord> {
  const p = waiting(host);
  const now = opts.now ?? Date.now;
  const task = opts.task ?? `changeset:${rec.id}:revert`;
  const done = (status: ChangeSetRecord["status"], files: ChangeSetFileState[], written: FileSnapshot[]): ChangeSetRecord => ({
    ...rec, status, files, written, summary: summarize(status, files), at: now(),
  });
  const merge = (state: Map<string, ChangeSetFileState>) => rec.files.map((f) => state.get(f.path) ?? f);
  if (!rec.written.length) return rec; // nothing of it is on disk to put back

  const preflight = await putBack(p, rec.id, rec.written, task, opts.ctx, true);
  const blocked = [...preflight.state.values()].filter((s) => s.outcome === "conflict" || s.outcome === "applied");
  if (blocked.length || preflight.result.errors.length) {
    const state = new Map([...preflight.state].filter(([, s]) => s.outcome !== "reverted" && s.outcome !== "left"));
    return done("revert_blocked", merge(state), rec.written);
  }
  const { state } = await putBack(p, rec.id, rec.written, task, opts.ctx);
  const files = merge(state);
  const kept = rec.written.filter((w) => state.get(w.path!)?.outcome !== "reverted");
  const allBack = kept.every((w) => state.get(w.path!)?.outcome === "left");
  return done(allBack ? "reverted" : "revert_partial", files, kept);
}
