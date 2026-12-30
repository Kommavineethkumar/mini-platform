// Conflict-checked file restore for a checkpoint: put back what a run changed, newest change first, from the full
// out-of-band copies `snapshots.ts` keeps. Before overwriting anything it reads the file (or note) again and compares
// it with what the run left behind; a file changed since then is reported as a conflict unless its exact current state was reviewed.
import { diffLines, splitLines } from "./diff";
import { PATH_WRITERS } from "./files";
import { MAX_SNAPSHOT_FILES, SNAPSHOT_MAX_BYTES, byteSize, contentHash, fileTextOf, isUnsafeSnapshot, loadSnapshotText, snapshotBefore, snapshotName } from "./snapshots";
import type { AgentPlatform, Conversation, FileSnapshot, RewindConflict, RewindFilesResult, RewindPlanStep, RewindReviewedFile, RunContext } from "./types";

type RewindTarget = Pick<RewindPlanStep, "path" | "action">;
const targetKey = ({ path, action }: RewindTarget) => JSON.stringify([path, action]);

export interface RewindFilesOptions {
  /** Plan and check only: no mutating action is invoked. */
  dryRun?: boolean;
  /** Only overwrite a reviewed file if it still has the reviewed state. */
  reviewed?: readonly RewindReviewedFile[];
  /** Only these paths (or note ids / `notes/<id>`). */
  paths?: string[];
  /** Only these reviewed path/action pairs. An empty selection restores nothing. */
  targets?: readonly RewindTarget[];
  /** The task id the host invocations go under (default `rewind:<checkpointId>`). */
  task?: string;
}

const appPrefix = (action: string) => action.split(".").slice(0, -2).join(".");
const fileKey = (f: FileSnapshot) => `${f.app}\u0000${f.id ?? ""}\u0000${f.path ?? ""}`;
const label = snapshotName;
/** Files' own way to remove a file: to Trash, where the person can still find it. For an app with no delete of its own (the Editor). */
const TRASH_FILE = "files.trash.v1";
const errorCode = (e: unknown): string | undefined => {
  const o = e as { code?: unknown; error?: { code?: unknown } } | undefined;
  return typeof o?.code === "string" ? o.code : typeof o?.error?.code === "string" ? o.error.code : undefined;
};
const errMessage = (e: unknown): string => {
  if (typeof e === "string") return e;
  const o = e as { message?: string; error?: { message?: string } } | undefined;
  return o?.error?.message ?? o?.message ?? String(e);
};

interface FileGroup {
  /** The first snapshot of the file in the checkpoint: what was there before the run. */
  first: FileSnapshot;
  /** The last one: what the run left behind. */
  last: FileSnapshot;
  /** Before one of the later changes it held words that none of these changes wrote. */
  between?: true;
}

/** Said of a file that goes back past somebody else's change to it. The copy the last change left has that change in it, so Redo brings it back. */
export const BETWEEN = "You or something else changed it in between too, and that goes as well.";
/** The run whose copy this is, from where the copy is kept. */
const runOf = (f: FileSnapshot) => /^snap:(.+):\d+:(?:before|after)$/.exec(f.contentRef ?? f.afterRef ?? "")?.[1] ?? "";
/** The same text, as far as the copies tell; undefined when they don't. */
const sameText = (a: { sha?: string; text?: string }, b: { sha?: string; text?: string }): boolean | undefined =>
  a.sha && b.sha ? a.sha === b.sha : a.text !== undefined && b.text !== undefined ? a.text === b.text : undefined;

/** Whether a file held something new to these copies before one of its later changes: a person's edit, a command, another app. */
function changedBetween(copies: readonly FileSnapshot[], full: ReadonlySet<string>): boolean {
  const known: { sha?: string; text?: string }[] = [];
  return copies.some((f, i) => {
    const before = { sha: f.sha256, text: f.truncated ? undefined : f.beforeContent };
    const same = known.map((k) => sameText(k, before));
    known.push(before, { sha: f.afterSha256, text: f.afterContent });
    // A run that changed very much lets go of the copies in the middle: there nobody can tell.
    return i > 0 && f.existed && same.length > 0 && same.every((x) => x === false) && !(full.has(runOf(f)) && runOf(copies[i - 1] as FileSnapshot) === runOf(f));
  });
}

