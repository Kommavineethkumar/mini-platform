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
function outsideOf(run: Run, runs: Readonly<Record<string, Run | undefined>>, covered: ReadonlySet<string>, seen: Set<string>, except: ReadonlySet<string>): string[] {
  if (seen.has(run.id)) return [];
  seen.add(run.id);
  const out: string[] = [];
  for (const s of run.steps) {
    if (outsideStep(s, covered) && !except.has(`${run.id}:${s.id}`)) out.push(s.title.split(" · ")[0]?.trim() || s.action || "An action");
    const kids = [s.subRunId, ...(s.children ?? []).map((k) => k.subRunId)].filter((x): x is string => !!x);
    for (const id of kids) { const sub = runs[id]; if (sub) out.push(...outsideOf(sub, runs, covered, seen, except)); }
  }
  return out;
}

/** True when a run changed something in Mini (a write that was not simulated). */
export const wroteLocally = (run: Run) => run.steps.some((s) => s.status === "ok" && !s.simulated && s.kind === "tool" && (s.risk === "write_local" || s.risk === "destructive"));

/**
 * What a rewind to just before the person's message `itemId` covers: the message and every turn after it, the files
 * their runs changed (from the checkpoints still kept), and what they did outside Mini. Steps named in `opts.except`
 * (`<runId>:<stepId>`) are left out of `outside`: their own apps can take them back (core/replay-turn-apps.ts).
 */
export function replayScope(conv: Conversation, itemId: string, runs: Readonly<Record<string, Run | undefined>>, opts: { except?: ReadonlySet<string> } = {}): ReplayScopeResult {
  const except = opts.except ?? new Set<string>();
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
    outside.push(...outsideOf(run, runs, covered, seen, except));
  }
  files.sort((a, b) => a.at - b.at);
  return { ok: true, scope: { itemId, hiddenItems: conv.items.length - idx, laterMessages, runIds, files, untracked, outside: [...new Set(outside)] } };
}

/**
 * The scope with the files the person chose to keep as they are now (by `snapshotLabel`) left out: they are not put
 * back, so Undo never writes them either. The chat's turns are set aside all the same. `kept` names the ones left out.
 */
