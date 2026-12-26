// When the person is paid: how often and on which day, with the next days said back so a mistake shows at once. An amount to set aside
// is for those who want it, under "More details".
import { BusyButton, Button, Checkbox, DateField, Dialog, Disclosure, ErrorNote, Field, LinkButton, Select } from "@mini/kit";
import { homeWeek } from "@mini/types/region";
import { currencyOf } from "@mini/types/currencies";
import { readMoney, toDecimal } from "@mini/sdk/money";
import { useState } from "preact/hooks";
import { typedAmount, useMoney } from "./amounts";
import { addDays, isDay } from "./days";
import { type Every, inWeeks, LAST, nextPayday, ordinal, type Payday, type PaydayInput, type PaydaySaid, paydayText } from "./payday";
import { explain } from "./useBills";

const OFTEN: { value: Every; label: string }[] = [
  { value: "month", label: "Every month" }, { value: "twice a month", label: "Twice a month" }, { value: "week", label: "Every week" }, { value: "2 weeks", label: "Every 2 weeks" }, { value: "4 weeks", label: "Every 4 weeks" },
];
const DAYS = [...Array.from({ length: LAST - 1 }, (_, i) => ({ value: String(i + 1), label: ordinal(i + 1) })), { value: String(LAST), label: "The last day" }];
/** One choice for people, a day and a rule in what is kept. */
const WORKING = "working", MONTH_DAYS = [...DAYS, { value: WORKING, label: "The last working day" }];

export function PaydayDialog({ was, today, onSave, onRemove, onClose }: { was?: PaydaySaid; today: string; onSave: (next: PaydayInput) => Promise<void>; onRemove: () => Promise<void>; onClose: () => void }) {
  const m = useMoney(), weekend = homeWeek().off, wasAside = was?.setAside ? typedAmount(m, was.setAside) : "";
  const [every, setEvery] = useState<Every>(was?.every ?? "month");
  const [day, setDay] = useState(!was?.day ? "1" : was.every === "month" && was.day === LAST && was.workingDayBefore ? WORKING : String(was.day)), [second, setSecond] = useState(String(was?.secondDay ?? 15));
  const [from, setFrom] = useState(was?.from ?? ""), [before, setBefore] = useState(was?.workingDayBefore ?? false);
  const [aside, setAside] = useState(wasAside);
  const [wrong, setWrong] = useState<{ at?: "second" | "from" | "aside"; text: string } | null>(null), [busy, setBusy] = useState(false);
  const put = <T,>(set: (v: T) => void) => (v: T) => { setWrong(null); set(v); };
  const weeks = inWeeks(every), twice = every === "twice a month", first = day === WORKING && twice ? String(LAST) : day, last = first === WORKING;
  const moved = before || last, days = weeks ? { from } : { day: last ? LAST : Number(first), ...(twice ? { secondDay: Number(second) } : {}) };
  // What they said once about their days off holds until they say something else.
  const off = was?.weekend ?? (weekend.length < 7 ? weekend : [6, 7]);
  const ready = weeks ? isDay(from) : !twice || first !== second;
  const plan: Payday = { every, ...days, before: moved, weekend: off }, next = ready ? nextPayday(plan, addDays(today, -1)) : "";
  const says = next && `${next === today ? "Today" : `Next on ${paydayText(next)}`}, then on ${paydayText(nextPayday(plan, next))}.`;
  async function run(work: () => Promise<void>) {
    if (busy) return;
    setBusy(true); setWrong(null);
    try { await work(); } catch (e) { setWrong({ text: explain(e) }); setBusy(false); }
  }
  function save() {
    const read = aside === wasAside || !aside.trim() ? null : readMoney(aside, m.cash);
    if (weeks && !isDay(from)) { setWrong({ at: "from", text: "Choose a day you are paid." }); return; }
    if (!ready) { setWrong({ at: "second", text: "Choose two different days." }); return; }
    if (read && "help" in read) { setWrong({ at: "aside", text: read.help }); return; }
    void run(() => onSave({ every, ...days, workingDayBefore: moved, weekend: off, ...(read ? { setAside: toDecimal(read.minor, m.cash) } : !aside.trim() ? { setAside: null } : {}) }));
  }
  return (
    <Dialog title="When you are paid" width={420} typed={[every, day, second, from, before, aside]} onClose={onClose} sub="Bills then says what is due before that day. Only you see it."
      footer={<><Button onClick={onClose}>Cancel</Button><BusyButton kind="primary" busy={busy} busyLabel="Saving…" onClick={save}>{was ? "Save changes" : "Save"}</BusyButton></>}>
      <form class="bi-form" onSubmit={(e) => { e.preventDefault(); save(); }}>
        <Select label="How often" value={every} onChange={put(setEvery)} options={OFTEN} />
        <div class="bi-field">
          {weeks ? <DateField label="A day you are paid" value={from} onInput={put(setFrom)} error={wrong?.at === "from" ? wrong.text : undefined} hint="The next one, or any other." />
            : twice ? <div class="bi-pair"><Select label="First day" value={first} onChange={put(setDay)} options={DAYS} /><Select label="Second day" value={second} onChange={put(setSecond)} options={DAYS} invalid={wrong?.at === "second"} hint={wrong?.at === "second" ? wrong.text : undefined} /></div>
            : <Select label="Day of the month" value={day} onChange={put(setDay)} options={MONTH_DAYS} hint={Number(day) > 28 ? "In a shorter month, its last day." : undefined} />}
          {!last && <Checkbox checked={before} onChange={put(setBefore)} label="On a weekend, I am paid the working day before" />}
        </div>
        <p class="hint" role="status">{says}</p>
        <Disclosure title="More details" defaultOpen={!!wasAside}>
          <Field label={`What you set aside for bills each payday (${currencyOf(m.cash.code).symbol})`} value={aside} onInput={put(setAside)} error={wrong?.at === "aside" ? wrong.text : undefined} hint="If you want to see what is left or short. Bills moves no money." />
        </Disclosure>
        {was && <LinkButton size="inline" onClick={() => void run(onRemove)}>Remove when you are paid</LinkButton>}
        <ErrorNote error={wrong && !wrong.at ? wrong.text : ""} />
        <button type="submit" hidden>Save</button>
      </form>
    </Dialog>
  );
}
