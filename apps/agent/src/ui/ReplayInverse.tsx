// Replay (labs, app setting `labsReplay`): "Take back this step" for a step that left no kept file copy, in the world
// view once the step is picked (core/replay-inverse.ts). The app that made the change named its own way back in its
// answer (a note moved to Trash comes back out, a note taken out goes back in, a version put back goes back). The first
// press only checks and says which of the app's actions would run; the second runs it once. When the app's answer names
// its own way back from that, Undo runs it, again only on a press. The chat and every other step stay as they are.
// Between the two presses, a note's take-back can be drawn over the note in Notes beside the chat (Show over the note,
// core/replay-note-look.ts); that only opens Notes and draws, and changes nothing. A Capital hour or backlog item's
// take-back can be shown in Capital the same way (Show in Capital, core/replay-capital-look.ts).
import { Button } from "@mini/kit";
import { useEffect, useLayoutEffect, useRef, useState } from "preact/hooks";
import type { InverseOutcome, StepInverse, StepInverseScope } from "../core/replay-inverse";
import { LEASH_BEFORE } from "../core/replay-leash";
import { noteLookOf } from "../core/replay-note-look";
import { capitalLookOf } from "../core/replay-capital-look";
import type { GhostSent } from "../core/replay-ghost";
import { appName, type WorldStep } from "../core/replay-world";
import type { Conversation } from "../core/types";
import type { UndoHint } from "../core/undo-hint";

/** What the panel needs from the controller. */
export interface InverseSource {
  replayInverseCheck(conv: Conversation, stepId: string): Promise<StepInverseScope>;
  replayInverseRun(conv: Conversation, stepId: string): Promise<{ ok: true; scope: StepInverse; outcome: InverseOutcome } | { ok: false; reason: string }>;
  replayInverseUndo(conv: Conversation, scope: StepInverse, again: UndoHint): Promise<InverseOutcome>;
  /** Open Notes beside the chat with the take-back drawn over the note. Only shows. Absent where it can't. */
  replayNoteLook?(conv: Conversation, scope: StepInverse): GhostSent;
  /** Open Capital beside the chat with the take-back shown on the hour or backlog item. Only shows. Absent where it can't. */
  replayCapitalLook?(conv: Conversation, scope: StepInverse): GhostSent;
}

type Phase =
  | { at: "idle" }
  | { at: "checking" }
  | { at: "refused"; reason: string }
  | { at: "checked"; scope: StepInverse }
  | { at: "doing"; scope: StepInverse }
  | { at: "waiting" }
  | { at: "done"; scope: StepInverse; again: UndoHint | null; unchanged: boolean }
  | { at: "undoing"; scope: StepInverse; again: UndoHint; unchanged: boolean }
  | { at: "undone"; scope: StepInverse; again: UndoHint; waiting: boolean };

const errText = (e: unknown) => (e instanceof Error ? e.message : String(e));

/** What the app's own action would do, in a sentence: "Notes takes it back with its own action, Restore a note: Take “Standup” out of Trash." */
export function inverseLine(scope: Pick<StepInverse, "appName" | "actionTitle" | "hint">): string {
  const how = `${scope.appName} takes it back with its own action, ${scope.actionTitle}`;
  return scope.hint.line ? `${how}: ${scope.hint.line}.` : `${how}.`;
}

