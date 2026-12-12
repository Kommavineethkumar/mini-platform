// Replay (labs, app setting `labsReplay`), and the checkpoint picker (AGT-22, on; files only): the controller's side of
// "Rewind to here" and "Undo rewind". A rewind sets
// the message and every turn after it aside as a branch of the chat (core/branch.ts: nothing is deleted) and puts the
// files their runs changed back through the checked restore of core/rewind-files.ts. Undo, offered until the next
// message is sent, switches back to the thread that was set aside and writes those files again as the runs left them.
// What Undo needs is kept on the chat (`Conversation.replayUndo`), so it survives a reload; once it can no longer be
// undone (a message sent since, a branch it names dropped or shortened) the toast says so instead of vanishing.
// What the runs did outside Mini (mail sent, pages acted on) is listed and never rewound. Steps of the set-aside turns
// whose app named its own way back are offered in the check, each with a box (core/replay-turn-apps.ts): the ticked
// ones are taken back through their apps after the files, and Undo puts them back first, also after a reload.
import { branchFromItem, findCheckpointForItem, switchBranch } from "../core/branch";
import { noteFileChange } from "../core/rewind-files";
import { tellTakeBack, toldSteps } from "../core/replay-tell";
import { keepFiles, reapplyScopeFiles, replayScope, replayTurns, rewindScopeFiles, snapshotLabel, type ReapplyResult, type ReplayScope } from "../core/replay";
import { runAppTakeBacks, undoAppTakeBacks, type AppTakeBackCheck, type AppTakeBackRun, type AppUndoRun } from "../core/replay-to-step-apps";
import { checkTurnApps } from "../core/replay-turn-apps";
import { stepsOfApps, stepsOfFiles, type RewoundStep } from "../core/replay-leash";
import { readSettings } from "../core/settings";
import type { AgentPlatform, Conversation, FileSnapshot, ReplayUndoRecord, RewindFilesResult, Run } from "../core/types";
import type { UiState } from "./uiState";

/** What "Undo rewind" needs to take the last rewind back: the record kept on the chat, and which chat it is. */
export type ReplayUndo = ReplayUndoRecord & { conversationId: string };

/**
 * Where the chat's last rewind stands: `ready` while Undo can take it back, `gone` with the reason once it never can
 * again (the note says so until the person dismisses it), or undefined when there is nothing to say now (no rewind, a
 * run going, another branch shown, or the rewind still putting files back).
 */
export type UndoState = { kind: "ready"; u: ReplayUndo } | { kind: "gone"; u: ReplayUndo; reason: string } | undefined;

/** What a rewind would take back, checked without changing anything. */
export interface ReplayPreview {
  scope?: ReplayScope;
  plan?: RewindFilesResult;
  /** Steps of the set-aside turns their apps can take back (ready, newest first) and the ones the check refused. */
  apps?: AppTakeBackCheck;
  error?: string;
}

export type RewindOutcome = { ok: true; files: RewindFilesResult; kept: string[]; apps?: AppTakeBackRun } | { ok: false; error: string };

/** The person's choices for one rewind. */
export interface RewindChoice {
  /** Files (by the label the preview names them) to keep as they are now: not put back, and not written by Undo. */
  keep?: readonly string[];
  /**
   * Steps of the set-aside turns (`WorldStep.id`, from the preview's `apps.ready`) to take back through their own apps.
   * Checked again on the press; none is taken back unless named here.
   */
  apps?: readonly string[];
}
export type UndoOutcome = { ok: true; files: ReapplyResult; apps?: AppUndoRun } | { ok: false; error: string };

export interface ReplayHost {
  readonly state: UiState;
  readonly mini: { settings?: Record<string, unknown> | null };
  readonly platform: AgentPlatform;
  set(patch: Partial<UiState>): void;
  /** Change the open chat's stored object (refused while it runs) and show it. */
  editConv(fn: (c: Conversation) => void | false): Promise<Conversation>;
  open(id: string): Promise<boolean>;
  /**
   * Tell Trust which steps of the chat `convId` went back (core/replay-leash.ts), so a lasting yes that let one run without
   * asking asks every time again. Never throws; absent, nothing is told.
   */
  leash?(convId: string, steps: readonly RewoundStep[]): Promise<void>;
}