export function keepFiles(scope: ReplayScope, keep: Iterable<string> | undefined): ReplayScope & { kept: string[] } {
  const want = new Set(keep ?? []);
  if (!want.size) return { ...scope, kept: [] };
  const kept = new Set<string>();
  const files = scope.files.filter((f) => {
    const label = snapshotLabel(f);
    if (!want.has(label)) return true;
    kept.add(label);
    return false;
  });
  return { ...scope, files, kept: [...kept] };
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

// ---------------------------------------------------------------- The scrubber: the chat as it was at a turn

/** One of the person's messages and the replies that followed it, up to their next message. */
export interface ReplayTurn {
  /** The message's item id. */
  itemId: string;
  /** Its index in `Conversation.items`. */
  index: number;
  text: string;
  at: number;
  /** The runs of this turn, oldest first. */
  runIds: string[];
}

/** A file the chat's kept checkpoints cover, as it was at one turn. */
export interface ReplayFileAt {
  label: string;
  /** Changes kept for it up to and including this turn (0: as before the chat changed it). */
  version: number;
  /** Changes kept for it in the whole chat. */
  versions: number;
  /** Turns from this one to its next change; absent when it is not changed after this turn. */
  changedIn?: number;
  /** False when the chat made it and it did not exist yet at this turn. */
  exists: boolean;
  /** "v1 here, changed 2 turns later". */
  summary: string;
}

/** The chat as it was after turn `turn` (1-based) of `total`, read only. */
export interface ReplayPoint {
  turn: number;
  total: number;
  /**
   * The next turn's message: the thread is shown dimmed from it on, and "Rewind to here" rewinds to just before it, so
   * this turn is kept. Absent at the newest turn.
   */
  rewindItemId?: string;
  /** Turns after this one. */
  laterTurns: number;
  /** Files changed later first, then the ones that stay as they are. */
  files: ReplayFileAt[];
  /** What the later turns did outside Mini: listed, never rewound. */
  outside: string[];
  /** Later runs that changed files whose copies are no longer kept. */
  untracked: number;
}

/** The person's messages in order, each with the runs that answered it. Items before the first message belong to none. */
export function replayTurns(conv: Conversation): ReplayTurn[] {
  const turns: ReplayTurn[] = [];
  conv.items.forEach((it, index) => {
    if (it.kind === "user") turns.push({ itemId: it.id, index, text: it.text, at: it.at, runIds: [] });
    else if (it.kind === "run") {
      const t = turns[turns.length - 1];
      if (t && !t.runIds.includes(it.runId)) t.runIds.push(it.runId);
    }
  });
  return turns;
}

const turnsWord = (n: number) => `${n} ${n === 1 ? "turn" : "turns"}`;

function fileSummary(f: Omit<ReplayFileAt, "summary" | "label">, existedFirst: boolean): string {
  const later = f.changedIn === undefined ? undefined : `${turnsWord(f.changedIn)} later`;
  if (f.version === 0) {
    if (!existedFirst) return `not made yet, made ${later ?? "later"}`;
    return `as it was before this chat, changed ${later ?? "later"}`;
  }
  if (!f.exists) return later ? `removed here, changed again ${later}` : "removed here";
  return later ? `v${f.version} here, changed ${later}` : `v${f.version} here, as the chat left it`;
}

/**
 * The chat as it was after turn `turn` (1-based): which items come later, each file the kept checkpoints cover as it was
 * then ("v1 here, changed 2 turns later"), and what the later turns did that no rewind takes back. Pure: reads only.
 */
export function replayAt(conv: Conversation, runs: Readonly<Record<string, Run | undefined>>, turn: number, turns: readonly ReplayTurn[] = replayTurns(conv)): ReplayPoint {
  const total = turns.length;
  const k = Math.max(1, Math.min(total, Math.round(turn)));
  const next = turns[k];
  // Per file: the turns that changed it, oldest first, and whether it existed before the first.
  const byFile = new Map<string, { label: string; existed: boolean; turns: number[]; lastExists: Map<number, boolean> }>();
  turns.forEach((t, i) => {
    for (const runId of t.runIds) {
      const cp = findCheckpointForItem(conv, runId);
      for (const f of [...(cp?.files ?? [])].sort((a, b) => a.at - b.at)) {
        if (!f.id && !f.path) continue;
        const key = fileKey(f);
        let g = byFile.get(key);
        if (!g) byFile.set(key, (g = { label: snapshotLabel(f), existed: f.existed, turns: [], lastExists: new Map() }));
        if (!g.turns.includes(i + 1)) g.turns.push(i + 1);
        // A delete leaves no file; anything else leaves one.
        g.lastExists.set(i + 1, !/\.delete\.v\d+$/.test(f.action));
      }
    }
  });
  const files: ReplayFileAt[] = [];
  for (const g of byFile.values()) {
    const done = g.turns.filter((t) => t <= k);
    const nextTurn = g.turns.find((t) => t > k);
    const version = done.length;
    const exists = version === 0 ? g.existed : g.lastExists.get(done[done.length - 1]!) ?? true;
    const base = { version, versions: g.turns.length, exists, ...(nextTurn !== undefined ? { changedIn: nextTurn - k } : {}) };
    files.push({ label: g.label, ...base, summary: fileSummary(base, g.existed) });
  }
  files.sort((a, b) => (a.changedIn === undefined ? 1 : 0) - (b.changedIn === undefined ? 1 : 0) || (a.changedIn ?? 0) - (b.changedIn ?? 0) || a.label.localeCompare(b.label));
  const point: ReplayPoint = { turn: k, total, laterTurns: total - k, files, outside: [], untracked: 0 };
  if (!next) return point;
  // The turn's own replies stay lit; the next message and everything after it is dimmed, and is what a rewind sets aside.
  point.rewindItemId = next.itemId;
  const scope = replayScope(conv, next.itemId, runs);
  if (scope.ok) { point.outside = scope.scope.outside; point.untracked = scope.scope.untracked; }
  return point;
}