/** One group per file, newest change first. */
function groupFiles(files: readonly FileSnapshot[]): FileGroup[] {
  const groups = new Map<string, FileSnapshot[]>();
  const perRun = new Map<string, number>();
  for (const f of [...files].sort((a, b) => a.at - b.at)) {
    perRun.set(runOf(f), (perRun.get(runOf(f)) ?? 0) + 1);
    if (!f.id && !f.path) continue;
    const g = groups.get(fileKey(f));
    if (g) g.push(f);
    else groups.set(fileKey(f), [f]);
  }
  const full = new Set([...perRun].filter(([, n]) => n >= MAX_SNAPSHOT_FILES).map(([r]) => r));
  return [...groups.values()].map((g): FileGroup => ({ first: g[0] as FileSnapshot, last: g[g.length - 1] as FileSnapshot, ...(changedBetween(g, full) ? { between: true as const } : {}) }))
    .sort((a, b) => b.last.at - a.last.at);
}

/** Whether Undo under the reply put back every file the run changed (`RunCheckpoint.undone`), so only Redo is left to offer. */
export function allUndone(cp: { files: readonly FileSnapshot[]; undone?: { files: string[] } }): boolean {
  const back = new Set(cp.undone?.files ?? []);
  return back.size > 0 && cp.files.every((f) => (!f.id && !f.path) || back.has(label(f)));
}

/** What a run did to its files, for the one-line receipt under a turn. `lines` is absent when any copy was stored shortened. */
export interface RunReceipt {
  files: number;
  lines?: { added: number; removed: number };
}

/** Counts the files a run changed and, when every full copy is kept inline, the lines added and removed. */
export function runReceipt(files: readonly FileSnapshot[]): RunReceipt {
  const groups = groupFiles(files);
  let added = 0;
  let removed = 0;
  let exact = true;
  for (const { first, last } of groups) {
    const before = first.existed ? first.beforeContent : "";
    const after = last.afterContent;
    if (before === undefined || after === undefined || first.truncated || first.contentRef || last.afterRef) { exact = false; continue; }
    for (const op of diffLines(splitLines(before), splitLines(after))) {
      if (op.kind === "insert") added++;
      else if (op.kind === "delete") removed++;
    }
  }
  return { files: groups.length, ...(exact ? { lines: { added, removed } } : {}) };
}

/** What the run left behind, as a hash; undefined when the snapshot does not tell. */
async function expectedAfterHash(p: Pick<AgentPlatform, "store">, f: FileSnapshot): Promise<string | undefined> {
  if (f.afterSha256) return f.afterSha256;
  const full = await loadSnapshotText(p.store, f.afterRef);
  if (full !== undefined) return contentHash(full);
  return typeof f.afterContent === "string" ? contentHash(f.afterContent) : undefined;
}

export type Current = { state: "text"; text: string } | { state: "missing" } | { state: "unknown" };

/** The file or note as it is now, read through the app's own read action (also Replay's "Read the file now"). */
export async function readCurrent(p: Pick<AgentPlatform, "invoke">, f: FileSnapshot, task: string, ctx: RunContext | undefined, has: (id: string) => boolean): Promise<Current> {
  const prefix = appPrefix(f.action);
  // Files shows some kinds of file in its own way (a table as rows); the Editor, when it is there, gives any file's exact text.
  const reader = prefix === "files" && has("editor.read.v1") ? "editor" : prefix;
  const action = f.path ? `${reader}.read.v1` : `${prefix}.get.v1`;
  if (!has(action)) return { state: "unknown" };
  try {
    const r = await p.invoke(action, f.path ? { path: f.path } : { id: f.id }, task, "read", ctx);
    if (r.status !== "ok") return r.status === "denied" && errorCode(r.error) === "not_found" ? { state: "missing" } : { state: "unknown" };
    const text = fileTextOf(r.output);
    return text === undefined ? { state: "unknown" } : { state: "text", text };
  } catch (e) {
    return errorCode(e) === "not_found" ? { state: "missing" } : { state: "unknown" };
  }
}

/** Where the person's own version of a file is kept when they choose to replace it, beside the run's own copies of it. */
const mineKey = (id: string, last: FileSnapshot, n: number) => {
  const ref = last.afterRef ?? last.contentRef;
  return ref ? ref.replace(/:(before|after)$/, ":mine") : `snap:${id.replace(/[^\w.-]+/g, "_")}:${n}:mine`;
};

/** Remember on the chat where the person's own versions are kept (`RewindFilesResult.mine`), in place. */
export function noteMine(conv: Conversation, mine: RewindFilesResult["mine"]): void {
  for (const { path, ref } of mine ?? []) {
    const all = (conv.checkpoints ?? []).flatMap((c) => c.files).filter((f) => label(f) === path).sort((a, b) => a.at - b.at);
    const last = all[all.length - 1];
    if (last) last.mineRef = ref;
  }
}

