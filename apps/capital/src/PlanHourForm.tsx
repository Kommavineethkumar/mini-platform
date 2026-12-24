import { DateField, formatShortcut, TimeField } from "@mini/kit";
import type { ComponentChildren } from "preact";
import { useRef, useState } from "preact/hooks";
import type { Act } from "./actions";
import { categories, type Row } from "./core";
import { HOUR, hourAt, type NextStart, toMinutes } from "./dayTime";
import { MoreOptions } from "./MoreOptions";
import { TakenNote } from "./TakenNote";
import { IntentionChips } from "./TodayGlance";

/** What the person picked themselves; null follows the next free hour. */
export interface Pick { date: string | null; time: string | null }

export interface PlanFields {
  intention: string; setIntention: (value: string) => void;
  expectedOutput: string; setExpected: (value: string) => void;
  category: string; setCategory: (value: string) => void;
}

export function PlanHourForm({ hours, act, fields, today, next, pick, setPick, onPlanned, quiet, children }: {
  hours: Row[]; act: Act; fields: PlanFields; today: string; next: NextStart; pick: Pick; setPick: (pick: Pick) => void;
  /** An hour was planned: the day it is on, and the minute it ends. */
  onPlanned: (after: { date: string; end: number }) => void;
  /** Another form on the page has the main button now. */
  quiet: boolean;
  /** Beside the heading. */
  children?: ComponentChildren;
}) {
  const { intention, setIntention, expectedOutput, setExpected, category, setCategory } = fields;
  const [mode, setMode] = useState("human");
  const form = useRef<HTMLFormElement>(null);
  const date = pick.date ?? next.date, time = pick.time ?? next.time;
  const taken = pick.time === null ? null : hourAt(hours, date, time);
  const plan = async () => {
    const inForm = form.current?.contains(document.activeElement);
    if (!await act("hour.plan", { intention, category, workMode: mode, expectedOutput, date, startTime: time })) return;
    setIntention("");
    setExpected("");
    setPick({ date: pick.date, time: null });
    onPlanned({ date, end: (toMinutes(time) ?? 0) + HOUR });
    // Ready for the next one.
    if (inForm) form.current?.querySelector<HTMLElement>("#intention")?.focus();
  };
  return <section>
    <div class="card-head"><h2>Plan an hour</h2>{children}</div>
    <IntentionChips hours={hours} intention={intention} onPick={p => {
      setIntention(p.intention);
      if ((categories as readonly string[]).includes(p.category)) setCategory(p.category);
      document.getElementById("intention")?.focus();
    }}/>
    <form ref={form} class="plan-form" onSubmit={e => { e.preventDefault(); void plan(); }}>
      <label class="plan-what">Intention<input id="intention" title={`Shortcut: ${formatShortcut("Mod+Shift+K")}`} aria-keyshortcuts="Control+Shift+K Meta+Shift+K" required value={intention} onInput={e => setIntention(e.currentTarget.value)}/></label>
      <TimeField label="Start time" required value={time} onInput={t => setPick({ ...pick, time: t })}/>
      <MoreOptions hasValue={expectedOutput !== "" || category !== categories[0] || mode !== "human" || date !== today}>
        <label>Expected output<input value={expectedOutput} onInput={e => setExpected(e.currentTarget.value)}/></label>
        <label>Category<select value={category} onChange={e => setCategory(e.currentTarget.value)}>{categories.map(c => <option key={c}>{c}</option>)}</select></label>
        <label>Work mode<select value={mode} onChange={e => setMode(e.currentTarget.value)}><option value="human">Human</option><option value="agent">Agent</option><option value="oversight">Oversight</option></select></label>
        <DateField label="Date" required value={date} onInput={d => setPick({ ...pick, date: d })}/>
      </MoreOptions>
      <button type="submit" class={quiet ? undefined : "primary"}>Plan hour</button>
    </form>
    <TakenNote id="plan-taken" hour={taken}/>
    {pick.date === null && next.date !== today && <p class="taken-note">No free hour is left today, so this one is for tomorrow.</p>}
  </section>;
}
