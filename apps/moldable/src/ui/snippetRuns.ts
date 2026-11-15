// Running notebook snippets: each snippet's last result, and running a whole page in order.
import { useState } from "preact/hooks";
import type { Session } from "../core/session";
import type { Snippet } from "../core/notebook";
import { useSignals } from "./hooks";

export type SnippetRun =
  | { state: "running" }
  | { state: "done"; ms: number; printed: string[]; value: unknown }
  | { state: "error"; message: string; line: number; printed: string[] };

export function useSnippetRuns(session: Session) {
  const [runs, setRuns] = useState<Record<string, SnippetRun>>({});
  const signal = useSignals();
  const put = (id: string, run: SnippetRun) => setRuns((r) => ({ ...r, [id]: run }));

  // `origin` is the snippet id, so running a snippet again replaces only its own examples.
  async function exec(s: Snippet): Promise<void> {
    put(s.id, { state: "running" });
    const o = await session.run(s.source, { origin: s.id, signal: signal() });
    put(s.id, o.result.ok
      ? { state: "done", ms: o.ms, printed: o.printed, value: o.result.value }
      : { state: "error", message: o.result.error.message, line: o.result.error.line, printed: o.printed });
  }

  async function run(s: Snippet): Promise<void> {
    await exec(s);
    if (s.kind === "example") for (const e of session.examples.list()) if (e.origin === s.id) await session.examples.run(e.name);
  }

  async function runPage(snippets: Snippet[]): Promise<void> {
    for (const s of snippets) if (s.kind !== "text") await exec(s);
    await session.examples.runAll();
  }

  return { runs, run, runPage };
}
