// Replay (labs, app setting `labsReplay`): the world at a step. While the person scrubs back through a chat (or picks
// one of a run's steps), this reads, from the per-run checkpoint copies `snapshots.ts` keeps, what each file the chat
// changed looked like at that point, a small diff from then to now, and the tool steps that ran up to there.
//
// Read only by construction: it is given a store it can only `get` from, and no way to invoke an action, so it can
// never write a file or a note. "Now" is how the chat's runs left each file (the newest kept copy), not a fresh read of
// the disk, so nothing outside the store is touched while scrubbing. Nothing changes until the person presses Rewind.
//
// "Read the file now" (`readOnDisk`) is the one step that looks past the store: on the person's press it reads one file
// again through the Agent's existing read path (`readCurrent` in rewind-files.ts, the app's own read or get action, in
// Read mode) and says whether the disk still matches how the runs left it. It is handed a reader that refuses every
// action that is not a read, so it cannot write either.
import { findCheckpointForItem } from "./branch";
import { computeUnifiedDiff } from "./diff";
import { replayTurns, snapshotLabel, type ReplayTurn } from "./replay";
import { readCurrent } from "./rewind-files";
import { contentHash, isUnsafeSnapshot } from "./snapshots";
import { sameAppHint } from "./undo-hint";
import type { ActionInfo, AgentPlatform, Conversation, FileSnapshot, InvokeResponse, KvStore, Run, RunContext, Step, StepDiff } from "./types";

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
  /** The app it acted in, by its action's prefix (`mail` for `mail.send.v1`); `local_agent` for an agent's report; "" when none. */
  app: string;
  /** Whether what it did can be taken back (`stepUndo`). */
  undo: StepUndo;
  /**
   * A step with no kept copy whose app named its own way back in its answer (or whose answer was kept out of band, where
   * one may be): Replay can take it back through that app (core/replay-inverse.ts).
   */
  inverse?: boolean;
}

/**
 * What a step left behind, for the mark beside it: `read` changed nothing; `back` changed files this chat kept copies of,
 * so a rewind can put them back; `outside` took effect outside Mini (sent, published, a credential, changed elsewhere)
 * and no rewind takes it back; `uncopied` changed something in Mini with no kept copy, so it stays as it is; `none` did
 * nothing that counts (failed, refused, a dry run, a step of the loop itself) or its kind of change is not known.
 */
export type StepUndo = "read" | "back" | "outside" | "uncopied" | "none";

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
  /** The app that holds it, by its action's prefix (`editor`, `notes`). */
  app: string;
  /** Its workspace path, for a file kept by path (not a note kept by id): Replay can ghost a rewind of it onto the Editor. */
  path?: string;
}

/**
 * One app the chat changed, as the world view's box for it: its files at the cut, and what was done there outside Mini
 * or with no kept copy, before or after the cut. Apps the chat only read are not boxes (`WorldAt.readOnly` names them).
 */
export interface WorldApp {
  /** The action prefix (`mail`, `dev.mini.notes`). */
  key: string;
  /** "Mail", "Notes". */
  name: string;
  files: WorldFile[];
  /** Steps here that took effect outside Mini; `later` when after the cut. */
  outside: { step: WorldStep; later: boolean }[];
  /** Steps here that changed something with no kept copy; `later` when after the cut. */
  uncopied: { step: WorldStep; later: boolean }[];
  /** Something here changed after the cut: the box looks different from how the chat left it. */
  differs: boolean;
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
  /** A box per app the chat changed, in the order the chat first acted there. */
  apps: WorldApp[];
  /** Names of the apps the chat only read, in the same order. */
  readOnly: string[];
}

/** Snapshot texts already read, by store key, so scrubbing back and forth reads each copy once. */
export type WorldCache = Map<string, Promise<string | undefined>>;

/** A store this view can only read from. */
export type ReadOnlyStore = Pick<KvStore, "get">;

