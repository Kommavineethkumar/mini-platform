// Replay (labs, app setting `labsReplay`): "Take back this step", in the world view once a step is picked. It takes back
// only what that one step changed and leaves the chat and every other step as they are (core/replay-step.ts). The first
// press only checks and shows what would go back, what stays and why; files go back only on the second press, through
// the checked restore. Undo then writes them again as the step left them, while they are still untouched. A step done
// outside Mini is marked and never offered.
import { Button, Icon } from "@mini/kit";
import { useEffect, useRef } from "preact/hooks";
import type { ReapplyResult } from "../core/replay";
import type { StepTakeBack } from "../core/replay-step";
import { LEASH_BEFORE } from "../core/replay-leash";
import type { WorldStep } from "../core/replay-world";
import type { Conversation, RewindFilesResult, RewindPlanStep } from "../core/types";
import { shownMasked } from "./numbersShown";
import { errText, focusIn, plural, REPLAY_STYLES, ReplayAlert, ReplayRefused, useReplayPanel } from "./replayPanel";

/** What the panel needs from the controller. */
export interface TakeBackSource {
  replayStepCheck(conv: Conversation, stepId: string): Promise<{ ok: true; scope: StepTakeBack; plan: RewindFilesResult } | { ok: false; reason: string }>;
  replayTakeBackStep(conv: Conversation, stepId: string): Promise<{ ok: true; scope: StepTakeBack; result: RewindFilesResult } | { ok: false; reason: string }>;
  replayUndoStep(conv: Conversation, scope: StepTakeBack, changed: readonly string[]): Promise<ReapplyResult>;
}

type Phase =
  | { at: "idle" }
  | { at: "checking" }
  | { at: "refused"; reason: string }
  | { at: "checked"; scope: StepTakeBack; plan: RewindFilesResult }
  | { at: "doing"; scope: StepTakeBack; plan: RewindFilesResult }
  | { at: "done"; scope: StepTakeBack; result: RewindFilesResult }
  | { at: "undoing"; scope: StepTakeBack; result: RewindFilesResult }
  | { at: "undone"; undo: ReapplyResult };

/** The restore speaks of "the run"; here it is one step. */
const stepWords = (t: string) => t.replace(/after the run/g, "after this step").replace(/before the run/g, "before this step").replace(/the run left/g, "the step left");

/** One line of the plan, in plain words. */
export function planLine(p: RewindPlanStep): string {
  if (p.op === "restore") return `${p.path}: goes back to how it was just before this step`;
  if (p.op === "delete") return `${p.path}: removed again, since this step made it`;
  return `${p.path}: stays as it is. ${stepWords(p.reason ?? "It can't be put back.")}`;
}

const going = (plan: RewindFilesResult) => plan.plan.filter((p) => p.op !== "skip").length;

