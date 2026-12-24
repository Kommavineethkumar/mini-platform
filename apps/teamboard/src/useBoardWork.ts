// The room that keeps a board's linked work (linkedWork.ts), open while the board is: shared with the team for a shared board,
// on this device for a personal one.
import { useCallback, useEffect, useMemo, useRef, useState } from "preact/hooks";
import { mini, type CollabRoom } from "@mini/sdk";
import type { CollabScope } from "@mini/types";
import { bare } from "./core";
import type { Ctx } from "./core";
import { FULL_BOARD, FULL_TASK, NO_LINKS, VIEW_ONLY, WORK_PER_BOARD, WORK_PER_TASK, WORK_ROOM, linkOf, linksByTask, readLink, stored } from "./linkedWork";
import { WAITING_KEY, readWaiting } from "./sharedTask";
import { viewStore } from "./viewStore";
import type { LinksByTask, Work, WorkLink } from "./linkedWork";

type WorkRoom = CollabRoom<unknown, unknown>;
/** A link left by a deleted task is looked at again after this long, a few each time the board opens. */
const LEFT_OVER_MS = 86_400_000;
const LEFT_OVER_EACH = 10;
const TIDY_WAIT_MS = 3000;
/** Where the SDK's personal rooms keep this room's entries. */
const STORED = `collab/v1/p/${WORK_ROOM}/e/`;

export interface BoardWork {
  links: LinksByTask;
  /** Whether this person can add and remove links here; the board's own rights come on top. */
  writable: boolean;
  /** Keeps a link on a task. "already" when it is there; throws an Error whose message can be shown. */
  add: (task: string, work: Work) => Promise<"added" | "already">;
  remove: (link: WorkLink) => Promise<void>;
  /** Puts a removed link back as it was. */
  putBack: (link: WorkLink) => Promise<void>;
  /** A task is gone: so are its links. Says nothing when that fails; they are ignored and tidied up later. */
  forget: (task: string) => void;
}

const codeOf = (e: unknown): string => String((e as { collabCode?: unknown } | null)?.collabCode ?? "");
const words = (message: string) => new Error(message);
/** Why a link was not saved, without the room's own technical words. */
const why = (e: unknown): Error => {
  const code = codeOf(e);
  if (code === "collab_forbidden") return words("You can view this board but not change what is linked to its tasks.");
  if (code === "collab_too_large") return words(FULL_BOARD);
  return words("This could not be saved. Check your connection and try again.");
};
/** A room opened for another place than the board on screen is never read or written. */
const isHere = (scope: CollabScope, personal: boolean, ctx: Ctx): boolean =>
  personal ? scope.kind === "personal"
    : scope.kind !== "personal" && bare(scope.workspaceId) === bare(ctx.workspace) && bare(scope.projectId ?? "") === bare(ctx.project ?? "");

