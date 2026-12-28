// The Board's side of "Copy to another board…" (copyTo.ts): whether there is anywhere to copy to, which boards there are, making the
// copy once, and telling the two tasks of each other where only this person sees it.
import { useEffect, useMemo, useRef, useState } from "preact/hooks";
import { mini } from "@mini/sdk";
import { apiFor, viewClient } from "./api";
import { bare, explain, inOrganisation } from "./core";
import type { BoardData, Ctx, Task } from "./core";
import { cannotAdd, copyLink, foundCopy, mayCopy, readTarget, shutWords, targetContext, targetsOf } from "./copyTo";
import type { Target } from "./copyTo";
import { readPlaces } from "./everywhere";
import type { Place } from "./everywhere";
import type { KvStore } from "./personal";
import type { NewTask } from "./portal";
import { changePrivate, openOnItsBoard, privateKey, privateLinkOf, withPrivate } from "./privateWork";
import type { PrivateWork } from "./privateWork";
import { mayHaveSaved } from "./severalTasks";
import { inTime, useWatched } from "./useEverywhere";
import { viewPerson } from "./viewDigest";

export const OPEN_IT = "Open it";
const offline = (): boolean => { try { return navigator.onLine === false; } catch { return false; } };
/** Why something could not be read or sent, in words. */
export const whyNot = (e: unknown): string => (offline() ? "You are offline. Connect, then try again." : explain(e));

/** Every board a copy may go to. `me`: who the person is on each account. `failed`: organisations that did not answer. */
export interface Boards { targets: Target[]; me: ReadonlyMap<string, string>; failed: string[] }

/** Throws, in words, when no account answered. */
export async function readBoards(ctx: Ctx): Promise<Boards> {
  const orgs = new Map<string, Set<string>>();
  if (inOrganisation(ctx)) orgs.set(ctx.account ?? "", new Set(["Your organisation"]));
  else for (const p of orgPlaces(await inTime(viewPerson("contexts", {})))) orgs.set(p.account, (orgs.get(p.account) ?? new Set()).add(p.org.name));
  const out: Boards = { targets: [], me: new Map(), failed: [] }, me = new Map<string, string>();
  let why: unknown;
  await Promise.all([...orgs].map(async ([account, names]) => {
    try {
      const tree = targetsOf(await inTime(viewClient(account).request<unknown>("GET", "/me")), account, ctx);
      if (!tree) throw new Error("The portal sent an incomplete list of boards. Try again.");
      me.set(account, tree.me);
      out.targets.push(...tree.targets);
    } catch (e) { why = e; out.failed.push(...names); }
  }));
  if (orgs.size && !me.size) throw new Error(whyNot(why));
  return { ...out, me };
}
const orgPlaces = (raw: unknown): Extract<Place, { kind: "org" }>[] => (readPlaces(raw) ?? []).filter((p) => p.kind === "org");

/** The board as it is now. Throws, in words, when no task can be added to it. */
export async function readBoardOf(t: Target): Promise<BoardData> {
  let raw: unknown;
  try { raw = await inTime(apiFor(targetContext(t)).board()); }
  catch (e) { throw new Error(shutWords(e, t.name) ?? whyNot(e)); }
  const data = readTarget(raw, t);
  if (!data) throw new Error(`${t.name} could not be read. Try again.`);
  if (data.can.write !== true) throw new Error(cannotAdd(t.name));
  return data;
}

/** A copy that was sent and never answered, for as long as this window is open: closing the dialog does not forget it. */
interface Sent { title: string; before: ReadonlySet<string> }
const unanswered = new Map<string, Sent>();
const sentKey = (task: Task, to: Target): string => `${task.boardId}|${task.id}|${to.key}`;
export const isUnanswered = (task: Task, to: Target): boolean => unanswered.has(sentKey(task, to));
/** For tests: nothing was sent. */
export const forgetSent = (): void => unanswered.clear();

/**
 * Makes the copy, or finds the one that an earlier press made: after a press that got no answer the board is read before anything is
 * sent again. Throws, in words that say whether a copy may be there.
 */