export function ReplayTakeBack({ c, conv, step }: { c: TakeBackSource; conv: Conversation; step: WorldStep }) {
  const { phase, current, setPhase, error, setError, opener, panel, close } = useReplayPanel<Phase>({ at: "idle" }, "Take back this step");
  const previewFocus = useRef<{ from: HTMLButtonElement; owned: boolean }>();
  // The read can finish after the person has moved on. Take-back/Undo focus remains separate.
  useEffect(() => {
    if ((phase.at === "checked" || phase.at === "refused") && previewFocus.current) {
      const { from, owned } = previewFocus.current;
      previewFocus.current = undefined;
      const doc = from.ownerDocument;
      if (!owned || !doc.hasFocus() || (doc.activeElement !== from && (from.isConnected || doc.activeElement !== doc.body))) return;
    }
    if (phase.at === "checked") focusIn(panel.current, going(phase.plan) ? "Take back" : "Close");
    else if (phase.at === "done") focusIn(panel.current, phase.result.changed.length ? "Undo" : "Done");
    else if (phase.at === "refused" || phase.at === "undone") focusIn(panel.current, "Done");
  }, [phase.at]);

  if (step.outside) {
    return (
      <div role="note" class="ag-replay-takeback" style={{ padding: "var(--sp-15) var(--sp-2)", borderRadius: "var(--r-md)", background: "var(--warn-wash)", color: "var(--warn-ink)" }}>
        <Icon name="warn" size={13} /> Done outside Mini: no take-back or rewind can undo this step.
      </div>
    );
  }
  if (step.simulated || !step.files.length) return null;

  const check = async (from: EventTarget | null) => {
    if (current.current !== phase || phase.at !== "idle" || !(from instanceof HTMLButtonElement)) return;
    const doc = from.ownerDocument;
    const owned = doc.hasFocus() && doc.activeElement === from;
    setError("");
    const pending = { at: "checking" } as const;
    setPhase(pending);
    try {
      const r = await c.replayStepCheck(conv, step.id);
      if (current.current !== pending) return;
      previewFocus.current = { from, owned: owned && doc.hasFocus() && doc.activeElement === from };
      setPhase(r.ok ? { at: "checked", scope: r.scope, plan: r.plan } : { at: "refused", reason: r.reason });
    } catch (e) {
      if (current.current !== pending) return;
      setPhase({ at: "idle" });
      setError(`Mini could not check this step: ${errText(e)}`);
    }
  };
  const confirm = async () => {
    if (current.current !== phase || phase.at !== "checked") return;
    setError("");
    const pending = { ...phase, at: "doing" } as const;
    setPhase(pending);
    try {
      const r = await c.replayTakeBackStep(conv, step.id);
      if (current.current !== pending) return;
      if (r.ok) setPhase({ at: "done", scope: r.scope, result: r.result });
      else { setPhase({ at: "checked", scope: phase.scope, plan: phase.plan }); setError(r.reason); }
    } catch (e) {
      if (current.current !== pending) return;
      setPhase({ at: "checked", scope: phase.scope, plan: phase.plan });
      setError(errText(e));
    }
  };
  const undo = async () => {
    if (current.current !== phase || phase.at !== "done") return;
    setError("");
    const pending = { ...phase, at: "undoing" } as const;
    setPhase(pending);
    try {
      const result = await c.replayUndoStep(conv, phase.scope, phase.result.changed);
      if (current.current === pending) setPhase({ at: "undone", undo: result });
    } catch (e) {
      if (current.current !== pending) return;
      setPhase({ at: "done", scope: phase.scope, result: phase.result });
      setError(errText(e));
    }
  };

  const { box, row, list } = REPLAY_STYLES;
  // Round two hundred and thirty: the step's title, each file's name, the lines and errors show a card or routing number
  // masked; the take-back and its Undo still restore files by their real paths.
  const title = `“${shownMasked(step.title)}”`;

  if (phase.at === "idle" || phase.at === "checking") {
    return (
      <div ref={opener} class="ag-replay-takeback" style={REPLAY_STYLES.opener}>
        <div style={row}>
          <Button size="sm" kind="ghost" icon="history" busy={phase.at === "checking"} onClick={event => void check(event.currentTarget)}
            title="See what taking back only this step would put back. Nothing changes until you confirm.">
            {phase.at === "checking" ? "Checking…" : "Take back this step…"}
          </Button>
          <span class="muted">Only this step's file changes; the chat and the other steps stay.</span>
        </div>
        <ReplayAlert text={error} />
      </div>
    );
  }

  return (
    <fieldset ref={panel} class="ag-replay-takeback" aria-labelledby="ag-replay-takeback-h" style={box}>
      <b id="ag-replay-takeback-h">Take back {title} only</b>
      {phase.at === "refused" && <ReplayRefused reason={phase.reason} onClose={close} />}
      {(phase.at === "checked" || phase.at === "doing") && (
        <>
          <span>Puts back what this step changed, as it was just before it. The chat and every other step stay as they are.</span>
          <ul aria-label="What would happen to each file" style={list}>
            {phase.plan.plan.map((p) => <li key={p.path}>{shownMasked(planLine(p))}</li>)}
            {phase.scope.changedLater.map((l) => (
              <li key={l.label}>{shownMasked(l.label)}: stays as it is. “{shownMasked(l.by)}” in turn {l.turn} changed it again; rewind to before that turn to take both back.</li>
            ))}
          </ul>
          {going(phase.plan) === 0 && <span>Nothing this step changed can go back on its own.</span>}
          {going(phase.plan) > 0 && <span class="muted" data-leash-before>{LEASH_BEFORE}</span>}
          <div style={row}>
            {going(phase.plan) > 0 && (
              <Button size="sm" kind="primary" disabled={phase.at === "doing"} onClick={() => void confirm()}>
                {phase.at === "doing" ? "Taking back…" : `Take back ${plural(going(phase.plan), "file")}`}
              </Button>
            )}
            <Button size="sm" kind="ghost" disabled={phase.at === "doing"} onClick={close}>{going(phase.plan) ? "Cancel" : "Close"}</Button>
          </div>
        </>
      )}
      {(phase.at === "done" || phase.at === "undoing") && (
        <>
          <span role="status">
            {phase.result.changed.length ? `Put back: ${phase.result.changed.map(shownMasked).join(", ")}.` : "Nothing was put back."}
            {phase.result.skipped ? ` ${plural(phase.result.skipped, "file")} stayed as ${phase.result.skipped === 1 ? "it was" : "they were"}.` : ""}
          </span>
          {phase.result.plan.some((p) => p.op === "skip") && (
            <ul aria-label="Left as they are" style={list}>
              {phase.result.plan.filter((p) => p.op === "skip").map((p) => <li key={p.path}>{shownMasked(planLine(p))}</li>)}
            </ul>
          )}
          <ReplayAlert text={phase.result.errors.map(stepWords).join(" ")} />
          <div style={row}>
            {phase.result.changed.length > 0 && (
              <Button size="sm" kind="ghost" icon="history" disabled={phase.at === "undoing"} onClick={() => void undo()}
                title="Write these files again as the step left them, if nothing changed them since">
                {phase.at === "undoing" ? "Undoing…" : "Undo"}
              </Button>
            )}
            <Button size="sm" kind="ghost" disabled={phase.at === "undoing"} onClick={close}>Done</Button>
          </div>
        </>
      )}
      {phase.at === "undone" && (
        <>
          <span role="status">
            {phase.undo.changed.length ? `Undone: ${phase.undo.changed.map(shownMasked).join(", ")} ${phase.undo.changed.length === 1 ? "is" : "are"} as the step left ${phase.undo.changed.length === 1 ? "it" : "them"} again.` : "Nothing was written back."}
          </span>
          {phase.undo.skipped.length > 0 && (
            <ul aria-label="Not written back" style={list}>
              {phase.undo.skipped.map((s) => <li key={s.path}>{shownMasked(s.path)}: {shownMasked(stepWords(s.reason.replace("the rewind", "the take-back")))}</li>)}
            </ul>
          )}
          <ReplayAlert text={phase.undo.errors.join(" ")} />
          <div style={row}><Button size="sm" kind="ghost" onClick={close}>Done</Button></div>
        </>
      )}
      <ReplayAlert text={error} />
    </fieldset>
  );
}