const errText = (e: unknown) => (e instanceof Error ? e.message : String(e));
const REASONS: Record<string, string> = {
  busy: "Wait for the run to finish first.",
  not_found: "That message is no longer in this chat.",
  compacted: "That part of the chat was summarised, so it cannot be rewound to.",
};

/** The lab's switch: the Agent app setting `labsReplay`, off by default. */
export function replayOn(h: Pick<ReplayHost, "mini">): boolean {
  return readSettings(h.mini.settings ?? undefined).labsReplay;
}

/** True while the open chat has a run going or waiting: rewinding is refused then. */
export function replayLocked(s: Pick<UiState, "conv" | "sessions">): boolean {
  const conv = s.conv;
  if (!conv) return true;
  const sess = s.sessions[conv.id];
  return !!sess?.running || !!sess?.queue?.length || conv.lastStatus === "running" || conv.lastStatus === "waiting";
}

/** Why taking steps back (or putting them back) through their apps must stop before the next one, or undefined to go on. */
function stopReason(h: Pick<ReplayHost, "mini" | "state">, convId: string): string | undefined {
  if (!replayOn(h)) return "Replay was turned off.";
  if (h.state.conv?.id !== convId) return "The chat was closed.";
  if (replayLocked(h.state)) return "Wait for the run to finish first.";
  return undefined;
}

/** Chats whose rewind is still putting files back: Undo waits for it. */
const rewinding = new Set<string>();

/** The labels of the files a rewind of `runIds` covers, from the chat's kept checkpoints, oldest first. */
function undoFiles(conv: Conversation, runIds: readonly string[]): FileSnapshot[] {
  return runIds.flatMap((id) => findCheckpointForItem(conv, id)?.files ?? []).sort((a, b) => a.at - b.at);
}

/** Where the open chat's last rewind stands (see `UndoState`). */
export function undoState(s: Pick<UiState, "conv" | "sessions">): UndoState {
  const conv = s.conv;
  const r = conv?.replayUndo;
  if (!conv || !r) return undefined;
  const u: ReplayUndo = { ...r, conversationId: conv.id };
  const branches = conv.branches ?? [];
  const parent = branches.find((b) => b.id === r.parentBranchId);
  if (!parent || !branches.some((b) => b.id === r.branchId)) {
    return { kind: "gone", u, reason: "The turns this rewind set aside are no longer kept, so it can no longer be undone." };
  }
  if ((conv.activeBranchId ?? "") !== r.branchId) return undefined;
  if (conv.items.length !== r.itemCount) {
    return { kind: "gone", u, reason: "A message was sent after the rewind, so it can no longer be undone. The turns it set aside stay in this chat's branches." };
  }
  // Storage trims the model history of branches out of sight; switching back to one would leave the model without it.
  if (!parent.history.length && parent.items.some((i) => i.kind === "user")) {
    return { kind: "gone", u, reason: "The turns this rewind set aside were shortened to save space, so it can no longer be undone. They stay readable in this chat's branches." };
  }
  if (replayLocked(s) || rewinding.has(conv.id)) return undefined;
  return { kind: "ready", u };
}

/**
 * Whether the open chat's rewind record is offered in this window: one the checkpoint picker made always is, one Replay
 * made only while the Replay lab is on.
 */
export function undoOffered(s: Pick<UiState, "conv">, labOn: boolean): boolean {
  const r = s.conv?.replayUndo;
  return !!r && (labOn || r.via === "picker");
}

/** The rewind Undo can take back now: the open chat is the one rewound, nothing was sent since, and nothing runs. */
export function undoable(s: Pick<UiState, "conv" | "sessions">): ReplayUndo | undefined {
  const st = undoState(s);
  return st?.kind === "ready" ? st.u : undefined;
}

/** Forget the open chat's rewind record (the person dismissed the toast, or its note that Undo is gone). */
export async function forgetRewind(h: ReplayHost): Promise<void> {
  if (!h.state.conv?.replayUndo || replayLocked(h.state)) return;
  try {
    await h.editConv((c) => {
      if (!c.replayUndo) return false;
      delete c.replayUndo;
    });
  } catch {
    // A run started meanwhile: the record stays, and the toast says the same again later.
  }
}

