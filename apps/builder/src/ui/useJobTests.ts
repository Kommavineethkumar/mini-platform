// A change made by hand, by style or by fields does not go through Builder's own steps, so nothing ran the app's tests on it. This
// runs them once the app has been left alone for a moment, out of sight, and gives what came of them to the version on show.
import { useEffect, useRef } from "preact/hooks";
import { frameHidden } from "@mini/kit";
import { isTestCode, readTests, type JobResult, tallyOf, testProblems } from "../core/app/jobTests";
import { leftovers } from "../core/app/leftover";
import type { AppDraft } from "../core/types";

const QUIET_MS = 2500;

/** The app with what its tests came to written on the version they ran on. The same object when that is no longer the one on show. */
export function withTestsRun(app: AppDraft, html: string, results: readonly JobResult[]): AppDraft {
  const at = app.turns[app.head];
  if (!at || app.html !== html || !results.length) return app;
  const left = [...(at.left ?? []).filter((l) => !isTestCode(l.code)), ...leftovers(testProblems(readTests(html), results))];
  const { left: _was, ...rest } = at;
  return { ...app, turns: app.turns.map((t, i) => (i === app.head ? { ...rest, tests: tallyOf(results), ...(left.length ? { left } : {}) } : t)) };
}

export function useJobTests(o: { app: AppDraft | undefined; idle: boolean; run: (html: string, signal: AbortSignal) => Promise<JobResult[]>; onDone: (html: string, results: readonly JobResult[]) => void }): void {
  const at = o.app?.turns[o.app.head], html = o.app?.html;
  const wanted = o.idle && html !== undefined && at !== undefined && at.status !== "failed" && at.tests === undefined && readTests(html).length > 0;
  const now = useRef(o);
  now.current = o;
  // A page whose tests could not be run is not tried again until it changes.
  const tried = useRef("");
  useEffect(() => {
    if (!wanted || html === undefined || tried.current === html) return;
    const ctl = new AbortController();
    const timer = setTimeout(() => {
      if (frameHidden()) return;
      tried.current = html;
      now.current.run(html, ctl.signal).then((r) => { if (!ctl.signal.aborted) now.current.onDone(html, r); }, () => {});
    }, QUIET_MS);
    return () => { clearTimeout(timer); ctl.abort(); };
  }, [wanted, html]);
}
