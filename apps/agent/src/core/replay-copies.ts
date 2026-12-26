// Replay (labs, app setting `labsReplay`): what this chat keeps, and letting go of it. The hub's trade-off for Replay is
// "needs a checkpoint per step, so storage grows with long runs"; this is the storage view for those kept copies. For
// each run with a checkpoint it counts the copies of files from before and after the run's writes (`snapshots.ts`) and
// their size, read from the store only.
//
// "Let go of these copies" is the one thing here that changes anything, and only on the person's second press. It drops
// the texts of one run's copies, keeps what they were about (which file, its hashes, whether the run made it), and says
// first what that costs: a rewind can no longer put back a file the run changed, though it still removes a file the run
// made. Undo writes every copy back as it was, while the checkpoint is still there. Nothing on disk changes either way,
// and it is refused while a run is going or while Undo rewind still needs those copies.
//
// For a long chat, "Let go of everything before turn N" does the same for every earlier run in one change of the chat
// (`letGoBeforeScope`, `letGoCopiesBefore`), leaving out runs Undo rewind needs and runs in a set-aside branch, and only
// when the runs are the ones the person was shown. `undoLetGoAll` puts them all back, or none.
import { findCheckpointForItem } from "./branch";
import { deepCopy } from "./copy";
import { replayTurns, snapshotLabel } from "./replay";
import { stepUndoHolds } from "./replay-step-undo";
import { byteSize, deleteRefs, snapshotRefs } from "./snapshots";
import type { Conversation, FileSnapshot, KvStore, RunCheckpoint } from "./types";

/** A store this view can only read from. */
export type CopyReader = Pick<KvStore, "get">;

/** One run's kept copies. */
export interface KeptRun {
  checkpointId: string;
  runId: string;
  /** The turn (1-based) whose run this is; absent for a run in a set-aside branch. */
  turn?: number;
  /** When the run started. */
  at: number;
  /** Copies with text kept: a file's before and after count as two. */
  copies: number;
  /** Their size in bytes, out of band and inline. */
  bytes: number;
  /** The files they are copies of. */
  labels: string[];
  /** Copies already let go (their texts dropped), counted by file change. */
  letGo: number;
  /** Why these can't be let go now, or absent when they can. */
  held?: string;
}

export interface KeptCopies {
  runs: KeptRun[];
  copies: number;
  bytes: number;
}

/** What letting go of one run's copies would cost, checked first. */
export interface LetGoScope {
  checkpointId: string;
  runId: string;
  turn?: number;
  copies: number;
  bytes: number;
  /** Files the run changed that a rewind could no longer put back. */
  lost: string[];
  /** Files the run made: a rewind still removes them, as that needs no copy. */
  made: string[];
}

/** What Undo needs: the run's copies as they were, and the texts kept out of band. Held in memory only. */
export interface LetGoUndo {
  checkpointId: string;
  runId: string;
  turn?: number;
  /** When they were let go (the mark on each snapshot). */
  at: number;
  files: FileSnapshot[];
  texts: [string, string][];
}

export type LetGoResult = { ok: true; undo: LetGoUndo; copies: number; bytes: number } | { ok: false; reason: string };

/** What the let-go and its Undo need: the chat's store and a checked edit of the open chat. */
export interface CopyHost {
  store: KvStore;
  /** Change the open chat's stored object (refused while it runs); `false` from `fn` changes nothing. */
  edit(fn: (c: Conversation) => unknown): Promise<Conversation>;
}

const fileKey = (f: FileSnapshot) => `${f.app}\u0000${f.id ?? ""}\u0000${f.path ?? ""}`;

/** A snapshot still holds text: a full copy out of band or one inline. */
export const hasCopy = (f: FileSnapshot): boolean => !!f.contentRef || !!f.afterRef || f.beforeContent !== undefined || f.afterContent !== undefined;

/** The snapshot with its texts dropped and the mark that they were let go; what it was about stays. */
export function withoutCopy(f: FileSnapshot, at: number): FileSnapshot {
  const { beforeContent: _b, afterContent: _a, contentRef: _c, afterRef: _r, ...meta } = f;
  return { ...meta, letGoAt: at };
}

