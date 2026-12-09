// Replay (labs, app setting `labsReplay`): the world at a step. While the person scrubs back through a chat (or picks
// one of a run's steps), this reads, from the per-run checkpoint copies `snapshots.ts` keeps, what each file the chat
// changed looked like at that point, a small diff from then to now, and the tool steps that ran up to there.
//
// Read only by construction: it is given a store it can only `get` from, and no way to invoke an action, so it can
// never write a file or a note. "Now" is how the chat's runs left each file (the newest kept copy), not a fresh read of
// the disk, so nothing outside the store is touched while scrubbing. Nothing changes until the person presses Rewind.
import { findCheckpointForItem } from "./branch";
import { computeUnifiedDiff } from "./diff";
import { replayTurns, snapshotLabel, type ReplayTurn } from "./replay";
import { isUnsafeSnapshot } from "./snapshots";
import type { Conversation, FileSnapshot, KvStore, Run, Step, StepDiff } from "./types";

/** One tool step of the chat, in thread order. */
export interface WorldStep {
  /** `<runId>:<stepId>`: unique in the chat. */
  id: string;
  runId: string;
  stepId: string;
  /** The turn (1-based) whose run took it. */
  turn: number;
  title: string;
  status: Step["status"];
  /** Files this step changed, by the label `rewind-files.ts` uses, from the kept copies. */
  files: string[];
  /** It took effect outside Mini (sent, published, a credential, changed elsewhere): no rewind takes it back. */
  outside: boolean;
  /** Simulated (a dry run): it changed nothing. */
  simulated: boolean;
}

/** Where to look: after turn `turn` (1-based), or after one of its steps (`WorldStep.id`). */
export interface WorldCut {
  turn: number;
  step?: string;
}

export type WorldFileState = "same" | "changed" | "made_later" | "removed_later" | "absent" | "unknown";

/** One file the chat changed, as it was at the cut, against how the chat left it. */
export interface WorldFile {
  label: string;
  state: WorldFileState;
  existedThen: boolean;
  existsNow: boolean;
  /** Its text at the cut, when it existed and a copy is kept. */
  then?: string;
  /** Its text as the chat left it, when it exists and a copy is kept. */
  now?: string;
  /** From then to now; absent when the two are the same or a side is not kept. */
  diff?: StepDiff;
  /** The step or turn being looked at is the one that last changed it. */
  changedHere: boolean;
  /** Kept changes to it after the cut. */
  laterChanges: number;
  /** "Changed later: 2 lines added, 1 removed". */
  summary: string;
}

export interface WorldAt {
  turn: number;
  total: number;
  /** The step looked at, when one was picked. */
  step?: WorldStep;
  /** Tool steps up to and including the cut, oldest first. */
  steps: WorldStep[];
  /** Tool steps of the same turn after the picked step (empty without one), so the person can move along them. */
  laterInTurn: WorldStep[];
  /** Files changed later first, then the rest; by label within each. */
  files: WorldFile[];
}

/** Snapshot texts already read, by store key, so scrubbing back and forth reads each copy once. */
export type WorldCache = Map<string, Promise<string | undefined>>;

/** A store this view can only read from. */
export type ReadOnlyStore = Pick<KvStore, "get">;

const fileKey = (f: FileSnapshot) => `${f.app}\u0000${f.id ?? ""}\u0000${f.path ?? ""}`;
const isDelete = (action: string) => /\.delete\.v\d+$/.test(action);
const OUTSIDE = new Set(["write_external", "send_publish", "credential"]);
/** Diffs are kept small: a few lines of context and a cap on their size. */
const DIFF_OPTS = { contextLines: 2, maxChars: 6_000 };

const lines = (n: number, what: string) => `${n} ${n === 1 ? "line" : "lines"} ${what}`;

function read(store: ReadOnlyStore, ref: string | undefined, cache?: WorldCache): Promise<string | undefined> {
  if (!ref || !ref.startsWith("snap:")) return Promise.resolve(undefined);
  const hit = cache?.get(ref);
  if (hit) return hit;
  const p = Promise.resolve()
    .then(() => store.get<unknown>(ref))
    .then((v) => (typeof v === "string" ? v : undefined), () => undefined);
  cache?.set(ref, p);
  return p;
}

/** What a snapshot's write left behind: the full copy, else the inline one (kept only when it is whole). */
async function afterText(store: ReadOnlyStore, f: FileSnapshot, cache?: WorldCache): Promise<string | undefined> {
  return (await read(store, f.afterRef, cache)) ?? f.afterContent;
}