export function ReplayInverse({ c, conv, step }: { c: InverseSource; conv: Conversation; step: WorldStep }) {
  const [phase, showPhase] = useState<Phase>({ at: "idle" });
  const current = useRef<Phase>();
  useLayoutEffect(() => {
    current.current = phase;
    return () => { current.current = undefined; };
  }, []);
  const setPhase = (next: Phase) => { current.current = next; showPhase(next); };
  const [error, setError] = useState("");
  const [lookSaid, setLookSaid] = useState<GhostSent | undefined>(undefined);
  const opener = useRef<HTMLDivElement>(null);
  const panel = useRef<HTMLFieldSetElement>(null);
  const focusIn = (box: HTMLElement | null, text: string) => {
    const b = [...(box?.querySelectorAll<HTMLButtonElement>("button") ?? [])].find((x) => x.textContent?.trim().startsWith(text) && !x.disabled);
    b?.focus();
  };
  useEffect(() => {
    if (phase.at === "checked") focusIn(panel.current, "Take it back");
    else if (phase.at === "done") focusIn(panel.current, phase.again ? "Undo" : "Done");
    else if (phase.at === "refused" || phase.at === "undone" || phase.at === "waiting") focusIn(panel.current, "Done");
  }, [phase.at]);

  if (step.outside || step.simulated || step.files.length || !step.inverse) return null;
  const name = appName(step.app);

  const close = () => {
    if (current.current !== phase || phase.at === "doing" || phase.at === "undoing") return;
    setPhase({ at: "idle" });
    setError("");
    setLookSaid(undefined);
    const raf = typeof requestAnimationFrame === "function" ? requestAnimationFrame : (f: () => void) => setTimeout(f, 0) as unknown as number;
    raf(() => focusIn(opener.current, "Take back this step"));
  };
  const check = async () => {
    if (current.current !== phase || phase.at !== "idle") return;
    setError("");
    const pending = { at: "checking" } as const;
    setPhase(pending);
    try {
      const r = await c.replayInverseCheck(conv, step.id);
      if (current.current !== pending) return;
      setPhase(r.ok ? { at: "checked", scope: r.scope } : { at: "refused", reason: r.reason });
    } catch (e) {
      if (current.current !== pending) return;
      setPhase({ at: "idle" });
      setError(`Mini could not check this step: ${errText(e)}`);
    }
  };
  const confirm = async () => {
    if (current.current !== phase || phase.at !== "checked") return;
    const scope = phase.scope;
    setError("");
    const pending = { at: "doing", scope } as const;
    setPhase(pending);
    try {
      const r = await c.replayInverseRun(conv, step.id);
      if (current.current !== pending) return;
      if (!r.ok) { setPhase({ at: "checked", scope }); setError(r.reason); return; }
      const o = r.outcome;
      if (o.status === "done") setPhase({ at: "done", scope: r.scope, again: o.again, unchanged: o.unchanged });
      else if (o.status === "pending") setPhase({ at: "waiting" });
      else { setPhase({ at: "checked", scope }); setError(o.reason); }
    } catch (e) {
      if (current.current !== pending) return;
      setPhase({ at: "checked", scope });
      setError(errText(e));
    }
  };
  const undo = async () => {
    if (current.current !== phase || phase.at !== "done" || !phase.again) return;
    const { scope, again, unchanged } = phase;
    setError("");
    const pending = { at: "undoing", scope, again, unchanged } as const;
    setPhase(pending);
    try {
      const o = await c.replayInverseUndo(conv, scope, again);
      if (current.current !== pending) return;
      if (o.status === "refused") { setPhase({ at: "done", scope, again, unchanged }); setError(o.reason); return; }
      setPhase({ at: "undone", scope, again, waiting: o.status === "pending" });
    } catch (e) {
      if (current.current !== pending) return;
      setPhase({ at: "done", scope, again, unchanged });
      setError(errText(e));
    }
  };

  const box = { display: "flex", flexDirection: "column", gap: "var(--sp-1)", padding: "var(--sp-15) var(--sp-2)", borderRadius: "var(--r-md)", background: "var(--wash)", minWidth: 0, margin: 0, border: 0 } as const;
  const row = { display: "flex", flexWrap: "wrap", alignItems: "center", gap: "var(--sp-15)" } as const;

  if (phase.at === "idle" || phase.at === "checking") {
    return (
      <div ref={opener} class="ag-replay-takeback ag-replay-inverse" style={{ display: "flex", flexDirection: "column", gap: "var(--sp-1)" }}>
        <div style={row}>
          <Button size="sm" kind="ghost" icon="history" disabled={phase.at === "checking"} onClick={() => void check()}
            title={`See how ${name} would take back only this step. Nothing changes until you confirm.`}>
            {phase.at === "checking" ? "Checking…" : "Take back this step…"}
          </Button>
          <span class="muted">No copy was kept, but {name} named its own way back. The chat and the other steps stay.</span>
        </div>
        {error && <div role="alert" style={{ color: "var(--danger-ink)" }}>{error}</div>}
      </div>
    );
  }

  return (
    <fieldset ref={panel} class="ag-replay-takeback ag-replay-inverse" aria-labelledby="ag-replay-inverse-h" style={box}>
      <b id="ag-replay-inverse-h">Take back “{step.title}” only</b>
      {phase.at === "refused" && (
        <>
          <span>{phase.reason}</span>
          <div style={row}><Button size="sm" kind="ghost" onClick={close}>Done</Button></div>
        </>
      )}
      {(phase.at === "checked" || phase.at === "doing") && (
        <>
          <span>{inverseLine(phase.scope)}</span>
          {phase.scope.destructive && <span>It removes or overwrites something in {phase.scope.appName}, so read the line above first.</span>}
          <span class="muted">{phase.scope.appName} leaves it alone if it changed since this step. If {phase.scope.appName} answers with its own way back, Undo is offered after.</span>
          <span class="muted" data-leash-before>{LEASH_BEFORE}</span>
          <div style={row}>
            <Button size="sm" kind="primary" disabled={phase.at === "doing"} onClick={() => void confirm()}>
              {phase.at === "doing" ? "Taking back…" : "Take it back"}
            </Button>
            {c.replayNoteLook && noteLookOf(phase.scope) && (
              <Button size="sm" kind="ghost" icon="popout" disabled={phase.at === "doing"}
                title="Open Notes beside the chat and draw what taking this step back would do to the note. Nothing changes there."
                onClick={() => { const s = phase.scope; setLookSaid(c.replayNoteLook?.(conv, s)); }}>
                Show over the note
              </Button>
            )}
            {c.replayCapitalLook && capitalLookOf(phase.scope) && (
              <Button size="sm" kind="ghost" icon="popout" disabled={phase.at === "doing"}
                title="Open Capital beside the chat and show what taking this step back would do there. Nothing changes there."
                onClick={() => { const s = phase.scope; setLookSaid(c.replayCapitalLook?.(conv, s)); }}>
                Show in Capital
              </Button>
            )}
            <Button size="sm" kind="ghost" disabled={phase.at === "doing"} onClick={close}>Cancel</Button>
          </div>
          {lookSaid && (lookSaid.ok
            ? <span class="muted" role="status">{lookSaid.text}</span>
            : <span role="alert" style={{ color: "var(--danger-ink)" }}>{lookSaid.error}</span>)}
        </>
      )}
      {phase.at === "waiting" && (
        <>
          <span role="status">Waiting for your OK in Requests. Nothing changes until you allow it there.</span>
          <div style={row}><Button size="sm" kind="ghost" onClick={close}>Done</Button></div>
        </>
      )}
      {(phase.at === "done" || phase.at === "undoing") && (
        <>
          <span role="status">
            {phase.unchanged ? `${phase.scope.appName} answered that nothing needed to change.` : `Taken back by ${phase.scope.appName}.`}
            {phase.again ? "" : ` ${phase.scope.appName} gave no way to put it back, so there is no Undo.`}
          </span>
          <div style={row}>
            {phase.again && (
              <Button size="sm" kind="ghost" icon="history" disabled={phase.at === "undoing"} onClick={() => void undo()}
                title={phase.again.line ?? `Put it back as the step left it, through ${phase.scope.appName}`}>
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
            {phase.waiting ? "Waiting for your OK in Requests to undo it." : `Undone through ${phase.scope.appName}${phase.again.line ? `: ${phase.again.line}` : ""}.`}
          </span>
          <div style={row}><Button size="sm" kind="ghost" onClick={close}>Done</Button></div>
        </>
      )}
      {error && <div role="alert" style={{ color: "var(--danger-ink)" }}>{error}</div>}
    </fieldset>
  );
}
