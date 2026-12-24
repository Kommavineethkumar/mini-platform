// The dialogs about a group itself: a new one, its name and currency, and its people.
import { addName, BusyButton, Button, DateField, Dialog, ErrorNote, Field, PickContact, Select, useListMotion } from "@mini/kit";
import { useRef, useState } from "preact/hooks";
import { currencyOptions } from "./CostForm";
import { currencyOf } from "@mini/types/currencies";
import { addDays, dayInWords, isDay } from "./days";
import { andWords, NAME_MAX, splitNames } from "./group";
import { decimalsToShow, example, readAmount } from "./money";
import { costs, type Desk, type GroupFull, messageOf, minorOf } from "./shared";
import { useSaving } from "./useSaving";
import { countWord } from "./words";

const FRESH = "";
/** For a trip it comes filled in, and a group there is already can take the costs instead. */
export function NewGroupDialog({ name: given = "", sub, currency: usual, trip, onSave, onClose }: {
  name?: string; sub?: string; currency: string; trip?: { people: string[]; groups: { id: string; name: string }[]; onUse: (group: string) => Promise<void> };
  onSave: (g: { name: string; people: string[]; currency: string }) => Promise<void>; onClose: () => void;
}) {
  const [name, setName] = useState(given), [typed, setTyped] = useState(trip?.people.join(", ") ?? ""), [currency, setCurrency] = useState(usual), [use, setUse] = useState(FRESH);
  const [error, setError] = useState<string | null>(null), { busy, begin, end } = useSaving();
  const people = splitNames(typed);
  async function save(): Promise<void> {
    if (!begin()) return;
    try { await (use ? trip?.onUse(use) : onSave({ name, people, currency })); } catch (e) { setError(messageOf(e)); end(); }
  }
  return (
    <Dialog title={trip ? "Split what this trip costs" : "Add group"} sub={trip ? "Its costs are kept in one group, which says who owes whom." : sub} width={420} typed={[name, typed, currency, use]} onClose={onClose} footer={<><Button onClick={onClose}>Cancel</Button><BusyButton kind="primary" busy={busy} busyLabel="Saving…" onClick={() => void save()}>{use ? "Use this group" : "Add group"}</BusyButton></>}>
      <form class="fields" onSubmit={(e) => { e.preventDefault(); void save(); }}>
        <ErrorNote id="group-says" error={error} />
        {!!trip?.groups.length && <Select label="Keep them in" value={use} options={[{ value: FRESH, label: "A new group" }, ...trip.groups.map((g) => ({ value: g.id, label: g.name }))]} onChange={(v) => { setError(null); setUse(v); }} hint={use ? "The costs in it already stay there, with the same people." : undefined} />}
        {!use && <>
        <Field label="Name" value={name} placeholder="Weekend at the lake" invalid={!!error && !name.trim()} describedBy="group-says" onInput={(v) => { setError(null); setName(v); }} />
        <Field label="Who else is in it" value={typed} placeholder="Ana, Ben, Carla" invalid={!!error && !!name.trim() && !people.length} describedBy="group-says" onInput={(v) => { setError(null); setTyped(v); }}
          hint={people.length ? `${andWords(["You", ...people])}: ${countWord(people.length + 1, "person", "people")}` : "Their names, with commas between. You are in it already."}
          trailing={<PickContact onPick={(who) => { setError(null); setTyped((v) => addName(v, who)); }} />} />
        <Select label="Currency" value={currency} options={currencyOptions} onChange={setCurrency} />
        </>}
        <button type="submit" hidden>Save</button>
      </form>
    </Dialog>
  );
}

export function EditGroupDialog({ group: g, onSave, onClose }: { group: GroupFull; onSave: (g: { name?: string; currency?: string }) => Promise<void>; onClose: () => void }) {
  const had = useRef(g), [name, setName] = useState(g.name), [currency, setCurrency] = useState(g.currency);
  const [error, setError] = useState<string | null>(null), { busy, begin, end } = useSaving(), fixed = g.entries.length > 0 || !!g.shared;
  async function save(): Promise<void> {
    if (!begin()) return;
    // Only what was changed: a teammate may have given the group another name meanwhile.
    const { name: hadName, currency: hadCurrency } = had.current;
    try { await onSave({ ...(name === hadName ? {} : { name }), ...(currency === hadCurrency ? {} : { currency }) }); } catch (e) { setError(messageOf(e)); end(); }
  }
  return (
    <Dialog title="Name and currency" width={400} typed={[name, currency]} onClose={onClose} footer={<><Button onClick={onClose}>Cancel</Button><BusyButton kind="primary" busy={busy} busyLabel="Saving…" onClick={() => void save()}>Save</BusyButton></>}>
      <form class="fields" onSubmit={(e) => { e.preventDefault(); void save(); }}>
        <ErrorNote id="group-says" error={error} />
        <Field label="Name" value={name} invalid={!!error && !name.trim()} describedBy="group-says" onInput={(v) => { setError(null); setName(v); }} />
        <Select label="Currency" value={currency} options={currencyOptions} onChange={setCurrency} disabled={fixed} hint={fixed ? `It stays as it is ${g.shared ? "while the group is shared" : "once there are costs"}. One cost can have its own currency, under More details.` : undefined} />
        <button type="submit" hidden>Save</button>
      </form>
    </Dialog>
  );
}

