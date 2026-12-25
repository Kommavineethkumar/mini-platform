// What was changed from the launcher in this window, so that typing "undo" lists it and takes one back after its notice has gone.
// Every place that says what the launcher did with Undo on it hands the same way back here (`takesBack`), so there is one of each:
// taken back in the notice it leaves the list, and the other way round. In this window's memory only, for the workspace in front:
// it goes when Mini locks, another workspace comes to the front, or the app that made the change is no longer here.
import { effect, signal } from "@preact/signals";
import type { BarUndo } from "../frame/palette/barUndo";
import { protection, showsLock } from "./lock";
import { activeWorkspaceId, appById, failToast, toast } from "./store";

/** The most that are kept. */
export const CHANGES_MAX = 10;

export interface LauncherChange {
  id: string;
  /** What was done, in one line with no full stop: "Moved “venue.md” to Trash". */
  line: string;
  at: number;
  workspace: string;
  /** The app that takes it back, for as long as it is here. */
  appId?: string;
  /** An app's own action takes it back (palette/barUndo.ts): the launcher looks that up and runs it as it does the bar's one undo. */
  undo?: BarUndo;
  /** Take it back and say so. Runs once: a second press while it runs, or after it worked, only says that. */
  back?: () => Promise<void>;
}

/** Newest first. */
export const launcherChanges = signal<readonly LauncherChange[]>([]);
let seq = 0;

const lineOf = (said: string): string => said.trim().replace(/\.+$/, "");
const add = (c: LauncherChange): void => { launcherChanges.value = [c, ...launcherChanges.peek()].slice(0, CHANGES_MAX); };
export function forgetChange(id: string): void {
  if (launcherChanges.peek().some((c) => c.id === id)) launcherChanges.value = launcherChanges.peek().filter((c) => c.id !== id);
}

/**
 * Keep a change with its way back, and get what the notice's Undo runs. `said`: what was done. `back` answers `false` (or throws)
 * when it could not be done, after saying why: the change then stays in the list. `done`: said once it worked, for a `back` that
 * says nothing by itself.
 */
export function takesBack(said: string, back: () => unknown, o: { appId?: string; done?: string; /** Where it was done, when that may no longer be the workspace in front. */ workspace?: string } = {}): () => void {
  const id = `change-${++seq}`;
  let taken = false;
  const run = async (): Promise<void> => {
    if (taken) { toast("That was taken back already.", { icon: "info" }); return; }
    taken = true;
    try {
      if ((await back()) === false) { taken = false; return; }
      forgetChange(id);
      if (o.done) toast(o.done, { icon: "check", private: true });
    } catch (e) { taken = false; failToast(e); }
  };
  add({ id, line: lineOf(said), at: Date.now(), workspace: o.workspace ?? activeWorkspaceId.peek(), ...(o.appId ? { appId: o.appId } : {}), back: run });
  return () => void run();
}

/** Keep a change whose app answered with the action that takes it back. It has that undo's id. */
export function keepAppChange(said: string, undo: BarUndo): void {
  add({ id: undo.id, line: lineOf(said), at: undo.at, workspace: undo.workspace, appId: undo.appId, undo });
}
export const appUndoOf = (id: string): BarUndo | null => launcherChanges.peek().find((c) => c.id === id)?.undo ?? null;
export const lineOfChange = (id: string): string | null => launcherChanges.peek().find((c) => c.id === id)?.line ?? null;

/** Those of `workspace` whose app is still here, newest first. */
export const changesIn = (all: readonly LauncherChange[], workspace: string, installed: (appId: string) => boolean): LauncherChange[] =>
  all.filter((c) => c.workspace === workspace && (!c.appId || installed(c.appId)));

let front: string | null = null;
effect(() => {
  // Both are read each time, so a change of either is seen.
  const ws = activeWorkspaceId.value, locked = showsLock(protection.value), moved = front !== null && front !== ws;
  front = ws;
  if ((moved || locked) && launcherChanges.peek().length) launcherChanges.value = [];
});
effect(() => {
  const here = appById.value, kept = launcherChanges.peek();
  // Before the apps have been read there is none, which is no reason to drop anything.
  if (!here.size || !kept.length) return;
  const next = kept.filter((c) => !c.appId || here.get(c.appId)?.enabled === true);
  if (next.length !== kept.length) launcherChanges.value = next;
});
