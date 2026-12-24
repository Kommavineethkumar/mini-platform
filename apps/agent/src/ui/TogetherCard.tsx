// Changes in several apps that the agent makes together (core/together.ts): the whole list in the chat before it is done, what became
// of each, and one Undo for all of it.
import { Button, Icon, LinkButton, Spinner } from "@mini/kit";
import { useState } from "preact/hooks";
import { plainFailure } from "../core/failureWords";
import { madeByStep } from "../core/madeThings";
import { changeCallId, togetherLine, undoable, type ChangeState } from "../core/together";
import type { Run, Step } from "../core/types";
import type { Controller } from "./controller";
import { openMade } from "./MadeRow";
import { shownMasked } from "./numbersShown";

/** The word beside a change that is not simply made. */
const WORD: Partial<Record<ChangeState, string>> = { failed: "Not made", unknown: "Check it", "not-made": "Not made", back: "Put back" };

export function TogetherCard({ step, run, c }: { step: Step; run: Run; c: Controller }) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const t = step.together;
  if (!t) return null;
  const live = run.status === "running" || run.status === "waiting";
  const going = live && (t.status === "making" || t.status === "putting-back");
  // Mini was closed while this one waited for a yes: it was not made.
  const asked = (i: number) => run.steps.some((s) => s.status === "waiting" && !!s.request && s.toolUseId === changeCallId(step.id, i + 1));
  // Kept half made when Mini was closed: still there to undo.
  const can = !live && !step.simulated && undoable(t).length > 0;
  const undo = async () => {
    if (busy) return;
    setBusy(true);
    setError(await c.undoTogether(run.id, step.id) ?? "");
    setBusy(false);
  };
  return (
    <section class="plan-card together-card" aria-label={t.title} data-status={t.status}>
      <div class="plan-head">
        <div class="plan-title">{shownMasked(t.title)}</div>
        {can && <Button size="sm" kind="ghost" disabled={busy} label={`Undo all of ${t.title}`} onClick={() => void undo()}>{busy ? "Undoing…" : "Undo all"}</Button>}
      </div>
      <p class="plan-note" role="status">{togetherLine(t, { live, simulated: step.simulated, denied: step.status === "denied" })}</p>
      <ol class="plan-steps">
        {t.changes.map((x, i) => {
          // The line above says it when it is the same for all.
          const word = t.changes.every((y) => y.state === x.state) || (x.state === "back" && t.status === "none") ? undefined : WORD[x.state] ?? (x.state === "making" && !live ? (asked(i) ? "Waits for your yes" : "Check it") : undefined);
          // Said before it is done, and again once it is asked to go back.
          const note = x.reason ? shownMasked(plainFailure(x.reason)) : x.stays && x.state !== "back" && x.state !== "not-made" && x.state !== "failed" ? "Can't be put back" : "";
          const at = x.state === "made" && !live ? run.steps.find((y) => y.id === x.stepId) : undefined;
          const thing = at && madeByStep(at, run, c.state?.runs, c.state?.actions);
          return (
            <li key={i} class="together-change" data-state={x.state}>
              <span class="together-mark" aria-hidden="true">{x.state === "making" && going ? <Spinner size={14} /> : x.state === "made" ? <Icon name="check" size={14} color="var(--ok-ink)" /> : x.state === "back" ? <Icon name="undo" size={14} /> : x.state === "failed" || x.state === "unknown" ? <Icon name="warn" size={14} color="var(--warn-ink)" /> : <span class="together-dot" />}</span>
              <span class="together-what">
                {thing ? <LinkButton size="inline" tone="inherit" underline="hover" title={`Open in ${x.app}`} label={`${shownMasked(x.title)}. Open in ${x.app}`} onClick={() => openMade(c, thing)}>{shownMasked(x.title)}</LinkButton> : shownMasked(x.title)}
                {(word || note) && <span class="together-note">{[word, note].filter(Boolean).join(". ")}</span>}
              </span>
              <span class="together-app">{x.app}</span>
            </li>
          );
        })}
      </ol>
      {error && <p class="ask-error" role="alert">{error}</p>}
    </section>
  );
}