/**
 * Restore the files a checkpoint's run changed. Loads each file's full before-content (`contentRef`, else a safe
 * inline copy), re-reads the file and compares it with the run's after-state; a file modified since the run is a
 * `RewindConflict` and is skipped without a matching review. With `dryRun` the exact plan and conflicts come back and no
 * mutating action runs.
 */
export async function rewindFiles(
  p: Pick<AgentPlatform, "invoke" | "store">,
  conv: Conversation,
  checkpointId: string,
  opts: RewindFilesOptions = {},
): Promise<RewindFilesResult> {
  const checkpoint = conv.checkpoints?.find((c) => c.id === checkpointId);
  if (!checkpoint) return { checkpointId, plan: [], restored: 0, deleted: 0, skipped: 0, conflicts: [], errors: ["That checkpoint is no longer kept."], changed: [] };
  const ctx: RunContext | undefined = conv.projectId ? { workspace: conv.projectWorkspace, project: conv.projectId } : undefined;
  return restoreSnapshots(p, checkpointId, checkpoint.files, ctx, opts);
}

/**
 * The restore itself, for any list of snapshots (a checkpoint's, or the files an Agent change set wrote): the same
 * re-read and hash check per file, the same skip-on-conflict. `id` names the result and the default task.
 */
export async function restoreSnapshots(
  p: Pick<AgentPlatform, "invoke" | "store">,
  id: string,
  files: readonly FileSnapshot[],
  ctx: RunContext | undefined,
  opts: RewindFilesOptions = {},
): Promise<RewindFilesResult> {
  const result: RewindFilesResult = { checkpointId: id, plan: [], restored: 0, deleted: 0, skipped: 0, conflicts: [], errors: [], changed: [] };
  const task = opts.task ?? `rewind:${id}`;
  // The host's catalog, when this platform can list it: steps whose action it lacks are reported, not attempted.
  const lister = (p as Partial<AgentPlatform>).listTools;
  const catalog = lister ? new Set((await lister.call(p).catch(() => [])).map((a) => a.id)) : undefined;
  const has = (id: string) => !catalog || catalog.has(id);
  const wanted = opts.paths?.length ? new Set(opts.paths) : undefined;
  const targets = opts.targets === undefined ? undefined : new Set(opts.targets.map(targetKey));
  const conflict = (step: RewindPlanStep, reason: RewindConflict["reason"], why: string) => {
    result.conflicts.push({ path: step.path, action: step.action, reason });
    result.plan.push({ ...step, op: "skip", reason: why });
    result.skipped++;
  };

  for (const [n, { first, last, between }] of groupFiles(files).entries()) {
    const path = label(first);
    const title = first.path ? undefined : last.title ?? first.title;
    if (wanted && !wanted.has(path) && !(first.path && wanted.has(first.path)) && !(first.id && wanted.has(first.id))) continue;
    const prefix = appPrefix(first.action);
    if (!prefix) continue;
    const action = first.existed
      ? first.path ? (PATH_WRITERS.has(first.action) ? first.action : `${prefix}.write.v1`) : `${prefix}.update.v1`
      : first.deleteAction ?? (first.path && (prefix === "files" || (catalog && !catalog.has(`${prefix}.delete.v1`) && catalog.has(TRASH_FILE))) ? TRASH_FILE : `${prefix}.delete.v1`);
    if (targets && !targets.has(targetKey({ path, action }))) continue;
    let step: RewindPlanStep;
    let before: string | undefined;
    if (first.existed) {
      before = await snapshotBefore(p.store, first);
      step = { path, action, op: "restore", ...(title ? { title } : {}) };
      if (before === undefined) {
        if (isUnsafeSnapshot(first)) conflict(step, "truncated_legacy", "Only part of how it was is kept, so putting it back would lose text.");
        else {
          result.plan.push({ ...step, op: "skip", reason: "No copy of how it was is kept." });
          result.skipped++;
        }
        continue;
      }
      step.input = first.path ? { path: first.path, content: before } : { id: first.id, text: before };
    } else {
      step = { path, action, op: "delete", input: first.id ? { id: first.id } : { path: first.path }, ...(title ? { title } : {}) };
    }
    if (!has(step.action)) {
      conflict(step, "missing_restore_action", "Mini can't put this back here.");
      continue;
    }
    // Has anyone changed it since the run? Compare what is there now with what the run left behind.
    const current = await readCurrent(p, last, task, ctx, has);
    if (current.state === "missing" && step.op === "delete") {
      result.plan.push({ ...step, op: "skip", reason: "Already removed.", already: true });
      result.skipped++;
      continue;
    }
    const expected = await expectedAfterHash(p, last);
    if (current.state === "unknown" || (current.state === "text" && expected === undefined)) {
      const reason = "Mini could not check whether it was changed since.";
      result.plan.push({ ...step, op: "skip", reason });
      result.errors.push(`${path}: ${reason}`);
      result.skipped++;
      continue;
    }
    const sha256 = current.state === "missing" ? null : await contentHash(current.text);
    // Put back already (Undo under the reply, or by hand): nothing to do, and nobody's later work.
    if (before !== undefined && sha256 !== null && sha256 !== expected && sha256 === await contentHash(before)) {
      result.plan.push({ ...step, op: "skip", reason: "Already as it was.", already: true });
      result.skipped++;
      continue;
    }
    const approved = opts.reviewed?.find(file => file.path === path && file.action === step.action);
    if (approved && approved.sha256 !== sha256) {
      const reason = "It was changed again since you looked. Check it again.";
      conflict(step, "modified_since_run", reason);
      result.errors.push(`${path}: ${reason}`);
      continue;
    }
    const modified = sha256 === null || sha256 !== expected;
    if (modified && !approved) {
      result.reviewedFiles ??= [];
      result.reviewedFiles.push({ path, action: step.action, sha256 });
      conflict(step, "modified_since_run", sha256 === null ? "It was removed later." : "It was changed later.");
      continue;
    }
    if (between) step = { ...step, between, reason: BETWEEN };
    result.plan.push(step);
    if (opts.dryRun) continue;
    // Their own later version goes only once a copy of it is kept, so this too can be undone.
    let mine: { path: string; ref: string } | undefined;
    if (modified && current.state === "text") {
      const ref = mineKey(id, last, n);
      try {
        if (byteSize(current.text) > SNAPSHOT_MAX_BYTES) throw new Error("it is too big to keep a copy of");
        await p.store.set(ref, current.text);
        mine = { path, ref };
      } catch (e) {
        result.errors.push(`${path}: left as it is, because no copy of your version could be kept (${errMessage(e)}).`);
        continue;
      }
    }
    try {
      const res = await p.invoke(step.action, step.input, task, undefined, ctx);
      if (res.status === "ok") {
        if (step.op === "delete") result.deleted++;
        else result.restored++;
        result.changed.push(path);
        if (mine) result.mine = [...(result.mine ?? []), mine];
      } else if (res.status === "pending") result.errors.push(`${path}: waiting for your OK in Requests.`);
      else result.errors.push(`${path}: ${res.error?.message ?? "not allowed"}`);
    } catch (e) {
      result.errors.push(`${path}: ${errMessage(e)}`);
    }
  }
  return result;
}

