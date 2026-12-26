// How a button of several steps is getting on, or what one step asked, answered or failed with: under the buttons, in words.
import { Icon, IconButton, LinkButton, Spinner } from "@mini/kit";
import { isLive, type Run, type Runs, type StepState } from "./runs";

const STEP_WORDS: Record<StepState, string> = { wait: "Next", run: "Running", ask: "Asking you", allow: "Waits for a yes", done: "Done", failed: "Didn't run", skipped: "Not run" };
const STEP_ICON: Partial<Record<StepState, string>> = { ask: "info", allow: "bell", done: "check", failed: "warn", skipped: "minus" };

/** Whether there is more to say than the button itself says. */
export const hasMore = (r: Run): boolean => r.steps.length > 1 || r.state === "failed" || r.state === "allow" || r.state === "again" || !!r.answer;

export function headline(r: Run): string {
  const n = r.steps.length, at = r.steps.filter((s) => s.state === "done").length;
  if (r.state === "done") return n > 1 ? `All ${n} steps done` : "Done";
  if (r.state === "failed") return n > 1 ? `Stopped at step ${at + 1} of ${n}` : "Didn't run";
  if (r.state === "stopped") return n > 1 ? `Stopped at step ${at + 1} of ${n}` : "Stopped";
  return n > 1 ? `Step ${Math.min(at + 1, n)} of ${n}` : r.state === "allow" || r.state === "again" ? "Waits for a yes" : "Running";
}

export function RunCard({ run, runs, onNeeds }: { run: Run; runs: Runs; onNeeds?: () => void }) {
  const id = run.button.id, live = isLive(run);
  return (
    <section class="pg-run pg-hue" data-tone={run.button.tone} data-state={run.state} aria-label={run.button.label}>
      <header class="pg-run-head">
        <span class="pg-run-name"><strong>{run.button.label}</strong><span class="muted">{headline(run)}</span></span>
        {run.state === "allow" && onNeeds && <button type="button" class="tb-btn sm" onClick={onNeeds}>Needs you</button>}
        {run.state === "again" && <button type="button" class="tb-btn sm ok" onClick={() => runs.goOn(id)}>Go on</button>}
        {live && <button type="button" class="tb-btn sm" onClick={() => runs.stop(id)}><Icon name="stop" size={12} />Stop</button>}
        {(run.state === "failed" || (run.state === "stopped" && run.steps.length > 1)) && <button type="button" class="tb-btn sm" onClick={() => runs.again(id)}><Icon name="refresh" size={12} />Try again</button>}
        {!live && <IconButton icon="x" size={14} label={`Close ${run.button.label}`} onClick={() => runs.close(id)} />}
      </header>
      {run.steps.length > 1 && (
        <ol class="pg-run-steps">
          {run.steps.map((s, i) => (
            <li key={i} data-state={s.state} aria-current={["run", "ask", "allow"].includes(s.state) ? "step" : undefined}>
              <span class="pg-run-mark" aria-hidden="true">{s.state === "run" ? <Spinner size={11} color="currentColor" /> : STEP_ICON[s.state] ? <Icon name={STEP_ICON[s.state]!} size={13} /> : i + 1}</span>
              <span class="pg-run-step">{s.title}</span>
              <span class="muted">{STEP_WORDS[s.state]}</span>
            </li>
          ))}
        </ol>
      )}
      {run.say && <p class="pg-run-say">{run.say}{run.state === "failed" && run.steps.length > 1 && run.steps.some((s) => s.state === "done") ? " The steps before it were done." : ""}</p>}
      {run.answer && (
        <div class="pg-run-answer">
          {run.answer.lines.length === 1 ? <p>{run.answer.lines[0]}</p> : <ul>{run.answer.lines.map((l, i) => <li key={i}>{l}</li>)}</ul>}
          {run.answer.more > 0 && <p class="muted">And {run.answer.more} more</p>}
        </div>
      )}
    </section>
  );
}

/** What was found, in a sentence for a screen reader. */
export const answerWords = (r: Run): string => (r.answer ? `${[...r.answer.lines, ...(r.answer.more > 0 ? [`And ${r.answer.more} more`] : [])].join(". ")}.` : "");

/** A delete, and the way back from it. My buttons says it in its own live region: one that comes with its words is not read. */
export function UndoLine({ said, onUndo }: { said: string; onUndo: () => void }) {
  return <p class="pg-undo"><span>{said}</span> <LinkButton onClick={onUndo}>Undo</LinkButton></p>;
}