const fileKey = (f: FileSnapshot) => `${f.app}\u0000${f.id ?? ""}\u0000${f.path ?? ""}`;
const isDelete = (action: string) => /\.delete\.v\d+$/.test(action);
const OUTSIDE = new Set(["write_external", "send_publish", "credential"]);
const WROTE = new Set(["write_local", "destructive"]);
/** The app an action belongs to: everything before its verb and version (`mail` for `mail.send.v1`). */
/**
 * The app a step's action belongs to: the first part of its id (`capital` for `capital.hour.plan.v1`, `notes` for
 * `notes.revisions.restore.v1`), as the undo hint's own-app check reads it, so an app's actions share one box and name.
 */
const appOf = (action: string | undefined) => {
  const parts = action ? action.split(".") : [];
  return parts.length >= 3 ? (parts[0] as string) : "";
};
const NAMES: Record<string, string> = {
  files: "Files", notes: "Notes", editor: "Editor", mail: "Mail", calendar: "Calendar", browser: "Browser", canvas: "Canvas", tasks: "Tasks", local_agent: "A local agent",
};
/** How an app is named in its box: "Mail" for `mail` or `dev.mini.mail`. */
export function appName(key: string): string {
  const last = key.split(".").pop() ?? "";
  const named = NAMES[last];
  if (named) return named;
  const words = last.replace(/[_-]+/g, " ").trim();
  return words ? words.charAt(0).toUpperCase() + words.slice(1) : "Another app";
}

/** What a step left behind (see `StepUndo`), from its status, its risk and the files it changed. */
export function stepUndo(s: Pick<Step, "status" | "simulated" | "virtual" | "kind" | "risk" | "takenBack">, files: number, outside: boolean): StepUndo {
  if (s.status !== "ok" || s.simulated || s.virtual || s.takenBack) return "none";
  if (outside) return "outside";
  if (files) return "back";
  if (s.risk === "read") return "read";
  if (s.risk && WROTE.has(s.risk)) return "uncopied";
  return "none";
}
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
export async function afterText(store: ReadOnlyStore, f: FileSnapshot, cache?: WorldCache): Promise<string | undefined> {
  return (await read(store, f.afterRef, cache)) ?? f.afterContent;
}

