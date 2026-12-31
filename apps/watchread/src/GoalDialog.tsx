// How many to finish this year: of everything, or of one kind. The kinds the person has titles of are in sight, the others are folded.
import { BusyButton, Button, Dialog, Disclosure, ErrorNote, NumberField } from "@mini/kit";
import { type KeptForm, TypedBack, useKeptForm } from "@mini/kit/src/keptForm";
import { mini } from "@mini/sdk";
import { useRef, useState } from "preact/hooks";
import { explain } from "./api";
import { yearOf } from "./days";
import { doneIn, GOAL_KINDS, GOAL_MAX, type GoalKind, goalName, type YearGoals } from "./goals";
import type { Row } from "./rows";
import { KINDS } from "./title";
import { Tile } from "./Tile";

type Typed = Record<GoalKind, number | null>;
/** Shown to somebody with no titles yet, or only of other kinds. */
const USUAL: GoalKind[] = ["book", "film"];

export function GoalDialog({ year, today, goals, rows, onSave, onClose }: { year: number; today: string; goals: YearGoals; rows: readonly Row[]; onSave: (given: YearGoals) => Promise<void>; onClose: () => void }) {
  const [typed, setTyped] = useState<Typed>(() => Object.fromEntries(GOAL_KINDS.map((k) => [k, goals[k] ?? null])) as Typed);
  const [busy, setBusy] = useState(false), [error, setError] = useState("");
  const kept: KeptForm = useKeptForm(mini, `goals:${year}`, `your goals for ${year}`, typed, setTyped);
  const mine = KINDS.filter((k) => goals[k] || rows.some((r) => r.kind === k)), near: GoalKind[] = mine.length ? mine : USUAL, far = KINDS.filter((k) => !near.includes(k));
  const before = (k: GoalKind) => doneIn(rows, year - 1, k), so = (k: GoalKind) => doneIn(rows, year, k);
  const form = useRef<HTMLFormElement>(null), isWrong = (k: GoalKind) => { const n = typed[k]; return n !== null && (!Number.isInteger(n) || n < 0 || n > GOAL_MAX); };
  async function save() {
    if (busy) return;
    if (GOAL_KINDS.some(isWrong)) { requestAnimationFrame(() => form.current?.querySelector<HTMLElement>('[aria-invalid="true"]')?.focus()); setError(`Give each goal as a whole number up to ${GOAL_MAX}, or leave it empty.`); return; }
    setBusy(true); setError("");
    try { await onSave(Object.fromEntries(GOAL_KINDS.flatMap((k) => ((typed[k] ?? 0) === (goals[k] ?? 0) ? [] : [[k, typed[k] ?? 0]])))); } catch (e) { setError(explain(e)); setBusy(false); }
  }
  const line = (k: GoalKind) => (
    <div key={k} class="wr-goal-line">
      {k === "all" ? <span class="wr-goal-all" aria-hidden="true">{so(k)}</span> : <Tile row={{ name: goalName(k), kind: k }} />}
      <span class="wr-line-words"><b>{goalName(k)}</b><span class="muted">{[year <= yearOf(today) && `${so(k)} so far`, before(k) && `${before(k)} in ${year - 1}`].filter(Boolean).join(", ")}</span></span>
      <NumberField ariaLabel={`Goal for ${goalName(k).toLowerCase()}`} value={typed[k]} min={1} max={GOAL_MAX} steppers placeholder="No goal" invalid={!!error && isWrong(k)} describedBy="wr-goal-says" onInput={(n) => { setTyped((t) => ({ ...t, [k]: n })); setError(""); }} />
    </div>
  );
  return (
    <Dialog title={`Goals for ${year}`} sub="How many would you like to finish? Leave a box empty for no goal." width={460} typed={GOAL_KINDS.map((k) => typed[k])} onClose={onClose}
      footer={<><Button onClick={onClose}>Cancel</Button><BusyButton kind="primary" busy={busy} busyLabel="Saving…" onClick={() => void save()}>Save goals</BusyButton></>}>
      <form ref={form} class="wr-goal-form" onSubmit={(e) => { e.preventDefault(); void save(); }} onKeyDown={(e) => { if (e.key === "Enter" && !e.repeat && e.target instanceof HTMLInputElement) { e.preventDefault(); void save(); } }}>
        <TypedBack kept={kept} />
        {near.map(line)}
        <Disclosure title="Other goals" sub={["Everything together", ...far.map(goalName)].join(", ")} defaultOpen={!!goals.all}>
          <div class="wr-goal-form">{line("all")}{far.map(line)}</div>
        </Disclosure>
        <ErrorNote id="wr-goal-says" error={error} />
      </form>
    </Dialog>
  );
}
