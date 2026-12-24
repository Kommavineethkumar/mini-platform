import { Icon, Spinner } from "@mini/kit";
import type { Session } from "../core/session";
import type { Inspect } from "./BasicViews";
import type { SnippetRun } from "./snippetRuns";
import { ValuePeek } from "./ValuePeek";

export function SnippetResult({ run, changed, session, onInspect }: { run: SnippetRun; /** The snippet is not what ran any more. */ changed?: boolean; session: Session; onInspect: Inspect }) {
  const old = changed && <p class="sf-muted"><Icon name="refresh" size={14} /> Changed since you ran it. This result is from before.</p>;
  if (run.state === "running") return <p role="status" class="sf-muted"><Spinner /> Running…</p>;
  const printed = run.printed.length > 0 && <pre class="sf-printed" aria-label="Printed">{run.printed.join("\n")}</pre>;
  if (run.state === "error") {
    return (
      <div class="sf-result">
        <p role="alert" class="sf-error"><Icon name="warn" size={14} /> Script stopped: {run.message}. Line {run.line}.</p>
        {old}
        {printed}
      </div>
    );
  }
  return (
    <div class="sf-result">
      <p role="status" class="sf-muted sf-done"><Icon name="check" size={14} /> Done in {Math.round(run.ms)} ms.</p>
      {old}
      {printed}
      {run.value !== undefined && <ValuePeek value={run.value} session={session} onInspect={onInspect} />}
    </div>
  );
}
