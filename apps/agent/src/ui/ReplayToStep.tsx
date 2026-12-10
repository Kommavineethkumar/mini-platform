// Replay (labs, app setting `labsReplay`): "Rewind files to here", in the world view once a step is picked. It puts every
// file a later step of the chat changed back as it was right after the picked step, and leaves the chat as it is
// (core/replay-to-step.ts). As in the hub's scrubber, what stays is named before the press: later steps done outside
// Mini, changes with no kept copy, and files changed since. The first press only checks; files go back only on the
// second press, through the checked restore. Undo then writes them again as the chat left them, while untouched.
import { Button } from "@mini/kit";
import { useEffect, useRef, useState } from "preact/hooks";
import type { ReapplyResult } from "../core/replay";
import type { RewindToStep } from "../core/replay-to-step";
import type { WorldStep } from "../core/replay-world";
import type { Conversation, RewindFilesResult, RewindPlanStep } from "../core/types";

/** What the panel needs from the controller. */
export interface ToStepSource {
  replayToStepCheck(conv: Conversation, stepId: string): Promise<{ ok: true; scope: RewindToStep; plan: RewindFilesResult } | { ok: false; reason: string }>;
  replayToStep(conv: Conversation, stepId: string): Promise<{ ok: true; scope: RewindToStep; result: RewindFilesResult } | { ok: false; reason: string }>;
  replayUndoToStep(conv: Conversation, scope: RewindToStep, changed: readonly string[]): Promise<ReapplyResult>;
}

type Phase =
  | { at: "idle" }
  | { at: "checking" }
  | { at: "refused"; reason: string }
  | { at: "checked"; scope: RewindToStep; plan: RewindFilesResult }
  | { at: "doing"; scope: RewindToStep; plan: RewindFilesResult }
  | { at: "done"; scope: RewindToStep; result: RewindFilesResult }
  | { at: "undoing"; scope: RewindToStep; result: RewindFilesResult }
  | { at: "undone"; undo: ReapplyResult };

