// Saying how a goal moved. In the check-in form it is one step for each goal: press it, and where it is, how sure you are and which of
// the lines above were part of it go with the check-in. The same fields are in the goal's own page (GoalDialogs.tsx). See goals.ts.
import { useRef, useState } from "preact/hooks";
import { Button, Checkbox, Field, Icon, LinkButton, Pill, Segmented } from "@mini/kit";
import type { Update } from "./core";
import { Glyph } from "./highlightGlyphs";
import { target } from "./goalGlyphs";
import { amount, bareAmount, movedWords, newSaying, NOTE_MAX, nowWords, shareOf, shortTitle, sureOf, SURES, typedAmount, type Goal, type Measure, type Saying, type Sure, type Tied } from "./goals";
import { useFocusNext } from "./keepFocus";
import type { Goals } from "./useGoals";
import "./goals.css";

/** Goals that show at once in the form. */
const FIRST = 3, LINES_FIRST = 6;

/** How far along the way, with a mark for how much of the time is gone. The words beside it say where it is. */
export function Track({ measure, value, gone, was }: { measure: Measure; value: number; /** 0 to 1; left out for a goal that is over. */ gone?: number; /** Where it was before what is being typed. */ was?: number }) {
  const at = shareOf(measure, value), from = was === undefined ? at : shareOf(measure, was);
  return <span class="goal-track" aria-hidden="true" data-full={at >= 1 ? "" : undefined}>
    <i class="goal-fill" style={{ width: `${at * 100}%` }} />
    {from < at && <i class="goal-more" style={{ insetInlineStart: `${from * 100}%`, width: `${(at - from) * 100}%` }} />}
    {gone !== undefined && gone > 0 && gone < 1 && <i class="goal-time" style={{ insetInlineStart: `${gone * 100}%` }} />}
  </span>;
}
export const SurePill = ({ sure }: { sure: Sure }) => { const s = sureOf(sure); return <Pill kind={s.kind} dot>{s.label}</Pill>; };

/** `from`: the lines that can be tied to it. */
export function SayFields({ g, say, from, onChange, disabled }: { g: Goal; say: Saying; from: { done: Tied[]; blockers: Tied[] }; onChange(next: Saying): void; disabled?: boolean }) {
  const { measure: m } = g, typed = typedAmount(say.value), unit = m.type === "number" ? m.unit : m.type === "percent" ? "percent" : "", over = say.note.trim().length - NOTE_MAX;
  const tie = (field: "lines" | "blockers", words: string, on: boolean) => onChange({ ...say, [field]: on ? [...say[field], words] : say[field].filter(w => w !== words) });
  return <div class="goal-fields">
    {m.type === "done" ? <div class="goal-field"><span class="lbl" aria-hidden="true">Is it done?</span><Segmented kind="choice" label={`Is “${g.title}” done?`} value={(typed ?? 0) >= 1 ? "1" : "0"} onChange={value => onChange({ ...say, value })} items={[{ value: "0", label: "Not done yet" }, { value: "1", label: "Done" }]} /></div>
      : <div class="goal-field goal-number"><Field label={`Where is it now?${unit ? ` (${unit})` : ""}`} type="number" value={say.value} disabled={disabled} onInput={value => onChange({ ...say, value })} error={typed === null ? "Give a number." : undefined} />
        <div class="goal-preview"><Track measure={m} value={typed ?? g.now} was={g.now} /><span class="muted lab-small">It was {bareAmount(m, g.now)}. The goal is {amount(m, m.target)}.</span></div></div>}
    <div class="goal-field"><span class="lbl" aria-hidden="true">Will it be reached in time?</span><Segmented<Sure> kind="choice" label="Will it be reached in time?" value={say.sure} onChange={sure => onChange({ ...say, sure })} items={SURES.map(s => ({ value: s.id, label: s.label }))} /></div>
    <TieLines title="What you finished for it" all={from.done} picked={say.lines} disabled={disabled} onTie={(w, on) => tie("lines", w, on)} />
    <TieLines title="What is in its way" all={from.blockers} picked={say.blockers} disabled={disabled} onTie={(w, on) => tie("blockers", w, on)} />
    <Field label="A few words, if you like" placeholder="What changed, or what it needs next" value={say.note} disabled={disabled} onInput={note => onChange({ ...say, note })} error={over > 0 ? `Shorten it by ${over}.` : undefined} />
  </div>;
}
function TieLines({ title, all, picked, disabled, onTie }: { title: string; all: Tied[]; picked: string[]; disabled?: boolean; onTie(words: string, on: boolean): void }) {
  const [open, setOpen] = useState(false);
  if (!all.length) return null;
  const shown = open || all.length <= LINES_FIRST + 1 ? all : all.filter((t, i) => i < LINES_FIRST || picked.includes(t.words));
  return <fieldset class="goal-field goal-ties"><legend class="lbl">{title}</legend>
    {shown.map(t => <Checkbox key={t.words} size="sm" checked={picked.includes(t.words)} label={<span dir="auto">{t.line}</span>} disabled={disabled} onChange={on => onTie(t.words, on)} />)}
    {shown.length < all.length && <Button size="sm" kind="ghost" class="lab-fold" onClick={() => setOpen(true)}>{`Show ${all.length - shown.length} more`}</Button>}
  </fieldset>;
}

