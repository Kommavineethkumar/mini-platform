// The forms of a shared thing: what the team sees of it, the day it is back, and asking for it.
import { BusyButton, Button, Checkbox, DateField, Dialog, ErrorNote, Field, SearchField, IconButton, LinkButton, Radio, Select, TextArea } from "@mini/kit";
import { type KeptForm, TypedBack, useKeptForm } from "@mini/kit/src/keptForm";
import { mini } from "@mini/sdk";
import type { ComponentChildren } from "preact";
import { useState } from "preact/hooks";
import { explain } from "./api";
import { type Care, type CareTold, CARE_MAX, careProblem, comesText, isOften, OFTEN } from "./care";
import { addDays, dateText, isDay } from "./days";
import { ABOUT_MAX, ASK_MAX, askWhom, booked, FAULT_MAX, firstFree, type Item, type Me, type Row, spanText, type Told } from "./equipment";
import { readPictures } from "./image";
import type { Keeper } from "./keeper";
import { PictureAdder } from "./Pictures";
import { RECALL_DAYS } from "./recall";
import { fold, NAME_MAX, PLACE_MAX } from "./thing";
import { WANT_DAYS, WANT_MAX_DAYS } from "./wanted";
import { bookableOf, bookAllProblem, choices, TOGETHER_MAX, together } from "./together";

type Wrong = { invalid?: boolean; describedBy?: string };
/** A small form that stays open, with what was typed, until its change is made. */
function Form({ kept, title, sub, yes, typed, check, onSave, onClose, children }: { /** For a form whose words are kept (kit keptForm). */ kept?: KeptForm; title: string; sub?: string; yes: string; /** All that it holds, for the dialog to ask before it is lost. */ typed?: unknown[]; check?: () => string; onSave: () => Promise<void>; onClose: () => void; children: (save: () => void, /** For the field that is wrong, until it is right. */ wrong: Wrong) => ComponentChildren }) {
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
    <Dialog title={title} {...(sub ? { sub } : {})} width={420} typed={typed} onClose={onClose}
      footer={<><Button onClick={onClose}>Cancel</Button><BusyButton kind="primary" busy={busy} busyLabel="Saving…" onClick={() => void save()}>{yes}</BusyButton></>}>
      <form class="bl-form" onSubmit={(e) => { e.preventDefault(); void save(); }}>{kept && <TypedBack kept={kept} />}{children(() => void save(), error && check?.() ? { invalid: true, describedBy: "form-says" } : {})}<ErrorNote id="form-says" error={error} /></form>
    </Dialog>
  );
}

/** The small picture the team sees. `own`: the one a thing has on the person's own list, shown to the team only when they say so. */
function PictureField({ team, own, url, onChange }: { team: string; own?: string; url: string; onChange: (url: string) => void }) {
  const [reading, setReading] = useState(false), [error, setError] = useState("");
  async function add(files: File[]) {
    setReading(true);
    const { pictures, left } = await readPictures(files.slice(0, 1), 1);
    setReading(false);
    setError(left[0] ?? "");
    if (pictures[0]) onChange(pictures[0].thumb);
  }
  return (
    <fieldset class="bl-field"><legend class="lbl">Picture</legend>
      {own ? <div class="bl-show"><span class="bl-picked"><img src={own} alt="" /></span><Checkbox checked={url === own} onChange={(on) => onChange(on ? own : "")} label={`Show this picture to ${team}`} /></div>
        : url ? <div class="bl-show"><span class="bl-picked"><img src={url} alt="" /><IconButton icon="x" size={14} label="Take the picture off" onClick={() => onChange("")} /></span></div>
        : <PictureAdder one have={0} busy={reading} onFiles={(files) => void add(files)} />}
      <ErrorNote error={error} />
    </fieldset>
  );
}

