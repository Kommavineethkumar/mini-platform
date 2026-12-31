// One job over many items at a time, shared by "Pick several files" and "Tidy a folder": its progress, how it ended, and its Undo.
import { useEffect, useRef, useState } from "preact/hooks";
import { mini } from "@mini/sdk";
import { api, explain } from "../api";
import { tellMoved } from "../kinMoved";
import { labSwitchOn } from "../labSwitch";
import { awayNote } from "../awayNote";
import { resultWords, undoable, type Done, type JobKind, type JobResult, type JobSteps, type JobWatch } from "./job";
import type { Running } from "./PickFoot";

/** The Undo of a finished job is offered this long, as Mini's bar does for one step. */
export const UNDO_MS = 10 * 60 * 1000;

export interface JobHost {
  workspace: string | undefined;
  /** One change at a time, with the current workspace held to; the same one a single move uses. */
  run: (work: (current: () => boolean) => Promise<void>) => Promise<void>;
  holdsDraft: (path: string) => boolean;
  /** True while the open file at or under `path` is being saved. */
  saving: (path: string) => boolean;
  /** The view moves off `from`, to `to` or nowhere. */
  follow: (from: string, to: string | null) => void;
  /** Read the folder on screen again, and what else a job changed. */
  finished: () => void;
  focusList: () => void;
  /** A job ended that can be taken back, and one was taken back as far as it goes: Ctrl+Z goes through them in turn (useUndoLast.ts). */
  did?: (id: number) => void;
  undone?: (id: number) => void;
}

export interface Job {
  /** The lab switch it belongs to: turned off, its result is no longer shown. Empty when no switch stands before it. */
  owner: string;
  kind: JobKind;
  total: number;
  /** What it says while it runs, instead of the words for its kind: "Unpacking". An Undo keeps its own. */
  doing?: string;
  /** What it is about (zip/), so another part of the view can show it in place of the line under the list. */
  tag?: string;
  run: (watch: JobWatch) => Promise<JobResult>;
  back: (job: JobResult, watch: JobWatch) => Promise<JobResult>;
  /** Go to what the job made, offered beside its Undo. */
  show?: (job: JobResult) => void;
}

export interface Jobs {
  running: Running | undefined;
  ended: { id?: number; owner: string; tag?: string; result: JobResult; show?: () => void } | undefined;
  /** The tag of the job that the preview shows now: the line under the list leaves it out. */
  shownBeside: { current: string | undefined };
  /** The caller has asked about unsaved edits and that nothing else is running. */
  start: (job: Job) => void;
  /** Takes back the job whose line shows. */
  undo: () => void;
  /** Takes back the job with this id. */
  undoOne: (id: number) => void;
  /** What an Undo of that one would take back. */
  toUndo: (id: number) => readonly Done[];
  stop: () => void;
  dismiss: () => void;
}

export const steps: JobSteps = { move: api.move, copy: api.copy, rename: api.rename, trash: (path, as) => as ? api.trashIf(path, as) : api.trashItem(path), restore: api.restoreTrash };

/** Whether a job's line may show: its lab is on, or it belongs to none. */
export const ownerOn = (owner: string): boolean => !owner || labSwitchOn(owner);

export function useJobs(host: JobHost): Jobs {
  const now = useRef(host);
  now.current = host;
  const live = useRef(true);
  useEffect(() => () => { live.current = false; }, []);
  const [running, paintRunning] = useState<Running>();
  const stop = useRef(false);
  const [ended, setEnded] = useState<{ id?: number; job: Job; owner: string; tag?: string; result: JobResult; show?: () => void }>();
  // What can still be taken back, by the job's id. `of`: what it had done, without what is back already.
  const past = useRef(new Map<number, { job: Job; of: JobResult }>()), lastId = useRef(0);
  const shownBeside = useRef<string>();
  // A job's line belongs to its workspace.
  useEffect(() => { setEnded(undefined); past.current.clear(); }, [host.workspace]);
  useEffect(() => {
    if (!ended) return;
    const timer = setTimeout(() => setEnded(undefined), UNDO_MS);
    return () => clearTimeout(timer);
  }, [ended]);

  const work = (job: Job, total: number, undo: boolean, run: (watch: JobWatch) => Promise<JobResult>, undone?: number) => void now.current.run(async (current) => {
    const { kind, owner, tag } = job;
    stop.current = false;
    const before = ended;
    setEnded(undefined);
    paintRunning({ kind, undo, finished: 0, total, stopping: false, ...(tag ? { tag } : {}), ...(job.doing && !undo ? { doing: job.doing } : {}) });
    // The preview that shows this job keeps the keyboard's place itself.
    if (!tag || shownBeside.current !== tag) now.current.focusList();
    const began = Date.now();
    try {
      const out = await run({
        go: () => !stop.current && live.current && current(),
        progress: (finished, share, all) => { if (live.current) paintRunning((r) => r && { ...r, finished, share, total: all ?? r.total }); },
        moved: (from, to) => {
          if (!current()) return;
          if (to !== null) tellMoved(from, to);
          now.current.follow(from, to);
        },
        // Edits begun while the job runs are never left without their file.
        hold: (path) => now.current.saving(path) ? "It is being saved. Try again in a moment."
          : (undo ? kind === "copy" : kind === "trash") && now.current.holdsDraft(path) ? "It has unsaved edits." : undefined,
        words: explain,
      });
      // Ended while Files was not on screen: its line here would wait unseen, so Mini says it.
      const note = awayNote({ kind, done: out.done.length, total: out.total, undo, stopped: out.stopped }, mini.visible === false, Date.now() - began);
      if (note) void mini.activities.trigger(note.name, note.data, note.fallback).catch(() => {});
      if (!live.current) return;
      let id = undone;
      if (current() && undone === undefined && undoable(out).length) {
        id = ++lastId.current;
        past.current.set(id, { job, of: { ...out, done: [...undoable(out)] } });
        if (!out.undo) now.current.did?.(id);
      } else if (current() && undone !== undefined) {
        const was = past.current.get(undone);
        if (was && out.rest?.length) past.current.set(undone, { job, of: { ...was.of, done: [...out.rest] } }); else past.current.delete(undone);
        // With nothing back, asking again would only say the same: the button on its line still can.
        if (!out.rest?.length || (!out.done.length && !out.stopped)) now.current.undone?.(undone);
      }
      if (current() && ownerOn(owner)) setEnded({ id, job, owner, tag, result: out, ...(job.show && !undo && out.done.length ? { show: () => { job.show?.(out); setEnded((e) => e && { ...e, show: undefined }); } } : {}) });
      else mini.ui.toast(resultWords(out));
      if (current()) now.current.finished();
    } catch (error) {
      // An Undo that could not begin (the disk is away) can be asked for again.
      if (undo && live.current && current()) setEnded(before);
      throw error;
    } finally { if (live.current) paintRunning(undefined); }
  });
  const undoOne = (id: number) => {
    const was = past.current.get(id);
    if (was) work(was.job, was.of.done.length, true, (watch) => was.job.back(was.of, watch), id);
  };
  return {
    running, ended, shownBeside,
    start: (job) => work(job, job.total, false, job.run),
    toUndo: (id) => past.current.get(id)?.of.done ?? [],
    undoOne,
    undo: () => { if (ended?.id !== undefined) undoOne(ended.id); },
    stop: () => { stop.current = true; paintRunning((r) => r && { ...r, stopping: true }); },
    dismiss: () => setEnded(undefined),
  };
}