/** The step in the form: every goal on the way, mine first. Only those that were pressed go with the check-in. Several are one row until
 * it is pressed, so that a check-in without them is as short to write as before. */
export function GoalSays({ goals, says, from, onChange, onAdd }: { goals: Goals; says: readonly Saying[]; from: { done: Tied[]; blockers: Tied[] }; onChange(next: Saying[]): void; /** Leads to the page where one is added. */ onAdd(): void }) {
  const [open, setOpen] = useState<string | null>(null), [all, setAll] = useState(false), [unfolded, setUnfolded] = useState(false), root = useRef<HTMLElement>(null), { focusOn } = useFocusNext(root);
  const { current } = goals;
  if (!goals.ready || !goals.canWrite || !current.length) return null;
  const said = (id: string) => says.find(s => s.goal === id), shown = all || current.length <= FIRST + 1 ? current : current.filter((g, i) => i < FIRST || said(g.id));
  if (current.length > 1 && !unfolded && !says.some(x => current.some(g => g.id === x.goal))) return <section ref={root} class="goal-says" aria-label="Goals">
    <div class="goal-say"><button type="button" class="goal-say-head" aria-expanded={false} onClick={() => { setUnfolded(true); focusOn(".goal-say-head", true); }}>
      <span class="goal-dot" aria-hidden="true"><Glyph of={target} size={15} /></span>
      <span class="goal-say-words"><span class="goal-say-title">Goals</span><span class="muted lab-small">{`${current.length} on the way. Say how one moved, if you like.`}</span></span>
      <Icon name="down" size={14} /></button></div></section>;
  const drop = (id: string) => { onChange(says.filter(s => s.goal !== id)); setOpen(null); focusOn(`[data-goal="${id}"] .goal-say-head`, true); };
  return <section ref={root} class="goal-says" aria-label="Goals">
    <div class="goal-says-head"><span class="lbl">Goals</span><LinkButton tone="muted" onClick={onAdd}>See all</LinkButton></div>
    <ul>{shown.map(g => {
      const s = said(g.id), value = s && typedAmount(s.value), isOpen = !!s && open === g.id, sum = s && value !== null && value !== undefined ? `${movedWords(g.measure, g.now, value)}. ${sureOf(s.sure).label}` : "";
      return <li key={g.id} data-goal={g.id} class="goal-say" data-on={s ? "" : undefined}>
        <button type="button" class="goal-say-head" aria-expanded={isOpen} onClick={() => {
          if (isOpen) { setOpen(null); return; }
          if (!s) onChange([...says, newSaying(g)]);
          setOpen(g.id); focusOn(`[data-goal="${g.id}"] .goal-fields :is(input, button)`, true);
        }}>
          <span class="goal-dot" aria-hidden="true">{s ? <Icon name="check" size={12} /> : <Glyph of={target} size={15} />}</span>
          <span class="goal-say-words"><span class="goal-say-title" dir="auto">{shortTitle(g.title)}</span><span class="muted lab-small">{sum || nowWords(g)}</span></span>
          <span class="goal-say-do" aria-hidden="true">{isOpen ? "Close" : s ? "Change" : "Say how it moved"}</span>
        </button>
        {!s && g.measure.type !== "done" && <Track measure={g.measure} value={g.now} />}
        {isOpen && s && <div class="mini-settle-sm goal-say-body"><SayFields g={g} say={s} from={from} onChange={next => onChange(says.map(x => x.goal === g.id ? next : x))} />
          <div class="actions"><LinkButton tone="muted" onClick={() => drop(g.id)}>Leave this goal out</LinkButton></div></div>}
      </li>;
    })}</ul>
    {shown.length < current.length && <Button size="sm" kind="ghost" class="lab-fold" onClick={() => setAll(true)}>{`Show ${current.length - shown.length} more ${current.length - shown.length === 1 ? "goal" : "goals"}`}</Button>}
  </section>;
}

/** Under a check-in: the goals it said something of. One press opens the goal. */
export function EntryGoals({ u, goals, onOpen }: { u: Update; goals: Goals; onOpen(goal: string): void }) {
  const list = goals.ready ? goals.of(u.id) : [];
  if (!list.length) return null;
  return <ul class="goal-chips" aria-label="Goals in this check-in">{list.map(({ goal: g, said: s }) => <li key={s.entry}><button type="button" class="goal-chip" title="Open this goal" onClick={() => onOpen(g.id)}>
    <Glyph of={target} size={15} /><span class="goal-chip-title" dir="auto">{shortTitle(g.title, 60)}</span><span class="goal-chip-moved">{movedWords(g.measure, s.before, s.value)}</span><span class="goal-sure" data-sure={s.sure}><span class="sr-only">, </span>{sureOf(s.sure).label}</span>
  </button></li>)}</ul>;
}