/** `own`: it comes from the person's own list, so say what stays behind. `cover`: its small picture there. */
export function TellDialog({ form, team, item, picture, own, cover, start, wanted, onSave, onClose }: { /** Which form it is, for what was typed in it when Mini closes. */ form?: string; team: string; item?: Item; picture?: string; own?: boolean; /** Who is told that there is one now. */ wanted?: string; cover?: string; start?: { name: string; place?: string }; onSave: (told: Told) => Promise<void>; onClose: () => void }) {
  const [name, setName] = useState(item?.name ?? start?.name ?? ""), [place, setPlace] = useState(item?.place ?? start?.place ?? ""), [about, setAbout] = useState(item?.about ?? "");
  const [ask, setAsk] = useState(item ? !!item.ask : !!own), [shown, setShown] = useState(picture ?? "");
  const kept = useKeptForm(mini, form, name.trim(), { name, place, about, ask, shown }, (v) => { setName(v.name); setPlace(v.place); setAbout(v.about); setAsk(v.ask); setShown(v.shown); });
  const over = (what: string, v: string, max: number) => (v.trim().length > max ? `Shorten the ${what} to ${max} characters.` : "");
  return (
    <Form kept={kept} title={item ? `Change what ${team} sees` : own ? `Share with ${team}` : "Add a shared thing"} sub={own ? `Everyone in ${team} sees only what is on this form. The price, serial number, notes and ${cover ? "other photos" : "photos"} stay with you.` : wanted ? `${wanted} is told that you have one. Everyone in ${team} sees it, and who has it.` : `Everyone in ${team} sees it, and who has it.`}
      yes={item ? "Save changes" : own ? "Share it" : "Add it"} typed={[name, place, about, ask, shown]} onSave={() => onSave({ name, place, about, ask, picture: shown })} onClose={onClose}
      check={() => (!name.trim() ? "Give it a name, like “Projector”." : over("name", name, NAME_MAX) || over("place", place, PLACE_MAX) || over("last field", about, ABOUT_MAX))}>
      {(save, wrong) => <>
        <Field label="What is it" {...(!name.trim() || over("name", name, NAME_MAX) ? wrong : {})} value={name} onInput={setName} placeholder="Projector" onEnter={save} autoFocus />
        <Field label="Where it is kept (optional)" {...(over("place", place, PLACE_MAX) ? wrong : {})} value={place} onInput={setPlace} placeholder="Shelf by the door" onEnter={save} />
        <TextArea label="Good to know (optional)" {...(over("", about, ABOUT_MAX) ? wrong : {})} rows={2} value={about} onInput={setAbout} placeholder="The cable is in the box" />
        <PictureField team={team} url={shown} onChange={setShown} {...(cover ? { own: cover } : {})} />
        <fieldset class="bl-field"><legend class="lbl">When it is free</legend>
          <Radio name="bl-ask" checked={!ask} onChange={() => setAsk(false)} label="Anyone takes it" />
          <Radio name="bl-ask" checked={ask} onChange={() => setAsk(true)} label={item ? "People ask first" : "People ask me first"} />
        </fieldset>
      </>}
    </Form>
  );
}

/** `what`: what was searched for in vain. */
export function WantDialog({ form, team, what, today, onSave, onClose }: { /** Which form it is, for what was typed in it when Mini closes. */ form?: string; team: string; what: string; today: string; onSave: (what: string, by: string) => Promise<void>; onClose: () => void }) {
  const [name, setName] = useState(what), [by, setBy] = useState(addDays(today, WANT_DAYS)), nameOk = !!name.trim() && name.trim().length <= NAME_MAX;
  const kept = useKeptForm(mini, form, name.trim(), { name, by }, (v) => { setName(v.name); setBy(v.by >= today ? v.by : by); }, { name: "" }, ["by"]);
  return (
    <Form kept={kept} title="Ask who has a thing" sub={`Everyone in ${team} sees what you look for. Whoever has one can share it.`} yes="Ask everyone" typed={[name, by]} onSave={() => onSave(name, by)} onClose={onClose}
      check={() => (!name.trim() ? "Say what you look for, like “Label printer”." : name.trim().length > NAME_MAX ? `Shorten the name to ${NAME_MAX} characters.` : !isDay(by) ? "Pick the last day you need it by." : by < today ? "Pick today or a later day."
        : by > addDays(today, WANT_MAX_DAYS) ? `Pick a day in the next ${WANT_MAX_DAYS} days.` : "")}>
      {(save, wrong) => <>
        <Field label="What do you need" {...(nameOk ? {} : wrong)} value={name} onInput={setName} placeholder="Label printer" onEnter={save} autoFocus />
        <DateField label="Needed by" {...(nameOk ? wrong : {})} value={by} min={today} onInput={setBy} hint="After this day the question goes away by itself." />
      </>}
    </Form>
  );
}