/**
 * What rewinding to just before message `itemId` would do: the turns set aside, the files put back, what stays done.
 * With `files` (the checkpoint picker, AGT-22) only the files are checked: no step is offered to its app to take back.
 */
export async function previewReplay(h: ReplayHost, itemId: string, opts: { files?: boolean } = {}): Promise<ReplayPreview> {
  const conv = h.state.conv;
  if (!conv) return { error: "Open the chat first." };
  const r = replayScope(conv, itemId, h.state.runs);
  if (!r.ok) return { error: r.reason };
  let apps: AppTakeBackCheck | undefined;
  let scope = r.scope;
  if (!opts.files) {
    try {
      apps = await checkTurnApps(h.platform, conv, h.state.runs, itemId);
      // A step its app was checked for is listed with the apps (ready, or why not), not as "Can't be taken back".
      const checked = new Set([...apps.ready, ...apps.refused].map((a) => a.id));
      if (checked.size) {
        const again = replayScope(conv, itemId, h.state.runs, { except: checked });
        if (again.ok) scope = again.scope;
      }
    } catch {
      apps = undefined;
    }
  }
  const withApps = apps && (apps.ready.length || apps.refused.length) ? { apps } : {};
  try {
    const plan = scope.files.length ? await rewindScopeFiles(h.platform, conv, scope, { dryRun: true }) : undefined;
    return { scope, ...(plan ? { plan } : {}), ...withApps };
  } catch (e) {
    return { scope, ...withApps, error: errText(e) };
  }
}

/**
 * The scrubber's light check: which steps of the turns a rewind to just before `itemId` sets aside their own apps can
 * take back (ready, newest first) and which the check refused. Reads the kept answers and the action list only; the file
 * plan is left to the scrubber's own preview. Empty when no step there named a way back.
 */
export async function checkRewindApps(h: ReplayHost, itemId: string): Promise<AppTakeBackCheck> {
  const conv = h.state.conv;
  if (!conv || !replayOn(h)) return { ready: [], refused: [] };
  return checkTurnApps(h.platform, conv, h.state.runs, itemId);
}

/**
 * Rewind the open chat to just before the person's message `itemId`: the message and every later turn become a kept
 * branch, and the files their runs changed are put back (a file changed since is left alone, and so is any file in
 * `choice.keep`, which the person chose to keep as it is). Refused while a run goes.
 *
 * With `files` (the checkpoint picker, AGT-22, which is on whether or not the Replay lab is) it acts only on files the
 * runs wrote: `choice.apps` is ignored and no step is taken back through its app.
 */