/** The day everyone settles up by. Whoever still owes then reads it in the group and in their Schedule. */
export function DayDialog({ desk, group: g, onSave, onClose }: { desk: Desk; group: GroupFull; /** "" for no day. */ onSave: (day: string) => Promise<void>; onClose: () => void }) {
  const had = useRef(g.settleBy), [day, setDay] = useState(g.settleBy && g.settleBy >= desk.today ? g.settleBy : addDays(desk.today, 7)), [error, setError] = useState<string | null>(null), { busy, begin, end } = useSaving();
  async function save(to: string): Promise<void> {
    if (!isDay(to) || to < desk.today) { setError("Pick today or a day after it."); return; }
    await keep(to);
  }
  async function keep(to: string): Promise<void> {
    // The day a teammate just set goes only when the person has seen it.
    if (g.settleBy !== had.current) {
      had.current = g.settleBy;
      setError(`${g.settleBy ? `Someone else just set another day: ${dayInWords(g.settleBy, desk.today)}.` : "There is no day any more: someone else took it away, or everyone is even."} Press again to go ahead with yours.`);
      return;
    }
    if (!begin()) return;
    try { await onSave(to); } catch (e) { setError(messageOf(e)); end(); }
  }
  return (
    <Dialog title="Settle up by" sub={`${g.shared ? "Everyone in the group sees the day, and whoever still owes has it in their Schedule." : "The day shows here and in your Schedule, until nobody owes anything."} Mini moves no money.`} width={400} typed={[day]} onClose={onClose} footer={
      <>
        {g.settleBy && <Button kind="ghost" class="to-start" disabled={busy} onClick={() => void keep("")}>No day</Button>}
        <Button onClick={onClose}>Cancel</Button>
        <BusyButton kind="primary" busy={busy} busyLabel="Saving…" onClick={() => void save(day)}>Set the day</BusyButton>
      </>
    }>
      <form class="fields" onSubmit={(e) => { e.preventDefault(); void save(day); }}>
        <ErrorNote id="day-says" error={error} />
        <DateField label="Day" value={day} invalid={!!error} describedBy="day-says" onInput={(v) => { setError(null); setDay(v); }} />
        <button type="submit" hidden>Save</button>
      </form>
    </Dialog>
  );
}