/** What was there before a snapshot's write: the full copy, else a safe inline one. */
async function beforeText(store: ReadOnlyStore, f: FileSnapshot, cache?: WorldCache): Promise<string | undefined> {
  const full = await read(store, f.contentRef, cache);
  if (full !== undefined) return full;
  return isUnsafeSnapshot(f) ? undefined : f.beforeContent;
}

const inputOf = (s: Step) => (s.input && typeof s.input === "object" ? (s.input as { path?: unknown; id?: unknown }) : {});

/**
 * Which of a run's steps took each kept snapshot: the first step of the same action on the same path or note id, else
 * the first unclaimed step of that action, else (a sub-agent's write, recorded in its parent's checkpoint) the last
 * step that had started by then. Returns the index into `steps` per snapshot, or -1 when the run lists no steps.
 */
function assignSnapshots(steps: readonly Step[], files: readonly FileSnapshot[]): number[] {
  const claimed = new Set<number>();
  return files.map((f) => {
    const same = (s: Step, i: number) => !claimed.has(i) && s.status === "ok" && !s.simulated && s.action === f.action;
    let i = steps.findIndex((s, j) => same(s, j) && ((f.path && inputOf(s).path === f.path) || (f.id && inputOf(s).id === f.id)));
    if (i < 0) i = steps.findIndex((s, j) => same(s, j) && inputOf(s).path === undefined && inputOf(s).id === undefined);
    if (i >= 0) { claimed.add(i); return i; }
    for (let j = steps.length - 1; j >= 0; j--) if (steps[j]!.startedAt <= f.at) return j;
    return steps.length ? 0 : -1;
  });
}

interface Entry { snap: FileSnapshot; turn: number; run: number; step: number }
/** Thread order: turn, then run within the turn, then step within the run, then time. */
const order = (a: Entry, b: Entry) => a.turn - b.turn || a.run - b.run || a.step - b.step || a.snap.at - b.snap.at;

function summarise(f: Omit<WorldFile, "summary">): string {
  switch (f.state) {
    case "absent": return f.laterChanges ? "Not there then, and not there now" : f.changedHere ? "Removed here" : "Removed before this point";
    case "made_later": return "Not made yet; made later";
    case "removed_later": return "Removed later";
    case "unknown": return "No copy of it from then or now was kept";
    case "same": return f.changedHere ? "Changed here, and the same as now" : "The same as now";
    case "changed": {
      const d = f.diff;
      const how = d ? [d.additions ? lines(d.additions, "added") : "", d.deletions ? lines(d.deletions, "removed") : ""].filter(Boolean).join(", ") : "";
      return `${f.changedHere ? "Changed here, and again later" : "Changed later"}${how ? `: ${how}` : ""}`;
    }
  }
}

/** Every tool step of the chat's turns, in thread order. */
export function worldSteps(conv: Conversation, runs: Readonly<Record<string, Run | undefined>>, turns: readonly ReplayTurn[] = replayTurns(conv)): WorldStep[] {
  const out: WorldStep[] = [];
  turns.forEach((t, ti) => {
    for (const runId of t.runIds) {
      const run = runs[runId];
      if (!run) continue;
      const steps = run.steps.filter((s) => s.kind !== "model");
      const files = findCheckpointForItem(conv, runId)?.files ?? [];
      const at = assignSnapshots(steps, files);
      steps.forEach((s, i) => {
        const changed = [...new Set(files.filter((_, j) => at[j] === i).map(snapshotLabel))];
        out.push({
          id: `${runId}:${s.id}`, runId, stepId: s.id, turn: ti + 1,
          title: s.title.split(" · ")[0]!.trim() || s.action || "A step",
          status: s.status, files: changed, simulated: !!s.simulated,
          outside: s.status === "ok" && !s.simulated && (s.kind === "agent" ? !!s.risk && s.risk !== "read" : !!s.risk && OUTSIDE.has(s.risk)),
        });
      });
    }
  });
  return out;
}

/**
 * The world after turn `cut.turn` (or after its step `cut.step`): each file the chat's kept checkpoints cover as it was
 * then, with a diff from then to how the chat left it, and the tool steps up to there. Reads only from `store`.
 */