export async function rewindToMessage(h: ReplayHost, itemId: string, asked: RewindChoice = {}, opts: { files?: boolean } = {}): Promise<RewindOutcome> {
  if (!opts.files && !replayOn(h)) return { ok: false, error: "Replay is off." };
  const choice: RewindChoice = opts.files ? (asked.keep ? { keep: asked.keep } : {}) : asked;
  const before = h.state.conv;
  if (!before) return { ok: false, error: "Open the chat first." };
  if (replayLocked(h.state)) return { ok: false, error: REASONS.busy! };
  const found = replayScope(before, itemId, h.state.runs);
  if (!found.ok) return { ok: false, error: found.reason };
  // Files the person chose to keep are left out of what is put back; the turns are set aside all the same.
  const r = { ok: true as const, scope: keepFiles(found.scope, choice.keep) };
  // Only steps the person left ticked, checked again now, while the turns are still in the chat: a step its app can no
  // longer take back is not run.
  const want = new Set(choice.apps ?? []);
  let apps: AppTakeBackCheck["ready"] = [];
  if (want.size) {
    try {
      apps = (await checkTurnApps(h.platform, before, h.state.runs, itemId)).ready.filter((a) => want.has(a.id));
    } catch (e) {
      return { ok: false, error: `Mini could not check the steps their apps take back: ${errText(e)}` };
    }
    if (h.state.conv?.id !== before.id || replayLocked(h.state)) return { ok: false, error: "Wait for the run to finish first." };
  }
  const text = (before.items.find((i) => i.id === itemId) as { text?: string } | undefined)?.text ?? "";
  let made: { branchId: string; parentBranchId: string; hadBranches: boolean } | undefined;
  let refused: string | undefined;
  let saved: Conversation;
  const convId = before.id;
  rewinding.add(convId);
  try {
    try {
      saved = await h.editConv((c) => {
        const hadBranches = !!c.branches?.length;
        const res = branchFromItem(c, itemId, { label: "Rewound" });
        if (!res.ok) { refused = res.reason; return false; }
        made = { branchId: res.branch.id, parentBranchId: res.branch.parentBranchId!, hadBranches };
        // Kept with the chat, so Undo still works after a reload; `changed` is added once the files are back.
        c.replayUndo = { itemId, ...made, itemCount: c.items.length, runIds: [...r.scope.runIds], text: text.replace(/\s+/g, " ").trim().slice(0, 60), at: Date.now(), ...(opts.files ? { via: "picker" as const } : {}) };
      });
    } catch (e) {
      return { ok: false, error: errText(e) };
    }
    if (!made) return { ok: false, error: REASONS[refused ?? ""] ?? "Could not rewind to that message." };
    await h.open(saved.id);
    let files: RewindFilesResult;
    try {
      files = r.scope.files.length ? await rewindScopeFiles(h.platform, saved, r.scope) : { checkpointId: `replay:${itemId}`, plan: [], restored: 0, deleted: 0, skipped: 0, conflicts: [], errors: [], changed: [] };
    } catch (e) {
      files = { checkpointId: `replay:${itemId}`, plan: [], restored: 0, deleted: 0, skipped: 0, conflicts: [], errors: [errText(e)], changed: [] };
    }
    // Then the ticked steps through their own apps, newest first; it stops at the first refused or waiting for an OK.
    let appsRun: AppTakeBackRun | undefined;
    if (apps.length) {
      try {
        appsRun = await runAppTakeBacks(h.platform, saved, apps, () => stopReason(h, convId));
      } catch (e) {
        const [first, ...rest] = apps;
        appsRun = { done: [], left: rest.map((a) => ({ id: a.id, title: a.title, turn: a.turn })) };
        if (first) appsRun.stopped = { id: first.id, title: first.title, turn: first.turn, why: "refused", reason: errText(e) };
      }
    }
    const m = made as { branchId: string };
    try {
      await h.editConv((c) => {
        // Undo is offered from the save this edit shows, not before: the record is whole from here on.
        rewinding.delete(convId);
        if (c.replayUndo?.branchId !== m.branchId) return false;
        c.replayUndo.changed = [...files.changed];
        noteFileChange(c, "back", files.changed);
        // The agent is told of the steps taken back through their apps too, as of the files.
        tellTakeBack(c, { how: "back", steps: toldSteps(appsRun?.done) });
        if (appsRun?.done.length) c.replayUndo.apps = appsRun.done;
        if (appsRun?.stopped) c.replayUndo.appsStopped = appsRun.stopped;
      });
    } catch {
      // A run started meanwhile (a message was sent): this rewind can no longer be undone anyway.
    }
    // Then Trust hears which steps went back (not the checkpoint picker's rewinds, which are files only and outside the lab).
    if (!opts.files) void h.leash?.(convId, [...stepsOfFiles(before, r.scope.files, files.changed, snapshotLabel), ...stepsOfApps(h.state.runs, appsRun?.done ?? [])]);
    return { ok: true, files, kept: r.scope.kept, ...(appsRun ? { apps: appsRun } : {}) };
  } finally {
    // Shown again once nothing is putting files back (the edit above usually did this already).
    if (rewinding.delete(convId)) h.set({});
  }
}

/**
 * Take the last rewind back: the thread it set aside is the chat again, and the files it put back are written again, each
 * only while it is still as the rewind left it. Works from the record kept with the chat, so also after a reload.
 */
