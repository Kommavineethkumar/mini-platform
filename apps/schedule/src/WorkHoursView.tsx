// "Working hours" (workHours.ts): the small dialog that sets them, and the way the rest of Schedule reads them (`useHours`).
// They are saved in Schedule's own settings, so they hold in every workspace and reach the worker and other open windows.
import { createContext, type ComponentChildren } from "preact";
import { useContext, useId, useRef, useState } from "preact/hooks";
import { mini } from "@mini/sdk";
import { Button, Checkbox, Dialog, Field } from "@mini/kit";
import { DAY_MINUTES, type WeekStart } from "./model";
import { HOURS_KEY, USUAL, clockOf, dayName, hoursOf, hoursProblem, hoursSentence, isOwn, offParts, sameHours, toKeep, type DayHours, type Part, type WorkHours } from "./workHours";
import "./workHours.css";

const Hours = createContext<WorkHours>(USUAL);
/** The person's working hours, anywhere below the app's own page. */
export const useHours = (): WorkHours => useContext(Hours);
export const HoursProvider = Hours.Provider;

export interface Working {
  hours: WorkHours;
  /** The settings changed, here or in another window. */
  follow: (settings: unknown) => void;
  choose: () => void;
  dialog: ComponentChildren;
}

export function useWorkHours(weekStart: WeekStart, hour12: boolean): Working {
  const [hours, setHours] = useState<WorkHours>(() => { try { return hoursOf(mini.settings); } catch { return USUAL; /* not hosted yet */ } });
  const [choosing, setChoosing] = useState(false);
  // The same hours stay the same object, so that nothing is worked out again for another setting that changed.
  const take = (next: WorkHours) => setHours((was) => (isOwn(was) === isOwn(next) && sameHours(was, next) ? was : next));
  return {
    hours, follow: (s) => take(hoursOf(s)), choose: () => setChoosing(true),
    dialog: choosing && <HoursDialog hours={hours} weekStart={weekStart} hour12={hour12} onClose={() => setChoosing(false)}
      onSave={async (next) => { const kept = { [HOURS_KEY]: toKeep(next) }; await mini.updateSettings(kept); take(hoursOf(kept)); setChoosing(false); }} />,
  };
}

/** The time outside working hours, shaded in a day's column. Nobody who has not set their hours sees any. */
export function OffHours({ day, px }: { day: number; px: (minutes: number) => number }) {
  const hours = useHours();
  if (!isOwn(hours)) return null;
  return <>{offParts(hours, day).map((p) => <div key={p.from} class="off-hours" aria-hidden="true" style={{ top: px(p.from), height: px(p.to - p.from) }} />)}</>;
}

// ------------------------------------------------------------------ the dialog

/** A time as its field holds it, so that one half typed is not lost. */
interface Typed { from: string; to: string }
const two = (n: number) => String(n).padStart(2, "0");
const typedOf = (p: Part): Typed => ({ from: timeOf(p.from), to: timeOf(p.to) });
const timeOf = (m: number): string => `${two(Math.floor(m / 60) % 24)}:${two(m % 60)}`;
/** As minutes; an end at midnight is the end of the day. Null while a time is not whole. */
function partOf(t: Typed): Part | null {
  const read = (s: string): number | null => { const m = /^(\d{2}):(\d{2})/.exec(s); return m ? Number(m[1]) * 60 + Number(m[2]) : null; };
  const from = read(t.from), to = read(t.to);
  return from === null || to === null ? null : { from, to: to === 0 ? DAY_MINUTES : to };
}
interface TypedDay extends Typed { on: boolean }
const REST: Typed = { from: "12:00", to: "13:00" };

function Times({ name, value, onInput, shown, wrong }: { name: string; value: Typed; onInput: (patch: Partial<Typed>) => void; /** With a label over each. */ shown?: boolean; wrong?: string | undefined }) {
  const label = (words: string) => (shown ? { label: words } : { ariaLabel: `${name}, ${words.toLowerCase()}` });
  return (
    <span class="hours-times">
      <Field {...label("Starts")} type="time" value={value.from} onInput={(from) => onInput({ from })} invalid={!!wrong} describedBy={wrong} />
      <span class="hours-to" aria-hidden="true">to</span>
      <Field {...label("Ends")} type="time" value={value.to} onInput={(to) => onInput({ to })} invalid={!!wrong} describedBy={wrong} />
    </span>
  );
}