/** What was there before a snapshot's write: the full copy, else a safe inline one. */
export async function beforeText(store: ReadOnlyStore, f: FileSnapshot, cache?: WorldCache): Promise<string | undefined> {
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
export function assignSnapshots(steps: readonly Step[], files: readonly FileSnapshot[]): number[] {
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

/** The step's kept answer names its app's own way back, or was kept out of band where it may. */
const hasWayBack = (s: Step) =>
  !!sameAppHint(s.action, s.output) || (!!s.output && typeof s.output === "object" && (s.output as { _truncated?: unknown })._truncated === true && typeof s.outputRef === "string");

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
        // A change to a file that was there before, whose copies the person let go of, can no longer go back by files.
        const changed = [...new Set(files.filter((f, j) => at[j] === i && !(f.letGoAt !== undefined && f.existed)).map(snapshotLabel))];
        const outside = s.status === "ok" && !s.simulated && (s.kind === "agent" ? !!s.risk && s.risk !== "read" : !!s.risk && OUTSIDE.has(s.risk));
        const undo = stepUndo(s, changed.length, outside);
        out.push({
          id: `${runId}:${s.id}`, runId, stepId: s.id, turn: ti + 1,
          title: s.title.split(" · ")[0]!.trim() || s.action || "A step",
          status: s.status, files: changed, simulated: !!s.simulated, outside,
          app: s.kind === "agent" ? "local_agent" : appOf(s.action),
          undo,
          ...(undo === "uncopied" && s.kind === "tool" && hasWayBack(s) ? { inverse: true } : {}),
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
      label, app: appOf(first.snap.action), ...(first.snap.path ? { path: first.snap.path } : {}), state, existedThen, existsNow, changedHere: !!lastDone && isHere(lastDone), laterChanges,
      ...(then !== undefined ? { then } : {}), ...(now !== undefined ? { now } : {}), ...(diff ? { diff } : {}),
    };
    files.push({ ...f, summary: summarise(f) });
  }
  files.sort((a, b) => (b.laterChanges ? 1 : 0) - (a.laterChanges ? 1 : 0) || a.label.localeCompare(b.label));

  const inTurn = all.filter((s) => s.turn === k);
  const at = step ? inTurn.findIndex((s) => s.id === step.id) : inTurn.length - 1;
  const steps = [...all.filter((s) => s.turn < k), ...inTurn.slice(0, at + 1)];
  return {
    turn: k, total,
    ...(step ? { step } : {}),
    steps,
    laterInTurn: step ? inTurn.slice(at + 1) : [],
    files,
    ...worldApps(all, new Set(steps.map((s) => s.id)), files),
  };
}

/**
 * The world as one box per app the chat changed (the hub's "the world panel only shows apps the run touched"): each
 * app's files at the cut, and its steps that left Mini or kept no copy, marked when they come after the cut. Apps the
 * chat only read are named, not boxed. Pure.
 */
export function worldApps(all: readonly WorldStep[], upTo: ReadonlySet<string>, files: readonly WorldFile[]): Pick<WorldAt, "apps" | "readOnly"> {
  const order: string[] = [];
  const seen = (key: string) => { if (!order.includes(key)) order.push(key); };
  for (const s of all) if (s.app) seen(s.app);
  for (const f of files) if (f.app) seen(f.app);
  const apps: WorldApp[] = [];
  const readOnly: string[] = [];
  for (const key of order) {
    const here = all.filter((s) => s.app === key);
    const box: WorldApp = {
      key, name: appName(key),
      files: files.filter((f) => f.app === key),
      outside: here.filter((s) => s.undo === "outside").map((s) => ({ step: s, later: !upTo.has(s.id) })),
      uncopied: here.filter((s) => s.undo === "uncopied").map((s) => ({ step: s, later: !upTo.has(s.id) })),
      differs: false,
    };
    if (!box.files.length && !box.outside.length && !box.uncopied.length) {
      if (here.some((s) => s.undo === "read")) readOnly.push(box.name);
      continue;
    }
    box.differs = box.files.some((f) => f.laterChanges > 0) || box.outside.some((o) => o.later) || box.uncopied.some((o) => o.later);
    apps.push(box);
  }
  return { apps, readOnly: [...new Set(readOnly)] };
}

// ---------------------------------------------------------------- "Read the file now": the disk against the runs

/** How a fresh read of a file compares with how the chat's runs left it. */
export type DiskState =
  /** On disk exactly as the runs left it (or, removed by them, still not there). */
  | "same"
  /** On disk, but not as the runs left it. */
  | "changed"
  /** The runs left it in place, and it is not on disk now. */
  | "missing"
  /** The runs removed it, and it is on disk again. */
  | "back"
  /** Read, but no copy or hash of how the runs left it was kept to compare with. */
  | "unverified"
  /** It could not be read now (no read action on this host, refused, or an answer that holds no text). */
  | "unreadable";

export interface DiskRead {
  label: string;
  state: DiskState;
  /** When it was read. */
  at: number;
  /** Its text on disk now, when it was read as text. */
  text?: string;
  /** From how the runs left it to the disk now, when the two differ and both sides are known. */
  diff?: StepDiff;
  /** One plain sentence for the person. */
  summary: string;
}

/** What `readOnDisk` is handed: the platform's invoke (only reads get through), its catalog, and the store's get. */
export type DiskReader = Pick<AgentPlatform, "invoke"> & Partial<Pick<AgentPlatform, "listTools">> & { store: ReadOnlyStore };

const READ_ACTION = /\.(read|get)\.v\d+$/;

/** A reader that refuses anything but an app's read or get action, and always asks for it in Read mode. */
export function readOnly(p: Pick<AgentPlatform, "invoke">): Pick<AgentPlatform, "invoke"> {
  return {
    invoke: (action: string, input: unknown, task: string, _mode?: unknown, ctx?: RunContext): Promise<InvokeResponse> =>
      READ_ACTION.test(action) ? p.invoke(action, input, task, "read", ctx) : Promise.reject(new Error(`Replay only reads; ${action} was not run.`)),
  };
}

/** The newest kept snapshot of the file named `label` among the chat's turns: what the runs last did to it. */
export function lastSnapshot(conv: Conversation, label: string, turns: readonly ReplayTurn[] = replayTurns(conv)): FileSnapshot | undefined {
  let last: FileSnapshot | undefined;
  for (const t of turns) {
    for (const runId of t.runIds) {
      for (const f of findCheckpointForItem(conv, runId)?.files ?? []) {
        if ((f.id || f.path) && snapshotLabel(f) === label && (!last || f.at >= last.at)) last = f;
      }
    }
  }
  return last;
}

function diskSummary(state: DiskState, d?: StepDiff): string {
  switch (state) {
    case "same": return "On disk now: the same as the runs left it.";
    case "missing": return "On disk now: not there. The runs left it in place, so it was removed outside this chat.";
    case "back": return "On disk now: there again, though the runs removed it.";
    case "unverified": return "Read it now, but no copy of how the runs left it was kept to compare with.";
    case "unreadable": return "Mini could not read it now, so it can't say whether it changed.";
    case "changed": {
      const how = d ? [d.additions ? lines(d.additions, "added") : "", d.deletions ? lines(d.deletions, "removed") : ""].filter(Boolean).join(", ") : "";
      return `On disk now: changed since the runs left it${how ? `: ${how}` : ""}.`;
    }
  }
}

/**
 * Read the file `label` again, now, through the app's own read action, and compare it with how the chat's runs left it
 * (the newest kept copy, or its hash). Only a read or get action can run; it never writes. Called on the person's press.
 */
export async function readOnDisk(p: DiskReader, conv: Conversation, label: string, opts: { cache?: WorldCache; now?: () => number } = {}): Promise<DiskRead> {
  const at = (opts.now ?? Date.now)();
  const last = lastSnapshot(conv, label);
  const done = (state: DiskState, extra: { text?: string; diff?: StepDiff } = {}): DiskRead => ({ label, state, at, ...extra, summary: diskSummary(state, extra.diff) });
  if (!last) return done("unreadable");
  let catalog: Set<string> | undefined;
  if (p.listTools) {
    const list: ActionInfo[] = await p.listTools().catch(() => []);
    catalog = new Set(list.map((a) => a.id));
  }
  const has = (id: string) => !catalog || catalog.has(id);
  const ctx: RunContext | undefined = conv.projectId ? { workspace: conv.projectWorkspace, project: conv.projectId } : undefined;
  const cur = await readCurrent(readOnly(p), last, `replay-read:${conv.id}`, ctx, has);
  const keptRemoved = isDelete(last.action);
  if (cur.state === "unknown") return done("unreadable");
  if (cur.state === "missing") return done(keptRemoved ? "same" : "missing");
  const text = cur.text;
  if (keptRemoved) return done("back", { text, diff: computeUnifiedDiff(label, "", text, { ...DIFF_OPTS, isNew: true }) });
  const left = await afterText(p.store, last, opts.cache);
  if (left !== undefined) {
    if (left === text) return done("same", { text });
    return done("changed", { text, diff: computeUnifiedDiff(label, left, text, DIFF_OPTS) });
  }
  if (last.afterSha256) return done((await contentHash(text)) === last.afterSha256 ? "same" : "changed", { text });
  return done("unverified", { text });
}
