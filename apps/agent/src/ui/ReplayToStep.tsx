// Replay (labs, app setting `labsReplay`): "Rewind files to here", in the world view once a step is picked. It puts every
// file a later step of the chat changed back as it was right after the picked step, and leaves the chat as it is
// (core/replay-to-step.ts). As in the hub's scrubber, what stays is named before the press: later steps done outside
// Mini, changes with no kept copy, and files changed since. The first press only checks; files go back only on the
// second press, through the checked restore. Undo then writes them again as the chat left them, while untouched.
//
// Later steps with no kept copy whose app named its own way back (a note made, moved to Trash, taken out) are offered
// in the same check, each with a ticked box (core/replay-to-step-apps.ts): on the second press they go back through
// their apps, newest first, after the files, and the run stops at the first one that is refused or waits for an OK in
// Requests. Undo puts them back through each app's own way back, in the reverse order, then writes the files again.
import { Button, Checkbox } from "@mini/kit";
import { useEffect, useLayoutEffect, useRef, useState } from "preact/hooks";
import type { ReapplyResult } from "../core/replay";
import type { RewindToStep } from "../core/replay-to-step";
import { LEASH_BEFORE } from "../core/replay-leash";
import type { AppStop, AppTakeBackCheck, AppTakeBackDone, AppTakeBackRun, AppUndoRun } from "../core/replay-to-step-apps";
import type { WorldStep } from "../core/replay-world";
import type { Conversation, RewindFilesResult, RewindPlanStep } from "../core/types";
import { inverseLine } from "./ReplayInverse";
import { shownMasked } from "./numbersShown";

/** What the panel needs from the controller. */
export interface ToStepSource {
  replayToStepCheck(conv: Conversation, stepId: string): Promise<{ ok: true; scope: RewindToStep; plan: RewindFilesResult; apps?: AppTakeBackCheck } | { ok: false; reason: string }>;
  replayToStep(conv: Conversation, stepId: string, choice?: { apps?: readonly string[] }): Promise<{ ok: true; scope: RewindToStep; result: RewindFilesResult; apps?: AppTakeBackRun } | { ok: false; reason: string }>;
  replayUndoToStep(conv: Conversation, scope: RewindToStep, changed: readonly string[]): Promise<ReapplyResult>;
  /** Undo the steps taken back through their apps; absent where the source has no such steps. */
  replayUndoToStepApps?(conv: Conversation, done: readonly AppTakeBackDone[]): Promise<AppUndoRun>;
}

type Phase =
  | { at: "idle" }
  | { at: "checking" }
  | { at: "refused"; reason: string }
  | { at: "checked"; scope: RewindToStep; plan: RewindFilesResult; apps?: AppTakeBackCheck }
  | { at: "doing"; scope: RewindToStep; plan: RewindFilesResult; apps?: AppTakeBackCheck }
  | { at: "done"; scope: RewindToStep; result: RewindFilesResult; apps?: AppTakeBackRun }
  | { at: "undoing"; scope: RewindToStep; result: RewindFilesResult; apps?: AppTakeBackRun }
  | { at: "undone"; undo: ReapplyResult; files: boolean; apps?: AppUndoRun };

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

/** The press's words: "Rewind 2 files", "Take back 1 step", "Rewind 1 file, take back 2 steps". */
export function confirmLabel(files: number, steps: number): string {
  if (files && steps) return `Rewind ${plural(files, "file")}, take back ${plural(steps, "step")}`;
  return files ? `Rewind ${plural(files, "file")}` : `Take back ${plural(steps, "step")}`;
}

/** Where a run of take-backs or undos stopped, in a sentence. */
export function stopLine(s: AppStop, what: "take-back" | "undo"): string {
  const at = `Stopped at “${s.title}” in turn ${s.turn}`;
  const rest = what === "take-back" ? " Earlier steps were left as they are." : "";
  return s.why === "pending" ? `${at}: waiting for your OK in Requests.${rest}` : `${at}: ${s.reason}${rest}`;
}

/**
 * What stays whatever is pressed: later steps outside Mini and changes with no kept copy. With the apps check, a step
 * its app can take back is listed there instead, and one whose way back the check refused says why.
 */
