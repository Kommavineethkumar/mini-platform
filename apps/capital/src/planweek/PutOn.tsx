// "Put on…": a day, a time and how many hours, chosen from lists instead of by dragging. For touch, a narrow pane and anyone who would
// rather read what each choice does. For an hour of the plan it moves it, or takes it off.
import { useEffect, useRef, useState } from "preact/hooks";
import { clockWord, dayInWords, dayWord } from "../planTimes";
import { HOUR, toTime } from "../dayTime";
import { hoursWord } from "../usual/model";
import { type Around, type Fullness, freeShort, type Held, heldName, type Landing, landing, placesFrom } from "./planWeekModel";

const FIRST = "";
interface Choice { value: string; words: string; to: Landing }

export function PutOn({ what, left, days, span, around, today, saving, onPut, onCancel, onRemove, back, clash = "" }: {
  what: Held; /** How many hours of the item have no day. */ left: number; days: { date: string; full: Fullness }[]; span: { from: number; to: number }; around: Around; today: string; saving: boolean;
  onPut: (to: Landing, count: number) => void; onCancel: () => void; /** Takes an hour off the plan; `back` when it goes back to the backlog. */ onRemove?: () => void; back?: boolean; /** What the hour runs into where it is now. */ clash?: string;
}) {
  const form = useRef<HTMLFormElement>(null), hour = "hour" in what ? what.hour : null, open = days.filter(d => d.date >= today);
  const [date, setDate] = useState(() => (hour && String(hour.date) >= today ? String(hour.date) : (open.find(d => d.full.free > 0) ?? open[0])?.date ?? today));
  const [time, setTime] = useState(FIRST), [count, setCount] = useState(1);
  useEffect(() => { form.current?.querySelector<HTMLElement>("select")?.focus(); }, []);
  // Every hour of the day, each saying what it does: free, in the place of another, or over something that stays.
  const choices: Choice[] = [];
  for (let m = span.from; m < span.to; m += HOUR) {
    const l = landing(what, date, m, around);
    if (!l) continue;
    const at = toTime(m);
    choices.push(l.swap ? { value: at, words: `${clockWord(l.startTime)}, changes places with “${String(l.swap.intention)}”`, to: l } : l.after ? { value: at, words: `${clockWord(at)}, over ${l.after}`, to: { date, startTime: at } } : { value: at, words: clockWord(at), to: l });
  }
  const first = landing(what, date, null, around) ?? choices.find(c => !c.to.swap && c.words === clockWord(c.value))?.to ?? null, picked = time === FIRST ? first : choices.find(c => c.value === time)?.to ?? null;
  const places = picked && count > 1 ? placesFrom(picked, count, around) : picked ? [picked] : [];
  return <form ref={form} class="pw-form" aria-label={`${hour ? "Move" : "Put on a day"}: ${heldName(what)}`} onSubmit={e => { e.preventDefault(); if (picked && !saving) onPut(picked, count); }}>
    {hour && <strong class="pw-fname">{heldName(what)}</strong>}
    {hour && <p class="quiet">Now {dayInWords(String(hour.date), today)} at {clockWord(hour.startTime)}{clash && <span class="pw-nclash">Clashes with {clash}</span>}</p>}
    <label>Day<select value={date} onChange={e => { setDate(e.currentTarget.value); setTime(FIRST); }}>{open.map(d => <option key={d.date} value={d.date}>{dayWord(d.date, today)} · {freeShort(d.full)}</option>)}</select></label>
    <label>Time<select value={time} onChange={e => setTime(e.currentTarget.value)}><option value={FIRST}>{first ? `First free hour, ${clockWord(first.startTime)}` : "No free hour"}</option>{choices.map(c => <option key={c.value} value={c.value}>{c.words}</option>)}</select></label>
    {!hour && left > 1 && <label>How many hours<select value={count} onChange={e => setCount(Number(e.currentTarget.value))}>{Array.from({ length: Math.min(left, 12) }, (_, i) => <option key={i} value={i + 1}>{i + 1 === left ? `All ${left}` : i + 1}</option>)}</select></label>}
    {count > 1 && picked && <output class="pw-where">{places.map(p => clockWord(p.startTime)).join(", ")}{places.length < count ? `. This day has room for ${hoursWord(places.length)}, and the rest stays on the backlog.` : ""}</output>}
    <div class="form-acts"><button type="submit" class="primary" disabled={!picked || saving}>{hour ? "Move" : "Put it there"}</button><button type="button" onClick={onCancel}>Cancel</button>
      {onRemove && <button type="button" class="pw-off" disabled={saving} onClick={onRemove}>{back ? "Back to the backlog" : "Take off the plan"}</button>}</div>
  </form>;
}
