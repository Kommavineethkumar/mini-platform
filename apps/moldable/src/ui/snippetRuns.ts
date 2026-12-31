// Running notebook snippets: each snippet's last result, and running a whole page in order.
import { useRef, useState } from "preact/hooks";
import { askedOn, pageAnswers, usedBy, type Asked, type Used } from "../core/questions";
import { isCode, pageMark, type PageRun, type Stopped } from "../core/pageRuns";
import type { Session } from "../core/session";
import type { Snippet } from "../core/notebook";
import { useSignals, type Signal } from "./hooks";

/** `source`: what ran, to tell when the snippet has changed since. `used`: the answers on the page that its result comes from. */
export type SnippetRun = { source: string; used: Used } & (
  | { state: "running" }
  | { state: "stopped"; printed: string[] }
  | { state: "done"; ms: number; printed: string[]; value: unknown }
  | { state: "error"; message: string; line: number; printed: string[] });

export type DoneRun = Extract<SnippetRun, { state: "done" }>;
/** It ran to its end and gave something to see. */
export const hasResult = (run: SnippetRun | undefined): run is DoneRun => run?.state === "done" && (run.value !== undefined || run.printed.length > 0);

export function useSnippetRuns(session: Session) {
  const [runs, setRuns] = useState<Record<string, SnippetRun>>({});
  const signal = useSignals();
  const last = useRef(runs);
  /** What stops each snippet that is running, or waits for its turn. */
  const going = useRef(new Map<string, Signal>());
  const put = (id: string, run: SnippetRun) => { last.current = { ...last.current, [id]: run }; setRuns(last.current); };

  // `origin` is the snippet id, so running a snippet again replaces only its own examples.
  async function exec(s: Snippet, snippets: Snippet[], asked: Asked, stop = signal()): Promise<SnippetRun> {
    const used = usedBy(s, snippets, asked, (id) => last.current[id]?.used), of = { source: s.source, used };
    put(s.id, { ...of, state: "running" });
    going.current.set(s.id, stop);
    const o = await session.run(s.source, { origin: s.id, signal: stop, given: asked.values });
    const run: SnippetRun = stop.aborted ? { ...of, state: "stopped", printed: o.printed } : o.result.ok
      ? { ...of, state: "done", ms: o.ms, printed: o.printed, value: o.result.value }
      : { ...of, state: "error", message: o.result.error.message, line: o.result.error.line, printed: o.printed };
    put(s.id, run);
    return run;
  }

  const ask = (snippets: Snippet[]) => askedOn(snippets, (n) => session.knows(n));

  /** `snippets`: the page as it is now, whose answers the script reads. */
  async function run(s: Snippet, snippets: Snippet[]): Promise<void> {
    const stop = signal();
    await exec(s, snippets, ask(snippets), stop);
    if (s.kind === "example" && !stop.aborted) for (const e of session.examples.list()) if (e.origin === s.id) await session.examples.run(e.name);
  }

  /** What came of it, counted. It stays on this device. Nothing when the person left the page: the scripts still to come do not run. */
  async function runPage(snippets: Snippet[]): Promise<PageRun | undefined> {
    // The answers of one moment for all of it, also when a teammate changes one meanwhile.
    const failed: Stopped[] = [], stop = signal(), asked = ask(snippets), given = pageAnswers(snippets);
    for (const [i, s] of snippets.entries()) {
      if (stop.aborted) return undefined;
      const run = isCode(s) && await exec(s, snippets, asked, stop);
      if (run && run.state === "error") failed.push({ part: s.id, n: i + 1, error: run.message });
    }
    if (stop.aborted) return undefined;
    await session.examples.runAll();
    // Not those of a snippet that was deleted since it ran.
    const examples = session.examples.list().filter((e) => snippets.some((s) => s.id === e.origin));
    return { mark: pageMark(snippets), ...(given && { given }), scripts: snippets.filter(isCode).length, failed, stopped: failed.length, examples: examples.length, passed: examples.filter((e) => e.status === "pass").length };
  }

  /** Of a page that is being run, the scripts after it do not run either. */
  const stop = (id: string) => { const now = going.current.get(id); if (now) now.aborted = true; };

  return { runs, run, runPage, stop };
}