/** The checkpoint each run's copies live in: the newest for that run, as the rest of Replay reads them. */
function checkpointsOf(conv: Conversation): RunCheckpoint[] {
  const seen = new Set<string>();
  const out: RunCheckpoint[] = [];
  for (const cp of conv.checkpoints ?? []) {
    if (seen.has(cp.runId)) continue;
    seen.add(cp.runId);
    const newest = findCheckpointForItem(conv, cp.runId);
    if (newest) out.push(newest);
  }
  return out.sort((a, b) => a.createdAt - b.createdAt);
}

function turnOf(conv: Conversation): Map<string, number> {
  const m = new Map<string, number>();
  replayTurns(conv).forEach((t, i) => { for (const r of t.runIds) m.set(r, i + 1); });
  return m;
}

/** Why a run's copies must stay: Undo rewind still needs them, or nothing is left to let go. */
function heldWhy(conv: Conversation, cp: RunCheckpoint): string | undefined {
  if (conv.replayUndo?.runIds.includes(cp.runId)) return "Undo rewind still needs these copies.";
  if (stepUndoHolds(conv, cp.id)) return "Undo of a take-back under the chat still needs these copies.";
  if (!cp.files.some(hasCopy)) return "Nothing is kept from this run.";
  return undefined;
}

// An absent key has no copy. A rejected read cannot say whether a copy is there.
type CopySize = number | "unreadable";

async function sizeOf(store: CopyReader, f: FileSnapshot, read: Map<string, Promise<CopySize>>) {
  let copies = 0;
  let bytes = 0;
  let unreadable = false;
  for (const ref of snapshotRefs(f)) {
    let p = read.get(ref);
    if (!p) {
      p = Promise.resolve().then(() => store.get<unknown>(ref)).then((v) => (typeof v === "string" ? byteSize(v) : -1), () => "unreadable" as const);
      read.set(ref, p);
    }
    const n = await p;
    if (n === "unreadable") unreadable = true;
    else if (n >= 0) { copies++; bytes += n; }
  }
  if (f.beforeContent !== undefined) { bytes += byteSize(f.beforeContent); if (!f.contentRef) copies++; }
  if (f.afterContent !== undefined) { bytes += byteSize(f.afterContent); if (!f.afterRef) copies++; }
  return { copies, bytes, unreadable };
}

async function measure(store: CopyReader, cp: RunCheckpoint, read = new Map<string, Promise<CopySize>>()) {
  let copies = 0;
  let bytes = 0;
  let unreadable = false;
  const labels: string[] = [];
  for (const f of cp.files) {
    const s = await sizeOf(store, f, read);
    copies += s.copies;
    bytes += s.bytes;
    unreadable ||= s.unreadable;
    if (s.copies && (f.id || f.path)) labels.push(snapshotLabel(f));
  }
  return { copies, bytes, unreadable, labels: [...new Set(labels)] };
}

/** Every run of the chat that kept copies, oldest first, with what they hold and their size. Reads only. */
export async function keptCopies(store: CopyReader, conv: Conversation): Promise<KeptCopies> {
  const turns = turnOf(conv);
  const read = new Map<string, Promise<CopySize>>();
  const runs: KeptRun[] = [];
  for (const cp of checkpointsOf(conv)) {
    if (!cp.files.length) continue;
    const m = await measure(store, cp, read);
    if (m.unreadable) throw new Error("A saved copy could not be checked.");
    const letGo = cp.files.filter((f) => f.letGoAt !== undefined).length;
    if (!m.copies && !letGo) continue;
    const turn = turns.get(cp.runId);
    const held = heldWhy(conv, cp);
    runs.push({ checkpointId: cp.id, runId: cp.runId, ...(turn ? { turn } : {}), at: cp.createdAt, copies: m.copies, bytes: m.bytes, labels: m.labels, letGo, ...(held ? { held } : {}) });
  }
  return { runs, copies: runs.reduce((n, r) => n + r.copies, 0), bytes: runs.reduce((n, r) => n + r.bytes, 0) };
}

