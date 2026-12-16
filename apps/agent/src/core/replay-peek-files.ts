// Replay (labs, app setting `labsReplay`): the files of a set-aside step, inside the look at a branch a rewind set aside
// (core/replay-peek.ts, ui/ReplayBranchPeek.tsx). Round sixty-eight laid the branch out by turn and step and named the
// files each step changed; this reads, on the person's press, what each of those files held right after that step, from
// the copies the chat kept, and compares it two ways: with how the set-aside branch went on to leave it, and with the
// thread on screen.
//
// "The thread on screen" is how its runs left the file (the newest kept copy among its turns). A file the thread on
// screen never changed after the split is compared with how it was where the branches split: the copy kept from just
// before the branch's first change to it, which is what a rewind put back. Neither is a fresh read of the disk.
//
// Read only by construction, like the world view: it is given a store it can only `get` from and no way to invoke an
// action, so it can never write a file, switch a branch or change the chat.
import { computeUnifiedDiff } from "./diff";
import { findCheckpointForItem } from "./branch";
import { replayTurns, snapshotLabel } from "./replay";
import { branchView, sharedTurns } from "./replay-peek";
import { assignSnapshots, beforeText, worldAt, worldSteps, type ReadOnlyStore, type WorldCache, type WorldFile } from "./replay-world";
import type { Conversation, FileSnapshot, Run, StepDiff } from "./types";

/** At most this many files of one step are read and shown; the rest are counted. */
export const PEEK_FILES_SHOWN = 6;

/** What a set-aside file is compared with on the thread on screen. */
export type PeekAgainst =
  /** How the thread on screen's runs left it. */
  | "thread"
  /** The thread on screen never changed it after the split: how it was where the branches split. */
  | "split"
  /** No kept copy on either side to compare with. */
  | "none";

/** One file a set-aside step changed, as it was right after that step. */
export interface PeekFile {
  label: string;
  /** It was there right after the step (the step did not remove it). */
  existedThen: boolean;
  /** Its text right after the step, when a copy is kept. */
  after?: string;
  /** Kept changes to it later in the set-aside branch. */
  laterInBranch: number;
  /** From right after the step to how the set-aside branch left it, when the two differ and both are kept. */
  branchDiff?: StepDiff;
  /** "Not changed again in this branch", "Changed again later in this branch: 1 line added". */
  branchSummary: string;
  against: PeekAgainst;
  /** It is there on the thread on screen. */
  onScreenExists: boolean;
  /** From the thread on screen to right after the step, when the two differ and both are kept. */
  screenDiff?: StepDiff;
  /** "Differs from the thread on screen: 1 line added, 1 removed". */
  screenSummary: string;
}

/** The files of one set-aside step. */
export interface PeekStepFiles {
  stepId: string;
  title: string;
  turn: number;
  files: PeekFile[];
  /** Files of the step not read here, past `PEEK_FILES_SHOWN`. */
  hidden: number;
  /** At least one saved copy read failed rather than returning a missing copy. */
  retryable?: boolean;
}

const DIFF_OPTS = { contextLines: 2, maxChars: 6_000 };
const lines = (n: number, what: string) => `${n} ${n === 1 ? "line" : "lines"} ${what}`;
const how = (d: StepDiff | undefined) => (d ? [d.additions ? lines(d.additions, "added") : "", d.deletions ? lines(d.deletions, "removed") : ""].filter(Boolean).join(", ") : "");

/** How the set-aside branch went on to treat the file after the step, in plain words. */
function branchSummaryOf(f: WorldFile): string {
  if (!f.laterChanges) return "Not changed again in this branch";
  switch (f.state) {
    case "same": return "Changed again later in this branch, and back as it was";
    case "removed_later": return "Removed later in this branch";
    case "made_later": return "Made again later in this branch";
    case "absent": return "Not there after this step, and not there where this branch ends";
    case "unknown": return "Changed again later in this branch; no copy of how it left it was kept";
    case "changed": {
      const h = how(f.diff);
      return `Changed again later in this branch${h ? `: ${h}` : ""}`;
    }
  }
}

/** What the thread on screen holds of the file: its existence and its text when a copy is kept. */
interface ScreenSide { against: PeekAgainst; exists: boolean; text?: string }

function screenSummaryOf(f: Pick<PeekFile, "existedThen" | "after">, side: ScreenSide, diff: StepDiff | undefined): string {
  if (side.against === "none") return "No copy on the thread on screen was kept to compare with";
  if (!f.existedThen && !side.exists) return "Not there after this step, and not there on the thread on screen";
  if (!f.existedThen) return "Removed by this step; still there on the thread on screen";
  if (!side.exists) return "Not there on the thread on screen";
  if (side.text === undefined) return "The saved text from the thread on screen is unavailable.";
  if (f.after === undefined) return "No copy from one side was kept, so Mini can't compare them";
  if (f.after === side.text) return "The same as on the thread on screen";
  const h = how(diff);
  return `Differs from the thread on screen${h ? `: ${h}` : ""}`;
}

/**
 * The thread on screen's side of each label: how its runs left the file, even if the text is unavailable. Use the copy
 * from before the set-aside branch's first change only when the thread on screen has no record for that file.
 */