const plural = (n: number, one: string, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;
const errText = (e: unknown) => (e instanceof Error ? e.message : String(e));
/** The restore speaks of "the run"; here the cut is a step and "now" is how the chat left each file. */
export const toStepWords = (t: string) =>
  t.replace(/(after|since) the run/g, "$1 the chat left it").replace(/before the run/g, "right after this step").replace(/the run left/g, "the chat left").replace(/the rewind/g, "the rewind to this step");

/** One line of the plan, in plain words. */
export function toStepLine(p: RewindPlanStep): string {
  if (p.op === "restore") return `${p.path}: goes back to how it was right after this step`;
  if (p.op === "delete") return `${p.path}: removed, since a later step made it`;
  return `${p.path}: stays as it is. ${toStepWords(p.reason ?? "It can't be put back.")}`;
}

const going = (plan: RewindFilesResult) => plan.plan.filter((p) => p.op !== "skip").length;

/** What stays whatever is pressed: later steps outside Mini and changes with no kept copy. */
function Stays({ scope }: { scope: RewindToStep }) {
  const list = { margin: 0, paddingLeft: "var(--sp-4)", display: "flex", flexDirection: "column", gap: "var(--sp-05)" } as const;
  if (!scope.outside.length && !scope.uncopied.length) return null;
  return (
    <ul aria-label="What stays as it is" style={list}>
      {scope.outside.map((s, i) => (
        <li key={`o${i}`} style={{ color: "var(--warn-ink)" }}>“{s.title}” in turn {s.turn} stays done: it left Mini, so no rewind can take it back.</li>
      ))}
      {scope.uncopied.map((s, i) => (
        <li key={`u${i}`}>“{s.title}” in turn {s.turn} stays: no copy was kept.{s.inverse ? " Its app can take it back; pick that step to do it on its own." : ""}</li>
      ))}
    </ul>
  );
}

export function ReplayToStep({ c, conv, step }: { c: ToStepSource; conv: Conversation; step: WorldStep }) {
  const [phase, setPhase] = useState<Phase>({ at: "idle" });
  const [error, setError] = useState("");
  const opener = useRef<HTMLDivElement>(null);
  const panel = useRef<HTMLFieldSetElement>(null);
  const focusIn = (box: HTMLElement | null, text: string) => {
    const b = [...(box?.querySelectorAll<HTMLButtonElement>("button") ?? [])].find((x) => x.textContent?.trim().startsWith(text) && !x.disabled);
    b?.focus();
  };
  // Focus follows the step the person is on: the confirm button once checked, Undo once done.
  useEffect(() => {
    if (phase.at === "checked") focusIn(panel.current, going(phase.plan) ? "Rewind" : "Close");
    else if (phase.at === "done") focusIn(panel.current, phase.result.changed.length ? "Undo" : "Done");
    else if (phase.at === "refused" || phase.at === "undone") focusIn(panel.current, "Done");
  }, [phase.at]);

  const close = () => {
    setPhase({ at: "idle" });
    setError("");
    const raf = typeof requestAnimationFrame === "function" ? requestAnimationFrame : (f: () => void) => setTimeout(f, 0) as unknown as number;
    raf(() => focusIn(opener.current, "Rewind files to here"));
  };
  const check = async () => {
    setError("");
    setPhase({ at: "checking" });
    try {
      const r = await c.replayToStepCheck(conv, step.id);
      setPhase(r.ok ? { at: "checked", scope: r.scope, plan: r.plan } : { at: "refused", reason: r.reason });
    } catch (e) {
      setPhase({ at: "idle" });
      setError(`Mini could not check this rewind: ${errText(e)}`);
    }
  };
  const confirm = async () => {
    if (phase.at !== "checked") return;
    setError("");
    setPhase({ ...phase, at: "doing" });
    try {
      const r = await c.replayToStep(conv, step.id);
      if (r.ok) setPhase({ at: "done", scope: r.scope, result: r.result });
      else { setPhase({ at: "checked", scope: phase.scope, plan: phase.plan }); setError(r.reason); }
    } catch (e) {
      setPhase({ at: "checked", scope: phase.scope, plan: phase.plan });
      setError(errText(e));
    }
  };
  const undo = async () => {
    if (phase.at !== "done") return;
    setError("");
    setPhase({ ...phase, at: "undoing" });
    try {
      setPhase({ at: "undone", undo: await c.replayUndoToStep(conv, phase.scope, phase.result.changed) });
    } catch (e) {
      setPhase({ at: "done", scope: phase.scope, result: phase.result });
      setError(errText(e));
    }
  };

  const box = { display: "flex", flexDirection: "column", gap: "var(--sp-1)", padding: "var(--sp-15) var(--sp-2)", borderRadius: "var(--r-md)", background: "var(--wash)", minWidth: 0, margin: 0, border: 0 } as const;
  const row = { display: "flex", flexWrap: "wrap", alignItems: "center", gap: "var(--sp-15)" } as const;
  const list = { margin: 0, paddingLeft: "var(--sp-4)", display: "flex", flexDirection: "column", gap: "var(--sp-05)" } as const;

  if (phase.at === "idle" || phase.at === "checking") {
    return (
      <div ref={opener} class="ag-replay-tostep" style={{ display: "flex", flexDirection: "column", gap: "var(--sp-1)" }}>
        <div style={row}>
          <Button size="sm" kind="ghost" icon="history" disabled={phase.at === "checking"} onClick={() => void check()}
            title="See what putting the files back to right after this step would change. Nothing changes until you confirm.">
            {phase.at === "checking" ? "Checking…" : "Rewind files to here…"}
          </Button>
          <span class="muted">Every file a later step changed goes back to right after this step; the chat stays.</span>
        </div>
        {error && <div role="alert" style={{ color: "var(--danger-ink)" }}>{error}</div>}
      </div>
    );
  }

  return (
    <fieldset ref={panel} class="ag-replay-tostep" aria-labelledby="ag-replay-tostep-h" style={box}>
      <b id="ag-replay-tostep-h">Rewind files to right after “{step.title}”</b>
      {phase.at === "refused" && (
        <>
          <span>{phase.reason}</span>
          <div style={row}><Button size="sm" kind="ghost" onClick={close}>Done</Button></div>
        </>
      )}
      {(phase.at === "checked" || phase.at === "doing") && (
        <>
          <span>
            {plural(phase.scope.later, "later step")} in this chat. Their file changes go back; the chat, its messages and this step stay as they are.
          </span>
          {phase.plan.plan.length > 0 && (
            <ul aria-label="What would happen to each file" style={list}>
              {phase.plan.plan.map((p) => <li key={p.path}>{toStepLine(p)}</li>)}
            </ul>
          )}
          <Stays scope={phase.scope} />
          {going(phase.plan) === 0 && <span>No file a later step changed can go back.</span>}
          <div style={row}>
            {going(phase.plan) > 0 && (
              <Button size="sm" kind="primary" disabled={phase.at === "doing"} onClick={() => void confirm()}>
                {phase.at === "doing" ? "Rewinding…" : `Rewind ${plural(going(phase.plan), "file")}`}
              </Button>
            )}
            <Button size="sm" kind="ghost" disabled={phase.at === "doing"} onClick={close}>{going(phase.plan) ? "Cancel" : "Close"}</Button>
          </div>
        </>
      )}
      {(phase.at === "done" || phase.at === "undoing") && (
        <>
          <span role="status">
            {phase.result.changed.length ? `Rewound: ${phase.result.changed.join(", ")}.` : "Nothing was put back."}
            {phase.result.skipped ? ` ${plural(phase.result.skipped, "file")} stayed as ${phase.result.skipped === 1 ? "it was" : "they were"}.` : ""}
          </span>
          {phase.result.plan.some((p) => p.op === "skip") && (
            <ul aria-label="Left as they are" style={list}>
              {phase.result.plan.filter((p) => p.op === "skip").map((p) => <li key={p.path}>{toStepLine(p)}</li>)}
            </ul>
          )}
          {phase.result.errors.length > 0 && <div role="alert" style={{ color: "var(--danger-ink)" }}>{phase.result.errors.map(toStepWords).join(" ")}</div>}
          <div style={row}>
            {phase.result.changed.length > 0 && (
              <Button size="sm" kind="ghost" icon="history" disabled={phase.at === "undoing"} onClick={() => void undo()}
                title="Write these files again as the chat left them, if nothing changed them since">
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
            {phase.undo.changed.length ? `Undone: ${phase.undo.changed.join(", ")} ${phase.undo.changed.length === 1 ? "is" : "are"} as the chat left ${phase.undo.changed.length === 1 ? "it" : "them"} again.` : "Nothing was written back."}
          </span>
          {phase.undo.skipped.length > 0 && (
            <ul aria-label="Not written back" style={list}>
              {phase.undo.skipped.map((s) => <li key={s.path}>{s.path}: {toStepWords(s.reason)}</li>)}
            </ul>
          )}
          {phase.undo.errors.length > 0 && <div role="alert" style={{ color: "var(--danger-ink)" }}>{phase.undo.errors.join(" ")}</div>}
          <div style={row}><Button size="sm" kind="ghost" onClick={close}>Done</Button></div>
        </>
      )}
      {error && <div role="alert" style={{ color: "var(--danger-ink)" }}>{error}</div>}
    </fieldset>
  );
}