const NOTE_PATHS = 12;
export const NOTE_LINES = 6;

/** Names the files in a note: the first few, then how many more. */
const nameFiles = (paths: readonly string[]) => (paths.length > NOTE_PATHS ? `${paths.slice(0, NOTE_PATHS).join(", ")} and ${paths.length - NOTE_PATHS} more` : paths.join(", "));

/**
 * Remember, on the chat, that the person put files back (`back`) or wrote them again as the agent left them (`again`), so
 * the agent's next message says so. Nothing is added when no file changed, and the line of a change that was undone before the
 * agent heard of it goes. Only the newest few lines are kept.
 */
export function noteFileChange(conv: Conversation, how: "back" | "again", changed: readonly string[]): void {
  const paths = [...new Set(changed)];
  if (!paths.length) return;
  const back = (names: readonly string[]) => `The person took back some of your earlier changes. These files were put back to how they were before: ${nameFiles(names)}.`;
  const notes = conv.fileNotes ?? [];
  // Undone before the agent was told: nothing changed for it.
  if (how === "again" && [paths, [...paths].reverse()].some((x) => notes.at(-1) === back(x))) {
    if (notes.length > 1) conv.fileNotes = notes.slice(0, -1);
    else delete conv.fileNotes;
    return;
  }
  const line = how === "back" ? back(paths) : `The person undid that. These files were written again as you left them: ${nameFiles(paths)}.`;
  conv.fileNotes = [...notes, line].slice(-NOTE_LINES);
}

/** The note for the agent's next message, and clears it from the chat; undefined when there is none. */
export function takeFileNotes(conv: Conversation): string | undefined {
  const notes = conv.fileNotes;
  delete conv.fileNotes;
  return notes?.length ? `[Mini: ${notes.join(" ")} Read them again before relying on what you saw earlier.]` : undefined;
}
