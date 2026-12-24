// Pick several notes (Labs): the one job over many notes, its progress, how it ended and its Undo (the sister of Files' pick/useJobs.ts).
import { useEffect, useRef, useState } from "preact/hooks";
import { mini } from "@mini/sdk";
import { explain } from "../api";
import { resultWords, undoJob, type JobKind, type JobResult, type JobSteps, type JobWatch } from "./job";

/** The Undo of a finished job is offered this long, as Mini's bar does for one step. */
export const UNDO_MS = 10 * 60 * 1000;
export interface Running { kind: JobKind; undo: boolean; finished: number; total: number; stopping: boolean }

export interface JobHost {
  workspace: string | undefined;
  /** True while the workspace, the account and where the notes are kept are the ones the job began in. Asked before each note. */
  holds: () => () => boolean;
  steps: JobSteps;
  /** What the job changed is shown, all at once, and the list is read again. */
  finished: (result: JobResult) => void;
  /** Whether what happened may still be shown under the list. */
  shows: () => boolean;
}

export function useJob(host: JobHost) {
  const now = useRef(host);
  now.current = host;
  const live = useRef(true);
  useEffect(() => () => { live.current = false; }, []);
  const [running, setRunning] = useState<Running>();
  const busy = useRef(false), stop = useRef(false);
  const [ended, setEnded] = useState<JobResult>();
  // A job's line, and its Undo, belong to its workspace.
  useEffect(() => { setEnded(undefined); }, [host.workspace]);
  useEffect(() => {
    if (!ended) return;
    const timer = setTimeout(() => setEnded(undefined), UNDO_MS);
    return () => clearTimeout(timer);
  }, [ended]);

  /** `ready` is asked first, with the job already holding the place, so two presses never start two jobs. */
  const run = async (kind: JobKind, total: number, undo: boolean, ready: () => Promise<boolean>, work: (steps: JobSteps, watch: JobWatch) => Promise<JobResult>): Promise<JobResult | undefined> => {
    if (busy.current) return;
    busy.current = true; stop.current = false;
    const same = now.current.holds();
    try {
      if (!await ready() || !same() || !live.current) return;
      setEnded(undefined);
      setRunning({ kind, undo, finished: 0, total, stopping: false });
      const out = await work(now.current.steps, {
        go: () => !stop.current && live.current && same(),
        progress: (finished) => { if (live.current) setRunning((r) => r && { ...r, finished }); },
        words: explain,
      });
      if (!live.current) return out;
      if (!same()) { mini.ui.toast(resultWords(out)); return out; }
      if (now.current.shows()) setEnded(out); else mini.ui.toast(resultWords(out));
      now.current.finished(out);
      return out;
    } catch (e) {
      if (live.current && same()) mini.ui.toastError(explain(e));
    } finally { busy.current = false; if (live.current) setRunning(undefined); }
  };
  return {
    running, ended, run,
    undo: (ready: () => Promise<boolean>) => { if (ended && !ended.undo) return run(ended.kind, ended.done.length, true, ready, (steps, watch) => undoJob(ended, steps, watch)); },
    stop: () => { stop.current = true; setRunning((r) => r && { ...r, stopping: true }); },
    dismiss: () => setEnded(undefined),
  };
}