export function DayDialog({ item, today, onSave, onClose }: { item: Item; today: string; onSave: (day: string) => Promise<void>; onClose: () => void }) {
  const [day, setDay] = useState(item.holder?.back ?? ""), next = booked(item, today).find((b) => b.id !== item.holder?.id);
  return (
    <Form title="When is it back?" sub={item.name} yes="Save" typed={[day]} onSave={() => onSave(day)} onClose={onClose} check={() => (day && day < today ? "Pick today or a later day." : "")}>
      {(_save, wrong) => <DateField label="Back by" {...wrong} value={day} min={today} onInput={setDay} hint={next ? `${next.name} has booked it from ${dateText(next.from, today)}.` : "Everyone sees this day. Leave it empty when you don't know yet."} />}
    </Form>
  );
}

/** `rows`: all that the team shares, for what goes with it. */
export function BookDialog({ form, row, rows, me, today, onSave, onClose }: { /** Which form it is, for what was typed in it when Mini closes. */ form?: string; row: Row; rows: readonly Row[]; me: Me; today: string; onSave: (all: Row[], from: string, to: string) => Promise<void>; onClose: () => void }) {
  const { item } = row, days = booked(item, today), back = item.holder?.id !== me.id ? item.holder?.back : undefined;
  const [[from, to], setDays] = useState(() => { const day = firstFree(item, me, today); return [day, day]; });
  const all = bookableOf(together(row, rows), me), [too, setToo] = useState(false), picked = too ? all : [row];
  const kept = useKeptForm(mini, form, "", { from, to, too }, (v) => {
    // Days that went by meanwhile can't be booked any more: it begins at the first free one then.
    setDays(v.from >= today ? [v.from, v.to] : [from, v.to && v.to > from ? v.to : from]); setToo(v.too);
  }, {}, ["from", "to"]);
  return (
    <Form kept={kept} title="Book days" sub={`${item.name}. Everyone sees that you have it then.`} yes="Book it" typed={[from, to, too]} onSave={() => onSave(picked, from, to)} onClose={onClose} check={() => bookAllProblem(picked, from, to, me, today)}>
      {(_save, wrong) => <>
        <div class="bl-pair">
          <DateField label="From" {...wrong} value={from} min={today} onInput={(day) => setDays([day, to && to >= day ? to : day])} />
          <DateField label="Until" {...wrong} value={to} min={from || today} onInput={(day) => setDays([from, day])} />
        </div>
        {all.length > 1 && <Checkbox checked={too} onChange={setToo} label={all.length === 2 ? `Book ${all[1]?.item.name} too` : `Book the ${all.length - 1} things that go with it too`} />}
        {days.length > 0 && <p class="hint">{`Taken already: ${days.map((b) => `${spanText(b, today)} (${b.id === me.id ? "you" : b.name})`).join(", ")}.`}</p>}
        {back && back >= today && <p class="hint">{`${item.holder?.name} says it is back by ${dateText(back, today)}.`}</p>}
      </>}
    </Form>
  );
}

export function CheckDialog({ team, count, onSave, onClose }: { team: string; count: number; onSave: () => Promise<void>; onClose: () => void }) {
  return (
    <Form title="Check what is where" sub={`Everyone in ${team} is asked where ${count === 1 ? "the shared thing is" : `the ${count} shared things are`}: whoever has a thing, or else whoever looks after it.`} yes="Ask everyone" typed={[]} onSave={onSave} onClose={onClose}>
      {() => <p class="hint">You see here what was found and what was not. Taking a thing or bringing it back counts too.</p>}
    </Form>
  );
}

/** `all`: whose things this person may hand over, their own first. */
export function StepBackDialog({ team, all, me, onSave, onClose }: { team: string; all: readonly Keeper[]; me: Me; onSave: (rows: Row[]) => Promise<void>; onClose: () => void }) {
  const [of, setOf] = useState(all[0]?.id ?? ""), [left, setLeft] = useState<readonly string[]>([]);
  const keeper = all.find((k) => k.id === of), rows = keeper?.rows ?? [], picked = rows.filter((r) => !left.includes(r.key)), mine = of === me.id;
  return (
    <Form title="Find someone to look after them" sub={`Everyone in ${team} sees which things need someone, and takes over the ones they want. Until then ${mine ? "you look" : `${keeper?.name} looks`} after them.`} yes="Ask everyone" typed={[of, [...left].sort()]} onSave={() => onSave(picked)} onClose={onClose}
      check={() => (picked.length ? "" : "Pick at least one thing.")}>
      {() => <>
        {all.length > 1 && <Select label="Looked after by" value={of} onChange={(id) => { setOf(id); setLeft([]); }} options={all.map((k) => ({ value: k.id, label: k.id === me.id ? "You" : k.name }))} />}
        <fieldset class="bl-field"><legend class="lbl">Things</legend>
          <div class="bl-picks">{rows.map((r) => <Checkbox key={r.key} checked={!left.includes(r.key)} onChange={(on) => setLeft(on ? left.filter((k) => k !== r.key) : [...left, r.key])} label={r.item.name} />)}</div></fieldset>
      </>}
    </Form>
  );
}