export async function worldAt(
  store: ReadOnlyStore,
  conv: Conversation,
  runs: Readonly<Record<string, Run | undefined>>,
  cut: WorldCut,
  opts: { turns?: readonly ReplayTurn[]; cache?: WorldCache } = {},
): Promise<WorldAt> {
  const turns = opts.turns ?? replayTurns(conv);
  const total = turns.length;
  const k = Math.max(1, Math.min(total, Math.round(cut.turn) || 1));
  const all = worldSteps(conv, runs, turns);
  const step = cut.step ? all.find((s) => s.id === cut.step && s.turn === k) : undefined;

  // Every kept snapshot, placed in thread order by the step that took it.
  const entries: Entry[] = [];
  turns.forEach((t, ti) => {
    t.runIds.forEach((runId, ri) => {
      const files = findCheckpointForItem(conv, runId)?.files ?? [];
      const steps = (runs[runId]?.steps ?? []).filter((s) => s.kind !== "model");
      const at = assignSnapshots(steps, files);
      files.forEach((snap, j) => { if (snap.id || snap.path) entries.push({ snap, turn: ti + 1, run: ri, step: at[j]! < 0 ? Number.MAX_SAFE_INTEGER : at[j]! }); });
    });
  });
  entries.sort(order);

  // The cut, as a place in that order.
  let cutRun = Number.MAX_SAFE_INTEGER;
  let cutStep = Number.MAX_SAFE_INTEGER;
  if (step) {
    const t = turns[k - 1]!;
    cutRun = t.runIds.indexOf(step.runId);
    cutStep = (runs[step.runId]?.steps ?? []).filter((s) => s.kind !== "model").findIndex((s) => s.id === step.stepId);
  }
  const upTo = (e: Pick<Entry, "turn" | "run" | "step">) => e.turn < k || (e.turn === k && (e.run < cutRun || (e.run === cutRun && e.step <= cutStep)));
  const isHere = (e: Entry) => e.turn === k && (!step || (e.run === cutRun && e.step === cutStep));

  const groups = new Map<string, Entry[]>();
  for (const e of entries) {
    const g = groups.get(fileKey(e.snap));
    if (g) g.push(e);
    else groups.set(fileKey(e.snap), [e]);
  }

  const files: WorldFile[] = [];
  for (const g of groups.values()) {
    const first = g[0]!;
    const last = g[g.length - 1]!;
    const label = snapshotLabel(first.snap);
    const done = g.filter(upTo);
    const lastDone = done[done.length - 1];
    let existedThen: boolean;
    let then: string | undefined;
    if (lastDone) {
      existedThen = !isDelete(lastDone.snap.action);
      then = existedThen ? await afterText(store, lastDone.snap, opts.cache) : undefined;
    } else {
      existedThen = first.snap.existed;
      then = existedThen ? await beforeText(store, first.snap, opts.cache) : undefined;
    }
    const existsNow = !isDelete(last.snap.action);
    const now = existsNow ? await afterText(store, last.snap, opts.cache) : undefined;
    const laterChanges = g.length - done.length;
    let state: WorldFileState;
    let diff: StepDiff | undefined;
    if (!existedThen && !existsNow) state = "absent";
    else if (!existedThen) {
      state = "made_later";
      if (now !== undefined) diff = computeUnifiedDiff(label, "", now, { ...DIFF_OPTS, isNew: true });
    } else if (!existsNow) {
      state = "removed_later";
      if (then !== undefined) diff = computeUnifiedDiff(label, then, "", DIFF_OPTS);
    } else if (then === undefined || now === undefined) state = "unknown";
    else if (then === now) state = "same";
    else {
      state = "changed";
      diff = computeUnifiedDiff(label, then, now, DIFF_OPTS);
    }
    const f: Omit<WorldFile, "summary"> = {
      label, state, existedThen, existsNow, changedHere: !!lastDone && isHere(lastDone), laterChanges,
      ...(then !== undefined ? { then } : {}), ...(now !== undefined ? { now } : {}), ...(diff ? { diff } : {}),
    };
    files.push({ ...f, summary: summarise(f) });
  }
  files.sort((a, b) => (b.laterChanges ? 1 : 0) - (a.laterChanges ? 1 : 0) || a.label.localeCompare(b.label));

  const inTurn = all.filter((s) => s.turn === k);
  const at = step ? inTurn.findIndex((s) => s.id === step.id) : inTurn.length - 1;
  return {
    turn: k, total,
    ...(step ? { step } : {}),
    steps: [...all.filter((s) => s.turn < k), ...inTurn.slice(0, at + 1)],
    laterInTurn: step ? inTurn.slice(at + 1) : [],
    files,
  };
}
