// How often an invoice comes, from when and until when: the same fields when an invoice is made to repeat and when one that
// repeats is written or changed.
import { Checkbox, DateField, NumberField, Select } from "@mini/kit";
import { isDay, shortDay } from "./days";
import { coming, dateAt, dayIn, dueNow, EVERY_MAX, from, isLastDay, type Repeat, rhythmText, type Rhythm, type Unit, UNITS } from "./repeat";
import type { RepeatInput, RepeatOut } from "./repeatActions";
import { MONTH_END } from "./words";

export type Ends = "never" | "on" | "after";
export interface RhythmText { every: number | null; unit: Unit; first: string; lastDay: boolean; ends: Ends; endOn: string; endAfter: number | null; dueDays: number | null; /** In place of the days. */ monthEnd: boolean }
/** What is sent of the days to pay in. */
export const dueIn = (t: Pick<RhythmText, "dueDays" | "monthEnd">): Pick<RepeatInput, "dueDays" | "dueEndOfNextMonth"> => (t.monthEnd ? { dueEndOfNextMonth: true } : { dueDays: t.dueDays ?? 0 });

export const rhythmOf = (t: RhythmText, day = dayIn(t.first)): Rhythm => ({ every: t.every ?? 1, unit: t.unit, first: t.first, day: t.lastDay && t.unit !== "week" ? 31 : day });
const NONE = { client: { name: "", address: "", taxNumber: "" }, currency: "EUR", lines: [], taxes: [], inclusive: false, note: "" };
/** As one that has made nothing yet, to look at its dates. */
export const asRepeat = (r: Rhythm, more: Partial<Repeat> = {}): Repeat => ({ v: 1, id: "", ...r, at: 0, dueDays: 0, period: "begins", made: [], template: NONE, rev: 0, ...more });
/** The first date after an invoice of `date` that is not over yet: what a repeating invoice made from it starts with. */
export function startAfter(date: string, every: number, unit: Unit, today: string): string {
  const r = from(asRepeat({ every, unit, first: date, day: dayIn(date) }, { at: 1 }), today);
  return dateAt(r, r.at) ?? date;
}

/** The date that one that ended goes on with: its first from today on that has no invoice yet. */
export function restartOf(of: Pick<RepeatOut, "every" | "unit" | "first" | "day" | "made">, today: string): string {
  const { every, unit, first, day } = of, r = from(asRepeat({ every, unit, first, day }, { made: of.made.map(({ on, id }) => ({ on, id })) }), today);
  return dateAt(r, r.at) ?? today;
}

/** What is wrong with it, and at which field, or null. */
export function wrongIn(t: RhythmText): { at: string; text: string } | null {
  if (t.every === null || t.every < 1 || t.every > EVERY_MAX) return { at: "every", text: `Type a number from 1 to ${EVERY_MAX}.` };
  if (!isDay(t.first)) return { at: "first", text: "Choose a day." };
  if (t.ends === "on" && !isDay(t.endOn)) return { at: "endOn", text: "Choose the last day." };
  if (t.ends === "on" && t.endOn < t.first) return { at: "endOn", text: "Choose a day after the first date." };
  if (t.ends === "after" && !t.endAfter) return { at: "endAfter", text: "Type how many invoices." };
  if (!t.monthEnd && (t.dueDays === null || t.dueDays < 0)) return { at: "dueDays", text: "Type a number of days, or 0 for the same day." };
  return null;
}
export const endsIn = (t: RhythmText): Pick<RepeatInput, "endOn" | "endAfter"> => (t.ends === "on" ? { endOn: t.endOn } : t.ends === "after" ? { endAfter: t.endAfter } : { endOn: null, endAfter: null });

export function RhythmFields({ value: t, onChange, today, day, firstLabel, wrong, made = 0, isNew }: { value: RhythmText; onChange: (change: Partial<RhythmText>) => void; today: string; /** The day of the month it is counted from, where the date shown is a shorter month's. */ day?: number; firstLabel: string; wrong: { at: string; text: string } | null; /** How many it made already. */ made?: number; /** Its drafts up to today are made as it is saved. */ isNew?: boolean }) {
  const err = (at: string): string | undefined => (wrong?.at === at ? wrong.text : undefined), many = (t.every ?? 1) > 1;
  const ok = !wrongIn(t), r = ok ? asRepeat(rhythmOf(t, day), { ...(t.ends === "on" ? { endOn: t.endOn } : {}), ...(t.ends === "after" && t.endAfter ? { endAfter: Math.max(1, t.endAfter - made) } : {}) }) : null, dates = r ? coming(r, 4) : [];
  const atOnce = r && isNew ? dueNow(r, today).length : 0, soon = atOnce > 1 ? ` The first ${atOnce} drafts are made now.` : atOnce ? " The first draft is made now." : "";
  const list = dates.slice(0, 3).map((d) => shortDay(d, today)).join(", ");
  return (
    <div class="fields rhythm">
      <div class="often">
        <NumberField label="Every" value={t.every} min={1} max={EVERY_MAX} steppers onInput={(every) => onChange({ every })} error={err("every")} />
        <Select ariaLabel="Weeks, months, quarters or years" value={t.unit} onChange={(unit) => onChange({ unit })} options={UNITS.map((u) => ({ value: u, label: many ? `${u}s` : u }))} />
      </div>
      <DateField label={firstLabel} value={t.first} onInput={(first) => onChange({ first, ...(isDay(first) && isLastDay(first) ? {} : { lastDay: false }) })} error={err("first")} />
      {t.unit !== "week" && isDay(t.first) && isLastDay(t.first) && (day ?? dayIn(t.first)) < 31 && <Checkbox checked={t.lastDay} onChange={(lastDay) => onChange({ lastDay })} label="Always on the last day of the month" />}
      <div class="pair">
        <Select label="Ends" value={t.ends} onChange={(ends) => onChange({ ends })} options={[{ value: "never", label: "Never" }, { value: "on", label: "On a day" }, { value: "after", label: "After a number of invoices" }]} />
        {t.ends === "on" && <DateField label="Last day" value={t.endOn} min={isDay(t.first) ? t.first : undefined} onInput={(endOn) => onChange({ endOn })} error={err("endOn")} />}
        {t.ends === "after" && <NumberField label="How many" unit="invoices" value={t.endAfter} min={Math.max(1, made + 1)} max={999} onInput={(endAfter) => onChange({ endAfter })} error={err("endAfter")} hint={made ? `${made} made so far` : undefined} />}
      </div>
      {!t.monthEnd && <NumberField label="Due after" unit="days" value={t.dueDays} min={0} max={365} onInput={(dueDays) => onChange({ dueDays })} error={err("dueDays")} />}
      <Checkbox checked={t.monthEnd} onChange={(monthEnd) => onChange({ monthEnd })} label={MONTH_END} />
      <p class="plain muted" role="status">{r && <><b>{rhythmText(r)}</b>{`: ${list}${dates.length > 3 ? " and so on" : ""}.${soon}`}</>}</p>
    </div>
  );
}
