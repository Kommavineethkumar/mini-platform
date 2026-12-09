// Replay (labs, app setting `labsReplay`): "Rewind to here" on one of the person's messages. Pure apart from the platform
// calls: what a rewind to just before that message would take back (the files every later run changed, from the
// checkpoints `rewind-files.ts` restores; the turns that are set aside; what those runs did outside Mini that no rewind can
// take back), and the inverse that "Undo rewind" uses to put the run's files back as the runs left them.
//
// The conversation itself is never cut here: the controller sets the later turns aside as a branch (core/branch.ts), so
// nothing is destroyed and Undo can switch back.
import { findCheckpointForItem } from "./branch";
import { PATH_WRITERS } from "./files";
import { restoreSnapshots } from "./rewind-files";
import { contentHash, contentOf, loadSnapshotText, snapshotBefore } from "./snapshots";
import type { AgentPlatform, Conversation, FileSnapshot, RewindFilesResult, Run, RunContext, Step } from "./types";

/** What rewinding to just before message `itemId` covers. */
export interface ReplayScope {
  itemId: string;
  /** Items from the message on (it included), which are set aside. */
  hiddenItems: number;
  /** The person's messages after this one. */
  laterMessages: number;
  /** The runs set aside, oldest first. */
  runIds: string[];
  /** Every kept file snapshot of those runs, in the order they were taken. */
  files: FileSnapshot[];
  /** Runs set aside that changed something in Mini but whose checkpoint is no longer kept. */
  untracked: number;
  /** What those runs did outside Mini (sent, posted, changed elsewhere): listed, never rewound. */
  outside: string[];
}

export type ReplayScopeResult = { ok: true; scope: ReplayScope } | { ok: false; reason: string };

const appPrefix = (action: string) => action.split(".").slice(0, -2).join(".");
const fileKey = (f: FileSnapshot) => `${f.app}\u0000${f.id ?? ""}\u0000${f.path ?? ""}`;
/** The same label `rewind-files.ts` reports a file by. */
export const snapshotLabel = (f: FileSnapshot) => f.path ?? (f.id ? `notes/${f.id}` : f.title ?? "file");

/** A step that did something (not a read, not simulated, not refused) and that no file snapshot of its run covers. */
function outsideStep(s: Step, covered: ReadonlySet<string>): boolean {
  if (s.status !== "ok" || s.simulated || s.virtual) return false;
  if (s.kind === "agent") return !!s.risk && s.risk !== "read";
  if (s.kind !== "tool" || !s.risk || s.risk === "read") return false;
  if (s.risk === "write_external" || s.risk === "send_publish" || s.risk === "credential") return true;
  return !s.action || !covered.has(s.action);
}

/** The steps of a run and of the sub-agent runs it started that took effect outside what a rewind can put back. */
function outsideOf(run: Run, runs: Readonly<Record<string, Run | undefined>>, covered: ReadonlySet<string>, seen: Set<string>): string[] {
  if (seen.has(run.id)) return [];
  seen.add(run.id);
  const out: string[] = [];
  for (const s of run.steps) {
    if (outsideStep(s, covered)) out.push(s.title.split(" · ")[0]!.trim() || s.action || "An action");
    const kids = [s.subRunId, ...(s.children ?? []).map((k) => k.subRunId)].filter((x): x is string => !!x);
    for (const id of kids) { const sub = runs[id]; if (sub) out.push(...outsideOf(sub, runs, covered, seen)); }
  }
  return out;
}

/** True when a run changed something in Mini (a write that was not simulated). */
const wroteLocally = (run: Run) => run.steps.some((s) => s.status === "ok" && !s.simulated && s.kind === "tool" && (s.risk === "write_local" || s.risk === "destructive"));

/**
 * What a rewind to just before the person's message `itemId` covers: the message and every turn after it, the files
 * their runs changed (from the checkpoints still kept), and what they did outside Mini.
 */
export function replayScope(conv: Conversation, itemId: string, runs: Readonly<Record<string, Run | undefined>>): ReplayScopeResult {
  const idx = conv.items.findIndex((i) => i.id === itemId);
  const item = conv.items[idx];
  if (idx < 0 || !item || item.kind !== "user") return { ok: false, reason: "That message is no longer in this chat." };
  const runIds: string[] = [];
  let laterMessages = 0;
  for (let i = idx; i < conv.items.length; i++) {
    const it = conv.items[i]!;
    if (it.kind === "run" && !runIds.includes(it.runId)) runIds.push(it.runId);
    else if (it.kind === "user" && i > idx) laterMessages++;
  }
  const files: FileSnapshot[] = [];
  const outside: string[] = [];
  let untracked = 0;
  const seen = new Set<string>();
  for (const id of runIds) {
    const cp = findCheckpointForItem(conv, id);
    if (cp) files.push(...cp.files);
    const run = runs[id];
    if (!run) continue;
    if (!cp && wroteLocally(run)) untracked++;
    const covered = new Set((cp?.files ?? []).map((f) => f.action));
    outside.push(...outsideOf(run, runs, covered, seen));
  }
  files.sort((a, b) => a.at - b.at);
  return { ok: true, scope: { itemId, hiddenItems: conv.items.length - idx, laterMessages, runIds, files, untracked, outside: [...new Set(outside)] } };
}

const ctxOf = (conv: Conversation): RunContext | undefined => (conv.projectId ? { workspace: conv.projectWorkspace, project: conv.projectId } : undefined);