function Stays({ scope, apps }: { scope: RewindToStep; apps?: AppTakeBackCheck | undefined }) {
  const list = { margin: 0, paddingLeft: "var(--sp-4)", display: "flex", flexDirection: "column", gap: "var(--sp-05)" } as const;
  const uncopied = apps ? scope.uncopied.filter((s) => !s.inverse) : scope.uncopied;
  const refused = apps?.refused ?? [];
  if (!scope.outside.length && !uncopied.length && !refused.length) return null;
  return (
    <ul aria-label="What stays as it is" style={list}>
      {scope.outside.map((s, i) => (
        <li key={`o${i}`} style={{ color: "var(--warn-ink)" }}>“{shownMasked(s.title)}” in turn {s.turn} stays done: it left Mini, so no rewind can take it back.</li>
      ))}
      {uncopied.map((s, i) => (
        <li key={`u${i}`}>“{shownMasked(s.title)}” in turn {s.turn} stays: no copy was kept.{s.inverse ? " Its app can take it back; pick that step to do it on its own." : ""}</li>
      ))}
      {refused.map((s) => (
        <li key={`r${s.id}`}>“{shownMasked(s.title)}” in turn {s.turn} stays: {shownMasked(s.reason)}</li>
      ))}
    </ul>
  );
}

/** Undo is offered when files went back or an app named its own way back from a take-back. */
const canUndo = (result: RewindFilesResult, apps: AppTakeBackRun | undefined) => result.changed.length > 0 || !!apps?.done.some((d) => d.again);

export function appsDoneLine(apps: AppTakeBackRun): string {
  const n = apps.done.length;
  return n ? `${plural(n, "step")} taken back through ${n === 1 ? "its app" : "their apps"}.` : "No step was taken back through its app.";
}

export function appsUndoneLine(apps: AppUndoRun): string {
  const n = apps.undone.length;
  return n ? `${plural(n, "step")} put back through ${n === 1 ? "its app" : "their apps"}.` : "No step was put back through its app.";
}

