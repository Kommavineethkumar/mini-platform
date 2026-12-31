import { Button, Icon, Spinner } from "@mini/kit";
import type { Session } from "../core/session";
import type { Inspect } from "./BasicViews";
import { hasResult, type SnippetRun } from "./snippetRuns";
import { ValuePeek } from "./ValuePeek";

interface Props {
  run: SnippetRun;
  /** The snippet is not what ran any more. */
  changed?: boolean;
  /** An answer it was made with has changed since, in words. */
  older?: string;
  /** What it had no answer for, in words. */
  missing?: string;
  onStop(): void;
  session: Session;
  onInspect: Inspect;
  /** One more run with a result of the same kind: it takes the last one's place without moving. */
  again?: boolean;
  /** Pins this result to the page, on a page a team shares. `again`: the person has one there already. */
  pin?: { again: boolean; onPress(): void };
}

export function SnippetResult({ run, changed, older, missing, onStop, session, onInspect, again, pin }: Props) {
  const old = (changed || older || missing) && <p class="sf-muted" dir="auto">{(changed || older) && <Icon name="refresh" size={14} />} {changed ? "Changed since you ran it. This result is from before." : older || missing}</p>;
  if (run.state === "running") return <p class="sf-muted"><Spinner /> <span role="status">Running…</span> <Button size="sm" icon="stop" onClick={onStop}>Stop</Button></p>;
  const printed = run.printed.length > 0 && <pre class="sf-printed" aria-label="Printed">{run.printed.join("\n")}</pre>;
  if (run.state === "stopped") return <div class="sf-result"><p role="status" class="sf-muted">Stopped.</p>{printed}</div>;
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
      {run.value !== undefined && <ValuePeek value={run.value} session={session} onInspect={onInspect} again={again} />}
      {/* Not the result of a script that has changed since: running it again gives the one to show. */}
      {pin && !changed && !older && hasResult(run) && <Button size="sm" icon="pin" onClick={pin.onPress}>{pin.again ? "Replace my pin…" : "Pin this result…"}</Button>}
    </div>
  );
}