/** What the group wants to spend in all. */
export function BudgetDialog({ desk, group: g, onSave, onClose }: { desk: Desk; group: GroupFull; /** 0 for no budget. */ onSave: (budget: string | number) => Promise<void>; onClose: () => void }) {
  const now = g.budget?.amount, had = useRef(now), [amount, setAmount] = useState(now === undefined ? "" : now.toFixed(decimalsToShow(minorOf(now, g.currency), g.currency))), [error, setError] = useState<string | null>(null), { busy, begin, end } = useSaving();
  const whole = readAmount(amount, g.currency);
  async function save(to: string | number): Promise<void> {
    if (typeof to === "string" && !to.trim()) { setError("Type the budget."); return; }
    // As with the day to settle up by.
    if (now !== had.current) {
      had.current = now;
      setError(`${now === undefined ? "Someone else just took the budget away." : `Someone else just set another budget: ${desk.say(minorOf(now, g.currency), g.currency)}.`} Press again to go ahead with yours.`);
      return;
    }
    if (!begin()) return;
    try { await onSave(to); } catch (e) { setError(messageOf(e)); end(); }
  }
  return (
    <Dialog title="Budget" sub={`What ${g.shared ? "the group wants" : "you want"} to spend in all. ${g.shared ? "Everyone in it sees" : "You see"} how much is left.`} width={400} typed={[amount]} onClose={onClose} footer={
      <>
        {now !== undefined && <Button kind="ghost" class="to-start" disabled={busy} onClick={() => void save(0)}>No budget</Button>}
        <Button onClick={onClose}>Cancel</Button>
        <BusyButton kind="primary" busy={busy} busyLabel="Saving…" onClick={() => void save(amount)}>Save</BusyButton>
      </>
    }>
      <form class="fields" onSubmit={(e) => { e.preventDefault(); void save(amount); }}>
        <ErrorNote id="budget-says" error={error} />
        <Field label={`Budget (${currencyOf(g.currency).symbol})`} value={amount} placeholder={example(g.currency)} invalid={!!error} describedBy="budget-says" onInput={(v) => { setError(null); setAmount(v); }}
          hint={"minor" in whole && /[.,'\s]|\d{4}/.test(amount.trim()) ? desk.say(whole.minor, g.currency) : undefined} />
        <button type="submit" hidden>Save</button>
      </form>
    </Dialog>
  );
}

export function PeopleDialog({ desk, group: g, onNotMe, onClose }: { desk: Desk; group: GroupFull; /** In a shared group: the person is not who they said. */ onNotMe: () => void; onClose: () => void }) {
  const [names, setNames] = useState<Record<string, string>>({}), [fresh, setFresh] = useState("");
  const [error, setError] = useState<{ id: string; help: string } | null>(null), [said, setSaid] = useState("");
  const adding = useRef<HTMLDivElement>(null), busy = useRef<{ id: string; done: Promise<unknown> } | null>(null);

  async function run(id: string, work: () => Promise<{ message: string }>): Promise<boolean> {
    // Leaving a name saves it, so the press that left it comes while that is under way: it waits. A second press of the same is one too many.
    while (busy.current) { if (busy.current.id === id) return false; await busy.current.done; }
    const all = async (): Promise<boolean> => {
      setError(null);
      try { const r = await work(); setSaid(r.message); await desk.refresh(); return true; } catch (e) { setError({ id, help: messageOf(e) }); return false; } finally { busy.current = null; }
    };
    const done = all();
    busy.current = { id, done };
    return done;
  }
  /** A new name is kept with Enter or on leaving the field; an empty one puts the old name back. */
  async function rename(id: string, was: string): Promise<void> {
    const name = names[id]?.trim();
    if (name && name !== was && !(await run(id, () => costs.call("sharedcosts.person.save.v1", { group: g.id, person: id, name })))) return;
    setNames(({ [id]: _done, ...rest }) => rest);
  }
  async function add(name = fresh): Promise<void> {
    if (!name.trim()) return;
    if (await run("new", () => costs.call("sharedcosts.person.save.v1", { group: g.id, name }))) setFresh("");
    adding.current?.querySelector("input")?.focus();
  }
  const remove = async (id: string): Promise<void> => { if (await run(id, () => costs.call("sharedcosts.person.remove.v1", { group: g.id, person: id }))) adding.current?.querySelector("input")?.focus(); };
  // In a shared group the person has a name for the others to read, so they are in the list like everyone.
  const others = g.people.filter((p) => !p.me || g.shared), few = g.people.length <= 2, list = useRef<HTMLUListElement>(null);
  useListMotion(list, others.map((p) => p.id));
  return (
    <Dialog title="People" sub="Someone new joins new costs only. To count them in an older cost, edit it." width={420} typed={[fresh.trim()]} onClose={onClose} footer={<Button kind="primary" onClick={onClose}>Done</Button>}>
      <div ref={adding} class="add-person">
        <Field label="Add a person" value={fresh} placeholder="Dan" onInput={(v) => { setError(null); setFresh(v.slice(0, NAME_MAX)); }} onEnter={() => void add()} invalid={error?.id === "new"} describedBy="person-says"
          trailing={<PickContact onPick={(name) => { setFresh(name.slice(0, NAME_MAX)); void add(name.slice(0, NAME_MAX)); }} />} />
        <Button onClick={() => void add()} disabled={!fresh.trim()}>Add</Button>
        <p id="person-says" class={error?.id === "new" ? "problem" : "hint"} role={error?.id === "new" ? "alert" : "status"}>{error?.id === "new" ? error.help : said}</p>
      </div>
      {/* biome-ignore lint/a11y/noRedundantRoles: WebKit drops list semantics from a list styled list-style: none */}
      <ul ref={list} class="people" role="list">
        {!g.shared && <li class="person"><span class="person-me">Me</span><span class="muted">You keep this group</span></li>}
        {others.map((p) => (
          <li key={p.id} class="person" data-flip-key={p.id} onFocusOut={(e) => { if ((e.target as HTMLElement).tagName === "INPUT") void rename(p.id, p.name); }}>
            <Field ariaLabel={p.me ? "Your name in this group" : `Name of ${p.name}`} value={names[p.id] ?? p.name} onInput={(v) => setNames({ ...names, [p.id]: v.slice(0, NAME_MAX) })} onEnter={() => void rename(p.id, p.name)} error={error?.id === p.id ? error.help : undefined} />
            {p.me ? <Button size="sm" kind="ghost" label={`Not you? ${p.name}`} title="Say who you are in this group again" onClick={onNotMe}>Not you?</Button>
              : p.entries ? <span class="muted" title={`${p.name} cannot be removed: the costs would no longer add up`}>{`In ${countWord(p.entries, "entry", "entries")}`}</span>
              : !few && <Button size="sm" kind="ghost" label={`Remove ${p.name}`} onClick={() => void remove(p.id)}>Remove</Button>}
          </li>
        ))}
      </ul>
      {others.some((p) => p.entries > 0) && <p class="hint">Someone with costs or payments stays, because without them the rest would no longer add up.</p>}
    </Dialog>
  );
}