async function screenSides(
  store: ReadOnlyStore, conv: Conversation, view: Conversation, shared: number, labels: readonly string[],
  onScreenRuns: Readonly<Record<string, Run | undefined>>, branchRuns: Readonly<Record<string, Run | undefined>>, cache?: WorldCache,
): Promise<Map<string, ScreenSide>> {
  const out = new Map<string, ScreenSide>();
  const onScreenTurns = replayTurns(conv);
  if (onScreenTurns.length) {
    const w = await worldAt(store, conv, onScreenRuns, { turn: onScreenTurns.length }, { turns: onScreenTurns, ...(cache ? { cache } : {}) });
    for (const f of w.files) {
      if (!labels.includes(f.label)) continue;
      out.set(f.label, { against: "thread", exists: f.existsNow, ...(f.now !== undefined ? { text: f.now } : {}) });
    }
  }
  // The rest: the first kept change to it in the set-aside turns, and what was there before that change.
  const firsts = new Map<string, { snap: FileSnapshot; turn: number; run: number; step: number }>();
  const turns = replayTurns(view);
  turns.forEach((t, ti) => {
    if (ti < shared) return;
    t.runIds.forEach((runId, ri) => {
      const files = findCheckpointForItem(view, runId)?.files ?? [];
      const steps = (branchRuns[runId]?.steps ?? []).filter((s) => s.kind !== "model");
      const at = assignSnapshots(steps, files);
      files.forEach((snap, j) => {
        if (!snap.id && !snap.path) return;
        const label = snapshotLabel(snap);
        if (!labels.includes(label) || out.has(label)) return;
        const i = at[j] ?? -1;
        const e = { snap, turn: ti, run: ri, step: i < 0 ? Number.MAX_SAFE_INTEGER : i };
        const prev = firsts.get(label);
        if (!prev || (e.turn - prev.turn || e.run - prev.run || e.step - prev.step || e.snap.at - prev.snap.at) < 0) firsts.set(label, e);
      });
    });
  });
  for (const label of labels) {
    if (out.has(label)) continue;
    const first = firsts.get(label);
    if (!first) { out.set(label, { against: "none", exists: false }); continue; }
    if (!first.snap.existed) { out.set(label, { against: "split", exists: false }); continue; }
    const text = await beforeText(store, first.snap, cache);
    out.set(label, text === undefined ? { against: "none", exists: true } : { against: "split", exists: true, text });
  }
  return out;
}

/**
 * The files the step `stepId` (a `WorldStep.id`) of the set-aside branch `branchId` changed, each as it was right after
 * that step, against how the branch went on to leave it and against the thread on screen. Reads only from `store`.
 * Undefined when the branch is the one on screen or gone, or the step is not one of its steps that changed files.
 */
export async function peekStepFiles(
  store: ReadOnlyStore,
  conv: Conversation,
  branchId: string,
  stepId: string,
  branchRuns: Readonly<Record<string, Run | undefined>>,
  onScreenRuns: Readonly<Record<string, Run | undefined>>,
  opts: { cache?: WorldCache } = {},
): Promise<PeekStepFiles | undefined> {
  const view = branchView(conv, branchId);
  if (!view) return undefined;
  const turns = replayTurns(view);
  const step = worldSteps(view, branchRuns, turns).find((s) => s.id === stepId);
  if (!step?.files.length) return undefined;
  const labels = step.files.slice(0, PEEK_FILES_SHOWN);
  const w = await worldAt(store, view, branchRuns, { turn: step.turn, step: step.id }, { turns, ...(opts.cache ? { cache: opts.cache } : {}) });
  const sides = await screenSides(store, conv, view, sharedTurns(conv, view), labels, onScreenRuns, branchRuns, opts.cache);
  const files: PeekFile[] = [];
  for (const label of labels) {
    const f = w.files.find((x) => x.label === label);
    if (!f) continue;
    const side = sides.get(label) ?? { against: "none" as const, exists: false };
    const screenDiff = f.existedThen && side.exists && f.then !== undefined && side.text !== undefined && f.then !== side.text
      ? computeUnifiedDiff(label, side.text, f.then, DIFF_OPTS)
      : undefined;
    const base = { existedThen: f.existedThen, ...(f.then !== undefined ? { after: f.then } : {}) };
    files.push({
      label, ...base,
      laterInBranch: f.laterChanges,
      ...(f.laterChanges && f.diff ? { branchDiff: f.diff } : {}),
      branchSummary: branchSummaryOf(f),
      against: side.against,
      onScreenExists: side.exists,
      ...(screenDiff ? { screenDiff } : {}),
      screenSummary: screenSummaryOf(base, side, screenDiff),
    });
  }
  return { stepId: step.id, title: step.title, turn: step.turn, files, hidden: step.files.length - labels.length };
}

/** The look's words about these files, in plain language. */
export const PEEK_FILE_WORDS = {
  readOnly: "Read only, from the copies this chat kept. Nothing is written or switched.",
  thread: "The thread on screen means how its runs left the file, not the disk now.",
  split: "The thread on screen has not changed it since the branches split, so it is compared with how it was there.",
  none: "This step changed no files with kept copies.",
} as const;