/** `rows`: the one it was opened from first, then what else the same person has. */
export function RecallDialog({ rows, today, onSave, onClose }: { rows: readonly Row[]; today: string; onSave: (rows: Row[], by: string) => Promise<void>; onClose: () => void }) {
  const [by, setBy] = useState(addDays(today, RECALL_DAYS)), [picks, setPicks] = useState<readonly string[]>(rows.slice(0, 1).map((r) => r.key));
  const [one] = rows, name = one?.item.holder?.name ?? "", picked = rows.filter((r) => picks.includes(r.key));
  return (
    <Form title={rows.length > 1 ? "Ask for things back" : "Ask for it back"} sub={`${rows.length > 1 ? "" : `${one?.item.name}. `}${name} sees it on top of what the team shares, and is told in time.`} yes={picked.length > 1 ? `Ask for ${picked.length} things` : "Ask for it back"} typed={[by, [...picks].sort()]} onSave={() => onSave(picked, by)} onClose={onClose}
      check={() => (!picked.length ? "Pick at least one thing." : !isDay(by) ? "Pick the last day." : by < today ? "Pick today or a later day." : "")}>
      {(_save, wrong) => <>
        <DateField label="Back by" {...(picked.length ? wrong : {})} value={by} min={today} onInput={setBy} />
        {rows.length > 1 && <fieldset class="bl-field"><legend class="lbl">{`What ${name} has`}</legend>
          <div class="bl-picks">{rows.map((r) => <Checkbox key={r.key} checked={picks.includes(r.key)} onChange={(on) => setPicks(on ? [...picks, r.key] : picks.filter((k) => k !== r.key))} label={r.item.name} />)}</div>
          {picked.length < rows.length && <LinkButton size="inline" onClick={() => setPicks(rows.map((r) => r.key))}>{`Pick all ${rows.length}`}</LinkButton>}</fieldset>}
      </>}
    </Form>
  );
}

/** What goes with a thing. Long lists can be narrowed; what is chosen stays chosen. */
export function GoesDialog({ row, rows, onSave, onClose }: { row: Row; rows: readonly Row[]; onSave: (others: string[]) => Promise<void>; onClose: () => void }) {
  const [all] = useState(() => choices(row, rows)), [picks, setPicks] = useState<readonly string[]>(() => all.filter((r) => row.goes?.of.includes(r.key)).map((r) => r.key)), [query, setQuery] = useState("");
  const shown = all.filter((r) => fold(r.item.name).includes(fold(query.trim()))), full = picks.length >= TOGETHER_MAX - 1, taken = rows.length - 1 - all.length;
  return (
    <Form title="What goes with it?" sub={`${row.item.name}. Whoever takes one of them can take, book and bring back all of them in one press.`} yes="Save" typed={[[...picks].sort()]} onSave={() => onSave([...picks])} onClose={onClose}
      check={() => (!picks.length && !row.goes ? "Pick at least one thing." : "")}>
      {() => <>
        {all.length > 8 && <SearchField label="Search what the team shares" placeholder="Search" value={query} onInput={setQuery} />}
        <span class="sr-only" role="status">{!query.trim() ? "" : shown.length ? `${shown.length} ${shown.length === 1 ? "thing" : "things"} found` : "Nothing fits."}</span>
        <fieldset class="bl-field"><legend class="lbl">Things</legend>
          <div class="bl-picks">{shown.map((r) => <Checkbox key={r.key} checked={picks.includes(r.key)} disabled={full && !picks.includes(r.key)} onChange={(on) => setPicks(on ? [...picks, r.key] : picks.filter((k) => k !== r.key))} label={r.item.name} />)}</div>
          {shown.length === 0 && <p class="hint">{all.length ? "Nothing fits." : "Everything else goes with something already."}</p>}</fieldset>
        {full ? <p class="hint">{`Up to ${TOGETHER_MAX} things go together.`}</p> : taken > 0 && all.length > 0 && <p class="hint">{`${taken === 1 ? "One thing is" : `${taken} things are`} not listed: ${taken === 1 ? "it goes" : "they go"} with something else already.`}</p>}
      </>}
    </Form>
  );
}