export function useBoardWork({ enabled, personal, ctx, tasks, canWrite, isGone }: {
  /** The board has loaded. */
  enabled: boolean; personal: boolean; ctx: Ctx;
  tasks: readonly { id: string }[]; canWrite: boolean;
  /** Asks the board's own store whether a task no longer exists. False when it does, or when that cannot be told. */
  isGone: (task: string) => Promise<boolean>;
}): BoardWork {
  const [links, setLinks] = useState<LinksByTask>(NO_LINKS);
  const [writable, setWritable] = useState(false);
  const here = useRef<WorkRoom | null>(null);
  const opening = useRef<Promise<void>>(Promise.resolve());
  const reopen = useRef<() => void>(() => {});
  /** Taken off here, so not in the room either: no reason to read it again. */
  const dropped = useRef(new Set<string>());
  useEffect(() => {
    const collab = mini.collab;
    if (!enabled || !collab) return;
    let turn = 0;
    let offs: (() => void)[] = [];
    const show = () => { const room = here.current; setLinks(room ? linksByTask(room.entries()) : NO_LINKS); setWritable(!!room && !room.readOnly); };
    const leave = () => { for (const off of offs) off(); offs = []; here.current?.close(); here.current = null; };
    const open = async () => {
      const mine = ++turn;
      try {
        const room = await collab.room(WORK_ROOM, { presenceMs: 0 });
        if (mine !== turn || !isHere(room.scope, personal, ctx)) { room.close(); if (mine === turn) { leave(); show(); } return; }
        leave();
        here.current = room;
        offs = [room.subscribe("change", show), room.subscribe("access", show), room.subscribe("status", show), room.subscribe("replaced", show)];
        show();
      } catch { if (mine === turn && !here.current) show(); /* the board works without its links */ }
    };
    reopen.current = () => { opening.current = open(); };
    const off = collab.onScope(() => { leave(); show(); reopen.current(); });
    // On this device a task made from another app keeps its link in storage, not through this room (worker.ts `linkStore`): one the
    // open room has never heard of means it is read again. What this board writes is in its room before it is stored.
    const offStored = personal ? mini.on("storage.changed", (e) => {
      const key = e.workspace === ctx.workspace && typeof e.key === "string" && e.key.startsWith(STORED) ? e.key.slice(STORED.length) : "";
      if (key && here.current && !dropped.current.has(key) && !here.current.get(key)) reopen.current();
    }) : () => {};
    reopen.current();
    return () => { turn++; off(); offStored(); leave(); reopen.current = () => {}; show(); };
  }, [enabled, personal, ctx.account, ctx.workspace, ctx.project]);

  const ready = useCallback(async (): Promise<WorkRoom> => {
    await opening.current;
    if (!here.current) { reopen.current(); await opening.current; }
    const room = here.current;
    if (!room) throw words("Board could not open what is linked to its tasks. Check your connection and try again.");
    return room;
  }, []);
  const put = useCallback(async (link: WorkLink): Promise<"added" | "already"> => {
    const room = await ready();
    const there = () => readLink(link.key, room.get(link.key)?.value) !== null;
    if (there()) return "already";
    if (room.readOnly) throw words(VIEW_ONLY);
    const now = room.entries();
    if ((linksByTask(now).get(link.task)?.length ?? 0) >= WORK_PER_TASK) throw words(FULL_TASK);
    if (now.length >= WORK_PER_BOARD) throw words(FULL_BOARD);
    try { await room.update(link.key, stored(link)); }
    catch (e) {
      // Someone added the same thing at the same moment: it is one link.
      if (codeOf(e) === "collab_conflict" && there()) return "already";
      throw why(e);
    }
    return "added";
  }, [ready]);

  const gone = useRef(isGone); gone.current = isGone;
  const known = useRef(tasks); known.current = tasks;
  const board = useMemo<Omit<BoardWork, "links" | "writable">>(() => ({
    add: async (task, work) => {
      const link = linkOf(task, work, Date.now());
      if (!link) throw words("This task cannot hold links.");
      return put(link);
    },
    remove: async (link) => { const room = await ready(); dropped.current.add(link.key); try { await room.remove(link.key); } catch (e) { throw why(e); } },
    putBack: async (link) => { await put(link); },
    forget: (task) => {
      const room = here.current;
      const keys = room && !room.readOnly ? (linksByTask(room.entries()).get(task) ?? []).map((l) => l.key) : [];
      for (const key of keys) dropped.current.add(key);
      if (room && keys.length) void room.batch(keys.map((id) => ({ op: "del" as const, id }))).catch(() => {});
    },
  }), [put, ready]);

  // A task made from a note (sharedTask.ts): its link back waited for a board to be open, and is kept on the task now.
  const count = tasks.length;
  useEffect(() => {
    if (!canWrite || !writable) return;
    let live = true;
    void (async () => {
      const kv = viewStore(ctx.workspace), here = new Set(known.current.map((t) => t.id));
      for (const link of readWaiting(await kv.get(WAITING_KEY)).filter((l) => here.has(l.task))) {
        if (!live) return;
        await put(link);
        await kv.set(WAITING_KEY, readWaiting(await kv.get(WAITING_KEY)).filter((l) => l.key !== link.key));
      }
    })().catch(() => { /* it waits for the next time the board opens */ });
    return () => { live = false; };
  }, [canWrite, writable, count, put, ctx.workspace]);

  // Links whose task is no longer there are never shown. Someone who can write also takes away old ones, once the board's own
  // store has said that the task is gone: a board that was only read badly must not cost anyone a link.
  const tidied = useRef(false);
  const mayTidy = canWrite && writable;
  useEffect(() => {
    if (!mayTidy || tidied.current) return;
    let live = true;
    const timer = setTimeout(() => { void (async () => {
      tidied.current = true;
      const room = here.current;
      if (!room) return;
      const on = new Set(known.current.map((t) => t.id)), old = Date.now() - LEFT_OVER_MS;
      const left = [...linksByTask(room.entries())].filter(([task, list]) => !on.has(task) && list.every((l) => l.at < old)).slice(0, LEFT_OVER_EACH);
      for (const [task] of left) {
        const isGoneNow = await gone.current(task).catch(() => false);
        if (!live || here.current !== room) return;
        if (isGoneNow) board.forget(task);
      }
    })(); }, TIDY_WAIT_MS);
    return () => { live = false; clearTimeout(timer); };
  }, [mayTidy, board]);

  return { links, writable, ...board };
}
