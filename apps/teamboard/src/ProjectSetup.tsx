// "Set up a project" (projectPlan.ts): its name, what kind it is and maybe the day it should be done, with the plan they make
// shown before anything is added.
import { useState } from "preact/hooks";
import { Button, Dialog, Field, Segmented } from "@mini/kit";
import { shortDay } from "./plan";
import { NAME_MAX, PROJECT_KINDS, dayProblem, planProject, type ProjectPlan } from "./projectPlan";

const COLUMN: Record<string, string> = { todo: "To do", doing: "Doing", done: "Done" };

export function ProjectSetup({ today, samples, onAdd, onClose }: {
  today: string;
  /** How many untouched samples it takes the place of. */
  samples: number;
  /** Adds the plan; false when it was not saved (the board said why). */
  onAdd: (plan: ProjectPlan) => Promise<boolean>;
  onClose: () => void;
}) {
  const [kindId, setKindId] = useState(PROJECT_KINDS[0]?.id ?? "");
  const [name, setName] = useState("");
  const [due, setDue] = useState("");
  const [busy, setBusy] = useState(false);
  const kind = PROJECT_KINDS.find((k) => k.id === kindId) ?? PROJECT_KINDS[0];
  if (!kind) return null;
  const problem = dayProblem(due, today);
  const plan = planProject(kind, name, due, today);
  const add = async () => {
    if (busy || problem || !plan.name) return;
    setBusy(true);
    const saved = await onAdd(plan);
    setBusy(false);
    if (saved) onClose();
  };
  return (
    <Dialog title="Set up a project" width={520} onClose={() => { if (!busy) onClose(); }} footer={<>
      <span class="grow" />
      <Button disabled={busy} onClick={onClose}>Cancel</Button>
      <Button kind="primary" disabled={busy || !!problem || !plan.name} onClick={() => void add()}>{busy ? "Adding…" : `Add ${plan.tasks.length} tasks`}</Button>
    </>}>
      <div class="ps">
        <Field label="What is the project called?" value={name} onInput={(v) => setName(v.slice(0, NAME_MAX))} onEnter={() => void add()} autoFocus placeholder={kind.example} />
        <div><span class="lbl">What is it?</span>
          <Segmented kind="choice" label="What is it?" value={kind.id} onChange={setKindId} items={PROJECT_KINDS.map((k) => ({ value: k.id, label: k.label }))} /></div>
        <Field label="Done by (optional)" type="date" value={due} onInput={setDue} width={180} error={problem ?? undefined} />
        <section class="ps-plan" aria-label="What will be added">
          <h3>What will be added</h3>
          <ul>{plan.tasks.map((t) => (
            <li key={t.title}><i class="col-dot" data-column={t.column} aria-hidden="true" /><span class="ps-title">{t.title}</span>
              <span class="ps-when num">{t.due ? `${shortDay(t.due)} · ` : ""}{COLUMN[t.column]}</span></li>
          ))}</ul>
          <p class="muted">{plan.due ? "The days are a first guess" : "Without a day, the plan runs for three weeks"}. You can change every task and every day.{samples > 0 ? " The sample tasks you have not touched are replaced." : ""}</p>
        </section>
      </div>
    </Dialog>
  );
}