/** Put the scope's files back as they were before its first run: checked first, a file changed since is left alone. */
export function rewindScopeFiles(p: Pick<AgentPlatform, "invoke" | "store">, conv: Conversation, scope: ReplayScope, opts: { dryRun?: boolean } = {}): Promise<RewindFilesResult> {
  return restoreSnapshots(p, `replay:${scope.itemId}`, scope.files, ctxOf(conv), opts.dryRun ? { dryRun: true } : {});
}

// ---------------------------------------------------------------- Undo: the files back as the runs left them

export interface ReapplyResult {
  /** Labels written back, in the order they ran. */
  changed: string[];
  /** Labels left alone, with why. */
  skipped: { path: string; reason: string }[];
  errors: string[];
}

type Current = { state: "text"; text: string } | { state: "missing" } | { state: "unknown" };

const errorCode = (e: unknown): string | undefined => {
  const o = e as { code?: unknown; error?: { code?: unknown } } | undefined;
  return typeof o?.code === "string" ? o.code : typeof o?.error?.code === "string" ? o.error.code : undefined;
};

async function readCurrent(p: Pick<AgentPlatform, "invoke">, f: FileSnapshot, task: string, ctx: RunContext | undefined, has: (id: string) => boolean): Promise<Current> {
  const prefix = appPrefix(f.action);
  const action = f.path ? `${prefix}.read.v1` : `${prefix}.get.v1`;
  if (!has(action)) return { state: "unknown" };
  try {
    const r = await p.invoke(action, f.path ? { path: f.path } : { id: f.id }, task, "read", ctx);
    if (r.status !== "ok") return r.status === "denied" && errorCode(r.error) === "not_found" ? { state: "missing" } : { state: "unknown" };
    const text = contentOf(r.output);
    return text === undefined ? { state: "unknown" } : { state: "text", text };
  } catch (e) {
    return errorCode(e) === "not_found" ? { state: "missing" } : { state: "unknown" };
  }
}

/**
 * The inverse of a rewind, for the files it put back (`labels`, as `RewindFilesResult.changed` names them): each is
 * written again as the last run left it, oldest change first. A file is only written while it still is exactly as the
 * rewind left it (its content from before the runs, or absent for one they made); anything else is left alone.
 */
export async function reapplyScopeFiles(p: Pick<AgentPlatform, "invoke" | "store">, conv: Conversation, files: readonly FileSnapshot[], labels: readonly string[], itemId: string): Promise<ReapplyResult> {
  const result: ReapplyResult = { changed: [], skipped: [], errors: [] };
  const want = new Set(labels);
  if (!want.size) return result;
  const ctx = ctxOf(conv);
  const task = `replay-undo:${itemId}`;
  const lister = (p as Partial<AgentPlatform>).listTools;
  const catalog = lister ? new Set((await lister.call(p).catch(() => [])).map((a) => a.id)) : undefined;
  const has = (id: string) => !catalog || catalog.has(id);
  const groups = new Map<string, { first: FileSnapshot; last: FileSnapshot }>();
  for (const f of [...files].sort((a, b) => a.at - b.at)) {
    if (!f.id && !f.path) continue;
    const g = groups.get(fileKey(f));
    if (g) g.last = f;
    else groups.set(fileKey(f), { first: f, last: f });
  }
  const skip = (path: string, reason: string) => result.skipped.push({ path, reason });
  for (const { first, last } of [...groups.values()].sort((a, b) => a.last.at - b.last.at)) {
    const path = snapshotLabel(first);
    if (!want.has(path)) continue;
    const prefix = appPrefix(first.action);
    const after = (await loadSnapshotText(p.store, last.afterRef)) ?? last.afterContent;
    if (after === undefined) { skip(path, "No copy of what the run left was kept."); continue; }
    if (!first.path && !first.existed) { skip(path, "A note the run made cannot be made again as the same note."); continue; }
    const action = first.path ? (PATH_WRITERS.has(first.action) ? first.action : `${prefix}.write.v1`) : `${prefix}.update.v1`;
    if (!has(action)) { skip(path, `This host has no ${action}.`); continue; }
    // Still as the rewind left it? Before the runs' content, or absent for a file they made.
    const current = await readCurrent(p, last, task, ctx, has);
    let untouched: boolean | undefined;
    if (!first.existed) untouched = current.state === "missing" ? true : current.state === "text" ? false : undefined;
    else if (current.state === "text") {
      const before = first.sha256 ?? (await snapshotBefore(p.store, first).then((t) => (t === undefined ? undefined : contentHash(t))));
      untouched = before === undefined ? undefined : (await contentHash(current.text)) === before;
    } else untouched = current.state === "missing" ? false : undefined;
    if (untouched === undefined) { skip(path, "Cannot verify whether the file changed since the rewind."); continue; }
    if (!untouched) { skip(path, "It was changed after the rewind, so it is left alone."); continue; }
    try {
      const res = await p.invoke(action, first.path ? { path: first.path, content: after } : { id: first.id, text: after }, task, undefined, ctx);
      if (res.status === "ok") result.changed.push(path);
      else if (res.status === "pending") result.errors.push(`${path}: waiting for your OK in Requests.`);
      else result.errors.push(`${path}: ${res.error?.message ?? "not allowed"}`);
    } catch (e) {
      result.errors.push(`${path}: ${e instanceof Error ? e.message : String(e)}`);
    }
  }
  return result;
}
