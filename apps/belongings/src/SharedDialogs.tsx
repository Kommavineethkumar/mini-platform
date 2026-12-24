// The forms of a shared thing: what the team sees of it, the day it is back, and asking for it.
import { BusyButton, Button, DateField, Dialog, ErrorNote, Field, Radio, TextArea } from "@mini/kit";
import type { ComponentChildren } from "preact";
import { useState } from "preact/hooks";
import { explain } from "./api";
import { dateText } from "./days";
import { ABOUT_MAX, ASK_MAX, askWhom, booked, bookProblem, FAULT_MAX, firstFree, type Item, type Me, type Row, spanText, type Told } from "./equipment";
import { NAME_MAX, PLACE_MAX } from "./thing";

/** A small form that stays open, with what was typed, until its change is made. */
function Form({ title, sub, yes, check, onSave, onClose, children }: { title: string; sub?: string; yes: string; check?: () => string; onSave: () => Promise<void>; onClose: () => void; children: (save: () => void) => ComponentChildren }) {
  const [busy, setBusy] = useState(false), [error, setError] = useState("");
  async function save() {
    if (busy) return;
    const wrong = check?.() ?? "";
    setError(wrong);
    if (wrong) return;
    setBusy(true);
    try { await onSave(); } catch (e) { setError(explain(e)); setBusy(false); }
  }
  return (
    <Dialog title={title} {...(sub ? { sub } : {})} width={420} onClose={onClose}
      footer={<><Button onClick={onClose}>Cancel</Button><BusyButton kind="primary" busy={busy} busyLabel="Saving…" onClick={() => void save()}>{yes}</BusyButton></>}>
      <form class="bl-form" onSubmit={(e) => { e.preventDefault(); void save(); }}>{children(() => void save())}<ErrorNote error={error} /></form>
    </Dialog>
  );
}

/** `own`: it comes from the person's own list, so say what stays behind. */
export function TellDialog({ team, item, own, start, onSave, onClose }: { team: string; item?: Item; own?: boolean; start?: { name: string; place?: string }; onSave: (told: Told) => Promise<void>; onClose: () => void }) {
  const [name, setName] = useState(item?.name ?? start?.name ?? ""), [place, setPlace] = useState(item?.place ?? start?.place ?? ""), [about, setAbout] = useState(item?.about ?? "");
  const [ask, setAsk] = useState(item ? !!item.ask : !!own);
  const over = (what: string, v: string, max: number) => (v.trim().length > max ? `Shorten the ${what} to ${max} characters.` : "");
  return (
    <Form title={item ? `Change what ${team} sees` : own ? `Share with ${team}` : "Add a shared thing"} sub={own ? `Everyone in ${team} sees only what is written here. The price, serial number, notes and photos stay with you.` : `Everyone in ${team} sees it, and who has it.`}
      yes={item ? "Save changes" : own ? "Share it" : "Add it"} onSave={() => onSave({ name, place, about, ask })} onClose={onClose}
      check={() => (!name.trim() ? "Give it a name, like “Projector”." : over("name", name, NAME_MAX) || over("place", place, PLACE_MAX) || over("last field", about, ABOUT_MAX))}>
      {(save) => <>
        <Field label="What is it" value={name} onInput={setName} placeholder="Projector" onEnter={save} autoFocus />
        <Field label="Where it is kept (optional)" value={place} onInput={setPlace} placeholder="Shelf by the door" onEnter={save} />
        <TextArea label="Good to know (optional)" rows={2} value={about} onInput={setAbout} placeholder="The cable is in the box" />
        <fieldset class="bl-field"><legend class="lbl">When it is free</legend>
          <Radio name="bl-ask" checked={!ask} onChange={() => setAsk(false)} label="Anyone takes it" />
          <Radio name="bl-ask" checked={ask} onChange={() => setAsk(true)} label={item ? "People ask first" : "People ask me first"} />
        </fieldset>
      </>}
    </Form>
  );
}

export function DayDialog({ item, today, onSave, onClose }: { item: Item; today: string; onSave: (day: string) => Promise<void>; onClose: () => void }) {
  const [day, setDay] = useState(item.holder?.back ?? ""), next = booked(item, today).find((b) => b.id !== item.holder?.id);
  return (
    <Form title="When is it back?" sub={item.name} yes="Save" onSave={() => onSave(day)} onClose={onClose} check={() => (day && day < today ? "Pick today or a later day." : "")}>
      {() => <DateField label="Back by" value={day} min={today} onInput={setDay} hint={next ? `${next.name} has booked it from ${dateText(next.from, today)}.` : "Everyone sees this day. Leave it empty when you don't know yet."} />}
    </Form>
  );
}

export function BookDialog({ row, me, today, onSave, onClose }: { row: Row; me: Me; today: string; onSave: (from: string, to: string) => Promise<void>; onClose: () => void }) {
  const { item } = row, days = booked(item, today), back = item.holder?.id !== me.id ? item.holder?.back : undefined;
  const [[from, to], setDays] = useState(() => { const day = firstFree(item, me, today); return [day, day]; });
  return (
    <Form title="Book days" sub={`${item.name}. Everyone sees that you have it then.`} yes="Book it" onSave={() => onSave(from, to)} onClose={onClose} check={() => bookProblem(item, from, to, me, today)}>
      {() => <>
        <div class="bl-pair">
          <DateField label="From" value={from} min={today} onInput={(day) => setDays([day, to && to >= day ? to : day])} />
          <DateField label="Until" value={to} min={from || today} onInput={(day) => setDays([from, day])} />
        </div>
        {days.length > 0 && <p class="hint">{`Taken already: ${days.map((b) => `${spanText(b, today)} (${b.id === me.id ? "you" : b.name})`).join(", ")}.`}</p>}
        {back && back >= today && <p class="hint">{`${item.holder?.name} says it is back by ${dateText(back, today)}.`}</p>}
      </>}
    </Form>
  );
}

export function BrokenDialog({ row, me, team, onSave, onClose }: { row: Row; me: Me; team: string; onSave: (note: string) => Promise<void>; onClose: () => void }) {
  const [note, setNote] = useState(""), { item } = row;
  return (
    <Form title="It does not work" sub={`${item.name}. ${item.owner.id === me.id ? `Everyone in ${team} sees it, so nobody takes it.` : `${item.owner.name} looks after it and sees this first. Nobody else takes it until it works again.`}`} yes="Tell the team" onSave={() => onSave(note)} onClose={onClose}
      check={() => (note.trim().length > FAULT_MAX ? `Shorten it to ${FAULT_MAX} characters.` : "")}>
      {(save) => <Field label="What is wrong (optional)" value={note} onInput={setNote} placeholder="The lamp does not come on" onEnter={save} autoFocus />}
    </Form>
  );
}

export function AskDialog({ row, onSave, onClose }: { row: Row; onSave: (note: string) => Promise<void>; onClose: () => void }) {
  const [note, setNote] = useState("");
  const { item } = row, whom = askWhom(item).name;
  return (
    <Form title="Ask for it" sub={`${item.name}. ${whom} sees your ask here in Belongings.`} yes="Ask for it" onSave={() => onSave(note)} onClose={onClose} check={() => (note.trim().length > ASK_MAX ? `Shorten it to ${ASK_MAX} characters.` : "")}>
      {(save) => <Field label="When or what for (optional)" value={note} onInput={setNote} placeholder="Friday's demo" onEnter={save} autoFocus />}
    </Form>
  );
}