export async function undoRewind(h: ReplayHost): Promise<UndoOutcome> {
  const u = undoable(h.state);
  if (!u) return { ok: false, error: "There is no rewind to undo." };
  let ok = false;
  let saved: Conversation;
  try {
    saved = await h.editConv((c) => {
      const r = c.replayUndo;
      if (!r || r.branchId !== u.branchId) return false;
      delete c.replayUndo;
      if (c.activeBranchId !== r.branchId || c.items.length !== r.itemCount) return;
      if (!switchBranch(c, r.parentBranchId)) return;
      c.branches = (c.branches ?? []).filter((b) => b.id !== r.branchId);
      if (!r.hadBranches && c.branches.length <= 1) {
        delete c.branches;
        delete c.activeBranchId;
      }
      ok = true;
    });
  } catch (e) {
    return { ok: false, error: errText(e) };
  }
  if (!ok) return { ok: false, error: "The chat changed since the rewind, so it was left as it is." };
  await h.open(saved.id);
  // The steps taken back through their apps first, the last one first, each on its app's own way back (checked against
  // the catalog again); then the files, the reverse of the rewind.
  let apps: AppUndoRun | undefined;
  if (u.apps?.length) {
    try {
      apps = await undoAppTakeBacks(h.platform, saved, u.apps, () => stopReason(h, saved.id));
    } catch (e) {
      apps = { undone: [], left: u.apps.map((d) => ({ id: d.id, title: d.title, turn: d.turn, reason: errText(e) })) };
    }
  }
  const withApps = apps ? { apps } : {};
  const files = undoFiles(saved, u.runIds);
  const labels = u.changed ?? [...new Set(files.map(snapshotLabel))];
  const kept = new Set(files.map(snapshotLabel));
  const lost = labels.filter((l) => !kept.has(l)).map((path) => ({ path, reason: "No kept copy of it is left, so it was not written again." }));
  try {
    const res = await reapplyScopeFiles(h.platform, saved, files, labels.filter((l) => kept.has(l)), u.itemId);
    // The files are written by now: a chat that cannot save its note must not make the result read as if nothing was restored.
    try {
      await h.editConv((c) => {
        tellTakeBack(c, { how: "again", steps: apps?.undone ?? [] });
        noteFileChange(c, "again", res.changed);
      });
    } catch { /* the agent is not told of the restore; the person still is */ }
    return { ok: true, files: { ...res, skipped: [...res.skipped, ...lost] }, ...withApps };
  } catch (e) {
    if (apps?.undone.length) await h.editConv((c) => tellTakeBack(c, { how: "again", steps: apps.undone })).catch(() => undefined);
    return { ok: true, files: { changed: [], skipped: lost, errors: [errText(e)] }, ...withApps };
  }
}

// ---------------------------------------------------------------- the way in from a step (run view and run inspector)

/** Where a step stands in a chat: its turn, the world view's id for it, and whether its turn is the newest. */
export interface ReplayStepAt {
  turn: number;
  total: number;
  /** `<runId>:<stepId>`, as `worldSteps` names it. */
  step: string;
  /** Its turn is the newest one: nothing comes after it to rewind. */
  last: boolean;
}

/**
 * Where tool step `stepId` of `run` stands in `conv`'s turns, or undefined when it is not one of them (a model step, a
 * sub-agent's run, a run of another chat or of a branch set aside).
 */
export function replayStepIn(conv: Conversation | undefined, run: Run | undefined, stepId: string): ReplayStepAt | undefined {
  if (!conv || !run) return undefined;
  // Only the run's own tool steps are steps of the world view (a sub-agent's steps belong to its own run).
  if (!run.steps.some((s) => s.id === stepId && s.kind !== "model")) return undefined;
  const turns = replayTurns(conv);
  const ti = turns.findIndex((t) => t.runIds.includes(run.id));
  if (ti < 0) return undefined;
  return { turn: ti + 1, total: turns.length, step: `${run.id}:${stepId}`, last: ti === turns.length - 1 };
}

/** The run inspector's hand-off to the chat view (view params `replay`): open Replay at this step of this run. */
export interface ReplayLaunch {
  runId: string;
  stepId: string;
  /** Focus the scrubber's own "Rewind to here" (it still needs a press). */
  rewind?: boolean;
}

const ID = /^[A-Za-z0-9_.:-]{1,128}$/;

/** Read `replay` from view params, or undefined. Never throws. */
export function parseReplayLaunch(params: unknown): ReplayLaunch | undefined {
  const r = (params && typeof params === "object" ? (params as { replay?: unknown }).replay : undefined) as { runId?: unknown; stepId?: unknown; rewind?: unknown } | undefined;
  if (!r || typeof r !== "object" || typeof r.runId !== "string" || typeof r.stepId !== "string" || !ID.test(r.runId) || !ID.test(r.stepId)) return undefined;
  return { runId: r.runId, stepId: r.stepId, ...(r.rewind === true ? { rewind: true } : {}) };
}