export function ReplayToStep({ c, conv, step }: { c: ToStepSource; conv: Conversation; step: WorldStep }) {
  const [phase, showPhase] = useState<Phase>({ at: "idle" });
  const current = useRef<Phase>();
  useLayoutEffect(() => {
    current.current = phase;
    return () => { current.current = undefined; };
  }, []);
  const setPhase = (next: Phase) => { current.current = next; showPhase(next); };
  const [error, setError] = useState("");
  /** Later steps to take back through their apps: all ticked after the check; untick one to leave it. */
  const [picked, showPicked] = useState<ReadonlySet<string>>(() => new Set());
  const selected = useRef(picked);
  const setPicked = (next: ReadonlySet<string>) => { selected.current = next; showPicked(next); };
  const pick = (id: string, on: boolean) => {
    if (current.current !== phase || phase.at !== "checked") return;
    const next = new Set(selected.current);
    if (on) next.add(id); else next.delete(id);
    setPicked(next);
  };
  const opener = useRef<HTMLDivElement>(null);
  const panel = useRef<HTMLFieldSetElement>(null);
  const focusIn = (box: HTMLElement | null, text: string) => {
    const b = [...(box?.querySelectorAll<HTMLButtonElement>("button") ?? [])].find((x) => x.textContent?.trim().startsWith(text) && !x.disabled);
    b?.focus();
  };
  const previewFocus = useRef<{ from: HTMLButtonElement; owned: boolean }>();
  // A preview can take a while. Only hand off focus that still belonged to its opener.
  // The subsequent explicit rewind/Undo keeps its existing focus flow.
  useEffect(() => {
    if (phase.at === "checked" || phase.at === "refused") {
      const handoff = previewFocus.current;
      previewFocus.current = undefined;
      if (handoff) {
        const doc = handoff.from.ownerDocument;
        if (!handoff.owned || (doc.activeElement !== handoff.from && (handoff.from.isConnected || doc.activeElement !== doc.body))) return;
      }
    }
    if (phase.at === "checked") focusIn(panel.current, going(phase.plan) ? "Rewind" : phase.apps?.ready.length ? "Take back" : "Close");
    else if (phase.at === "done") focusIn(panel.current, canUndo(phase.result, phase.apps) ? "Undo" : "Done");
    else if (phase.at === "refused" || phase.at === "undone") focusIn(panel.current, "Done");
  }, [phase.at]);

  const close = () => {
    if (current.current !== phase || phase.at === "doing" || phase.at === "undoing") return;
    setPhase({ at: "idle" });
    setError("");
    const raf = typeof requestAnimationFrame === "function" ? requestAnimationFrame : (f: () => void) => setTimeout(f, 0) as unknown as number;
    raf(() => focusIn(opener.current, "Rewind files to here"));
  };
  const check = async (from: EventTarget | null) => {
    if (current.current !== phase || phase.at !== "idle" || !(from instanceof HTMLButtonElement)) return;
    const doc = from.ownerDocument;
    const beganWithoutFocus = doc.activeElement === doc.body;
    setError("");
    const pending = { at: "checking" } as const;
    setPhase(pending);
    try {
      const r = await c.replayToStepCheck(conv, step.id);
      if (current.current !== pending) return;
      previewFocus.current = { from, owned: doc.activeElement === from || (beganWithoutFocus && doc.activeElement === doc.body) };
      // Steps go back through their apps only where they can be put back again: with no Undo for them, none is offered.
      const apps = r.ok && c.replayUndoToStepApps ? r.apps : undefined;
      if (r.ok) setPicked(new Set((apps?.ready ?? []).map((a) => a.id)));
      setPhase(r.ok ? { at: "checked", scope: r.scope, plan: r.plan, ...(apps ? { apps } : {}) } : { at: "refused", reason: r.reason });
    } catch (e) {
      if (current.current !== pending) return;
      setPhase({ at: "idle" });
      setError(`Mini could not check this rewind: ${errText(e)}`);
    }
  };
  const chosen = (apps: AppTakeBackCheck | undefined, ids = picked) => (apps?.ready ?? []).filter((a) => ids.has(a.id)).map((a) => a.id);
  const confirm = async () => {
    if (current.current !== phase || phase.at !== "checked") return;
    const back = { ...phase, at: "checked" as const };
    const ids = chosen(phase.apps, selected.current);
    if (!ids.length && !going(phase.plan)) return;
    setError("");
    const pending = { ...phase, at: "doing" } as const;
    setPhase(pending);
    try {
      const r = ids.length ? await c.replayToStep(conv, step.id, { apps: ids }) : await c.replayToStep(conv, step.id);
      if (current.current !== pending) return;
      if (r.ok) setPhase({ at: "done", scope: r.scope, result: r.result, ...(r.apps ? { apps: r.apps } : {}) });
      else { setPhase(back); setError(r.reason); }
    } catch (e) {
      if (current.current !== pending) return;
      setPhase(back);
      setError(errText(e));
    }
  };
  const undo = async () => {
    if (current.current !== phase || phase.at !== "done") return;
    const back = { ...phase, at: "done" as const };
    setError("");
    const pending = { ...phase, at: "undoing" } as const;
    setPhase(pending);
    try {
      // The apps first, last taken back first, then the files: the reverse of the rewind.
      const done = phase.apps?.done ?? [];
      const apps = done.length && c.replayUndoToStepApps ? await c.replayUndoToStepApps(conv, done) : undefined;
      const files = phase.result.changed.length > 0;
      const undoFiles = files ? await c.replayUndoToStep(conv, phase.scope, phase.result.changed) : { changed: [], skipped: [], errors: [] };
      if (current.current === pending) setPhase({ at: "undone", undo: undoFiles, files, ...(apps ? { apps } : {}) });
    } catch (e) {
      if (current.current !== pending) return;
      setPhase(back);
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
          <Button size="sm" kind="ghost" icon="history" busy={phase.at === "checking"} onClick={event => void check(event.currentTarget)}
            title="See what putting the files back to right after this step would change. Nothing changes until you confirm.">
            {phase.at === "checking" ? "Checking…" : "Rewind files to here…"}
          </Button>
          <span class="muted">Every file a later step changed goes back to right after this step; the chat stays.</span>
        </div>
        {error && <div role="alert" style={{ color: "var(--danger-ink)" }}>{shownMasked(error)}</div>}
      </div>
    );
  }

  return (
    <fieldset ref={panel} class="ag-replay-tostep" aria-labelledby="ag-replay-tostep-h" style={box}>
      {/* Round two hundred and thirty: titles, files, lines and errors show a card or routing number masked; the rewind and its Undo use the real paths. */}
      <b id="ag-replay-tostep-h">Rewind files to right after “{shownMasked(step.title)}”</b>
      {phase.at === "refused" && (
        <>
          <span>{shownMasked(phase.reason)}</span>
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
              {phase.plan.plan.map((p) => <li key={p.path}>{shownMasked(toStepLine(p))}</li>)}
            </ul>
          )}
          {phase.apps && phase.apps.ready.length > 0 && (
            <>
              <span>Taken back through their apps, newest first. Untick a step to leave it as it is.</span>
              <ul aria-label="Steps their apps take back" style={{ ...list, listStyle: "none", paddingLeft: 0 }}>
                {phase.apps.ready.map((a) => (
                  <li key={a.id}>
                    <Checkbox checked={picked.has(a.id)} disabled={phase.at === "doing"} onChange={(on) => pick(a.id, on)}
                      label={<span>“{shownMasked(a.title)}” in turn {a.turn}</span>}
                      sub={shownMasked(`${inverseLine(a.scope)}${a.scope.destructive ? ` It removes or overwrites something in ${a.scope.appName}.` : ""}`)} />
                  </li>
                ))}
              </ul>
              <span class="muted">Each app leaves a step alone if it changed since. If one says no or asks for your OK, Mini stops there.</span>
            </>
          )}
          <Stays scope={phase.scope} apps={phase.apps} />
          {going(phase.plan) === 0 && !phase.apps?.ready.length && <span>No file a later step changed can go back.</span>}
          {going(phase.plan) + chosen(phase.apps).length > 0 && <span class="muted" data-leash-before>{LEASH_BEFORE}</span>}
          <div style={row}>
            {going(phase.plan) + chosen(phase.apps).length > 0 && (
              <Button size="sm" kind="primary" disabled={phase.at === "doing"} onClick={() => void confirm()}>
                {phase.at === "doing" ? "Rewinding…" : confirmLabel(going(phase.plan), chosen(phase.apps).length)}
              </Button>
            )}
            <Button size="sm" kind="ghost" disabled={phase.at === "doing"} onClick={close}>{going(phase.plan) + chosen(phase.apps).length ? "Cancel" : "Close"}</Button>
          </div>
        </>
      )}
      {(phase.at === "done" || phase.at === "undoing") && (
        <>
          <span role="status">
            {phase.result.plan.length || !phase.apps ? (
              <>
                {phase.result.changed.length ? `Rewound: ${phase.result.changed.map(shownMasked).join(", ")}.` : "Nothing was put back."}
                {phase.result.skipped ? ` ${plural(phase.result.skipped, "file")} stayed as ${phase.result.skipped === 1 ? "it was" : "they were"}.` : ""}
              </>
            ) : null}
            {phase.apps ? ` ${shownMasked(appsDoneLine(phase.apps))}` : ""}
          </span>
          {phase.apps && phase.apps.done.length > 0 && (
            <ul aria-label="Taken back through their apps" style={list}>
              {phase.apps.done.map((d) => (
                <li key={d.id}>“{shownMasked(d.title)}” in turn {d.turn}: {d.unchanged ? `${d.scope.appName} answered that nothing needed to change.` : `taken back by ${d.scope.appName}.`}{d.again ? "" : " No Undo for it."}</li>
              ))}
            </ul>
          )}
          {phase.apps?.stopped && <div role="alert" style={{ color: "var(--warn-ink)" }}>{shownMasked(stopLine(phase.apps.stopped, "take-back"))}</div>}
          {phase.result.plan.some((p) => p.op === "skip") && (
            <ul aria-label="Left as they are" style={list}>
              {phase.result.plan.filter((p) => p.op === "skip").map((p) => <li key={p.path}>{shownMasked(toStepLine(p))}</li>)}
            </ul>
          )}
          {phase.result.errors.length > 0 && <div role="alert" style={{ color: "var(--danger-ink)" }}>{shownMasked(phase.result.errors.map(toStepWords).join(" "))}</div>}
          <div style={row}>
            {canUndo(phase.result, phase.apps) && (
              <Button size="sm" kind="ghost" icon="history" disabled={phase.at === "undoing"} onClick={() => void undo()}
                title="Put these back as the chat left them, if nothing changed them since">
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
            {phase.files || !phase.apps ? (phase.undo.changed.length ? `Undone: ${phase.undo.changed.map(shownMasked).join(", ")} ${phase.undo.changed.length === 1 ? "is" : "are"} as the chat left ${phase.undo.changed.length === 1 ? "it" : "them"} again.` : "Nothing was written back.") : ""}
            {phase.apps ? `${phase.files ? " " : ""}${shownMasked(appsUndoneLine(phase.apps))}` : ""}
          </span>
          {phase.apps && phase.apps.left.length > 0 && (
            <ul aria-label="Not put back through their apps" style={list}>
              {phase.apps.left.map((l) => <li key={l.id}>“{shownMasked(l.title)}” in turn {l.turn}: {shownMasked(l.reason)}</li>)}
            </ul>
          )}
          {phase.apps?.stopped && <div role="alert" style={{ color: "var(--warn-ink)" }}>{shownMasked(stopLine(phase.apps.stopped, "undo"))}</div>}
          {phase.undo.skipped.length > 0 && (
            <ul aria-label="Not written back" style={list}>
              {phase.undo.skipped.map((s) => <li key={s.path}>{shownMasked(s.path)}: {shownMasked(toStepWords(s.reason))}</li>)}
            </ul>
          )}
          {phase.undo.errors.length > 0 && <div role="alert" style={{ color: "var(--danger-ink)" }}>{shownMasked(phase.undo.errors.join(" "))}</div>}
          <div style={row}><Button size="sm" kind="ghost" onClick={close}>Done</Button></div>
        </>
      )}
      {error && <div role="alert" style={{ color: "var(--danger-ink)" }}>{shownMasked(error)}</div>}
    </fieldset>
  );
}