function HoursDialog({ hours, weekStart, hour12, onSave, onClose }: { hours: WorkHours; weekStart: WeekStart; hour12: boolean; onSave: (h: WorkHours) => Promise<void>; onClose: () => void }) {
  const typed = (h: WorkHours): TypedDay[] => h.days.map((d) => ({ on: d.on, ...typedOf(d) }));
  const alike = (h: WorkHours): boolean => { const on = h.days.filter((d) => d.on); return on.every((d) => d.from === on[0]?.from && d.to === on[0]?.to); };
  const [days, setDays] = useState(() => typed(hours));
  const [same, setSame] = useState(() => alike(hours));
  const [rest, setRest] = useState<Typed | null>(() => hours.rest && typedOf(hours.rest));
  const [saving, setSaving] = useState(false);
  const [failed, setFailed] = useState(false);
  const busy = useRef(false);
  const [problemId, strip] = [useId(), useId()];
  const order = Array.from({ length: 7 }, (_, i) => (i + weekStart) % 7);
  /** What "Same for all days" shows and sets: the first working day's. */
  const first = order.map((d) => days[d]).find((d) => d?.on) ?? days[1];
  const together: Typed = { from: first?.from ?? "", to: first?.to ?? "" };

  const parts = days.map((d) => ({ on: d.on, part: partOf(d) }));
  const restPart = rest && partOf(rest);
  const read: WorkHours = { days: parts.map((d): DayHours => ({ on: d.on, ...(d.part ?? { from: 0, to: 0 }) })), rest: restPart };
  const problem = parts.some((d) => d.on && !d.part) || (rest && !restPart) ? "Fill in every start and end." : hoursProblem(read);
  // A day off whose kept times are not whole, or the wrong way round, cannot spoil the rest: it takes the usual ones.
  const ready: WorkHours = { ...read, days: read.days.map((d, i) => (d.to > d.from ? d : { ...USUAL.days[i], from: 8 * 60, to: 18 * 60, on: false })) };

  /** Only the fields that are wrong are marked, and they are described by the line that says why. */
  const marked = (t: Typed, also = false): string | undefined => { const p = partOf(t); return problem && (also || !p || p.to <= p.from) ? problemId : undefined; };
  // Every day by itself is right, so what is wrong is where the break lies.
  const restMisplaced = parts.some((d) => d.on) && parts.every((d) => !d.on || (d.part !== null && d.part.to > d.part.from));

  const change = (next: TypedDay[]) => { setFailed(false); setDays(next); };
  const setDay = (day: number, patch: Partial<TypedDay>) => change(days.map((d, i) => (i === day ? { ...d, ...patch } : d)));
  const setAll = (patch: Partial<Typed>) => change(days.map((d) => ({ ...d, ...together, ...patch })));
  const usual = () => { change(typed(USUAL)); setSame(true); setRest(null); };
  const save = async () => {
    if (busy.current || problem) return;
    busy.current = true; setSaving(true); setFailed(false);
    try { await onSave(ready); } catch { setFailed(true); setSaving(false); }
    busy.current = false;
  };

  const dayButton = (d: number) => {
    const day = parts[d];
    if (!day) return null;
    const { on, part } = day;
    const works = on && part !== null && part.to > part.from;
    const cut = works && restPart && restPart.to > restPart.from ? { from: Math.max(restPart.from, part.from), to: Math.min(restPart.to, part.to) } : null;
    const at = (p: Part) => ({ top: `${(p.from / DAY_MINUTES) * 100}%`, height: `${((p.to - p.from) / DAY_MINUTES) * 100}%` });
    const said = works ? `${clockOf(part.from, hour12)} to ${clockOf(part.to, hour12)}` : on ? "no time yet" : "off";
    return (
      <button key={d} type="button" class="hours-day" aria-pressed={on} aria-label={`${dayName(d)}, ${said}`} title={on ? "Press to make it a day off" : "Press to make it a working day"}
        onClick={() => setDay(d, on ? { on: false } : { on: true, ...(same ? together : {}) })}>
        <span class="hours-name">{dayName(d, "short")}</span>
        <span class="hours-track" aria-hidden="true">
          {works && <span class="hours-fill" style={at(part)} />}
          {cut && cut.to > cut.from && <span class="hours-cut" style={at(cut)} />}
        </span>
        <span class="hours-said" aria-hidden="true">{works ? <><span>{clockOf(part.from, hour12)}</span><span>{clockOf(part.to, hour12)}</span></> : on ? "–" : "Off"}</span>
      </button>
    );
  };

  return (
    <Dialog title="Working hours" sub="Open times and free time in Mini go by these, in every workspace. Kept on this device, and nobody else sees them." width={480} onClose={onClose}
      footer={<>
        {!sameHours(ready, USUAL) && <Button kind="ghost" disabled={saving} onClick={usual}>Use the usual hours</Button>}
        <span class="grow" />
        <Button onClick={onClose}>Cancel</Button>
        <Button kind="primary" disabled={!!problem || saving} onClick={() => void save()}>{saving ? "Saving…" : "Save"}</Button>
      </>}
    >
      <div class="hours-form">
        <div class="hours-block">
          <h3 class="lbl" id={strip}>Days you work</h3>
          <fieldset class="hours-week" aria-labelledby={strip}>{order.map(dayButton)}</fieldset>
          <p class={`hours-sum${problem || failed ? " wrong" : ""}`} id={problemId} role="status">
            {problem ?? (failed ? "Your hours could not be saved. Try again." : hoursSentence(ready, hour12))}
          </p>
        </div>
        <div class="hours-block">
          <Checkbox checked={same} onChange={(v) => { setSame(v); if (v) setAll({}); }} label="Same for all days" />
          {same ? <Times name="Working hours" shown value={together} onInput={setAll} wrong={marked(together)} />
            : <ul class="hours-rows">
                {order.filter((d) => days[d]?.on).map((d) => {
                  const t = days[d];
                  return t && <li key={d}><span class="hours-row-name">{dayName(d)}</span><Times name={dayName(d)} value={t} onInput={(patch) => setDay(d, patch)} wrong={marked(t)} /></li>;
                })}
              </ul>}
        </div>
        <div class="hours-block">
          <Checkbox checked={rest !== null} onChange={(v) => { setFailed(false); setRest(v ? REST : null); }} label="Keep a break free" sub="Such as lunch. No time in it is offered or counted as free." />
          {rest && <Times name="Break" shown value={rest} onInput={(patch) => { setFailed(false); setRest({ ...rest, ...patch }); }} wrong={marked(rest, restMisplaced)} />}
        </div>
      </div>
    </Dialog>
  );
}