/** What letting go of one run's copies would cost, or why it can't. Reads only. */
export async function letGoScope(store: CopyReader, conv: Conversation, checkpointId: string): Promise<{ ok: true; scope: LetGoScope } | { ok: false; reason: string }> {
  const cp = conv.checkpoints?.find((c) => c.id === checkpointId);
  if (!cp) return { ok: false, reason: "This run's copies are no longer kept." };
  const held = heldWhy(conv, cp);
  if (held) return { ok: false, reason: held };
  const groups = new Map<string, FileSnapshot[]>();
  for (const f of [...cp.files].sort((a, b) => a.at - b.at)) {
    if (!f.id && !f.path) continue;
    const g = groups.get(fileKey(f));
    if (g) g.push(f);
    else groups.set(fileKey(f), [f]);
  }
  const lost: string[] = [];
  const made: string[] = [];
  for (const g of groups.values()) {
    const first = g[0];
    if (!first || !g.some(hasCopy)) continue;
    if (first.existed) lost.push(snapshotLabel(first));
    else made.push(snapshotLabel(first));
  }
  const m = await measure(store, cp);
  const turn = turnOf(conv).get(cp.runId);
  return { ok: true, scope: { checkpointId, runId: cp.runId, ...(turn ? { turn } : {}), copies: m.copies, bytes: m.bytes, lost, made } };
}

const same = (a: unknown, b: unknown) => JSON.stringify(a) === JSON.stringify(b);

/**
 * Let go of one run's copies, on the person's press: the texts go (out of band and inline), what they were about stays,
 * each marked `letGoAt`. Refused when the run's copies changed since they were read, or when Undo rewind needs them. Keys
 * another checkpoint still names are left in the store. The returned `undo` puts it all back (`undoLetGo`).
 */
export async function letGoCopies(h: CopyHost, conv: Conversation, checkpointId: string, now: number): Promise<LetGoResult> {
  const r = await letGoMany(h, conv, [checkpointId], now);
  if (!r.ok) return r;
  const undo = r.undos[0];
  return undo ? { ok: true, copies: r.copies, bytes: r.bytes, undo } : { ok: false, reason: "This run's copies are no longer kept." };
}

/**
 * Let go of several runs' copies in one change of the chat: either every run's copies go or none do. Wording follows the
 * count, so one run reads as before ("This run's copies…").
 */
async function letGoMany(h: CopyHost, conv: Conversation, ids: readonly string[], now: number): Promise<{ ok: true; undos: LetGoUndo[]; copies: number; bytes: number } | { ok: false; reason: string }> {
  const one = ids.length === 1;
  const gone = one ? "This run's copies are no longer kept." : "Some of these copies are no longer kept. Look again.";
  const cps: RunCheckpoint[] = [];
  for (const id of ids) {
    const cp = conv.checkpoints?.find((c) => c.id === id);
    if (!cp) return { ok: false, reason: gone };
    const held = heldWhy(conv, cp);
    if (held) return { ok: false, reason: one ? held : `${cap(runOf(turnOf(conv).get(cp.runId)))}: ${held}` };
    cps.push(cp);
  }
  const read = new Map<string, Promise<CopySize>>();
  const before = cps.map((cp) => ({ id: cp.id, runId: cp.runId, files: deepCopy(cp.files) }));
  let copies = 0;
  let bytes = 0;
  for (const cp of cps) {
    const m = await measure(h.store, cp, read);
    copies += m.copies;
    bytes += m.bytes;
  }
  // The texts kept out of band, read before anything goes, so Undo can write them back.
  const texts = new Map<string, [string, string][]>();
  try {
    for (const b of before) {
      const t: [string, string][] = [];
      for (const ref of new Set(b.files.flatMap(snapshotRefs))) {
        const v = await h.store.get<unknown>(ref);
        if (typeof v === "string") t.push([ref, v]);
      }
      texts.set(b.id, t);
    }
  } catch {
    // An unreadable copy is not missing. Do not unlink it without the data that Undo would need.
    return { ok: false, reason: "Could not read a copy needed for Undo. Nothing was let go. Try again." };
  }
  let why: string | undefined;
  let saved: Conversation;
  try {
    saved = await h.edit((c) => {
      const curs: RunCheckpoint[] = [];
      for (const b of before) {
        const cur = c.checkpoints?.find((x) => x.id === b.id);
        if (!cur || !same(cur.files, b.files)) { why = one ? "This run's copies changed since they were read. Look again." : "Some of these copies changed since they were read. Look again."; return false; }
        const stillHeld = heldWhy(c, cur);
        if (stillHeld) { why = one ? stillHeld : `${cap(runOf(turnOf(c).get(cur.runId)))}: ${stillHeld}`; return false; }
        curs.push(cur);
      }
      for (const cur of curs) cur.files = cur.files.map((f) => (hasCopy(f) ? withoutCopy(f, now) : f));
    });
  } catch (e) {
    return { ok: false, reason: e instanceof Error ? e.message : String(e) };
  }
  if (why) return { ok: false, reason: why };
  // A key another checkpoint of this chat still names stays.
  const named = new Set((saved.checkpoints ?? []).flatMap((c) => c.files.flatMap(snapshotRefs)));
  await deleteRefs(h.store, [...new Set([...texts.values()].flat().map(([ref]) => ref))].filter((r) => !named.has(r)));
  const turns = turnOf(saved);
  const undos = before.map((b): LetGoUndo => {
    const turn = turns.get(b.runId);
    return { checkpointId: b.id, runId: b.runId, ...(turn ? { turn } : {}), at: now, files: b.files, texts: texts.get(b.id) ?? [] };
  });
  return { ok: true, undos, copies, bytes };
}

