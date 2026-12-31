// Days off: the ones that are planned, and a form for new ones or a change. For all habits or a few of them.
import { mini } from "@mini/sdk";
import { BusyButton, Button, Chip, ChipGroup, DateField, Dialog, Disclosure, ErrorNote, Field, ListRow, Radio, Skeleton } from "@mini/kit";
import { useEffect, useRef, useState } from "preact/hooks";
import { type HabitView, NAME_MAX } from "./core";
import { dateText, parseDate, weekdayOf } from "./days";
import { AHEAD_MAX, BACK_MAX, type DaysOffView } from "./daysOff";
import type { Undo } from "./edits";
import { explain } from "./useHabits";
import type { Actions } from "./worker";

const actions = mini.typed<Actions>();
/** What is being planned: new days off, with what is known of them, or the ones that are changed. */
export type Planning = { from?: string } | DaysOffView;
const isView = (p: Planning): p is DaysOffView => "id" in p;

/** The stretches people ask for most, from today on. */
export function shortcuts(today: number): { label: string; from: number; to: number }[] {
  const saturday = today + ((5 - weekdayOf(today) + 7) % 7), sunday = weekdayOf(today) === 6 ? today : saturday + 1;
  return [
    { label: "Today", from: today, to: today }, { label: "Tomorrow", from: today + 1, to: today + 1 },
    { label: "This weekend", from: weekdayOf(today) === 6 ? today : saturday, to: sunday }, { label: "The next 7 days", from: today, to: today + 6 },
  ];
}

export function DaysOffDialog({ habits, today, plan, onSet, onRemove, onClose }: { habits: readonly HabitView[]; today: number; /** Opens on the form, for new ones or for these. */ plan?: Planning; onSet: (d: DaysOffView, undo: Undo | null, isNew: boolean) => void | Promise<void>; onRemove: (text: string, undo: Undo | null) => void | Promise<void>; onClose: () => void }) {
  const [form, setForm] = useState<Planning | null>(plan ?? null), [list, setList] = useState<{ daysOff: DaysOffView[]; past: DaysOffView[] } | null>(null), [error, setError] = useState("");
  const load = (first = false) => actions.call("habits.daysoff.list.v1", {}).then((r) => { setList(r); if (first && !r.daysOff.length && !r.past.length) setForm((f) => f ?? {}); }, (e) => setError(explain(e)));
  useEffect(() => { if (!plan) void load(true); }, []);
  if (form) return <DaysOffForm habits={habits} today={today} was={form} onClose={() => { if (plan || !list?.daysOff.length && !list?.past.length) onClose(); else setForm(null); }} onSet={onSet} />;
  async function remove(d: DaysOffView) {
    setError("");
    try { const { text, undo } = await actions.call("habits.daysoff.remove.v1", { id: d.id }); await onRemove(text, undo); await load(); } catch (e) { setError(explain(e)); }
  }
  const row = (d: DaysOffView) => (
    <ListRow key={d.id} size="lg" wrap title={d.text.slice(0, d.text.lastIndexOf(", for "))} sub={`${d.days} ${d.days === 1 ? "day" : "days"}, ${d.text.slice(d.text.lastIndexOf(", for ") + 2)}`} meta={d.when === "now" ? <Chip tone="ok" size="sm">Now</Chip> : undefined}
      actions={<><Button size="sm" kind="ghost" label={`Change ${d.text}`} onClick={() => setForm(d)}>Change</Button><Button size="sm" kind="ghost" label={`Remove ${d.text}`} onClick={() => void remove(d)}>Remove</Button></>} />
  );
  return (
    <Dialog title="Days off" sub="Nothing is asked on these days, and every run stays as it is." width={480} onClose={onClose}
      footer={<><Button onClick={onClose}>Close</Button><Button kind="primary" icon="plus" onClick={() => setForm({})}>Plan days off</Button></>}>
      <div class="deleted">
        {!list && !error && <Skeleton height={34} />}
        {list && !list.daysOff.length && <p class="muted">None are planned.</p>}
        {list?.daysOff.map(row)}
        {!!list?.past.length && <Disclosure title={`Before (${list.past.length})`}>{list.past.map(row)}</Disclosure>}
      </div>
      <ErrorNote error={error} />
    </Dialog>
  );
}

