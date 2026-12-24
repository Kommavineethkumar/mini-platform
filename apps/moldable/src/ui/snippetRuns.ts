// Running notebook snippets: each snippet's last result, and running a whole page in order.
import { useState } from "preact/hooks";
import { isCode, pageMark, type PageRun, type Stopped } from "../core/pageRuns";
import type { Session } from "../core/session";
import type { Snippet } from "../core/notebook";
import { useSignals } from "./hooks";

/** `source`: what ran, to tell when the snippet has changed since. */
export type SnippetRun = { source: string } & (
  | { state: "running" }
  | { state: "done"; ms: number; printed: string[]; value: unknown }
  | { state: "error"; message: string; line: number; printed: string[] });

export type DoneRun = Extract<SnippetRun, { state: "done" }>;
/** It ran to its end and gave something to see. */
export const hasResult = (run: SnippetRun | undefined): run is DoneRun => run?.state === "done" && (run.value !== undefined || run.printed.length > 0);

export function useSnippetRuns(session: Session) {
  const [runs, setRuns] = useState<Record<string, SnippetRun>>({});
  const signal = useSignals();
  const put = (id: string, run: SnippetRun) => setRuns((r) => ({ ...r, [id]: run }));

  // `origin` is the snippet id, so running a snippet again replaces only its own examples.
  async function exec(s: Snippet, stop = signal()): Promise<SnippetRun> {
    put(s.id, { source: s.source, state: "running" });
    const o = await session.run(s.source, { origin: s.id, signal: stop });
    const run: SnippetRun = o.result.ok
      ? { source: s.source, state: "done", ms: o.ms, printed: o.printed, value: o.result.value }
      : { source: s.source, state: "error", message: o.result.error.message, line: o.result.error.line, printed: o.printed };
    put(s.id, run);
    return run;
  }

  async function run(s: Snippet): Promise<void> {
    const stop = signal();
    await exec(s, stop);
    if (s.kind === "example" && !stop.aborted) for (const e of session.examples.list()) if (e.origin === s.id) await session.examples.run(e.name);
  }

  /** What came of it, counted. It stays on this device. Nothing when the person left the page: the scripts still to come do not run. */
  async function runPage(snippets: Snippet[]): Promise<PageRun | undefined> {
    const failed: Stopped[] = [], stop = signal();
    for (const [i, s] of snippets.entries()) {
      if (stop.aborted) return undefined;
      const run = isCode(s) && await exec(s, stop);
      if (run && run.state === "error") failed.push({ part: s.id, n: i + 1, error: run.message });
    }
    if (stop.aborted) return undefined;
    await session.examples.runAll();
    // Not those of a snippet that was deleted since it ran.
    const examples = session.examples.list().filter((e) => snippets.some((s) => s.id === e.origin));
    return { mark: pageMark(snippets), scripts: snippets.filter(isCode).length, failed, stopped: failed.length, examples: examples.length, passed: examples.filter((e) => e.status === "pass").length };
  }

  return { runs, run, runPage };
}