export async function makeCopy(p: { from: Ctx; task: Task; to: Target; copy: NewTask; board: BoardData; me: string }): Promise<Task> {
  const { task, to, me } = p, key = sentKey(task, to), was = unanswered.get(key);
  if (!mayCopy(p.from, to)) throw new Error("A task of an organisation stays in that organisation, so nothing was copied.");
  if (was) {
    let now: BoardData;
    try { now = await readBoardOf(to); }
    catch (e) { throw new Error(`${to.name} could not be read to see whether the copy is there, so it was not sent again. ${(e as Error).message}`); }
    unanswered.delete(key);
    const found = foundCopy(now.tasks, was, me);
    if (found) return found;
  }
  const sent: Sent = { title: p.copy.title, before: was?.before ?? new Set(p.board.tasks.map((t) => t.id)) };
  let made: Task | undefined;
  try { made = await apiFor(targetContext(to)).createTask(p.copy); }
  catch (e) {
    const shut = shutWords(e, to.name);
    if (shut) throw new Error(`Nothing was copied. ${shut}`);
    if (!mayHaveSaved(e)) throw new Error(`Nothing was copied. ${whyNot(e)}`);
    unanswered.set(key, sent);
    throw new Error(`The copy may not have arrived. ${whyNot(e)} If you try again, Mini looks for it on ${to.name} first.`);
  }
  if (typeof made?.id !== "string" || !made.id || made.id === task.id || made.title !== p.copy.title) {
    unanswered.set(key, sent);
    throw new Error(`${to.name} did not confirm the copy. If you try again, Mini looks for it there first.`);
  }
  return made;
}

export interface CopyTo {
  /** There may be somewhere to copy to, and nobody else is looking on. */
  offer: boolean;
  /** The task being copied, as it was saved when the person asked. */
  task: Task | null;
  ask: (task: Task) => void;
  close: () => void;
  /** The copy is there: link the two for this person, and offer to open it. */
  done: (task: Task, to: Target, made: Task) => void;
}

export function useCopyTo({ ctx, taskOpen, mayAdd, board, store, link }: {
  ctx: Ctx; taskOpen: boolean;
  /** Whether the person may add tasks to this board: somebody who may not is likely to have no other board to add to. */
  mayAdd: boolean;
  /** What this board is called. */
  board: string;
  store: KvStore;
  /** Keeps a link on a task of this board that only this person sees (usePrivateWork.ts). */
  link: (task: string, work: PrivateWork) => Promise<unknown>;
}): CopyTo {
  const team = inOrganisation(ctx), quiet = useWatched();
  const [joined, setJoined] = useState(false);
  const [task, setTask] = useState<Task | null>(null);
  // A personal board has somewhere to copy to once the person is in an organisation. Without that, or without the permission that
  // lists it, the menu says nothing of it. Nor does it to somebody who may only look here, until a board that takes theirs is found.
  const sure = team && mayAdd, look = !sure && taskOpen;
  useEffect(() => {
    if (!look) return;
    let live = true;
    const some = team ? readBoards(ctx).then((b) => b.targets.length > 0) : Promise.resolve().then(() => viewPerson("contexts", {})).then((raw) => orgPlaces(raw).length > 0);
    some.then((yes) => { if (live) setJoined(yes); }, () => {});
    return () => { live = false; };
  }, [look, team, ctx.account, ctx.org, ctx.workspace, ctx.project]);
  useEffect(() => { setTask(null); return () => setTask(null); }, [ctx.account, ctx.org, ctx.workspace, ctx.project]);
  useEffect(() => { if (quiet) setTask(null); }, [quiet]);

  // "Open it" on the notice: the copy last made.
  const last = useRef<{ to: Target; id: string } | null>(null);
  useEffect(() => mini.on("command", (c) => {
    if (c?.name !== "toast.action" || (c.args as { action?: unknown } | undefined)?.action !== OPEN_IT || !last.current) return;
    const { to, id } = last.current;
    openOnItsBoard({ task: id, account: to.place.account, org: bare(to.place.org.id), workspace: bare(to.place.id), ...(to.project ? { project: bare(to.project.id) } : {}) }, (o) => mini.ui.openView(o));
  }), []);

  return useMemo(() => ({
    offer: !quiet && (sure || joined), task, ask: setTask, close: () => setTask(null),
    done: (from, to, made) => {
      setTask(null);
      last.current = { to, id: made.id };
      const there = copyLink("to", { name: to.name, context: targetContext(to) }, made);
      // The copy's own link can only be kept from here when its board is in this workspace, whose storage this is.
      const back = team && bare(to.place.id) === bare(ctx.workspace) ? copyLink("from", { name: board, context: ctx }, from) : null;
      const row = back && privateLinkOf(made.id, back, Date.now());
      const kept = Promise.all([
        there && link(from.id, there),
        row && changePrivate(store, privateKey({ ...ctx, project: to.project?.id }), (links) => withPrivate(links, row)),
      ]);
      mini.ui.toast(`Copied to ${to.name}`, OPEN_IT);
      kept.catch(() => mini.ui.toastError("The copy is there, but the link between the two tasks could not be kept."));
    },
  }), [quiet, team, sure, joined, task, board, store, link, ctx.account, ctx.org, ctx.workspace, ctx.project]);
}
