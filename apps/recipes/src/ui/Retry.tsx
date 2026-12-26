// "Try again from step 3" (../retryRun.ts), wherever a run that did not finish is shown. It goes on at once when there is nothing
// to ask. Else it first says what it will do: an answer that was not kept, a step that asks first, one that may have happened
// all the same, or an answer that is why it stopped.
import { Button, Checkbox, Icon, LinkButton, SETTLE_SM, useSettle } from "@mini/kit";
import { mini } from "@mini/sdk";
import { useEffect, useRef, useState } from "preact/hooks";
import { type Recipe, type Routine, type RunOutput, type RunRecord, KEY, stepName } from "../core";
import { type RetryPlan, planRetry, readRetry, retryLabel, usedFrom } from "../retryRun";
import { api, explain, handOff } from "./api";
import { InputsForm } from "./Detail";

const numbers = (n: number) => (n === 1 ? "Step 1 is" : n === 2 ? "Steps 1 and 2 are" : `Steps 1 to ${n} are`);

export function Retry({ run, recipe, disabled, onRan, onBusy }: { run: RunRecord; recipe: Recipe; disabled?: boolean; onRan: (out: RunOutput) => unknown; onBusy?: (busy: boolean) => void }) {
  const [plan, setPlan] = useState<RetryPlan | null>(null);
  const [values, setValues] = useState<Record<string, string>>({});
  const [kept, setKept] = useState<Record<string, string>>({});
  const [yes, setYes] = useState<ReadonlySet<number>>(new Set());
  const [sure, setSure] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const live = useRef(true), going = useRef(false), box = useRef<HTMLElement>(null);
  useEffect(() => () => { live.current = false; }, []);
  useSettle(box, plan ? "plan" : "", SETTLE_SM);
  useEffect(() => { if (plan) box.current?.focus({ preventScroll: false }); }, [plan !== null]);
  if (!run.retry) return null;
  const { step } = run.retry, of = recipe.steps.length, label = retryLabel(step, of, run.stopped);
  const at = recipe.steps[step];

  const go = async (given: { inputs?: Record<string, string>; confirmed?: number[]; sure?: boolean }) => {
    if (going.current) return;
    going.current = true; setBusy(true); setError(null); onBusy?.(true);
    try {
      const out = await api.retry(run.id, given);
      if (out.handoff) { handOff(out); mini.ui.toast("Sent to the agent"); }
      if (live.current) setPlan(null);
      await onRan(out);
    } catch (e) { if (live.current) setError(explain(e)); }
    finally { going.current = false; onBusy?.(false); if (live.current) setBusy(false); }
  };
  /** `look`: say what it will do first, to change an answer. */
  const press = async (look = false) => {
    if (going.current) return;
    setBusy(true); setError(null);
    try {
      const [raw, routine] = await Promise.all([mini.kv.get<unknown>(KEY.retryRun + run.id), run.routineId ? mini.kv.get<Routine>(KEY.routine + run.routineId) : null]);
      const was = readRetry(raw), p = planRetry(was, recipe, routine, Date.now());
      if (!live.current) return;
      if (p.refuse) { setError(p.refuse); return; }
      const stoppedBy = run.fail?.input !== undefined && p.open.some((i) => i.name === run.fail?.input);
      if (!p.maybe && !p.needs.length && !p.asks.length && !p.changed && !stoppedBy && !look) { setBusy(false); await go({}); return; }
      setKept(was?.values ?? {}); setValues(was?.values ?? {}); setYes(new Set()); setSure(false); setPlan(p);
    } catch (e) { if (live.current) setError(explain(e)); }
    finally { if (live.current && !going.current) setBusy(false); }
  };

  const asked = plan ? { ...recipe, inputs: [...plan.needs, ...plan.open] } : null;
  const missing = plan?.needs.some((i) => i.required && !values[i.name]?.trim());
  return (
    <div class="rt-box">
      {!plan ? (
        <div class="rt-row">
          <Button size="sm" kind="primary" icon="refresh" disabled={busy || disabled} onClick={() => void press()}>{busy ? "Running…" : label}</Button>
          <span class="rc-sub">{step > 0 ? `${numbers(Math.min(step, of))} not done again.` : "Uses the same answers."}</span>
          {!busy && !run.event && usedFrom(recipe, step).only.length > 0 && <LinkButton onClick={() => void press(true)}>Change an answer first</LinkButton>}
        </div>
      ) : (
        <section ref={box} class="rc-group rt-ask" tabIndex={-1} aria-label={label}>
          <div class="rt-t">{at ? `Goes on with step ${step + 1}, ${stepName(at)}` : "Asks the Agent again"}</div>
          {step > 0 && <div class="rc-sub">{numbers(Math.min(step, of))} not done again. What {step === 1 ? "it" : "they"} gave is used.</div>}
          {plan.changed && <div class="rt-note"><Icon name="edit" size={12} /><span>You changed this recipe since. The rest runs as it is now.</span></div>}
          {asked && asked.inputs.length > 0 && <InputsForm recipe={asked} values={values} onChange={setValues} />}
          {plan.needs.length > 0 && <div class="rc-sub">Mini does not keep secret answers, so it asks for {plan.needs.length === 1 ? "that one" : "those"} again.</div>}
          {plan.asks.map((i) => <Checkbox key={i} checked={yes.has(i)} onChange={(on) => setYes((was) => { const next = new Set(was); if (on) next.add(i); else next.delete(i); return next; })}
            label={`Do step ${i + 1}: ${recipe.steps[i] ? stepName(recipe.steps[i]) : ""}`} sub="It asks you first, every run. Without your yes it is skipped." />)}
          {plan.maybe && <Checkbox checked={sure} onChange={setSure} label="I looked, and it can be done again"
            sub={`${at ? `“${stepName(at)}”` : "The Agent"} may have changed something before it failed. Doing it again could do it twice.`} />}
          <div class="rt-row">
            <Button size="sm" kind="primary" icon="refresh" disabled={busy || disabled || missing || (plan.maybe && !sure)} onClick={() => void go({
              inputs: Object.fromEntries((asked?.inputs ?? []).filter((i) => (values[i.name] ?? "") !== (kept[i.name] ?? "") || plan.needs.includes(i)).map((i) => [i.name, values[i.name] ?? ""])), confirmed: [...yes], sure,
            })}>{busy ? "Running…" : label}</Button>
            {!busy && <LinkButton onClick={() => setPlan(null)}>Cancel</LinkButton>}
          </div>
        </section>
      )}
      {error && <div class="rc-err" role="alert">{error}</div>}
    </div>
  );
}