/**
 * Undo a let-go: the texts go back into the store and the run's copies back onto its checkpoint, as they were. Refused
 * when the checkpoint is gone or its copies changed in another way since (then nothing is put back).
 */
export function undoLetGo(h: CopyHost, undo: LetGoUndo): Promise<{ ok: true } | { ok: false; reason: string }> {
  return undoLetGoAll(h, [undo]);
}

/**
 * Undo one let-go or several (a let-go of everything before a turn): every run's copies come back in one change of the
 * chat, or none do and the texts written back are taken out again.
 */
export async function undoLetGoAll(h: CopyHost, undos: readonly LetGoUndo[]): Promise<{ ok: true } | { ok: false; reason: string }> {
  const one = undos.length === 1;
  // Check every saved copy before writing. A key another checkpoint still names may already hold the exact bytes.
  const expected = new Map<string, string>();
  const changed = { ok: false as const, reason: "A saved copy changed since it was kept for Undo. Nothing was restored." };
  for (const [ref, text] of undos.flatMap((u) => u.texts)) {
    const earlier = expected.get(ref);
    if (earlier !== undefined && earlier !== text) return changed;
    expected.set(ref, text);
  }
  const missing: [string, string][] = [];
  try {
    for (const [ref, text] of expected) {
      const current = await h.store.get<unknown>(ref);
      if (current === undefined) missing.push([ref, text]);
      else if (current !== text) return changed;
    }
  } catch {
    return { ok: false, reason: "Could not check the copies needed for Undo. Nothing was restored. Try again." };
  }
  const wrote: string[] = [];
  const drop = () => deleteRefs(h.store, wrote);
  for (const [ref, text] of missing) {
    try {
      await h.store.set(ref, text);
      wrote.push(ref);
    } catch (e) {
      await drop();
      return { ok: false, reason: `The copies could not be written back: ${e instanceof Error ? e.message : String(e)}` };
    }
  }
  let why: string | undefined;
  try {
    await h.edit((c) => {
      // Storage may have trimmed inline previews since; what the snapshots are about must still match.
      const strip = (fs: FileSnapshot[]) => fs.map(({ beforeContent: _b, afterContent: _a, ...meta }) => meta);
      const curs: [RunCheckpoint, LetGoUndo][] = [];
      for (const undo of undos) {
        const cur = c.checkpoints?.find((x) => x.id === undo.checkpointId);
        if (!cur) { why = one ? "This run's checkpoint is no longer kept, so its copies can't come back." : "A run's checkpoint is no longer kept, so these copies can't come back."; return false; }
        const expected = undo.files.map((f) => (hasCopy(f) ? withoutCopy(f, undo.at) : f));
        if (!same(strip(cur.files), strip(expected))) { why = one ? "This run's copies changed since, so they were not put back." : "Some of these copies changed since, so none were put back."; return false; }
        curs.push([cur, undo]);
      }
      for (const [cur, undo] of curs) cur.files = deepCopy(undo.files);
    });
  } catch (e) {
    why = e instanceof Error ? e.message : String(e);
  }
  if (why) {
    // Nothing names the texts written back now; they would only take space.
    await drop();
    return { ok: false, reason: why };
  }
  return { ok: true };
}