export function BrokenDialog({ form, row, me, team, onSave, onClose }: { /** Which form it is, for what was typed in it when Mini closes. */ form?: string; row: Row; me: Me; team: string; onSave: (note: string) => Promise<void>; onClose: () => void }) {
  const [note, setNote] = useState(""), { item } = row;
  const kept = useKeptForm(mini, form, "", { note }, (v) => setNote(v.note));
  return (
    <Form kept={kept} title="It does not work" sub={`${item.name}. ${item.owner.id === me.id ? `Everyone in ${team} sees it, so nobody takes it.` : `${item.owner.name} looks after it and sees this first. Nobody else takes it until it works again.`}`} yes="Tell the team" typed={[note]} onSave={() => onSave(note)} onClose={onClose}
      check={() => (note.trim().length > FAULT_MAX ? `Shorten it to ${FAULT_MAX} characters.` : "")}>
      {(save, wrong) => <Field label="What is wrong (optional)" {...wrong} value={note} onInput={setNote} placeholder="The lamp does not come on" onEnter={save} autoFocus />}
    </Form>
  );
}

/** `onEnd`: it needs no regular care any more. */
export function CareDialog({ form, item, care, me, today, onSave, onEnd, onClose }: { /** Which form it is, for what was typed in it when Mini closes. */ form?: string; item: Item; care?: Care; me: Me; today: string; onSave: (told: CareTold) => Promise<void>; onEnd: () => void; onClose: () => void }) {
  const [what, setWhat] = useState(care?.what ?? ""), [every, setEvery] = useState(care?.every ?? "3m"), [on, setOn] = useState(care?.on ?? today), told = { what, every, on }, wordsOk = !!what.trim() && what.trim().length <= CARE_MAX;
  const kept = useKeptForm(mini, form, "", told, (v) => { setWhat(v.what); setEvery(v.every); setOn(v.on); }, {}, care ? [] : ["on"]);
  return (
    <Form kept={kept} title="Regular care" sub={`${item.name}. Everyone sees when it was last done, and anyone can say that it is done.`} yes="Save" typed={[what, every, on]} onSave={() => onSave(told)} onClose={onClose} check={() => careProblem(told, today)}>
      {(save, wrong) => <>
        <Field label="What it needs" {...(wordsOk ? {} : wrong)} value={what} onInput={setWhat} placeholder="Clean the filter" onEnter={save} autoFocus />
        <Select label="How often" value={every} onChange={(v) => { if (isOften(v)) setEvery(v); }} options={Object.entries(OFTEN).map(([value, [words]]) => ({ value, label: words.charAt(0).toUpperCase() + words.slice(1) }))} />
        <DateField label="Last done" {...(wordsOk ? wrong : {})} value={on} max={today} onInput={setOn} hint={comesText(told, item, me, today)} />
        {care && <div><Button size="sm" kind="ghost" onClick={onEnd}>It needs no regular care any more</Button></div>}
      </>}
    </Form>
  );
}

export function AskDialog({ form, row, onSave, onClose }: { /** Which form it is, for what was typed in it when Mini closes. */ form?: string; row: Row; onSave: (note: string) => Promise<void>; onClose: () => void }) {
  const [note, setNote] = useState("");
  const { item } = row, whom = askWhom(item).name;
  const kept = useKeptForm(mini, form, "", { note }, (v) => setNote(v.note));
  return (
    <Form kept={kept} title="Ask for it" sub={`${item.name}. ${whom} sees your ask here in Belongings.`} yes="Ask for it" typed={[note]} onSave={() => onSave(note)} onClose={onClose} check={() => (note.trim().length > ASK_MAX ? `Shorten it to ${ASK_MAX} characters.` : "")}>
      {(save, wrong) => <Field label="When or what for (optional)" {...wrong} value={note} onInput={setNote} placeholder="Friday's demo" onEnter={save} autoFocus />}
    </Form>
  );
}
