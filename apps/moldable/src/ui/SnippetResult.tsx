import { Icon, Spinner } from "@mini/kit";
import type { Session } from "../core/session";
import type { Inspect } from "./BasicViews";
import type { SnippetRun } from "./snippetRuns";
import { ValuePeek } from "./ValuePeek";

export function SnippetResult({ run, session, onInspect }: { run: SnippetRun; session: Session; onInspect: Inspect }) {
  if (run.state === "running") return <p role="status" class="sf-muted"><Spinner /> Running…</p>;
  const printed = run.printed.length > 0 && <pre class="sf-printed" aria-label="Printed">{run.printed.join("\n")}</pre>;
  if (run.state === "error") {
    return (
      <div class="sf-result">
        <p role="alert" class="sf-error"><Icon name="warn" size={14} /> Script stopped: {run.message}. Line {run.line}.</p>
        {printed}
      </div>
    );
  }
  return (
    <div class="sf-result">
      <p role="status" class="sf-muted sf-done"><Icon name="check" size={14} /> Done in {Math.round(run.ms)} ms.</p>
      {printed}
      {run.value !== undefined && <ValuePeek value={run.value} session={session} onInspect={onInspect} />}
    </div>
  );
}