/** What letting go of every copy from before a turn would cost, checked first. */
export interface LetGoBeforeScope {
  /** The turn (1-based) whose copies and later ones stay. */
  before: number;
  /** The runs whose copies would go, oldest first. */
  runs: LetGoScope[];
  copies: number;
  bytes: number;
  /** Files a rewind to before `before` could no longer put back, each named once. */
  lost: string[];
  /** Files those runs made: a rewind still removes them. */
  made: string[];
  /** Earlier runs whose copies stay, and why (Undo rewind needs them). */
  kept: { turn: number; reason: string }[];
}

/** The runs before turn `before` with copies to let go, and those held. */
function runsBefore(conv: Conversation, before: number): { cps: RunCheckpoint[]; kept: { turn: number; reason: string }[] } {
  const turns = turnOf(conv);
  const cps: RunCheckpoint[] = [];
  const kept: { turn: number; reason: string }[] = [];
  for (const cp of checkpointsOf(conv)) {
    const turn = turns.get(cp.runId);
    if (!turn || turn >= before || !cp.files.some(hasCopy)) continue;
    const held = heldWhy(conv, cp);
    if (held) kept.push({ turn, reason: held });
    else cps.push(cp);
  }
  return { cps, kept };
}

/**
 * What letting go of every copy kept from the turns before `before` would cost: the hub's storage trade-off in one press
 * for a long chat. Runs in a set-aside branch and runs Undo rewind still needs are left out. Reads only.
 */
export async function letGoBeforeScope(store: CopyReader, conv: Conversation, before: number): Promise<{ ok: true; scope: LetGoBeforeScope } | { ok: false; reason: string }> {
  const last = replayTurns(conv).length;
  if (!Number.isInteger(before) || before < 2 || before > last) return { ok: false, reason: "Pick a turn after the first." };
  const { cps, kept } = runsBefore(conv, before);
  if (!cps.length) return { ok: false, reason: kept.length ? `Nothing can be let go from before turn ${before}: Undo rewind still needs those copies.` : `Nothing is kept from before turn ${before}.` };
  const runs: LetGoScope[] = [];
  for (const cp of cps) {
    const r = await letGoScope(store, conv, cp.id);
    if (r.ok) runs.push(r.scope);
  }
  const lost = [...new Set(runs.flatMap((r) => r.lost))];
  // A file one run made and a later run changed again can't be put back as that later run found it.
  const made = [...new Set(runs.flatMap((r) => r.made))].filter((l) => !lost.includes(l));
  return { ok: true, scope: { before, runs, copies: runs.reduce((n, r) => n + r.copies, 0), bytes: runs.reduce((n, r) => n + r.bytes, 0), lost, made, kept } };
}

/** A let-go done, for its Undo: one run's (`before` absent) or every run's before a turn. */
export interface LetGoDone {
  undos: LetGoUndo[];
  copies: number;
  bytes: number;
  before?: number;
}

/**
 * Let go of every copy kept from the turns before `before`, on the person's second press, in one change of the chat.
 * Refused when the runs to let go are not the ones the person was shown (`seen`, checkpoint ids), so a run that finished
 * or a rewind in between is never let go unseen. Undo (`undoLetGoAll`) puts every one back.
 */
export async function letGoCopiesBefore(h: CopyHost, conv: Conversation, before: number, seen: readonly string[], now: number): Promise<{ ok: true; done: LetGoDone } | { ok: false; reason: string }> {
  const last = replayTurns(conv).length;
  if (!Number.isInteger(before) || before < 2 || before > last) return { ok: false, reason: "Pick a turn after the first." };
  const ids = runsBefore(conv, before).cps.map((c) => c.id);
  if (!ids.length) return { ok: false, reason: `Nothing is kept from before turn ${before}.` };
  if (!same([...ids].sort(), [...seen].sort())) return { ok: false, reason: "What is kept changed since it was checked. Look again." };
  const r = await letGoMany(h, conv, ids, now);
  return r.ok ? { ok: true, done: { undos: r.undos, copies: r.copies, bytes: r.bytes, before } } : r;
}

const runOf = (turn: number | undefined) => (turn ? `turn ${turn}` : "a set-aside turn");
const cap = (t: string) => t.charAt(0).toUpperCase() + t.slice(1);

/** "120 KB", for the person. */
export function sizeText(bytes: number): string {
  if (bytes < 1024) return `${bytes} ${bytes === 1 ? "byte" : "bytes"}`;
  if (bytes < 1024 * 1024) return `${Math.max(1, Math.round(bytes / 1024))} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}
