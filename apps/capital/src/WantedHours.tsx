// Where you want your hours to go (Labs): on Last 7 days, this week's hours beside the ones wanted, and the small form that sets them.
import { Button, LinkButton, NumberField } from "@mini/kit";
import { useEffect, useMemo, useRef, useState } from "preact/hooks";
import { categories, categoryLabel, type Row } from "./core";
import { useLookedAt, useWorkingDay } from "./day/useDay";
import { focusSoon } from "./focusSoon";
import { cleanTargets, differenceWords, TARGET_MAX, type Targets, totalOf, usualHours, weekNow, wentWords } from "./hourTargets";
import { firstWeekday, weekOf } from "./weekPlan";
import "./wantedHours.css";

const hoursWord = (n: number) => `${n} ${n === 1 ? "hour" : "hours"}`;
const dayWords = (day: string) => new Date(`${day}T12:00:00`).toLocaleDateString(undefined, { weekday: "short", month: "short", day: "numeric" });

export function WantedHours({ targets, hours, today, now, onSave, onEditing }: { targets: Targets; hours: Row[]; today: string; now: Date; onSave: (targets: Targets) => Promise<boolean>; /** The form opened or closed. */ onEditing?: (on: boolean) => void }) {
  const start = firstWeekday();
  const days = weekOf([], today, start), known = useWorkingDay(today, useLookedAt(), days[6]?.date);
  const week = useMemo(() => weekNow(targets, hours, today, now, start, known), [targets, hours, today, now, start, known]);
  const [editing, setEditing] = useState(false);
  // The last change of what is wanted, with its way back, until this page closes.
  const [before, setBefore] = useState<Targets | null>(null), [problem, setProblem] = useState(false);
  useEffect(() => { onEditing?.(editing); return () => onEditing?.(false); }, [editing]);
  const card = useRef<HTMLElement>(null);
  const change = () => { setEditing(true); setBefore(null); focusSoon(() => card.current?.querySelector<HTMLElement>("input")); };
  const back = () => focusSoon(() => card.current?.querySelector<HTMLElement>("[data-ht-set] button"));
  const keep = async (next: Targets) => { setProblem(!await onSave(next)); };
  const set = totalOf(targets) > 0, scale = Math.max(1, ...week.rows.map(r => Math.max(r.wanted, r.went + r.planned)));
  const part = (n: number) => `${(n / scale) * 100}%`;
  const [first = today, last = today] = [week.days[0], week.days[6]];
  return <section ref={card} class="hour-targets" aria-labelledby="ht-h">
    <div class="card-head"><h2 id="ht-h">Where you want your hours to go</h2>{set && !editing && <span data-ht-set=""><Button size="sm" onClick={change}>Change</Button></span>}</div>
    {editing ? <TargetsForm targets={set ? targets : usualHours(hours, today, start)} fresh={!set} onCancel={() => { setEditing(false); back(); }}
      onSave={next => { setBefore(targets); setEditing(false); back(); void keep(next); }}/>
    : set ? <>
      <p class="quiet">This week, {dayWords(first)} to {dayWords(last)}: {week.rows.reduce((n, r) => n + r.went, 0)} of {hoursWord(totalOf(targets))}.</p>
      <ul class="ht-list">{week.rows.map(r => <li key={r.category}>
        <span class="ht-name">{categoryLabel(r.category)}</span><span class="ht-nums">{wentWords(r)}</span>
        <span class="ht-bar" aria-hidden="true" title={`Went ${r.went}${r.planned ? `, planned ${r.planned}` : ""}, wanted ${r.wanted}`}>
          <span class="ht-want" style={{ width: part(r.wanted) }}/>
          {r.went > 0 && <span class="ht-went" style={{ width: part(r.went) }}/>}
          {r.planned > 0 && <span class={r.went > 0 ? "ht-plan ht-after" : "ht-plan"} style={{ insetInlineStart: part(r.went), width: part(r.planned) }}/>}
          <span class="ht-mark" style={{ insetInlineStart: part(r.wanted) }}/>
        </span>
        <span class="ht-diff">{differenceWords(r, week)}</span>
      </li>)}</ul>
      <p class="ht-key" aria-hidden="true"><span class="ht-k-went">Went</span>{week.rows.some(r => r.planned > 0) && <span class="ht-k-plan">Planned</span>}<span class="ht-k-want">Wanted</span></p>
      {week.rest.length > 0 && <p class="pt-rest">Also this week: {week.rest.map(r => `${categoryLabel(r.name)} ${r.hours}`).join(", ")}.</p>}
    </> : <div class="ht-empty" data-ht-set=""><p>Say roughly how many hours a week you want for what you care about. This page then shows what each one got, and planning offers what is furthest from it.</p>
      <Button onClick={change}>Set your hours</Button></div>}
    <p class={problem || before ? "ht-saved quiet" : "sr-only"} role="status">{problem ? "That could not be kept on this device. It lasts until Capital closes. " : before ? "Saved. " : ""}
      {before && !problem && <LinkButton size="inline" onClick={() => { const old = before; setBefore(null); void keep(old); back(); }}>Undo</LinkButton>}</p>
  </section>;
}

/** One number for each category; 0 leaves it out. Filled in from the last weeks the first time. */
function TargetsForm({ targets, fresh, onSave, onCancel }: { targets: Targets; fresh: boolean; onSave: (targets: Targets) => void; onCancel: () => void }) {
  const [draft, setDraft] = useState<Record<string, number | null>>(() => ({ ...targets }));
  const next = cleanTargets(draft), total = totalOf(next), usual = fresh && totalOf(targets) > 0;
  return <form class="ht-form" aria-label="Hours a week" onSubmit={e => { e.preventDefault(); onSave(next); }}
    onKeyDown={e => { if (e.key === "Escape" && !e.defaultPrevented) { e.preventDefault(); onCancel(); } }}>
    <p class="quiet">Hours a week for each{usual ? ", filled in from your last weeks" : ""}. Rough numbers are fine, and 0 leaves one out.</p>
    {categories.map(c => <NumberField key={c} label={categoryLabel(c)} value={draft[c] ?? 0} min={0} max={TARGET_MAX} step={1} steppers onInput={v => setDraft(d => ({ ...d, [c]: v }))}/>)}
    <p class="ht-total">{total ? `${hoursWord(total)} a week in all` : "Nothing to follow yet"}</p>
    <div class="form-acts"><button type="submit" class="primary">Save</button><button type="button" onClick={onCancel}>Cancel</button></div>
  </form>;
}