function DaysOffForm({ habits, today, was, onSet, onClose }: { habits: readonly HabitView[]; today: number; was: Planning; onSet: (d: DaysOffView, undo: Undo | null, isNew: boolean) => void | Promise<void>; onClose: () => void }) {
  const old = isView(was) ? was : undefined, start = was.from ?? dateText(today + 1);
  const [from, setFrom] = useState(start), [to, setTo] = useState(old?.to ?? start), [name, setName] = useState(old?.name ?? "");
  const [some, setSome] = useState(old ? !old.all : false), [chosen, setChosen] = useState<string[]>(old && !old.all ? old.habits.map((h) => h.id) : []);
  const [busy, setBusy] = useState(false), [error, setError] = useState(""), [wrong, setWrong] = useState<{ at: "from" | "to"; text: string } | null>(null), form = useRef<HTMLFormElement>(null);
  // The day that is wrong has the keyboard and its words, until something is changed.
  useEffect(() => { if (wrong) form.current?.querySelector<HTMLElement>('[aria-invalid="true"]')?.focus(); }, [wrong]);
  useEffect(() => setWrong(null), [from, to]);
  const err = (at: "from" | "to") => (wrong?.at === at ? wrong.text : undefined);
  const first = parseDate(from), last = parseDate(to), days = first !== null && last !== null && last >= first ? last - first + 1 : 0;
  /** The last day never stays before the first one. */
  const begin = (v: string) => { setFrom(v); setError(""); const a = parseDate(v), b = parseDate(to); if (a !== null && (b === null || b < a)) setTo(v); };
  async function save() {
    if (busy) return;
    if (first === null) { setWrong({ at: "from", text: "Choose the first day off." }); return; }
    if (last === null || last < first) { setWrong({ at: "to", text: "Choose a last day off that is not before the first one." }); return; }
    if (some && !chosen.length) { setError("Choose at least one habit, or all of them."); return; }
    setBusy(true); setError("");
    try { const { daysOff, undo } = await actions.call("habits.daysoff.set.v1", { ...(old ? { id: old.id } : {}), from, to, name, habits: some ? chosen : [] }); await onSet(daysOff, undo, !old); } catch (e) { setError(explain(e)); setBusy(false); }
  }
  const flip = (id: string) => { setError(""); setChosen((c) => (c.includes(id) ? c.filter((x) => x !== id) : [...c, id])); };
  return (
    <Dialog title={old ? "Change days off" : "Plan days off"} sub="Nothing is asked on these days, and every run stays as it is." width={440} typed={[from, to, name, some, chosen]} onClose={onClose}
      footer={<><Button onClick={onClose}>Cancel</Button><BusyButton kind="primary" busy={busy} busyLabel="Saving…" onClick={() => void save()}>{old ? "Save changes" : days > 1 ? `Plan ${days} days off` : "Plan a day off"}</BusyButton></>}>
      <form ref={form} class="form" onSubmit={(e) => e.preventDefault()} onKeyDown={(e) => { if (e.key === "Enter" && !e.isComposing && !e.repeat && e.target instanceof HTMLInputElement) { e.preventDefault(); void save(); } }}>
        {!old && <ChipGroup label="Which days">{shortcuts(today).map((s) => <Chip key={s.label} pressed={first === s.from && last === s.to} onClick={() => { setFrom(dateText(s.from)); setTo(dateText(s.to)); setError(""); }}>{s.label}</Chip>)}</ChipGroup>}
        <div class="pair">
          <DateField label="First day off" value={from} min={dateText(today - BACK_MAX)} max={dateText(today + AHEAD_MAX)} onInput={begin} required error={err("from")} />
          <DateField label="Last day off" value={to} min={from} max={dateText(today + AHEAD_MAX)} onInput={(v) => { setTo(v); setError(""); }} required error={err("to")} />
        </div>
        <Field label="What for" value={name} placeholder="Trip (optional)" onInput={(v) => setName([...v].slice(0, NAME_MAX).join(""))} />
        {habits.length > 1 && <fieldset class="often">
          <legend class="lbl">For</legend>
          <Radio name="for" label="All habits" checked={!some} onChange={() => { setSome(false); setError(""); }} />
          <Radio name="for" label="Only some" checked={some} onChange={() => setSome(true)} />
          {some && <ChipGroup label="Habits" class="often-more">{habits.map((h) => <Chip key={h.id} pressed={chosen.includes(h.id)} onClick={() => flip(h.id)}>{h.name}</Chip>)}</ChipGroup>}
        </fieldset>}
        <ErrorNote error={error} />
      </form>
    </Dialog>
  );
}
